/**
 * Collaudo end-to-end del passo Ambito raggruppato per Practice (v1.4.0): pillar ufficiali + "Allinea practice" simulati
 * sul catalogo di prova, poi login, pillar, cliente, ambiti a blocchi per practice, servizi filtrati per practice › ambito.
 * Prerequisito: DEV_PRACTICE=1 node dev/server.mjs 8787 appena avviato.
 * Uso: node dev/test_e2e_practice.cjs [cartella_screenshot]
 */
const { chromium } = require('playwright');
const BASE = 'http://localhost:8787';
const OUT = process.argv[2] || '.';
const EMAIL = 'mario.rossi@test.invalid';
let fails = 0;
const t = (n, c, extra) => { console.log(`${c ? '✔' : '✖'} ${n}${extra ? '  ' + extra : ''}`); if (!c) fails++; };

async function login(page) {
  await page.goto(BASE);
  await page.fill('#email', EMAIL);
  await page.click('button[type=submit]');
  await page.waitForSelector('#otp');
  const { otp } = await (await page.request.get(`${BASE}/__dev/otp?email=${EMAIL}`)).json();
  await page.fill('#otp', otp);
  await page.click('button[type=submit]');
  await page.waitForSelector('.stepper, .lista');
}
const bozza = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('prv_draft_v3') || '{}'));
/** v1.5: si salva solo con il bottone Salva (se non c'è nulla da salvare, non fa niente). */
const salvato = async (page) => {
  if (await page.isEnabled('#btnSalva').catch(() => false)) await page.click('#btnSalva');
  await page.waitForSelector('#syncStato:text-is("Salvato")', { timeout: 15000 });
};
const titoli = (page) => page.$$eval('.practice-gruppo', (xs) => xs.map((x) => x.getAttribute('data-practice')));

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await login(page);
  if (await page.isVisible('#btnNuovoLista')) await page.click('#btnNuovoLista');
  await page.waitForSelector('.pillar-card');
  t('versione web 1.5.0', /web 1\.5\.0 · server 1\.5\.\d/.test(await page.textContent('#versionInfo')));

  // ---- Legal & Tax: blocchi per practice nell'ordine ufficiale
  await page.click('.pillar-card[data-pillar="Legal & Tax"]');
  await salvato(page);
  await page.click('text=Avanti →');
  await page.fill('#clienteQ', 'alfa meccanica');
  await page.waitForSelector('.result');
  await page.click('.result');
  await page.waitForSelector('#clienteReferente');
  await page.click('.stepper li:nth-child(3) button');
  await page.waitForSelector('.practice-gruppo');
  const lt = await titoli(page);
  const atteso = ['International Commercial Law', 'Corporate Law', 'Tax', 'Global Mobility', 'Customs Law',
    'Real Estate – Legal & Tax', 'Succession & Estate Planning', 'International Litigation and Arbitration'];
  t('Legal & Tax: practice nell\'ordine ufficiale, senza practice vuote', JSON.stringify(lt) === JSON.stringify(atteso.filter((p) => lt.includes(p))) &&
    lt.length >= 6 && !lt.includes('Labour Law') && !lt.includes('Corporate Compliance'), lt.join(' | '));
  t('Legal & Tax: nessuna etichetta di pillar esterno', (await page.locator('.practice-da').count()) === 0);
  const pareri = await page.$$eval('.ambito-card[data-ambito$="› Pareri e quesiti"]', (xs) => xs.map((x) => x.getAttribute('data-ambito')));
  t('"Pareri e quesiti" separato per practice (ICL, Tax, GM)', ['International Commercial Law › Pareri e quesiti', 'Tax › Pareri e quesiti',
    'Global Mobility › Pareri e quesiti'].every((k) => pareri.includes(k)), pareri.join(' | '));
  t('titolo practice visibile sopra le schede', (await page.textContent('.practice-gruppo[data-practice="Tax"] .practice-titolo')).trim() === 'Tax');
  await page.screenshot({ path: `${OUT}/p01_ambito_legal_tax.png`, fullPage: true });

  await page.click('.ambito-card[data-ambito="Tax › Pareri e quesiti"]');
  await salvato(page);
  t('scheda Tax › Pareri e quesiti selezionata (solo quella)', (await page.getAttribute('.ambito-card[data-ambito="Tax › Pareri e quesiti"]', 'aria-pressed')) === 'true' &&
    (await page.getAttribute('.ambito-card[data-ambito="Global Mobility › Pareri e quesiti"]', 'aria-pressed')) === 'false');
  t('bozza: ambito con chiave practice › ambito', JSON.stringify((await bozza(page)).ambiti) === '["Tax › Pareri e quesiti"]', JSON.stringify((await bozza(page)).ambiti));

  // ---- Servizi: solo i pareri della practice Tax
  await page.click('.stepper li:nth-child(4) button');
  await page.waitForSelector('.amb-gruppo');
  const ids = await page.$$eval('.amb-gruppo input[id^="chk-"]', (xs) => xs.map((x) => x.id.slice(4)));
  t('Servizi: solo pareri Tax (TP-…/TAX-…), niente GM-PAR né ICL-PAR', ids.length > 0 && ids.every((i) => /^(TP|TAX)-/.test(i)) &&
    !ids.includes('GM-PAR') && !ids.includes('ICL-PAR'), ids.join(','));
  t('Servizi: titolo del gruppo con la practice', (await page.textContent('.amb-gruppo .amb-titolo')).trim() === 'Tax › Pareri e quesiti');
  await page.click(`#chk-${ids[0]}`);
  await salvato(page);
  await page.screenshot({ path: `${OUT}/p02_servizi_tax_pareri.png`, fullPage: true });

  // ---- bozza vecchia (ambito col solo nome): si espande a tutte le practice con quell'ambito
  await page.evaluate(() => { const d = JSON.parse(sessionStorage.getItem('prv_draft_v3')); d.ambiti = ['Pareri e quesiti']; sessionStorage.setItem('prv_draft_v3', JSON.stringify(d)); });
  await page.click('.stepper li:nth-child(3) button');
  await page.waitForSelector('.practice-gruppo');
  const premuti = await page.$$eval('.ambito-card[aria-pressed="true"]', (xs) => xs.map((x) => x.getAttribute('data-ambito')));
  t('bozza col solo nome: tutte le "Pareri e quesiti" selezionate', premuti.length === pareri.length && premuti.every((k) => k.endsWith('› Pareri e quesiti')), premuti.join(' | '));

  // ---- togliere un ambito con un servizio scelto chiede conferma e toglie solo quel servizio
  page.once('dialog', (d) => d.accept());
  await page.click('.ambito-card[data-ambito="Tax › Pareri e quesiti"]');
  await salvato(page);
  const b = await bozza(page);
  t('tolto Tax › Pareri: servizio Tax tolto, le altre practice restano', !b.servizi[ids[0]] && b.ambiti.length === pareri.length - 1 &&
    !b.ambiti.includes('Tax › Pareri e quesiti'), JSON.stringify(b.ambiti));

  // ---- Private Wealth: servizi condivisi sotto la practice di origine con l'etichetta del pillar
  page.once('dialog', (d) => d.accept());
  await page.click('.stepper li:nth-child(1) button');
  await page.click('.pillar-card[data-pillar="Private Wealth"]');
  await salvato(page);
  await page.click('.stepper li:nth-child(3) button');
  await page.waitForSelector('.practice-gruppo');
  const pw = await titoli(page);
  const da = await page.locator('.practice-da').allTextContents();
  t('Private Wealth: blocchi delle practice di origine', pw.length > 0 && pw.every((p) => ['Real Estate – Legal & Tax', 'Succession & Estate Planning'].includes(p)), pw.join(' | '));
  t('Private Wealth: etichetta "Legal & Tax" sui blocchi esterni', da.length === pw.length && da.every((x) => x === 'Legal & Tax'), da.join(' | '));
  await page.screenshot({ path: `${OUT}/p03_ambito_private_wealth.png`, fullPage: true });

  // ---- telefono
  const mob = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await login(mob);
  if (await mob.isVisible('#btnNuovoLista')) await mob.click('#btnNuovoLista');
  await mob.waitForSelector('.pillar-card');
  await mob.click('.pillar-card[data-pillar="Legal & Tax"]');
  await salvato(mob);
  await mob.click('.stepper li:nth-child(3) button');
  await mob.waitForSelector('.practice-gruppo', { timeout: 10000 });
  t('telefono: blocchi practice visibili', (await mob.locator('.practice-gruppo').count()) >= 6);
  const scroll = await mob.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  t('telefono: nessuno scorrimento orizzontale', scroll <= 0, `scarto ${scroll}px`);
  await mob.screenshot({ path: `${OUT}/p04_ambito_telefono.png`, fullPage: true });

  t('nessun errore in console', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(fails ? `\n${fails} controlli falliti` : '\nTutti i controlli e2e practice superati');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
