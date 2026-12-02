/**
 * Collaudo end-to-end della tabella "Preventivi" e del "Cestino" (public/lista.js): dati creati via API nel
 * simulatore, filtri, ordinamento, export CSV, azioni di riga (apri, duplica, stato, elimina, ripristina), mobile.
 * Prerequisito: node dev/server.mjs 8787 in esecuzione. Uso: node dev/test_e2e_lista.cjs [cartella_screenshot]
 */
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8787';
const OUT = process.argv[2] || '.';
let fails = 0;
const t = (n, c, extra) => { console.log(`${c ? '✔' : '✖'} ${n}${extra ? '  ' + extra : ''}`); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // login
  await page.goto(BASE);
  await page.fill('#email', 'mario.rossi@test.invalid');
  await page.click('button[type=submit]');
  await page.waitForSelector('#otp');
  const { otp } = await (await page.request.get(`${BASE}/__dev/otp?email=mario.rossi@test.invalid`)).json();
  await page.fill('#otp', otp);
  await page.click('button[type=submit]');
  await page.waitForSelector('#menuBox:not([hidden])');
  const token = await page.evaluate(() => sessionStorage.getItem('prv_token'));
  const api = async (action, payload) => (await page.request.post(`${BASE}/api/gas`, { data: { action, payload, token } })).json();

  // dati di prova
  // flusso reale del portale: la bozza nasce alla scelta del pillar, poi i salvataggi aggiornano contenuto e registro
  const mk = async (oggetto, cliente, importo, ambito) => {
    const r = await api('preventivo.crea', { contenuto: { pillar: { nome: 'Legal & Corporate' } } });
    if (!r.ok) throw new Error('crea: ' + JSON.stringify(r));
    const s = await api('preventivo.salva', { id: r.data.id, versione: r.data.versione, contenuto: { pillar: { nome: 'Legal & Corporate' },
      ambiti: [ambito || 'Contrattualistica commerciale'], cliente: { id: cliente }, oggetto,
      servizi: { 'ICL-RED': { modalita: 'Corpo', importo: String(importo) } } } });
    if (!s.ok) throw new Error('salva: ' + JSON.stringify(s));
    return { id: r.data.id, versione: s.data.versione };
  };
  const emetti = async (p) => { const r = await api('preventivo.emetti', { id: p.id, versione: p.versione }); if (!r.ok || !r.data.emesso) throw new Error('emetti: ' + JSON.stringify(r).slice(0, 300)); await api('preventivo.rilascia', { id: p.id }); return r.data; };
  const a = await mk('Contratto quadro distribuzione', 'CLI-000001', 1500);
  const b = await mk('Revisione condizioni generali', 'CLI-000003', 900);
  const c = await mk('Contratto agenzia Germania', 'CLI-000001', 3000);
  const d = await mk('=HYPERLINK("http://x")', 'CLI-000003', 100);
  const ea = await emetti(a); const eb = await emetti(b); const ec = await emetti(c);
  await api('preventivo.rilascia', { id: d.id });
  let r = await api('preventivo.stato', { id: a.id, stato: 'Approvato' });
  t('dati: uno approvato', r.ok && r.data.stato === 'Approvato');
  r = await api('preventivo.stato', { id: b.id, stato: 'Rifiutato' });
  t('dati: uno rifiutato', r.ok && r.data.stato === 'Rifiutato');
  t('dati: numeri progressivi', /^\d+\/\d{4}$/.test(ea.numero) && ea.numero !== eb.numero && eb.numero !== ec.numero);

  // ---- tabella
  await page.click('#navLista');
  await page.waitForSelector('#tabPreventivi tbody tr');
  t('menu "Preventivi" evidenziato', (await page.getAttribute('#navLista', 'class') || '').includes('on'));
  t('tabella: 4 righe', (await page.locator('#tabPreventivi tbody tr').count()) === 4);
  t('conteggio', /4 preventivi/.test(await page.textContent('#listaConteggio')));
  t('vede: tutti (admin)', /tutti/.test(await page.textContent('#listaVede')));
  t('ordinamento predefinito: emissione desc, bozza in fondo', (await page.getAttribute('#tabPreventivi tbody tr:last-child', 'data-id')) === d.id);
  const rigaA = page.locator(`#tabPreventivi tr[data-id="${a.id}"]`);
  t('riga: numero, cliente, stato, totale con migliaia', (await rigaA.textContent()).includes(ea.numero) && (await rigaA.textContent()).includes('Alfa Meccanica Srl') &&
    (await rigaA.locator('.badge').textContent()) === 'Approvato' && /1\.\d{3},\d{2}\s€/.test(await rigaA.locator('td.num').textContent()));
  t('bozza: numero "—" e ID', (await page.locator(`tr[data-id="${d.id}"] .c-num`).textContent()).includes('—') &&
    (await page.locator(`tr[data-id="${d.id}"] .c-num`).textContent()).includes(d.id));
  t('azioni: Approvato/Rifiutato solo su "Da approvare"', (await page.locator(`tr[data-id="${c.id}"] [data-az="Approvato"]`).count()) === 1 &&
    (await page.locator(`tr[data-id="${a.id}"] [data-az="Approvato"]`).count()) === 0);
  await page.screenshot({ path: `${OUT}/L1_tabella.png` });

  // filtri
  await page.selectOption('#f-stato', 'Da approvare');
  t('filtro stato', (await page.locator('#tabPreventivi tbody tr').count()) === 1 && /1 preventivo \(su 4\)/.test(await page.textContent('#listaConteggio')));
  await page.selectOption('#f-stato', '');
  await page.selectOption('#f-cliente', 'Beta Società Agricola');
  t('filtro cliente', (await page.locator('#tabPreventivi tbody tr').count()) === 2);
  await page.click('#btnAzzera');
  await page.fill('#f-q', 'germania');
  t('ricerca libera (oggetto)', (await page.locator('#tabPreventivi tbody tr').count()) === 1 &&
    (await page.getAttribute('#tabPreventivi tbody tr', 'data-id')) === c.id);
  await page.fill('#f-q', ec.numero);
  t('ricerca per numero', (await page.locator('#tabPreventivi tbody tr').count()) === 1);
  await page.fill('#f-q', '');
  const oggi = new Date().toISOString().slice(0, 10);
  await page.fill('#f-dal', oggi);
  await page.dispatchEvent('#f-dal', 'change');
  t('filtro emissione dal oggi: solo emessi (3)', (await page.locator('#tabPreventivi tbody tr').count()) === 3);
  await page.fill('#f-al', '2000-01-01');
  await page.dispatchEvent('#f-al', 'change');
  t('intervallo vuoto: messaggio', await page.isVisible('#listaVuota'));
  await page.click('#btnAzzera');
  t('azzera filtri', (await page.locator('#tabPreventivi tbody tr').count()) === 4 && (await page.inputValue('#f-dal')) === '');
  await page.selectOption('#f-pillar', 'Legal & Corporate');
  await page.selectOption('#f-ambito', 'Contrattualistica commerciale');
  t('filtri pillar e ambito', (await page.locator('#tabPreventivi tbody tr').count()) === 4);
  await page.click('#btnAzzera');

  // ordinamento per totale
  await page.click('.th-sort[data-col="totale"]');
  let ids = await page.$$eval('#tabPreventivi tbody tr', (rs) => rs.map((x) => x.getAttribute('data-id')));
  t('ordina per totale (desc)', ids[0] === c.id && ids[3] === d.id, ids.join(','));
  t('aria-sort sulla colonna', (await page.getAttribute('th:has(.th-sort[data-col="totale"])', 'aria-sort')) === 'descending');
  await page.click('.th-sort[data-col="totale"]');
  ids = await page.$$eval('#tabPreventivi tbody tr', (rs) => rs.map((x) => x.getAttribute('data-id')));
  t('ordina per totale (asc)', ids[0] === d.id && ids[3] === c.id, ids.join(','));

  // filtri persistenti
  await page.selectOption('#f-stato', 'Approvato');
  await page.reload();
  await page.waitForSelector('#menuBox:not([hidden])');
  await page.click('#navLista');
  await page.waitForSelector('#tabPreventivi tbody tr');
  t('filtri conservati nella sessione', (await page.inputValue('#f-stato')) === 'Approvato' && (await page.locator('#tabPreventivi tbody tr').count()) === 1);
  await page.click('#btnAzzera');

  // CSV
  await page.selectOption('#f-cliente', 'Beta Società Agricola');
  const dlP = page.waitForEvent('download');
  await page.click('#btnCsv');
  const dl = await dlP;
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  const lines = csv.replace(/\r\n$/, '').split('\r\n');
  t('CSV: nome file', /^preventivi_\d{8}\.csv$/.test(dl.suggestedFilename()));
  t('CSV: BOM, ";" e intestazione', csv.charCodeAt(0) === 0xfeff && lines[0].startsWith('﻿"Numero";"Revisione";"Stato"'));
  t('CSV: righe filtrate + intestazione', lines.length === 3, String(lines.length));
  t('CSV: formula neutralizzata', csv.includes('"\'=HYPERLINK(""http://x"")"'));
  t('CSV: importi con virgola', /"900,00?"|"1097,\d+"|"\d+,\d+"/.test(csv));
  await page.click('#btnAzzera');

  // azioni: Approvato / Rifiutato dalla tabella
  page.once('dialog', (x) => x.accept());
  await page.click(`tr[data-id="${c.id}"] [data-az="Approvato"]`);
  await page.waitForSelector(`tr[data-id="${c.id}"][data-stato="Approvato"]`);
  t('azione Approvato', true);
  t('approvato: niente Elimina per non admin (admin la vede)', (await page.locator(`tr[data-id="${c.id}"] [data-az="Elimina"]`).count()) === 1);

  // elimina → cestino → ripristina
  page.once('dialog', (x) => { t('conferma eliminazione con testo', x.message().includes('Sei sicuro di voler eliminare')); x.accept(); });
  await page.click(`tr[data-id="${d.id}"] [data-az="Elimina"]`);
  await page.waitForFunction((id) => !document.querySelector(`tr[data-id="${id}"]`), d.id);
  t('elimina: riga sparita', (await page.locator('#tabPreventivi tbody tr').count()) === 3);
  t('menu Cestino visibile (admin)', await page.isVisible('#navCestino'));
  await page.click('#navCestino');
  await page.waitForSelector(`.lista.cestino tr[data-id="${d.id}"]`);
  t('cestino: riga eliminata con autore eliminazione', (await page.locator(`tr[data-id="${d.id}"]`).textContent()).includes('mario.rossi'));
  await page.screenshot({ path: `${OUT}/L2_cestino.png` });
  await page.click(`tr[data-id="${d.id}"] [data-az="Ripristina"]`);
  await page.waitForSelector('#listaVuota');
  t('ripristina: cestino vuoto', (await page.textContent('#listaVuota')).includes('vuoto'));
  await page.click('#navLista');
  await page.waitForSelector(`tr[data-id="${d.id}"]`);
  t('ripristinato: di nuovo in tabella', true);

  // duplica → apre il nuovo preventivo
  page.once('dialog', (x) => x.accept());
  await page.click(`tr[data-id="${b.id}"] [data-az="Duplica"]`);
  await page.waitForSelector('.lista', { state: 'detached' });
  const lista = (await api('preventivi.lista', {})).data.righe;
  t('duplica: nuova bozza e apertura', lista.length === 5 && lista.some((x) => x.stato === 'Bozza' && x.id !== d.id && x.cliente === 'Beta Società Agricola'));
  // apri da riga
  await page.click('#navLista');
  await page.waitForSelector(`tr[data-id="${a.id}"]`);
  await page.click(`tr[data-id="${a.id}"] td:nth-child(3)`);
  await page.waitForSelector('.lista', { state: 'detached' });
  t('clic sulla riga apre il preventivo', true);

  t('nessun errore JS in console (CSP compresa)', errors.length === 0, errors.join(' | '));

  // ---- mobile
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const m = await mob.newPage();
  const merr = [];
  m.on('pageerror', (e) => merr.push(String(e)));
  await m.goto(BASE);
  await m.fill('#email', 'mario.rossi@test.invalid');
  await m.click('button[type=submit]');
  await m.waitForSelector('#otp');
  const mo = await (await m.request.get(`${BASE}/__dev/otp?email=mario.rossi@test.invalid`)).json();
  await m.fill('#otp', mo.otp);
  await m.click('button[type=submit]');
  await m.waitForSelector('#menuBox:not([hidden])');
  await m.click('#navLista');
  await m.waitForSelector('#tabPreventivi tbody tr');
  t('mobile: nessuno scroll orizzontale della pagina', (await m.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  t('mobile: la tabella scorre nel suo riquadro', await m.evaluate(() => { const s = document.querySelector('.tab-scroll'); return s.scrollWidth > s.clientWidth; }));
  await m.screenshot({ path: `${OUT}/L3_mobile.png`, fullPage: true });
  t('mobile: nessun errore JS', merr.length === 0, merr.join(' | '));

  await browser.close();
  console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST E2E LISTA PASSATI');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
