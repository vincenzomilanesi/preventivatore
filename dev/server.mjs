/**
 * Server di sviluppo: serve public/ e monta la Pages Function VERA (functions/api/gas.js) su /api/gas.
 * Il "GAS_URL" punta a un secondo server locale che esegue i .gs nel simulatore e, come Apps Script,
 * risponde al POST con un redirect 302 verso un URL di "echo" (così si collauda anche il follow del proxy).
 *
 * Uso: node dev/server.mjs [porta]   → http://localhost:8787 ; utente di prova mario.rossi@test.invalid
 * GET /__dev/otp?email=…  restituisce l'ultimo OTP "inviato" (solo sviluppo).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createGas, seedSheets, seedClienti } from './gas-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || 8787);
const GAS_PORT = PORT + 1;
const SECRET = 'dev-secret';
// catalogo: db/DB_Catalogo.xlsx letto con dev/catalogo_fixture.py (python3 + openpyxl) e pubblicato all'avvio
let catalogo = null;
try {
  catalogo = JSON.parse(execFileSync('python3', ['-I', path.join(ROOT, 'dev/catalogo_fixture.py'), ROOT],
    { maxBuffer: 64 * 1024 * 1024 }).toString()).sheets;
} catch (e) { console.warn('catalogo non caricato (serve python3 + openpyxl):', e.message); }
// DEV_PILLAR_UFFICIALI=1: pillar rinominati come i 4 ufficiali (colori per pillar, dev/test_e2e_temi.cjs). Solo sviluppo:
// la corrispondenza dei servizi è fittizia, serve ad avere un pillar per colore.
// DEV_PILLAR_UFFICIALI=reale: allineamento vero (menu "Allinea pillar ufficiali", allineaPillar_) prima della pubblicazione.
// DEV_PRACTICE=1: anche il menu "Allinea practice" (allineaPractice_) dopo l'allineamento vero dei pillar (lo implica).
const PRACTICE = !!process.env.DEV_PRACTICE;
const ALLINEA_REALE = process.env.DEV_PILLAR_UFFICIALI === 'reale' || PRACTICE;
if (catalogo && process.env.DEV_PILLAR_UFFICIALI && !ALLINEA_REALE) {
  const MAP = { 'Legal & Corporate': 'Legal & Tax', 'Corporate Finance': 'Strategic Advisory',
    'Tax & Cross-border': 'Private Wealth', 'Da definire': 'Tech & Law' };
  const ren = (v) => String(v).split(';').map((x) => MAP[x.trim()] || x.trim()).join('; ');
  const ser = catalogo.SERVIZI, h = ser[0], ip = h.indexOf('PILLAR'), ia = h.indexOf('PILLAR_AGGIUNTIVI');
  const io = h.indexOf('DIP_OWNER');
  ser.slice(1).forEach((r) => {
    if (r[ip]) r[ip] = ['GM', 'RE'].includes(r[io]) ? 'Tech & Law' : ren(r[ip]);    // un pillar con servizi per colore
    if (r[ia]) r[ia] = ren(r[ia]);
  });
  catalogo.PILLAR.slice(1).forEach((r) => { if (MAP[r[0]]) { if (r[0] === 'Da definire') r[4] = 'Sì'; r[0] = MAP[r[0]]; } });
  const li = catalogo._LISTE, jp = li[1].indexOf('PILLAR');
  li.slice(2).forEach((r) => { if (MAP[r[jp]]) r[jp] = MAP[r[jp]]; });
}
const sheets = seedSheets();
// DEV_UTENTE_UNICO=1: accesso esclusivo con lista d'attesa (dev/test_e2e_accesso.cjs); default: più utenti insieme
if (process.env.DEV_UTENTE_UNICO) sheets.Parametri.forEach((r) => { if (r[0] === 'utente_unico') r[1] = 'Sì'; });
sheets.Utenti.push(['bruno.head@test.invalid', 'Bruno', 'Head', 'CL', 'Head', 'utente', 'Sì']);   // Head CL (permessi, blocco)
const gas = createGas({ root: ROOT, sheets, catalogo,
  props: { PROXY_SECRET: SECRET, ALLOWED_DOMAINS: 'test.invalid', DB_CATALOGO_ID: 'db-dev', CATALOGO_FOLDER_ID: 'catalogo-dev',
    PREVENTIVI_FOLDER_ID: 'preventivi-dev' } });
seedClienti(gas);
gas.ctx.writeTable_('Entita', JSON.parse(JSON.stringify(gas.ctx.ENTITA_PROPOSTA)));   // come dopo "Inizializza struttura"
if (catalogo && ALLINEA_REALE) {
  console.log('allineamento pillar:', gas.ctx.pianoAllineaPillar_(gas.ctx.leggiDbCatalogo_()).riepilogo.join(' | '));
  gas.ctx.allineaPillar_(gas.ctx.pianoAllineaPillar_(gas.ctx.leggiDbCatalogo_()));
  if (PRACTICE) {
    const p = gas.ctx.pianoAllineaPractice_(gas.ctx.leggiDbCatalogo_());
    console.log('allineamento practice:', p.riepilogo.join(' | '));
    gas.ctx.allineaPractice_(p);
  }
}
if (catalogo && !process.env.DEV_NO_CATALOGO) {
  const v = gas.ctx.verificaCatalogo_();
  if (v.errori && !v.errori.length) console.log('catalogo pubblicato:', gas.ctx.pubblicaCatalogo_(v).versione);
  else console.warn('catalogo NON pubblicato:', v.erroreLettura || v.errori.length + ' errori');
}
const { onRequestPost } = await import(pathToFileURL(path.join(ROOT, 'functions/api/gas.js')).href);

// --- finto Apps Script con redirect 302
const echo = new Map();
http.createServer((req, res) => {
  if (req.method === 'POST') {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const out = gas.ctx.doPost({ postData: { contents: b } }).getContent();
      const id = Math.random().toString(36).slice(2);
      echo.set(id, out);
      res.writeHead(302, { location: `http://localhost:${GAS_PORT}/echo?id=${id}` }).end();
    });
  } else {
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    res.writeHead(200, { 'content-type': 'application/json' }).end(echo.get(id) || '{}');
    echo.delete(id);
  }
}).listen(GAS_PORT);

// intestazioni di sicurezza di Cloudflare Pages (public/_headers, blocco "/*"): CSP compresa, come in produzione
const HEADERS = Object.fromEntries(fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8').split('\n')
  .filter((l) => /^\s+[A-Za-z-]+:/.test(l)).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === '/api/gas') {
    if (req.method !== 'POST') return res.writeHead(405).end();
    let b = '';
    for await (const c of req) b += c;
    const r = await onRequestPost({
      request: new Request(url, { method: 'POST', headers: req.headers, body: b }),
      env: { GAS_URL: `http://localhost:${GAS_PORT}/exec`, PROXY_SECRET: SECRET },
    });
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(await r.text());
    return;
  }
  if (url.pathname === '/__dev/otp') {
    return res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ otp: gas.lastOtp(url.searchParams.get('email')) }));
  }
  const file = path.join(ROOT, 'public', url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (!file.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    return res.writeHead(404).end('not found');
  }
  res.writeHead(200, { ...HEADERS, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' })
    .end(fs.readFileSync(file));
}).listen(PORT, () => console.log(`dev server http://localhost:${PORT} (GAS simulato su ${GAS_PORT})`));
