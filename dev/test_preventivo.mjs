/**
 * Test dei passi Note, Dati Studio, Verifica ed esporta nel simulatore: note ripulite, controlli lato server
 * (la bozza del browser non è fidata), totali ricalcolati, numerazione, entità miste (decisione F), idempotenza,
 * archivio Drive, registro, permessi su documento/PDF.
 * Uso: node dev/test_preventivo.mjs   (python3 + openpyxl per il catalogo)
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { createGas, seedSheets, seedClienti } from './gas-mock.mjs';
import { docCssHash } from './doc_css_hash.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = 'test-secret';
let fails = 0;
const t = (name, cond, extra = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };
const fx = JSON.parse(execFileSync('python3', ['-I', path.join(ROOT, 'dev/catalogo_fixture.py'), ROOT], { maxBuffer: 64 << 20 }).toString());

function setup(opts = {}) {
  const sh = seedSheets();
  sh.Utenti.push(['altro@test.invalid', 'Altro', 'Utente', 'TAX', 'Senior', 'utente', 'Sì']);
  const g = createGas({ root: ROOT, sheets: sh, catalogo: fx.sheets, pdfFails: !!opts.pdfFails,
    props: { PROXY_SECRET: S, ALLOWED_DOMAINS: 'test.invalid', DB_CATALOGO_ID: 'db', CATALOGO_FOLDER_ID: 'cat', PREVENTIVI_FOLDER_ID: 'prev' } });
  seedClienti(g);
  g.ctx.pubblicaCatalogo_(g.ctx.verificaCatalogo_());
  g.ctx.writeTable_('Entita', JSON.parse(JSON.stringify(g.ctx.ENTITA_PROPOSTA)));
  return g;
}
let g = setup();
const call = (action, payload, token) => g.doPost({ action, payload, token, proxySecret: S });
const login = (email = 'mario.rossi@test.invalid') => {
  call('auth.requestOtp', { email });
  return call('auth.verifyOtp', { email, code: g.lastOtp(email) }).data.token;
};
let tok = login();
const L = g.ctx;

// ---------------------------------------------------------------- note
let n = L.sanitizeNote_('<p>Ciao <strong>mondo</strong> <script>alert(1)</script><a href="x" onclick="y">link</a><img src=x onerror=alert(1)></p><ul><li>uno<li>due</ul><div>riga</div>');
t('note: tag ammessi, script e attributi tolti', n.html === '<p>Ciao <b>mondo</b> link</p><ul><li>uno<li>due</li></li></ul><p>riga</p>', n.html);
t('note: lunghezza = testo visibile', n.lunghezza === 'Ciao mondo linkunoduerigha'.length - 1 && n.testo === 'Ciao mondo linkunoduerig' + 'a');
t('note: entità e < nel testo', L.sanitizeNote_('a &lt; b &amp; c < d').html === 'a &lt; b &amp; c &lt; d');
t('note: commenti e style tolti', L.sanitizeNote_('<!-- x --><style>p{}</style><b>ok</b>').html === '<b>ok</b>');
t('note: solo spazi → vuote', L.sanitizeNote_('<p> &nbsp; </p><br>').html === '');
t('note: tag non chiusi bilanciati', L.sanitizeNote_('<b><i>x').html === '<b><i>x</i></b>');

// ---------------------------------------------------------------- dati studio
let r = call('studio.dati', {}, tok);
t('studio.dati: entità e capofila (head del dipartimento CL)', r.ok && r.data.entita.length === 2 && r.data.capofila.dip === 'CL' &&
  /Orciari/.test(r.data.capofila.head));
t('studio.dati: BPCF con campi mancanti segnalati', r.data.entita.find((e) => e.ENTITA === 'BPCF Srl').mancanti.join() === 'SEDE_LEGALE,PIVA');

// ---------------------------------------------------------------- verifica: errori
r = call('preventivo.verifica', { draft: {} }, tok);
t('bozza vuota → errori su pillar, cliente', r.ok && ['pillar', 'cliente'].every((p) => r.data.errori.some((e) => e.passo === p)) && !r.data.documenti.length);
const sv = call('catalogo.servizi', { pillar: 'Legal & Corporate' }, tok).data.servizi;
const red = sv.find((s) => s.id === 'ICL-RED');
const opz = red.attivita.find((a) => a.quando !== 'Sempre');
const tm = sv.find((s) => s.id !== 'ICL-RED');
const draft = () => ({
  pillar: { nome: 'Legal & Corporate', versione: 'x' }, cliente: { id: 'CLI-000001' }, referente: 'REF-000002',
  ambiti: ['Contrattualistica commerciale'],
  servizi: {
    'ICL-RED': { modalita: 'Corpo', importo: '1500', opz: { [opz.id]: '2' } },
    [tm.id]: { modalita: 'T&M', tariffa: '200', oreMin: '10', oreMax: '12,5' }
  },
  note: '<p>Condizioni <b>speciali</b></p><script>x</script>'
});
r = call('preventivo.verifica', { draft: draft() }, tok);
t('verifica ok: nessun errore', r.ok && r.data.errori.length === 0, JSON.stringify(r.data && r.data.errori));
t('totali ricalcolati dal server (1500 + 2000–2500)', r.data.totali.min === 3500 && r.data.totali.max === 4000 && r.data.totali.corpo === 1500);
t('un documento SLB con anteprima BOZZA', r.data.documenti.length === 1 && r.data.documenti[0].entita === 'SLB' &&
  /BOZZA/.test(r.data.documenti[0].html) && !/PRV-/.test(r.data.documenti[0].html));
const html = r.data.documenti[0].html;
t('documento: cliente, referente, servizi, importi, note pulite', html.includes('Alfa Meccanica Srl') && html.includes('Bruno Verdi') &&
  html.includes(red.nome) && html.includes('1.500,00 €') && html.includes('2.000,00 € – 2.500,00 €') && html.includes('3.500,00 € – 4.000,00 €') &&
  html.includes('<b>speciali</b>') && !html.includes('<script>'));
t('documento: opzionale con quantità', html.includes(opz.testo) && /\(2( |\))/.test(html));
t('documento: carta intestata SLB e logo', html.includes('Studio Legale Associato Bacciardi') && html.includes('P.IVA 01207830413') && html.includes('data:image/png;base64,'));
t('documento: firma del capofila (head CL) e referente ICL', html.includes('Pier Federico Orciari') && /Referenti per i servizi:.*Tommaso Mancini/.test(html));
t('documento: nessun testo interno del catalogo (FONTE, codici servizio)', !/compilate\//.test(html) && !/\((ICL|CL|TAX|TP|GM|RE|CF)-[A-Z0-9]{2,4}\)/.test(html));
t('documento: testi predefiniti anche senza righe in Parametri', html.includes('Facendo seguito') && html.includes('IVA esclusa'));
t('senzaCodici_: codici tolti, testo intatto', L.senzaCodici_('Negoziazione (ICL-NEG); round (CL-ABC, TP-PRE-V01) extra') === 'Negoziazione; round extra');

const bad = (mut, passo, re, label) => {
  const d = draft(); mut(d);
  const x = call('preventivo.verifica', { draft: d }, tok);
  t(label, x.ok && x.data.errori.some((e) => e.passo === passo && re.test(e.msg)), JSON.stringify(x.data && x.data.errori));
};
bad((d) => { d.servizi['ICL-RED'].importo = '-5'; }, 'servizi', /non valido/, 'importo negativo rifiutato');
bad((d) => { d.servizi['ICL-RED'].importo = ''; }, 'servizi', /mancante/, 'importo mancante rifiutato');
bad((d) => { d.servizi[tm.id].oreMax = '5'; }, 'servizi', /inferiori/, 'ore max < min rifiutate');
bad((d) => { d.servizi[tm.id].modalita = 'Gratis'; }, 'servizi', /modalità/, 'modalità inventata rifiutata');
bad((d) => { d.servizi['TP-XXX'] = { modalita: 'Corpo', importo: '1' }; }, 'servizi', /non è più disponibile/, 'servizio di un altro pillar rifiutato');
bad((d) => { d.servizi['ICL-RED'].opz = { [red.attivita.find((a) => a.quando === 'Sempre').id]: '1' }; }, 'servizi', /opzionale non valida/, 'attività "Sempre" spacciata per opzionale rifiutata');
bad((d) => { d.referente = 'REF-000003'; }, 'cliente', /referente/, 'referente di un altro cliente rifiutato');
bad((d) => { d.cliente.id = 'CLI-999999'; }, 'cliente', /non è più in anagrafica/, 'cliente inesistente rifiutato');
bad((d) => { d.note = '<p>' + 'x'.repeat(1001) + '</p>'; }, 'note', /1000/, 'note oltre 1000 caratteri rifiutate');
bad((d) => { d.pillar.nome = 'Da definire'; }, 'pillar', /non è più disponibile/, 'pillar non attivo rifiutato');
{
  const rows = L.readTable_('Entita'); rows[0].PIVA = ''; L.writeTable_('Entita', rows);
  bad(() => {}, 'studio', /SLB.*PIVA/, 'entità senza P.IVA → conferma bloccata');
  rows[0].PIVA = '01207830413'; L.writeTable_('Entita', rows);
}

// ---------------------------------------------------------------- conferma
const sid = 'abcdef12-3456-7890-abcd-ef1234567890';
t('submissionId malformato → BAD_REQUEST', call('preventivo.conferma', { draft: draft(), submissionId: 'x' }, tok).error === 'BAD_REQUEST');
r = call('preventivo.conferma', { draft: draft(), submissionId: sid }, tok);
t('conferma: numero PRV-AAAA-0001', r.ok && r.data.confermato && r.data.documenti.length === 1 && /^PRV-\d{4}-0001$/.test(r.data.documenti[0].numero), JSON.stringify(r).slice(0, 300));
const num1 = r.data.documenti[0].numero;
t('conferma: HTML definitivo senza BOZZA e con numero', !/BOZZA/.test(r.data.documenti[0].html) && r.data.documenti[0].html.includes(num1));
const files = [...g.driveFiles.values()].filter((f) => f.folder && f.folder.startsWith('Preventivi/'));
t('Drive: JSON, HTML e PDF in Preventivi/AAAA', ['.json', '.html', '.pdf'].every((e) => files.some((f) => f.name === num1 + e)) &&
  files.every((f) => f.folder === 'Preventivi/' + num1.slice(4, 8)));
const reg = L.readTable_('RegistroPreventivi');
t('registro: una riga completa', reg.length === 1 && reg[0].NUMERO === num1 && reg[0].UTENTE === 'mario.rossi@test.invalid' &&
  reg[0].ID_CLIENTE === 'CLI-000001' && reg[0].TOTALE === '3500.00-4000.00' && reg[0].SUBMISSION_ID === sid && /drive\.google/.test(reg[0].LINK_PDF) &&
  reg[0].NOTE_HTML === '<p>Condizioni <b>speciali</b></p>');
t('contatore aggiornato', L.counter_('PRV-' + num1.slice(4, 8)) === 2);
r = call('preventivo.conferma', { draft: draft(), submissionId: sid }, tok);
t('stesso submissionId → stesso numero, nessuna riga nuova', r.ok && r.data.ripetuta && r.data.documenti[0].numero === num1 && L.readTable_('RegistroPreventivi').length === 1);
t('conferma nel Log', L.readTable_('Log').some((o) => o.AZIONE === 'preventivo.conferma' && o.DETTAGLIO.includes(num1)));

// riapertura e PDF
r = call('preventivo.documento', { numero: num1 }, tok);
t('preventivo.documento: HTML archiviato', r.ok && r.data.html.includes(num1));
r = call('preventivo.pdf', { numero: num1 }, tok);
t('preventivo.pdf: base64 del PDF archiviato', r.ok && Buffer.from(r.data.base64, 'base64').toString().startsWith('%PDF') && r.data.nome === num1 + '.pdf');
const tok2 = login('altro@test.invalid');
t('altro utente (non admin) → FORBIDDEN', call('preventivo.pdf', { numero: num1 }, tok2).error === 'FORBIDDEN');
t('numero inesistente → NOT_FOUND', call('preventivo.documento', { numero: 'PRV-2026-9999' }, tok).error === 'NOT_FOUND');
t('numero malformato → NOT_FOUND', call('preventivo.documento', { numero: '../x' }, tok).error === 'NOT_FOUND');

// ---------------------------------------------------------------- entità miste (pillar trasversale): due documenti collegati
{
  const sheets = JSON.parse(JSON.stringify(fx.sheets));
  const hp = sheets.PILLAR[0], pr = new Array(hp.length).fill('');
  pr[hp.indexOf('PILLAR')] = 'Internazionalizzazione'; pr[hp.indexOf('TIPO')] = 'Trasversale'; pr[hp.indexOf('ORDINE')] = 40; pr[hp.indexOf('ATTIVO')] = 'Sì';
  sheets.PILLAR.push(pr);
  const hs = sheets.SERVIZI[0];
  const iCF = sheets.SERVIZI.findIndex((row) => row[hs.indexOf('ENTITA')] === 'BPCF Srl' && row[hs.indexOf('STATO')] === 'Da validare');
  sheets.SERVIZI[1][hs.indexOf('PILLAR_AGGIUNTIVI')] = 'Internazionalizzazione';
  sheets.SERVIZI[iCF][hs.indexOf('PILLAR_AGGIUNTIVI')] = 'Internazionalizzazione';
  const idCF = sheets.SERVIZI[iCF][0], idSLB = sheets.SERVIZI[1][0];
  g = createGas({ root: ROOT, sheets: seedSheets(), catalogo: sheets,
    props: { PROXY_SECRET: S, ALLOWED_DOMAINS: 'test.invalid', DB_CATALOGO_ID: 'db', CATALOGO_FOLDER_ID: 'cat', PREVENTIVI_FOLDER_ID: 'prev' } });
  seedClienti(g);
  g.ctx.pubblicaCatalogo_(g.ctx.verificaCatalogo_());
  g.ctx.writeTable_('Entita', JSON.parse(JSON.stringify(g.ctx.ENTITA_PROPOSTA)));
  tok = login();
  const dm = { pillar: { nome: 'Internazionalizzazione' }, cliente: { id: 'CLI-000003' },
    servizi: { [idSLB]: { modalita: 'Corpo', importo: '1000' }, [idCF]: { modalita: 'Corpo', importo: '2000' } } };
  r = call('preventivo.verifica', { draft: dm }, tok);
  t('entità miste: BPCF senza dati → errore sul passo Dati Studio', r.ok && r.data.errori.some((e) => e.passo === 'studio' && /BPCF/.test(e.msg)));
  const rows = g.ctx.readTable_('Entita'); rows[1].SEDE_LEGALE = 'Via Test 1, Pesaro'; rows[1].PIVA = '12345678903'; g.ctx.writeTable_('Entita', rows);
  r = call('preventivo.conferma', { draft: dm, submissionId: 'mixed-0000-0000-0000-000000000001' }, tok);
  const nn = r.ok && r.data.documenti ? r.data.documenti.map((d) => d.numero) : [];
  t('entità miste: due numeri collegati -SLB e -BPCF', nn.length === 2 && /-0001-SLB$/.test(nn[0]) && /-0001-BPCF$/.test(nn[1]), JSON.stringify(r).slice(0, 300));
  t('ciascun documento con la sua carta intestata e il collegato', r.data.documenti[0].html.includes('Studio Legale Associato Bacciardi') &&
    r.data.documenti[1].html.includes('BPCF S.r.l.') && r.data.documenti[1].html.includes('Collegato a ' + nn[0]));
  const rg = g.ctx.readTable_('RegistroPreventivi');
  t('registro: due righe con COLLEGATO_A incrociato', rg.length === 2 && rg[0].COLLEGATO_A === nn[1] && rg[1].COLLEGATO_A === nn[0] && rg[1].TOTALE === '2000.00');
}

// ---------------------------------------------------------------- PDF d'archivio non riuscito: il preventivo si conferma lo stesso
g = setup({ pdfFails: true });
tok = login();
r = call('preventivo.conferma', { draft: draft(), submissionId: 'nopdf000-0000-0000-0000-000000000001' }, tok);
t('conversione PDF fallita: confermato, LINK_PDF vuoto, avviso nel Log', r.ok && r.data.confermato && r.data.documenti[0].pdf === false &&
  g.ctx.readTable_('Log').some((o) => o.AZIONE === 'preventivo.pdf' && o.LIVELLO === 'WARN'));

t('CSP: hash dello stile del documento allineato in public/_headers', fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8').includes(docCssHash()),
  'rigenerare con node dev/doc_css_hash.mjs');

console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST PREVENTIVO PASSATI');
process.exit(fails ? 1 : 0);
