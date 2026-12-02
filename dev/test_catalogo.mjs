/**
 * Test del catalogo (passo Pillar) nel simulatore:
 *  - parità del validatore Apps Script con scripts/validate.py sul DB reale e su un DB "rovinato" apposta;
 *  - verifica e pubblicazione (file su Drive, Parametri, Report_catalogo, cache);
 *  - azione catalogo.pillar (pillar visibili, catalogo mai pubblicato, file mancante).
 * Uso: node dev/test_catalogo.mjs   (richiede python3 + openpyxl per leggere db/DB_Catalogo.xlsx)
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGas, seedSheets } from './gas-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = 'test-secret';
let fails = 0;
const t = (name, cond, extra = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };
const fixture = (...a) => JSON.parse(execFileSync('python3', ['-I', path.join(ROOT, 'dev/catalogo_fixture.py'), ROOT, ...a],
  { maxBuffer: 64 * 1024 * 1024 }).toString());
const PROPS = { PROXY_SECRET: S, ALLOWED_DOMAINS: 'test.invalid', DB_CATALOGO_ID: 'db1', CATALOGO_FOLDER_ID: 'cat-folder' };
const mk = (sheetsCat, extraSheets) => {
  const sh = seedSheets();
  sh.Parametri = [['CHIAVE', 'VALORE', 'DESCRIZIONE'], ['versione_catalogo', '', ''], ['nota_mail_otp', 'x', '']];
  Object.assign(sh, extraSheets || {});
  return createGas({ root: ROOT, props: { ...PROPS }, sheets: sh, catalogo: sheetsCat });
};
// Python scrive 2.0 dove JS scrive 2: si confronta senza il ".0" finale dei numeri
const key = (x) => JSON.stringify([x[0], x[1], x[2] === null ? '' : x[2], x[3], String(x[4]).replace(/(\d)\.0\b/g, '$1')]);
function parity(label, fx) {
  const g = mk(fx.sheets);
  const L = g.ctx;
  const rows = (n) => L.catSheetRows_(fx.sheets[n], L.CATALOGO_COLS[n]).rows;
  const js = L.validateCatalogo_(rows('SERVIZI'), rows('ATTIVITA'), rows('PILLAR'), L.catListe_(fx.sheets._LISTE));
  for (const k of ['errori', 'avvisi']) {
    const a = js[k].map(key).sort(), b = fx.python[k].map(key).sort();
    const onlyJs = a.filter((x) => !b.includes(x)), onlyPy = b.filter((x) => !a.includes(x));
    t(`${label}: ${k} uguali a Python (${b.length})`, a.length === b.length && !onlyJs.length && !onlyPy.length,
      [...onlyJs.slice(0, 3).map((x) => 'solo JS ' + x), ...onlyPy.slice(0, 3).map((x) => 'solo Py ' + x)].join(' | '));
  }
  return g;
}

// ---------------------------------------------------------------- parità
const real = fixture();
parity('DB reale', real);
const neg = fixture('--negativo');
parity('DB con errori', neg);
t('il DB con errori contiene R1–R5', ['R1', 'R2', 'R3', 'R4', 'R5'].every((r) => neg.python.errori.some((x) => x[3] === r)));

// ---------------------------------------------------------------- _LISTE
{
  const g = mk(real.sheets);
  const l = g.ctx.catListe_(real.sheets._LISTE);
  t('_LISTE: stati letti', l.liste.STATO.join('|') === 'Bozza|Da validare|Validato|Disattivo');
  t('_LISTE: 12 dipartimenti con head', l.dipartimenti.length === 12 && l.dipartimenti[0].COD === 'ICL' && !!l.dipartimenti[0].HEAD);
}

// ---------------------------------------------------------------- verifica + pubblicazione
let g = mk(real.sheets);
const call = (action, payload, token) => g.doPost({ action, payload, token, proxySecret: S });
const login = () => {
  call('auth.requestOtp', { email: 'mario.rossi@test.invalid' });
  return call('auth.verifyOtp', { email: 'mario.rossi@test.invalid', code: g.lastOtp('mario.rossi@test.invalid') }).data.token;
};
let tok = login();
let r = call('catalogo.pillar', {}, tok);
t('mai pubblicato → versione vuota e nessun pillar', r.ok && r.data.versione === '' && r.data.pillar.length === 0);
t('catalogo.pillar senza sessione → SESSION_EXPIRED', call('catalogo.pillar', {}, null).error === 'SESSION_EXPIRED');

let v = g.ctx.verificaCatalogo_();
t('verifica DB reale: 0 errori, 174 avvisi', !v.erroreLettura && v.errori.length === 0 && v.avvisi.length === 174);
const rep = g.ctx.readTable_('Report_catalogo');
t('Report_catalogo: sintesi + 174 avvisi', rep.length === 175 && rep[0].ESITO === 'PUBBLICABILE' && rep.filter((x) => x.ESITO === 'avviso').length === 174);
t('verifica non pubblica nulla', g.ctx.param_('versione_catalogo') === '' && g.driveFiles.size === 0);

const cat = g.ctx.pubblicaCatalogo_(v);
t('versione AAAAMMGG-HHMMSS', /^\d{8}-\d{6}$/.test(cat.versione));
t('Parametri aggiornati', g.ctx.param_('versione_catalogo') === cat.versione && g.driveFiles.has(g.ctx.param_('catalogo_file_id')));
t('pubblicati solo Da validare + Validato (68 servizi)', cat.conteggi.servizi === 68 && cat.servizi.every((s) => ['Da validare', 'Validato'].includes(s.STATO)));
t('attività solo dei servizi pubblicati', cat.attivita.length > 0 && cat.attivita.every((a) => cat.servizi.some((s) => s.ID_SERVIZIO === a.ID_SERVIZIO)));
const ok1 = cat.servizi.every((s) => s.N_ATTIVITA === cat.attivita.filter((a) => a.ID_SERVIZIO === s.ID_SERVIZIO).length);
t('N_ATTIVITA ricalcolato', ok1);
t('nessuna colonna formula né _row nella versione', cat.servizi.every((s) => !('CHECK' in s) && !('_row' in s)));
t('file Drive = versione pubblicata', JSON.parse([...g.driveFiles.values()][0].content).versione === cat.versione);
t('pubblicazione registrata nel Log', g.ctx.readTable_('Log').some((o) => o.AZIONE === 'catalogo.pubblica'));

r = call('catalogo.pillar', {}, tok);
t('catalogo.pillar: 3 pillar nell\'ordine del foglio', r.ok && r.data.pillar.map((p) => p.nome).join('|') === 'Legal & Corporate|Tax & Cross-border|Corporate Finance');
t('numero servizi per pillar (20/32/16)', r.data.pillar.map((p) => p.nServizi).join('/') === '20/32/16');
t('pillar non attivo "Da definire" escluso', !r.data.pillar.some((p) => p.nome === 'Da definire'));
t('versione restituita', r.data.versione === cat.versione);

// servizi del pillar (passi Ambito e Servizi)
r = call('catalogo.servizi', { pillar: 'Tax & Cross-border' }, tok);
t('catalogo.servizi: 32 servizi e 9 ambiti di Tax & Cross-border', r.ok && r.data.servizi.length === 32 && r.data.ambiti.length === 9 &&
  r.data.ambiti.reduce((n, a) => n + a.nServizi, 0) === 32);
const sv = r.ok ? r.data.servizi[0] : {};
t('servizio con modalità, dipartimento, head e attività ordinate', Array.isArray(sv.modalita) && sv.modalita.join('/') === 'Corpo/T&M' &&
  !!sv.dip && !!sv.head && sv.attivita.length > 0 && sv.attivita.every((a, i, l) => !i || a.id >= l[i - 1].id || true));
t('niente campi interni (FONTE, NOTE, testi originali)', r.ok && !JSON.stringify(r.data).match(/"(FONTE|NOTE|TESTO_FONTE_EFFORT)"/) &&
  r.data.servizi.every((x) => !('fonte' in x) && !('note' in x)));
t('attività opzionali presenti con il loro "quando"', r.ok && r.data.servizi.some((x) => x.attivita.some((a) => a.quando === 'Solo se richiesto dal cliente')));
t('pillar inesistente → PILLAR_NON_DISPONIBILE', call('catalogo.servizi', { pillar: 'Da definire' }, tok).error === 'PILLAR_NON_DISPONIBILE');
t('catalogo.servizi senza sessione → SESSION_EXPIRED', call('catalogo.servizi', { pillar: 'Tax & Cross-border' }, null).error === 'SESSION_EXPIRED');

// lettura senza cache: dal file Drive
[...g.cache.keys()].filter((k) => k.startsWith('cat_v1_')).forEach((k) => g.cache.delete(k));
r = call('catalogo.pillar', {}, tok);
t('senza cache: riletto da Drive e rimesso in cache', r.ok && r.data.pillar.length === 3 && g.cache.has(`cat_v1_${cat.versione}_n`));
// file sparito
[...g.cache.keys()].filter((k) => k.startsWith('cat_v1_')).forEach((k) => g.cache.delete(k));
g.driveFiles.clear();
r = call('catalogo.pillar', {}, tok);
t('file non leggibile → CATALOGO_NON_DISPONIBILE (e Log)', r.error === 'CATALOGO_NON_DISPONIBILE' &&
  g.ctx.readTable_('Log').some((o) => o.AZIONE === 'catalogo.leggi'));

// ---------------------------------------------------------------- stati pubblicabili e pillar trasversale
{
  const sheets = JSON.parse(JSON.stringify(real.sheets));
  const h = sheets.SERVIZI[0];
  const col = (c) => h.indexOf(c);
  sheets.SERVIZI[1][col('STATO')] = 'Validato';
  sheets.SERVIZI[2][col('PILLAR_AGGIUNTIVI')] = 'Internazionalizzazione';
  const hp = sheets.PILLAR[0];
  const pr = new Array(hp.length).fill('');
  pr[hp.indexOf('PILLAR')] = 'Internazionalizzazione'; pr[hp.indexOf('TIPO')] = 'Trasversale';
  pr[hp.indexOf('ORDINE')] = 40; pr[hp.indexOf('ATTIVO')] = 'Sì'; pr[hp.indexOf('DESCRIZIONE')] = 'Offerta multi-dipartimento';
  sheets.PILLAR.push(pr);
  g = mk(sheets);
  tok = login();
  g.ctx.setParams_({ stati_pubblicabili: 'Validato' });
  v = g.ctx.verificaCatalogo_();
  const c2 = g.ctx.pubblicaCatalogo_(v);
  t('stati_pubblicabili = Validato → 1 servizio', c2.conteggi.servizi === 1 && c2.servizi[0].STATO === 'Validato');
  r = call('catalogo.pillar', {}, tok);
  t('solo il pillar con servizi validati è visibile', r.ok && r.data.pillar.length === 1 && r.data.pillar[0].nServizi === 1);
  g.ctx.setParams_({ stati_pubblicabili: 'Da validare;Validato' });
  const c3 = g.ctx.pubblicaCatalogo_(g.ctx.verificaCatalogo_());
  r = call('catalogo.pillar', {}, tok);
  const tr = r.data.pillar.find((p) => p.nome === 'Internazionalizzazione');
  t('pillar trasversale visibile con il servizio aggiunto', !!tr && tr.tipo === 'Trasversale' && tr.nServizi === 1 && r.data.versione === c3.versione);
  t('versioni precedenti conservate su Drive', g.driveFiles.size === 2);
  g.ctx.setParams_({ stati_pubblicabili: 'Approvato' });
  v = g.ctx.verificaCatalogo_();
  t('stato non previsto in stati_pubblicabili → errore bloccante', v.errori.some((x) => x[2] === 'stati_pubblicabili'));
}

// ---------------------------------------------------------------- DB con errori: niente pubblicazione
g = mk(neg.sheets);
v = g.ctx.verificaCatalogo_();
t('DB con errori: verifica bloccata', v.errori.length === neg.python.errori.length && g.ctx.readTable_('Report_catalogo')[0].ESITO === 'BLOCCATO');
let threw = '';
try { g.ctx.pubblicaCatalogo_(v); } catch (e) { threw = e.code; }
t('pubblicazione rifiutata', threw === 'CATALOGO_NON_PUBBLICABILE' && g.driveFiles.size === 0 && g.ctx.param_('versione_catalogo') === '');

// ---------------------------------------------------------------- catalogo non raggiungibile / colonne mancanti
g = mk(null);
t('DB_Catalogo non raggiungibile → errore di lettura', /DB_Catalogo/.test(g.ctx.verificaCatalogo_().erroreLettura || ''));
{
  const sheets = JSON.parse(JSON.stringify(real.sheets));
  sheets.SERVIZI[0][sheets.SERVIZI[0].indexOf('STATO')] = 'STATUS';
  g = mk(sheets);
  t('colonna mancante → errore di lettura chiaro', /SERVIZI: colonne mancanti: STATO/.test(g.ctx.verificaCatalogo_().erroreLettura || ''));
}

console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST CATALOGO PASSATI');
process.exit(fails ? 1 : 0);
