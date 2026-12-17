/**
 * Collaudo end-to-end della tranche B (SPEC v1.5): cliente nuovo dal passo Cliente, completa anagrafica, export HubSpot.
 * Prerequisito: node dev/server.mjs 8787 appena avviato. Uso: node dev/test_e2e_clienti.cjs [cartella screenshot]
 */
const { chromium } = require('playwright');
const BASE = 'http://localhost:8787';
const OUT = process.argv[2] || '.';
let fails = 0;
const t = (n, c, extra) => { console.log(`${c ? '✔' : '✖'} ${n}${extra ? '  ' + extra : ''}`); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

  await page.goto(BASE);
  await page.fill('#email', 'mario.rossi@test.invalid');
  await page.click('button[type=submit]');
  await page.waitForSelector('#otp');
  const { otp } = await (await page.request.get(`${BASE}/__dev/otp?email=mario.rossi@test.invalid`)).json();
  await page.fill('#otp', otp);
  await page.click('button[type=submit]');
  await page.waitForSelector('.pillar-card');
  t('versione portale 1.7', /web 1\.7\.\d · server 1\.7\.\d/.test(await page.textContent('#versionInfo')));
  t('menu admin: Export HubSpot', await page.isVisible('#navHubspot'));
  await page.click('.pillar-card[data-pillar="Legal & Corporate"]');
  await page.click('text=Avanti →');

  // ---- cliente nuovo
  await page.fill('#clienteQ', 'omega impianti');
  await page.waitForSelector('#clienteStatus:has-text("Nessun cliente")');
  await page.click('#btnNuovoCliente');
  await page.waitForSelector('#formCliente h2:has-text("Nuovo cliente")');
  t('form: azienda di default, fase proposta Opportunità, nazione Italy', await page.isChecked('#hs-tipo-azienda') &&
    (await page.inputValue('#hs-referente-FASE')) === 'Opportunità' && (await page.inputValue('#hs-cliente-PAESE')) === 'Italy');
  t('form: Segnalatore nascosto finché Origine ≠ Segnalatore (B5)', !(await page.isVisible('#hs-referente-SEGNALATORE')));
  await page.selectOption('#hs-referente-ORIGINE_CONTATTO', 'Segnalatore');
  t('Origine = Segnalatore → Segnalatore visibile e obbligatorio', await page.isVisible('#hs-referente-SEGNALATORE') &&
    (await page.textContent('label[for="hs-referente-SEGNALATORE"]')).endsWith('*'));
  await page.selectOption('#hs-referente-ORIGINE_CONTATTO', 'Contatto diretto / telefonata');
  await page.screenshot({ path: `${OUT}/c01_nuovo_vuoto.png`, fullPage: true });
  await page.click('#btnSalvaCliente');
  await page.waitForSelector('#formClienteMsg:has-text("Controlla i campi")');
  t('salva vuoto: errori sui campi obbligatori', (await page.locator('.campo.errore').count()) >= 8 &&
    (await page.textContent('#hs-cliente-PIVA-err')) === 'Campo obbligatorio.');
  await page.fill('#hs-cliente-RAGIONE_SOCIALE', 'Omega Impianti Srl');
  await page.fill('#hs-cliente-PIVA', '00743110157');
  await page.fill('#hs-cliente-EMAIL', 'info@omega.test.invalid');
  await page.selectOption('#hs-cliente-SETTORE', 'Automotive');
  await page.fill('#hs-cliente-INDIRIZZO', 'Via Mare 3');
  await page.fill('#hs-cliente-CAP', '61121');
  await page.fill('#hs-cliente-CITTA', 'Pesaro');
  await page.selectOption('#hs-cliente-PROVINCIA', 'Pesaro-Urbino');
  await page.selectOption('#hs-referente-TITOLO', 'Dott.');
  await page.fill('#hs-referente-NOME', 'Paolo');
  await page.fill('#hs-referente-COGNOME', 'Gialli');
  await page.fill('#hs-referente-EMAIL', 'paolo@omega.test.invalid');
  await page.selectOption('#hs-referente-LINGUA', 'Italiano');
  await page.selectOption('#hs-referente-PROFESSIONE', 'Imprenditore / Vertice aziendale');
  await page.check('label.check:has-text("Corporate Law") input');
  await page.check('#hs-referente-CONSENSO_TRATTAMENTO');
  await page.selectOption('#hs-cliente-PAESE', 'Switzerland');
  t('nazione estera → provincia nascosta', !(await page.isVisible('#hs-cliente-PROVINCIA')));
  await page.selectOption('#hs-cliente-PAESE', 'Italy');
  await page.screenshot({ path: `${OUT}/c02_nuovo_compilato.png`, fullPage: true });
  await page.click('#btnSalvaCliente');
  await page.waitForSelector('#clienteScelto h2:has-text("Omega Impianti Srl")');
  t('cliente creato e scelto, referente già selezionato', (await page.inputValue('#clienteReferente')).startsWith('REF-') &&
    !(await page.isVisible('#avvisoAnagrafica')));

  // ---- doppione P.IVA
  await page.click('#btnCambiaCliente');
  await page.click('#btnNuovoCliente');
  await page.waitForSelector('#hs-cliente-PIVA');
  await page.fill('#hs-cliente-RAGIONE_SOCIALE', 'Omega Bis');
  await page.fill('#hs-cliente-PIVA', '00743110157');
  await page.fill('#hs-cliente-CITTA', 'Fano');
  for (const [k, v] of [['TITOLO', 'Sig.'], ['LINGUA', 'Italiano'], ['PROFESSIONE', 'Privato'], ['ORIGINE_CONTATTO', 'Altro']]) await page.selectOption(`#hs-referente-${k}`, v);
  await page.fill('#hs-referente-NOME', 'A'); await page.fill('#hs-referente-COGNOME', 'B'); await page.fill('#hs-referente-EMAIL', 'a@b.test.invalid');
  await page.check('label.check:has-text("Tax") input');
  await page.check('#hs-referente-CONSENSO_TRATTAMENTO');
  await page.click('#btnSalvaCliente');
  await page.waitForSelector('#btnUsaEsistente');
  t('stessa P.IVA → "Usa questo cliente"', (await page.textContent('#clienteEsistente')).includes('Omega Impianti Srl'));
  await page.click('#btnUsaEsistente');
  await page.waitForSelector('#clienteScelto h2:has-text("Omega Impianti Srl")');

  // ---- completa anagrafica di un cliente esistente
  await page.click('#btnCambiaCliente');
  await page.fill('#clienteQ', 'alfa meccanica');
  await page.waitForSelector('.result');
  await page.click('.result');
  await page.waitForSelector('#clienteReferente');
  await page.selectOption('#clienteReferente', 'REF-000001');
  await page.waitForSelector('#avvisoAnagrafica');
  t('avviso anagrafica incompleta (mancano dati del contatto)', (await page.textContent('#avvisoAnagrafica')).includes('del contatto'));
  await page.screenshot({ path: `${OUT}/c03_incompleto.png`, fullPage: true });
  await page.click('#btnCompletaAnagrafica');
  await page.waitForSelector('#formCliente h2:has-text("Completa anagrafica")');
  t('completa: campi già pieni bloccati, contatto scelto', await page.isDisabled('#hs-cliente-RAGIONE_SOCIALE') &&
    await page.isDisabled('#hs-cliente-PIVA') && !(await page.isDisabled('#hs-cliente-SDI')) &&
    (await page.inputValue('#hs-referente-scelta')) === 'REF-000001' && await page.isDisabled('#hs-referente-NOME'));
  await page.fill('#hs-cliente-SDI', 'ABC1234');
  await page.selectOption('#hs-referente-TITOLO', 'Dott.ssa');
  await page.selectOption('#hs-referente-LINGUA', 'Italiano');
  await page.selectOption('#hs-referente-PROFESSIONE', 'Responsabile HR / Personale');
  await page.check('label.check:has-text("Labour Law") input');
  await page.selectOption('#hs-referente-ORIGINE_CONTATTO', 'Altro');
  await page.check('#hs-referente-CONSENSO_TRATTAMENTO');
  await page.screenshot({ path: `${OUT}/c04_completa.png`, fullPage: true });
  await page.click('#btnSalvaCliente');
  await page.waitForSelector('#clienteScelto h2:has-text("Alfa Meccanica Srl")');
  await page.waitForSelector('#btnCompletaAnagrafica');
  t('dopo il completamento: avviso sparito', !(await page.isVisible('#avvisoAnagrafica')));

  // ---- export HubSpot (admin)
  await page.click('#navHubspot');
  await page.waitForSelector('#hsInAttesa');
  t('export: righe in attesa (Omega + aggiornamento Alfa)', /Da esportare: 2 righe nel file · record \(aziende, persone e contatti\): 2 nuovi, 2 da aggiornare/.test(await page.textContent('#hsInAttesa')),
    await page.textContent('#hsInAttesa'));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnEsportaHs')]);
  t('download del lotto .xlsx', /^HubSpot_HS-0001_\d{8}-\d{4}\.xlsx$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  await page.waitForSelector('#hsLotti');
  t('dopo l\'export: niente in attesa, lotto in tabella', (await page.textContent('#hsInAttesa')).includes('Nessun record') &&
    (await page.locator('#hsLotti tbody tr').count()) === 1 && await page.isDisabled('#btnEsportaHs'));
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#hsLotti button[data-lotto="HS-0001"]')]);
  t('riscarica il lotto', dl2.suggestedFilename() === dl.suggestedFilename());
  await page.screenshot({ path: `${OUT}/c05_export.png`, fullPage: true });

  t('nessun errore JS / CSP', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST E2E CLIENTI PASSATI');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
