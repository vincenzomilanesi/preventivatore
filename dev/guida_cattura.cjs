/**
 * Cattura le schermate della guida utente (docs/guida/) dal portale in sviluppo, con le coordinate degli elementi annotati.
 * Prerequisito: DEV_PRACTICE=1 node dev/server.mjs 8787 appena avviato. Uso: node dev/guida_cattura.cjs [output/guida]
 * Poi: python3 -I scripts/guida_build.py . → docs/guida/Guida_Preventivatore.html
 */
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8787', EMAIL = 'mario.rossi@test.invalid', OUT = process.argv[2] || 'output/guida';
fs.mkdirSync(OUT, { recursive: true });
const scenes = {};
const salvato = (p) => p.waitForSelector('#syncStato:text-is("Salvato")', { timeout: 15000 });
async function rects(page, map) {
  const r = {};
  for (const [k, sel] of Object.entries(map)) {
    const loc = page.locator(sel).first();
    if (!(await loc.count())) { console.log('  !! manca', k, sel); continue; }
    const b = await loc.evaluate((e) => { const q = e.getBoundingClientRect(); return { x: q.left + scrollX, y: q.top + scrollY, w: q.width, h: q.height }; });
    r[k] = Object.fromEntries(Object.entries(b).map(([a, v]) => [a, Math.round(v)]));
  }
  return r;
}
async function shot(page, name, map, opts = {}) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.querySelectorAll('.riepilogo,.riep-card,.col-lat,.col-lat>*').forEach((e) => e.style.setProperty('position', 'static', 'important')));
  await page.waitForTimeout(350);
  if (opts.full === false) await page.evaluate(() => scrollTo(0, 0));
  const rr = await rects(page, map);
  const file = `${OUT}/${name}.png`;
  await page.screenshot({ path: file, fullPage: opts.full !== false });
  const dim = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
  scenes[name] = { file, w: dim.w, h: opts.full === false ? page.viewportSize().height : dim.h, rects: rr };
  console.log('ok', name, Object.keys(rr).join(','));
}
(async () => {
  const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 1.5 });
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => console.log('PAGEERR', e));
  await page.goto(BASE);
  await page.waitForSelector('#email');
  await page.fill('#email', EMAIL);
  await shot(page, 's00a_email', { email: '#email', invia: 'button[type=submit]' }, { full: false });
  await page.click('button[type=submit]');
  await page.waitForSelector('#otp');
  await shot(page, 's00_accesso', { otp: '#otp', invia: 'button[type=submit]' }, { full: false });
  const { otp } = await (await page.request.get(`${BASE}/__dev/otp?email=${EMAIL}`)).json();
  await page.fill('#otp', otp); await page.click('button[type=submit]');
  await page.waitForSelector('.stepper, .lista');
  if (await page.isVisible('#btnNuovoLista')) await page.click('#btnNuovoLista');
  await page.waitForSelector('.pillar-card');

  // ---------- preventivo 1: Strategic Advisory, resta in bozza (elenco più vario)
  await page.click('.pillar-card[data-pillar="Strategic Advisory"]'); await salvato(page);
  await page.click('text=Avanti →'); await page.fill('#clienteQ', 'gamma'); await page.waitForSelector('.result'); await page.click('.result');
  await page.waitForTimeout(600);
  await page.click('.stepper li:nth-child(3) button'); await page.waitForSelector('.ambito-card');
  await page.click('.ambito-card >> nth=0'); await salvato(page);
  await page.click('.stepper li:nth-child(4) button'); await page.waitForSelector('.srv input[id^=chk-]');
  await page.click('.srv input[id^=chk-] >> nth=0'); await salvato(page);
  await page.fill('.srv-body input[id^=importo]', '8500'); await salvato(page);
  await page.click('.stepper li:nth-child(5) button'); await page.waitForSelector('#sezStudio');
  await page.fill('#oggetto', 'Piano industriale 2027-2029'); await salvato(page);
  await page.click('#btnNuovo'); await page.waitForSelector('.pillar-card');

  // ---------- preventivo 2: Legal & Tax, quello della guida
  await shot(page, 's01_pillar', {
    stepper: '.stepper', card: '.pillar-card[data-pillar="Legal & Tax"]', meta: '.pillar-card[data-pillar="Legal & Tax"] .p-meta',
    menu: '#menuBox' });
  await page.click('.pillar-card[data-pillar="Legal & Tax"]'); await salvato(page);
  await page.click('text=Avanti →');
  await page.fill('#clienteQ', 'alfa'); await page.waitForSelector('.result >> nth=2');
  await shot(page, 's02_cliente', { titolo: '.wiz-tit', sync: '#syncStato', cerca: '#clienteQ', conteggio: '#clienteStatus',
    risultato: '.result:has-text("Alfa Meccanica")', nonpresente: '.step p:has-text("Cliente non presente")', avanti: 'text=Avanti →' }, { full: false });
  await page.click('.result:has-text("Alfa Meccanica")'); await page.waitForSelector('#clienteReferente');
  await page.selectOption('#clienteReferente', { index: 1 }); await salvato(page);
  await shot(page, 's02b_cliente_scelto', { step: '.card.step', referente: '#clienteReferente', cambia: '.step button.link' }, { full: false });
  await page.click('.stepper li:nth-child(3) button'); await page.waitForSelector('.practice-gruppo');
  await page.click('.ambito-card[data-ambito="International Commercial Law › Contrattualistica commerciale"]'); await salvato(page);
  await shot(page, 's03_ambito', {
    practice: '.practice-gruppo[data-practice="International Commercial Law"] .practice-titolo',
    scelto: '.ambito-card[aria-pressed="true"]', altro: '.practice-gruppo[data-practice="Tax"]', stato: '#ambitoStato' });
  await page.click('.stepper li:nth-child(4) button'); await page.waitForSelector('#chk-ICL-RED');
  await page.click('#chk-ICL-RED'); await salvato(page);
  await page.fill('#importo-ICL-RED', '2400'); await salvato(page);
  await page.click('#chk-ICL-NEG'); await salvato(page);
  await page.click('.srv[data-id="ICL-NEG"] .modalita label:has-text("Time & Material")'); await page.waitForSelector('#tariffa-ICL-NEG');
  await page.fill('#tariffa-ICL-NEG', '180'); await page.fill('#oreMin-ICL-NEG', '6'); await page.fill('#oreMax-ICL-NEG', '10'); await salvato(page);
  await page.waitForTimeout(400);
  await shot(page, 's04_servizi', {
    gruppo: '.amb-titolo', check: '.srv[data-id="ICL-RED"] .srv-head', modalita: '.srv[data-id="ICL-RED"] .modalita',
    importo: '#importo-ICL-RED', tm: '.srv[data-id="ICL-NEG"] .srv-body', budget: '.srv[data-id="ICL-NEG"] .budget',
    attivita: '.srv[data-id="ICL-RED"] .dettagli', opz: '.srv[data-id="ICL-RED"] [id^=opz-]',
    riepilogo: '#riepilogo' });
  await page.click('text=Avanti →'); await page.waitForSelector('#sezCliente input');
  await page.fill('#oggetto', 'Contratti di distribuzione per il mercato tedesco');
  await page.fill('#oggettoInterno', 'lead fiera Hannover');
  await page.click('details.srv[data-id="ICL-NEG"] summary');
  await page.fill('#sconto-ICL-NEG', '10');
  await page.fill('#scontoTotale', '5');
  await page.click('#noteEditor');
  await page.keyboard.type('Offerta valida 30 giorni. ');
  await page.click('.toolbar button[title=Grassetto]'); await page.keyboard.type('Tempi: 3 settimane dalla conferma.'); await page.click('.toolbar button[title=Grassetto]');
  if (await page.$('#iban-SLB')) await page.fill('#iban-SLB', 'IT60X0542811101000000123456');
  await salvato(page); await page.waitForTimeout(400);
  await shot(page, 's05_preventivo', {
    cliente: '#sezCliente', documento: '#sezDocumento', oggetto: '#oggetto', studio: '#sezStudio', servizi: '#sezServizi',
    fisarmonica: 'details.srv[data-id="ICL-NEG"]', note: '#sezNote', riepilogo: '#riepilogo', sconto: '#scontoTotale',
    anteprima: '#btnAnteprima', emetti: '#btnEmetti', sync: '#syncStato' });
  await page.click('#btnEmetti'); await page.waitForSelector('#wizNumero:has-text("Preventivo 1/")');
  await page.waitForSelector('.doc-frame'); await page.waitForTimeout(1500);
  await shot(page, 's06_emesso', {
    numero: '.wiz-tit', stato: '.wiz-tit .badge', approvato: '#btnApprovato', rifiutato: '#btnRifiutato', duplica: '#btnDuplica',
    documenti: '#documenti', doc: '.doc-frame' });
  await page.fill('#oggetto', 'Contratti di distribuzione – Germania e Austria'); await salvato(page);
  await page.waitForSelector('#btnEmetti:has-text("Rev 2")');
  await page.click('#btnEmetti'); await page.waitForSelector('#wizNumero:has-text("Rev 2")');
  await page.waitForTimeout(800);
  await page.click('#btnApprovato'); await page.waitForSelector('.wiz-tit:has-text("Approvato")');
  await page.click('#storico summary'); await page.waitForSelector('.tab-storico tbody tr');
  await page.waitForTimeout(400);
  await shot(page, 's06c_approvato', { stato: '.wiz-tit', storico: '#storico', duplica: '#btnDuplica' });

  // ---------- elenco
  await page.click('#navLista'); await page.waitForSelector('.lista table tbody tr');
  await page.waitForTimeout(600);
  await shot(page, 's07_elenco', {
    menu: '#menuBox', filtri: '#listaFiltri', tabella: '#listaTabella', riga: '#listaTabella tbody tr:first-child',
    apri: '#listaTabella tbody tr:first-child button:has-text("Apri")', csv: '#btnCsv', nuovo: '#btnNuovoLista' }, { full: false });
  fs.writeFileSync(`${OUT}/scenes.json`, JSON.stringify(scenes, null, 1));
  await b.close();
})().catch((e) => { console.error(e); fs.writeFileSync(`${OUT}/scenes.json`, JSON.stringify(scenes, null, 1)); process.exit(1); });
