/**
 * Collaudo end-to-end nel browser (v1): pagina → Pages Function vera → Apps Script simulato (redirect 302 incluso),
 * con la CSP di public/_headers. Flusso: login, Pillar, Cliente, Ambito, Servizi, pagina unica del preventivo
 * (dati cliente sul documento, oggetto, sconti, note, pagamento, totali), salvataggio solo con "Salva" (v1.5), popup
 * delle modifiche non salvate, velo d'attesa,
 * anteprima, emissione N/AAAA, revisione, stati, duplica, elimina, storico, blocco tra due utenti, telefono.
 * Prerequisito: node dev/server.mjs 8787 in esecuzione. Uso: node dev/test_e2e.cjs [cartella_screenshot]
 */
const { chromium } = require('playwright');
const BASE = 'http://localhost:8787';
const OUT = process.argv[2] || '.';
const ANNO = new Date().getFullYear();
let fails = 0;
const t = (n, c, extra) => { console.log(`${c ? '✔' : '✖'} ${n}${extra ? '  ' + extra : ''}`); if (!c) fails++; };

async function login(page, email) {
  await page.goto(BASE);
  await page.fill('#email', email);
  await page.click('button[type=submit]');
  await page.waitForSelector('#otp');
  const { otp } = await (await page.request.get(`${BASE}/__dev/otp?email=${email}`)).json();
  await page.fill('#otp', otp);
  await page.click('button[type=submit]');
  await page.waitForSelector('.stepper, .lista');
}
const bozza = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('prv_draft_v3') || '{}'));
/** v1.5: si salva solo con il bottone Salva. */
const salvato = async (page) => {
  await page.waitForSelector('#btnSalva:not([disabled])', { timeout: 15000 });
  await page.click('#btnSalva');
  await page.waitForSelector('#syncStato:text-is("Salvato")', { timeout: 15000 });
};
const righeServer = (page) => page.evaluate(() => window.PRV.api('preventivi.lista', {}).then((r) => r.data.righe.length));

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // ---- login
  await page.goto(BASE);
  t('vista login', await page.isVisible('#email'));
  t('login: niente menu né "Esci" in testata', !(await page.isVisible('#btnLogout')) && !(await page.isVisible('#menuBox')));
  t('logo in testata caricato', await page.evaluate(() => { const i = document.querySelector('.brand-logo'); return i.complete && i.naturalWidth > 0; }));
  await page.fill('#email', 'nome@gmail.com');
  await page.click('button[type=submit]');
  await page.waitForSelector('.msg:has-text("e-mail dello Studio")');
  t('dominio esterno rifiutato', true);
  await login(page, 'mario.rossi@test.invalid');
  t('home: 5 passi e menu', (await page.locator('.stepper li').count()) === 5 && await page.isVisible('#navLista') && await page.isVisible('#navCestino'));
  t('versioni in piè di pagina', /web 1\.7\.\d · server 1\.7\.\d · catalogo \d{8}-\d{6}/.test(await page.textContent('#versionInfo')));
  t('nessuna bozza prima del pillar', (await page.textContent('#wizNumero')) === 'Nuovo preventivo');
  t('senza pillar: passi 2-5 e Avanti bloccati', await page.isDisabled('.stepper li:nth-child(2) button') &&
    await page.isDisabled('.stepper li:nth-child(5) button') && await page.isDisabled('text=Avanti →') &&
    !(await page.isDisabled('.stepper li:nth-child(1) button')));

  // ---- Pillar: v1.5 → nessuna scrittura sul server finché non si preme Salva
  await page.waitForSelector('.pillar-card');
  t('3 pillar nell\'ordine del catalogo', (await page.locator('.p-nome').allTextContents()).join('|') === 'Legal & Corporate|Tax & Cross-border|Corporate Finance');
  await page.click('.pillar-card[data-pillar="Legal & Corporate"]');
  let bz = await bozza(page);
  t('scelta del pillar: nessuna bozza sul server, "Non ancora salvato", Salva attivo', !bz.id && (await righeServer(page)) === 0 &&
    (await page.textContent('#syncStato')) === 'Non ancora salvato' && !(await page.isDisabled('#btnSalva')));

  // ---- Cliente
  await page.click('text=Avanti →');
  await page.fill('#clienteQ', 'alfa meccanica');
  await page.waitForSelector('.result');
  await page.click('.result');
  await page.waitForSelector('#clienteReferente');
  await page.selectOption('#clienteReferente', 'REF-000001');
  // ---- Ambito
  await page.click('.stepper li:nth-child(3) button');
  await page.waitForSelector('.ambito-card');
  t('ambiti del pillar (10)', (await page.locator('.ambito-card').count()) === 10);
  await page.click('.ambito-card[data-ambito="Contrattualistica commerciale"]');
  // ---- Servizi
  await page.click('.stepper li:nth-child(4) button');
  await page.waitForSelector('#chk-ICL-RED');
  await page.check('#chk-ICL-RED');
  await page.fill('#importo-ICL-RED', '2400');
  await page.check('#chk-ICL-NEG');
  await page.click('.srv[data-id="ICL-NEG"] .modalita label:has-text("Time & Material")');
  await page.waitForSelector('#tariffa-ICL-NEG');
  t('T&M: ore precompilate dal catalogo', Number(await page.inputValue('#oreMin-ICL-NEG')) > 0);
  // 1.7.0: più figure con tariffe diverse (Socio 100 + Coll. Junior 80 = 180 €/h su 6–10 h, stessi totali di prima)
  await page.selectOption('#profilo-ICL-NEG', 'Socio');
  await page.fill('#tariffa-ICL-NEG', '100');
  await page.fill('#oreMin-ICL-NEG', '6');
  await page.fill('#oreMax-ICL-NEG', '10');
  await page.click('#addFig-ICL-NEG');
  await page.waitForSelector('#profilo-ICL-NEG-1');
  t('seconda figura: il profilo già usato non è selezionabile',
    await page.locator('#profilo-ICL-NEG-1 option[value="Socio"]').isDisabled());
  await page.selectOption('#profilo-ICL-NEG-1', 'Coll. Junior');
  await page.fill('#tariffa-ICL-NEG-1', '80');
  await page.fill('#oreMin-ICL-NEG-1', '6');
  await page.fill('#oreMax-ICL-NEG-1', '10');
  t('figure: budget del servizio = somma delle figure (1.080–1.800)', /1\.080,00.*1\.800,00/.test(await page.textContent('.srv[data-id="ICL-NEG"] .budget')) &&
    /assegnate 12–20 h/.test(await page.textContent('.srv[data-id="ICL-NEG"] [data-nota]')));
  await page.check('#dfig-ICL-NEG');
  t('bozza: figure e dettaglio nel PDF', ((b) => b.figure.length === 2 && b.figure[1].profilo === 'Coll. Junior' && b.dettaglioFigure && b.tariffa === undefined)
    ((await bozza(page)).servizi['ICL-NEG']));
  t('riepilogo con CPA e IVA nel passo Servizi', /Totale con CPA e IVA/.test(await page.textContent('#riepilogo')));
  t('passi 1–4 completati: ancora niente sul server', (await righeServer(page)) === 0 && !(await bozza(page)).id);
  await salvato(page);
  bz = await bozza(page);
  t('Salva: bozza PRE-… sul server con tutto il contenuto', /^PRE-\d{6}$/.test(bz.id || '') && bz.meta.stato === 'Bozza' && (await righeServer(page)) === 1 &&
    (await page.textContent('#wizNumero')).startsWith('Bozza PRE-') && await page.isDisabled('#btnSalva'));
  const idBozza = bz.id;

  // ---- pagina unica
  await page.click('text=Avanti →');
  await page.waitForSelector('#sezCliente input');
  t('pagina unica: cliente, documento, studio, servizi, note, riepilogo', await page.isVisible('#sezCliente') && await page.isVisible('#sezDocumento') &&
    await page.isVisible('#sezStudio') && (await page.locator('details.srv').count()) === 2 && await page.isVisible('#noteEditor') && await page.isVisible('#riepilogo'));
  t('dati cliente dall\'anagrafica', (await page.inputValue('#cli-denominazione')) === 'Alfa Meccanica Srl' && (await page.inputValue('#cli-piva')) === '01234567897');
  await page.fill('#cli-citta', 'Fano');
  await page.fill('#oggetto', 'Contratti di distribuzione per il mercato tedesco');
  await page.fill('#oggettoInterno', 'lead fiera');
  await page.click('details.srv[data-id="ICL-NEG"] summary');
  await page.fill('#sconto-ICL-NEG', '10');
  await page.click('details.srv[data-id="ICL-RED"] summary');
  await page.check('#mdesc-ICL-RED');
  t('descrizione per il PDF modificabile', await page.isVisible('#desc-ICL-RED') && (await page.inputValue('#desc-ICL-RED')).length > 10);
  await page.fill('#scontoTotale', '5');
  await page.click('#noteEditor');
  await page.keyboard.type('Preventivo valido ');
  await page.click('.toolbar button[title=Grassetto]');
  await page.keyboard.type('30 giorni');
  await page.click('.toolbar button[title=Grassetto]');
  await page.keyboard.type('.');
  await page.fill('#iban-SLB', 'IT60X0542811101000000123456');
  await salvato(page);
  const riep = (await page.textContent('#riepilogo')).replace(/\s/g, '');
  // 2400 + 180×6–10 −10% (972–1620) = 3372–4020; −5% = 3203,40–3819; CPA 4%; IVA 22%
  t('riepilogo: imponibile con sconti, CPA, IVA, totale', riep.includes('3.203,40€–3.819,00€') && riep.includes('CPA4%') && riep.includes('IVA22%') &&
    riep.includes('4.064,48€–4.845,55€'), riep.slice(0, 300));
  bz = await bozza(page);
  t('bozza: correzione cliente solo sul preventivo', bz.cliente.dati && bz.cliente.dati.citta === 'Fano' && Object.keys(bz.cliente.dati).length === 1);
  await page.screenshot({ path: `${OUT}/20_pagina_unica.png`, fullPage: true });

  // ---- modifiche non salvate: popup all'uscita
  await page.fill('#oggettoInterno', 'lead fiera Monaco');
  t('modifica: "Modifiche non salvate"', (await page.textContent('#syncStato')) === 'Modifiche non salvate');
  await page.click('#btnNuovo');
  await page.waitForSelector('#popupUscita');
  t('Nuovo preventivo con modifiche → popup "perdi tutte"', (await page.textContent('#popupUscita')).includes('le perdi tutte'));
  await page.click('#uscitaAnnulla');
  t('Annulla: si resta sul preventivo', !(await page.isVisible('#popupUscita')) && (await page.inputValue('#oggettoInterno')) === 'lead fiera Monaco');
  await salvato(page);

  // ---- anteprima ed emissione (anteprima rallentata: velo d'attesa dopo 1 s)
  await page.route('**/api/gas', async (route) => {
    if ((route.request().postData() || '').includes('preventivo.anteprima')) await new Promise((r) => setTimeout(r, 1800));
    await route.continue();
  });
  await page.click('#btnAnteprima');
  await page.waitForSelector('#velo:not([hidden])', { timeout: 3000 });
  await page.screenshot({ path: `${OUT}/25_velo.png` });
  t('chiamata lenta: velo con logo e barra, pagina bloccata', await page.isVisible('#velo .velo-logo') && await page.isVisible('#velo .velo-barra') &&
    await page.evaluate(() => document.getElementById('app').hasAttribute('inert')));
  await page.waitForSelector('#velo', { state: 'hidden' });
  await page.unroute('**/api/gas');
  t('risposta arrivata: velo tolto', !(await page.evaluate(() => document.getElementById('app').hasAttribute('inert'))));
  await page.waitForSelector('.doc-frame');
  const fr = page.frameLocator('.doc-frame');
  t('anteprima BOZZA con oggetto, città corretta, note, IBAN', (await fr.locator('.bozza').count()) === 1 &&
    (await fr.locator('.ogg').textContent()).includes('mercato tedesco') && (await fr.locator('.cli').textContent()).includes('Fano') &&
    (await fr.locator('.note b').textContent()) === '30 giorni' && (await fr.locator('.pag').textContent()).includes('IT60X0542811101000000123456'));
  t('anteprima: dettaglio per figura nel PDF', (await fr.locator('table.figure tr').count()) === 2 &&
    /Coll\. Junior/.test(await fr.locator('table.figure').textContent()));
  t('anteprima: oggetto interno non stampato, CSP ok (font e logo)', !(await fr.locator('body').textContent()).includes('lead fiera') &&
    await page.evaluate(async () => { const d = document.querySelector('.doc-frame').contentDocument; await d.fonts.ready;
      return getComputedStyle(d.body).fontFamily.includes('Manrope') && d.querySelector('.logo img').naturalWidth > 0; }));
  page.once('dialog', (d) => d.accept());
  await page.click('#btnEmetti');
  await page.waitForSelector(`#wizNumero:has-text("Preventivo 1/${ANNO}")`);
  t('emissione: numero 1/AAAA, stato Da approvare', (await page.textContent('.wiz-tit')).includes('Da approvare'));
  await page.waitForSelector('.doc-frame');
  t('documento definitivo "nr. 1/AAAA del"', (await page.frameLocator('.doc-frame').locator('.numdoc').textContent()).includes(`nr. 1/${ANNO} del`));
  await page.screenshot({ path: `${OUT}/21_emesso.png` });
  // PDF di esempio dall'anteprima definitiva
  const docHtml = await page.evaluate(() => document.querySelector('.doc-frame').srcdoc);
  const pdfPage = await browser.newPage();
  await pdfPage.goto(BASE + '/');
  await pdfPage.setContent(docHtml, { waitUntil: 'networkidle' });
  await pdfPage.pdf({ path: `${OUT}/Preventivo_1_${ANNO}.pdf`, preferCSSPageSize: true, printBackground: true });
  await pdfPage.close();

  // ---- revisione: modifica dopo l'emissione → Emetti Rev 2
  await page.fill('#oggetto', 'Contratti di distribuzione – Germania e Austria');
  await salvato(page);
  await page.waitForSelector('#btnEmetti:has-text("Rev 2")');
  t('modifica dopo emissione: pulsante "Emetti Rev 2"', true);
  page.once('dialog', (d) => d.accept());
  await page.click('#btnEmetti');
  await page.waitForSelector(`#wizNumero:has-text("1/${ANNO} Rev 2")`);
  t('revisione emessa: stesso numero, Rev 2', (await page.frameLocator('.doc-frame').locator('.numdoc').textContent()).includes('Rev 2'));

  // ---- blocco: un secondo utente (Head CL) apre lo stesso preventivo
  const ctx2 = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const p2 = await ctx2.newPage();
  await login(p2, 'bruno.head@test.invalid');
  await p2.click('#navLista');
  await p2.waitForSelector('.lista table');
  t('Head del dipartimento vede il preventivo in elenco', (await p2.textContent('.lista table')).includes(`1/${ANNO}`));
  await p2.click(`tr:has-text("1/${ANNO}") button:has-text("Apri")`);
  await p2.waitForSelector('#sezCliente');
  t('aperto da un altro: sola lettura "in modifica da"', (await p2.textContent('.wiz-tit')).includes('in modifica da mario.rossi') &&
    await p2.isDisabled('#oggetto'));
  await ctx2.close();

  // ---- stati: Approvato → sola lettura
  page.once('dialog', (d) => d.accept());
  await page.click('#btnApprovato');
  await page.waitForSelector('.wiz-tit:has-text("Approvato")');
  t('approvato: sola lettura, passi bloccati', await page.isDisabled('#oggetto') && await page.isDisabled('.stepper li:nth-child(1) button') &&
    !(await page.isVisible('#btnEmetti')));
  // ---- storico
  await page.click('#storico summary');
  await page.waitForSelector('.tab-storico tbody tr');
  const sto = await page.textContent('.tab-storico');
  t('storico: emissioni, stato, modifiche campo per campo', sto.includes('emetti revisione') && sto.includes('Approvato') && sto.includes('Oggetto') &&
    sto.includes('Servizio aggiunto') && sto.includes('Cliente – citta'), sto.slice(0, 600));
  await page.screenshot({ path: `${OUT}/22_approvato.png`, fullPage: true });

  // ---- duplica → nuova bozza modificabile
  await page.click('#btnDuplica');
  await page.waitForSelector('#wizNumero:has-text("Bozza PRE-")');
  bz = await bozza(page);
  t('duplica: nuova bozza con gli stessi servizi', bz.id !== idBozza && bz.meta.stato === 'Bozza' && Object.keys(bz.servizi).length === 2 && !(await page.isDisabled('#oggetto')));
  // ---- elimina la bozza duplicata
  page.once('dialog', (d) => d.accept());
  await page.click('#btnElimina');
  await page.waitForSelector('.lista table');
  t('eliminata: si torna all\'elenco e non compare', !(await page.textContent('.lista')).includes(bz.id));
  await page.click('#navCestino');
  await page.waitForSelector('.lista table tbody tr');
  t('Cestino (admin): la bozza eliminata c\'è', (await page.textContent('.lista')).includes(bz.id));

  // ---- BPCF senza dati: emissione bloccata con rimando
  await page.click('#navNuovo');
  await page.waitForSelector('.stepper');
  if (await page.isVisible('#btnNuovo')) await page.click('#btnNuovo');
  await page.waitForSelector('.pillar-card');
  await page.click('.pillar-card[data-pillar="Corporate Finance"]');
  await page.click('.stepper li:nth-child(2) button');
  await page.fill('#clienteQ', 'beta');
  await page.waitForSelector('.result');
  await page.click('.result');
  await page.click('.stepper li:nth-child(3) button');
  await page.click('.ambito-card >> nth=0');
  await page.click('.stepper li:nth-child(4) button');
  await page.waitForSelector('.srv');
  await page.check('.srv input[type=checkbox] >> nth=0');
  await page.fill('.srv-body input[id^=importo]', '5000');
  await page.click('.stepper li:nth-child(5) button');
  await page.waitForSelector('#sezStudio .ent-card');
  await salvato(page);
  t('pagina unica: BPCF incompleta segnalata', (await page.textContent('#sezStudio')).includes('Dati incompleti'));
  t('BPCF: niente CPA nel riepilogo', !(await page.textContent('#riepilogo')).includes('CPA'));
  await page.click('#btnAnteprima');
  await page.waitForSelector('#verificaErrori');
  t('anteprima bloccata con errore sull\'entità', (await page.textContent('#verificaErrori')).includes('BPCF'));

  // ---- telefono
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await login(mobile, 'mario.rossi@test.invalid');
  await mobile.click('#navLista');
  await mobile.waitForSelector('.lista table tbody tr');
  t('telefono: elenco senza scroll orizzontale', (await mobile.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await mobile.screenshot({ path: `${OUT}/24_lista_mobile.png` });
  await mobile.click(`tr:has-text("1/${ANNO}") button:has-text("Apri")`);
  await mobile.waitForSelector('#sezCliente');
  t('telefono: pagina unica senza scroll orizzontale', (await mobile.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await mobile.screenshot({ path: `${OUT}/23_pagina_mobile.png`, fullPage: true });

  // ---- Esci con modifiche non salvate → popup; "Esci senza salvare"
  await page.fill('#oggetto', 'non salvato');
  await page.click('#btnLogout');
  await page.waitForSelector('#popupUscita');
  await page.click('#uscitaPerdi');
  await page.waitForSelector('#email');
  t('logout → login', true);
  await login(page, 'mario.rossi@test.invalid');
  t('rientro: sempre un preventivo nuovo vuoto', (await page.textContent('#wizNumero')) === 'Nuovo preventivo' && !(await bozza(page)).pillar);
  const r = await page.request.post(`${BASE}/api/gas`, { data: { action: 'auth.me', token: 'a'.repeat(64) } });
  t('API: token falso → SESSION_EXPIRED', (await r.json()).error === 'SESSION_EXPIRED');
  t('nessun errore JS in console (CSP compresa)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST E2E PASSATI');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
