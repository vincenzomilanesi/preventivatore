/**
 * Collaudo e2e dei colori per pillar (presentazioni dei pillar, pag. 2): schede del passo Pillar ciascuna nel suo
 * colore, tema della pagina e logo della testata con la freccia del pillar accesa, freccia accanto al titolo, elenco
 * in tema neutro con la freccia nella colonna Pillar, anteprima/PDF con logo, freccia e filetti del pillar.
 * Prerequisito: DEV_PILLAR_UFFICIALI=1 node dev/server.mjs 8787 appena avviato.
 * Uso: node dev/test_e2e_temi.cjs [cartella_screenshot]   (scrive anche i PDF di anteprima per il controllo visivo)
 */
const { chromium } = require('playwright');
const BASE = 'http://localhost:8787';
const OUT = process.argv[2] || '.';
let fails = 0;
const t = (n, c, extra) => { console.log(`${c ? '✔' : '✖'} ${n}${extra ? '  ' + extra : ''}`); if (!c) fails++; };
const TEMI = { 'Legal & Tax': ['legal-tax', 'rgb(0, 73, 123)'], 'Strategic Advisory': ['strategic-advisory', 'rgb(0, 123, 55)'],
  'Private Wealth': ['private-wealth', 'rgb(197, 0, 0)'], 'Tech & Law': ['tech-law', 'rgb(233, 153, 8)'] };

async function login(page) {
  await page.goto(BASE);
  await page.fill('#email', 'mario.rossi@test.invalid');
  await page.click('button[type=submit]');
  await page.waitForSelector('#otp');
  const { otp } = await (await page.request.get(`${BASE}/__dev/otp?email=mario.rossi@test.invalid`)).json();
  await page.fill('#otp', otp);
  await page.click('button[type=submit]');
  await page.waitForSelector('.stepper');
}
const tema = (page) => page.evaluate(() => document.documentElement.getAttribute('data-tema') || '');
const logo = (page) => page.getAttribute('.brand-logo', 'src');
const imgOk = (page, sel) => page.waitForFunction((s) => { const l = [...document.querySelectorAll(s)];
  return l.length > 0 && l.every((i) => i.complete && i.naturalWidth > 0); }, sel, { timeout: 5000 }).then(() => true, () => false);
/** v1.5: si salva solo con il bottone Salva (se non c'è nulla da salvare, non fa niente). */
const salvato = async (page) => {
  if (await page.isEnabled('#btnSalva').catch(() => false)) await page.click('#btnSalva');
  await page.waitForSelector('#syncStato:text-is("Salvato")', { timeout: 15000 });
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(BASE);
  t('login: tema neutro e logo a colori pieni', (await tema(page)) === '' && (await logo(page)) === 'assets/brand/logo-testata.svg');
  await login(page);
  await page.waitForSelector('.pillar-card');
  t('versione web 1.5.0', /web 1\.5\.0 · server 1\.5\.\d/.test(await page.textContent('#versionInfo')));
  t('4 pillar ufficiali', (await page.locator('.p-nome').allTextContents()).join('|') === 'Legal & Tax|Private Wealth|Strategic Advisory|Tech & Law',
    (await page.locator('.p-nome').allTextContents()).join('|'));
  t('nessun pillar scelto: pagina in tema neutro', (await tema(page)) === '');
  for (const [nome, [id]] of Object.entries(TEMI)) {
    const card = page.locator(`.pillar-card[data-pillar="${nome}"]`);
    t(`scheda ${nome}: tema ${id} e freccia ${id}`, (await card.getAttribute('data-tema')) === id &&
      (await card.locator('.p-freccia').getAttribute('src')) === `assets/brand/freccia-${id}.svg`);
  }
  t('frecce delle schede caricate', await imgOk(page, '.p-freccia'));
  const bordo = await page.$eval('.pillar-card[data-pillar="Strategic Advisory"]', (e) => getComputedStyle(e).borderLeftColor);
  t('bordo sinistro della scheda nel colore del pillar', bordo === 'rgb(29, 159, 78)', bordo);
  await page.screenshot({ path: `${OUT}/t01_pillar_neutro.png`, fullPage: true });

  // ---- scelta del pillar: tutta la pagina passa al colore del pillar
  for (const [nome, [id, primario]] of Object.entries(TEMI)) {
    await page.click(`.pillar-card[data-pillar="${nome}"]`);
    await page.waitForFunction((x) => document.documentElement.getAttribute('data-tema') === x, id);
    const avanti = await page.$eval('.actions button.primary', (e) => getComputedStyle(e).backgroundColor);
    t(`${nome}: pulsanti nel colore del pillar`, avanti === primario, avanti);
    t(`${nome}: logo con la freccia del pillar`, (await logo(page)) === `assets/brand/logo-testata-${id}.svg` && await imgOk(page, '.brand-logo'));
    t(`${nome}: freccia accanto al titolo`, (await page.getAttribute('.wiz-freccia', 'src')) === `assets/brand/freccia-${id}.svg`);
    await page.screenshot({ path: `${OUT}/t02_pillar_${id}.png` });
  }
  const testoGiallo = await page.$eval('.actions button.primary', (e) => getComputedStyle(e).color);
  t('Tech & Law: testo scuro sul pulsante giallo (leggibile)', testoGiallo === 'rgb(34, 40, 56)', testoGiallo);

  // ---- flusso completo con Private Wealth
  await page.click('.pillar-card[data-pillar="Private Wealth"]');
  await salvato(page);
  await page.click('text=Avanti →');
  await page.fill('#clienteQ', 'alfa meccanica');
  await page.waitForSelector('.result');
  await page.click('.result');
  await page.waitForSelector('#clienteReferente');
  await page.click('.stepper li:nth-child(3) button');
  await page.waitForSelector('.ambito-card');
  await page.click('.ambito-card >> nth=0');
  await page.screenshot({ path: `${OUT}/t03_ambito_private-wealth.png`, fullPage: true });
  await page.click('.stepper li:nth-child(4) button');
  await page.waitForSelector('.srv-head input[type=checkbox]');
  await page.locator('.srv-head input[type=checkbox]').first().check();
  const imp = page.locator('input[id^="importo-"]').first();
  if (await imp.count()) await imp.fill('1800');
  await salvato(page);
  await page.screenshot({ path: `${OUT}/t04_servizi_private-wealth.png`, fullPage: true });
  await page.click('text=Avanti →');
  await page.waitForSelector('#sezCliente input');
  await page.fill('#oggetto', 'Pianificazione patrimoniale e passaggio generazionale');
  await salvato(page);
  t('pagina unica in tema Private Wealth', (await tema(page)) === 'private-wealth');
  const riep = await page.$eval('#riepilogo', (e) => getComputedStyle(e).borderTopColor).catch(() => '');
  await page.screenshot({ path: `${OUT}/t05_preventivo_private-wealth.png`, fullPage: true });

  // ---- anteprima: logo, freccia e filetti del pillar
  await page.click('#btnAnteprima');
  await page.waitForSelector('.doc-frame');
  const fr = page.frameLocator('.doc-frame');
  await fr.locator('.foglio').waitFor();
  const body = await fr.locator('body').getAttribute('class');
  t('anteprima: classe del tema sul documento', body === 't-private-wealth', body);
  t('anteprima: freccia accanto al titolo', (await fr.locator('.numdoc img').count()) === 1);
  const filetto = await fr.locator('.intest td').first().evaluate((e) => getComputedStyle(e).borderBottomColor);
  t('anteprima: filetto dell\'intestazione nel colore del pillar', filetto === 'rgb(197, 0, 0)', filetto);
  const html = await page.$eval('.doc-frame', (f) => f.getAttribute('srcdoc'));
  await page.screenshot({ path: `${OUT}/t06_anteprima_private-wealth.png`, fullPage: true });

  // PDF renderizzato dell'anteprima (come "Salva PDF" del browser) per il controllo visivo
  const pdfPage = await browser.newPage();
  await pdfPage.goto(BASE);    // stessa origine: Manrope dal portale
  await pdfPage.setContent(html, { waitUntil: 'networkidle' });
  await pdfPage.pdf({ path: `${OUT}/t07_preventivo_private-wealth.pdf`, format: 'A4', preferCSSPageSize: true });
  await pdfPage.close();

  // ---- elenco: tema neutro, freccia nella colonna Pillar
  await page.click('#navLista');
  await page.waitForSelector('#tabPreventivi tbody tr');
  t('elenco in tema neutro, logo a colori pieni', (await tema(page)) === '' && (await logo(page)) === 'assets/brand/logo-testata.svg');
  t('elenco: freccia del pillar nella colonna Pillar', (await page.locator('td[data-col="pillar"] .l-freccia').count()) >= 1 && await imgOk(page, '.l-freccia'));
  await page.screenshot({ path: `${OUT}/t08_elenco.png`, fullPage: true });
  // riapertura dall'elenco: torna il tema del pillar
  await page.locator('#tabPreventivi tbody tr').first().click();
  await page.waitForSelector('#sezCliente');
  t('riapertura dall\'elenco: tema del pillar', (await tema(page)) === 'private-wealth');

  // ---- telefono
  const mob = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true });
  mob.on('pageerror', (e) => errors.push('mobile: ' + e));
  await mob.goto(BASE);
  await mob.evaluate((tk) => sessionStorage.setItem('prv_token', tk), await page.evaluate(() => sessionStorage.getItem('prv_token')));
  await mob.evaluate((d) => sessionStorage.setItem('prv_draft_v3', d), await page.evaluate(() => sessionStorage.getItem('prv_draft_v3')));
  await mob.goto(BASE);
  await mob.waitForSelector('#sezCliente');
  t('telefono: tema del pillar', (await mob.evaluate(() => document.documentElement.getAttribute('data-tema'))) === 'private-wealth');
  t('telefono: nessuno scroll orizzontale', await mob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await mob.screenshot({ path: `${OUT}/t09_telefono_preventivo.png`, fullPage: true });
  await mob.click('.stepper li:nth-child(1) button').catch(() => {});
  await mob.waitForSelector('.pillar-card').catch(() => {});
  t('telefono: schede pillar senza scroll orizzontale', await mob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await mob.screenshot({ path: `${OUT}/t10_telefono_pillar.png`, fullPage: true });

  t('nessun errore JS in console (CSP compresa)', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST E2E TEMI PASSATI');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
