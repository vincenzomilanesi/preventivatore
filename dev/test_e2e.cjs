/**
 * Collaudo end-to-end nel browser: pagina → Pages Function vera → Apps Script simulato (redirect 302 incluso).
 * Prerequisito: node dev/server.mjs 8787 in esecuzione. Uso: node dev/test_e2e.cjs [cartella_screenshot]
 */
const { chromium } = require('playwright');
const BASE = 'http://localhost:8787';
const OUT = process.argv[2] || '.';
let fails = 0;
const t = (n, c) => { console.log(`${c ? '✔' : '✖'} ${n}`); if (!c) fails++; };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(BASE);
  t('vista login', await page.isVisible('#email'));
  t('login: niente "Esci" in testata', !(await page.isVisible('#btnLogout')));
  t('logo in testata caricato', await page.evaluate(() => { const i = document.querySelector('.brand-logo'); return i.complete && i.naturalWidth > 0; }));
  await page.screenshot({ path: `${OUT}/01_login.png` });

  await page.fill('#email', 'nome@gmail.com');
  await page.click('button[type=submit]');
  await page.waitForSelector('.msg:has-text("e-mail dello Studio")');
  t('dominio esterno rifiutato con messaggio', true);

  await page.fill('#email', 'mario.rossi@test.invalid');
  await page.click('button[type=submit]');
  await page.waitForSelector('#otp');
  t('vista codice', true);
  await page.fill('#otp', '000001');
  await page.click('button[type=submit]');
  await page.waitForSelector('.msg:has-text("Codice non corretto")');
  t('codice errato segnalato', true);
  const { otp } = await (await page.request.get(`${BASE}/__dev/otp?email=mario.rossi@test.invalid`)).json();
  await page.fill('#otp', otp);
  await page.click('button[type=submit]');
  await page.waitForSelector('.stepper');
  t('home con stepper', (await page.locator('.stepper li').count()) === 7);
  t('nome utente in testata', (await page.textContent('#userName')).includes('Mario Rossi'));
  t('versioni in piè di pagina', /server [0-9.]+ · catalogo \d{8}-\d{6}/.test(await page.textContent('#versionInfo')));
  await page.screenshot({ path: `${OUT}/02_home.png` });

  // ---- passo Pillar (catalogo reale pubblicato dal server di sviluppo)
  await page.waitForSelector('.pillar-card');
  t('passo Pillar: 3 pillar nell\'ordine del catalogo', (await page.locator('.p-nome').allTextContents()).join('|') ===
    'Legal & Corporate|Tax & Cross-border|Corporate Finance');
  t('numero servizi per pillar', (await page.locator('.p-meta').allTextContents()).join('|') === '20 servizi|32 servizi|16 servizi');
  t('nessun pillar selezionato all\'inizio', (await page.locator('.pillar-card[aria-pressed="true"]').count()) === 0);
  await page.click('.pillar-card[data-pillar="Tax & Cross-border"]');
  await page.waitForSelector('.pillar-card[aria-pressed="true"]');
  t('pillar scelto evidenziato', (await page.getAttribute('.pillar-card[aria-pressed="true"]', 'data-pillar')) === 'Tax & Cross-border');
  let bz = JSON.parse(await page.evaluate(() => localStorage.getItem('prv_draft_v1')));
  t('bozza: pillar + versione catalogo', bz.pillar.nome === 'Tax & Cross-border' && /^\d{8}-\d{6}$/.test(bz.pillar.versione));
  await page.screenshot({ path: `${OUT}/02b_pillar.png` });
  await page.reload();
  await page.waitForSelector('.pillar-card[aria-pressed="true"]');
  t('dopo ricarica: pillar conservato', (await page.getAttribute('.pillar-card[aria-pressed="true"]', 'data-pillar')) === 'Tax & Cross-border');
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('prv_draft_v1')); d.pillar.nome = 'Pillar Rimosso'; localStorage.setItem('prv_draft_v1', JSON.stringify(d)); });
  await page.reload();
  await page.waitForSelector('#pillarAvviso');
  t('pillar non più nel catalogo: avviso e nessuna selezione', (await page.textContent('#pillarAvviso')).includes('Pillar Rimosso') &&
    (await page.locator('.pillar-card[aria-pressed="true"]').count()) === 0);
  await page.click('.pillar-card[data-pillar="Legal & Corporate"]');
  await page.waitForSelector('.pillar-card[aria-pressed="true"][data-pillar="Legal & Corporate"]');
  t('nuova scelta toglie l\'avviso', (await page.locator('#pillarAvviso').count()) === 0);

  // ---- passo Cliente
  await page.click('text=Avanti →');
  t('passo Cliente con campo di ricerca', (await page.textContent('.step h1')) === 'Cliente' && await page.isVisible('#clienteQ'));
  await page.fill('#clienteQ', 'a');
  await page.waitForTimeout(500);
  t('1 carattere: nessuna ricerca', (await page.locator('.result').count()) === 0);
  await page.fill('#clienteQ', 'alfa');
  await page.waitForSelector('.result');
  const nomi = await page.locator('.r-nome').allTextContents();
  t('ricerca "alfa": 3 risultati nell\'ordine giusto', nomi.join('|') === 'Alfa|Alfa Meccanica Srl|Gamma Alfabeto SpA');
  t('conteggio risultati', /3 clienti trovati/.test(await page.textContent('#clienteStatus')));
  await page.fill('#clienteQ', 'zzzz nessuno');
  await page.waitForSelector('#clienteStatus:has-text("Nessun cliente")');
  t('nessun risultato segnalato', (await page.locator('.result').count()) === 0);
  await page.fill('#clienteQ', 'bruno.verdi@alfa.test.invalid');
  await page.waitForSelector('.r-meta:has-text("referente: Bruno Verdi")');
  t('ricerca per e-mail del referente', (await page.locator('.result').count()) === 1 &&
    (await page.textContent('.r-meta')).includes('cliente con pratiche'));
  await page.screenshot({ path: `${OUT}/04_cliente_ricerca.png` });
  await page.click('.result');
  await page.waitForSelector('#clienteScelto h2');
  t('cliente scelto: dati mostrati', (await page.textContent('#clienteScelto h2')) === 'Alfa Meccanica Srl' &&
    (await page.textContent('.dati')).includes('01234567897') && (await page.textContent('.dati')).includes('Cliente con pratiche'));
  t('referenti nel menu', (await page.locator('#clienteReferente option').count()) === 3);
  await page.selectOption('#clienteReferente', 'REF-000002');
  await page.screenshot({ path: `${OUT}/05_cliente_scelto.png` });
  const draft = await page.evaluate(() => localStorage.getItem('prv_draft_v1'));
  t('bozza: solo ID, nessun dato del cliente', /CLI-000001/.test(draft) && /REF-000002/.test(draft) && !/Alfa|0123|Verdi/.test(draft));
  await page.reload();
  await page.waitForSelector('#clienteScelto h2');
  t('dopo ricarica: cliente e referente conservati', (await page.inputValue('#clienteReferente')) === 'REF-000002');
  await page.click('#btnCambiaCliente');
  t('cambia cliente → di nuovo la ricerca', await page.isVisible('#clienteQ'));
  await page.fill('#clienteQ', 'neri');
  await page.waitForSelector('.r-meta:has-text("persona fisica")');
  await page.click('.result');
  await page.waitForSelector('#clienteScelto h2');
  t('cliente persona senza referenti', (await page.textContent('#clienteScelto')).includes('Nessun referente') &&
    (await page.textContent('.dati')).includes('RSSMRA80A01H501U'));

  await page.click('text=Avanti →');
  t('navigazione passi', (await page.textContent('.step h1')) === 'Ambito');
  await page.reload();
  await page.waitForSelector('.stepper');
  t('dopo ricarica: sessione e passo conservati', (await page.textContent('.step h1')) === 'Ambito');

  // ---- passo Ambito (pillar Legal & Corporate)
  await page.waitForSelector('.ambito-card');
  t('ambiti del pillar (10)', (await page.locator('.ambito-card').count()) === 10);
  await page.click('.ambito-card[data-ambito="Contrattualistica commerciale"]');
  await page.waitForSelector('.ambito-card[aria-pressed="true"]');
  await page.click('.ambito-card[data-ambito="Operazioni straordinarie"]');
  await page.waitForSelector('#ambitoStato:has-text("2 ambiti")');
  t('due ambiti scelti', (await page.locator('.ambito-card[aria-pressed="true"]').count()) === 2);
  await page.screenshot({ path: `${OUT}/07_ambito.png` });

  // ---- passo Servizi
  await page.click('text=Avanti →');
  await page.waitForSelector('.srv');
  t('servizi raggruppati per ambito (2 gruppi, 7 servizi)', (await page.locator('.amb-gruppo').count()) === 2 && (await page.locator('.srv').count()) === 7);
  t('riepilogo vuoto', (await page.textContent('#riepilogo')).includes('Servizi0'));
  await page.check('#chk-ICL-RED');
  await page.waitForSelector('.srv[data-id="ICL-RED"] .srv-body');
  t('servizio scelto: modalità, attività e importo', await page.isVisible('#importo-ICL-RED') &&
    (await page.locator('.srv[data-id="ICL-RED"] .att li').count()) > 0);
  await page.fill('#importo-ICL-RED', '1500');
  await page.waitForSelector('[data-budget="ICL-RED"]:has-text("1.500,00")');
  t('totale a corpo nel riepilogo', /Totale1\.500,00/.test((await page.textContent('#riepilogo')).replace(/\s/g, '')));
  const sid2 = await page.getAttribute('.amb-gruppo:nth-of-type(2) .srv >> nth=0', 'data-id');
  await page.check(`#chk-${sid2}`);
  await page.waitForSelector(`.srv[data-id="${sid2}"] .srv-body`);
  await page.click(`.srv[data-id="${sid2}"] .modalita label:has-text("Time & Material")`);
  await page.waitForSelector(`#tariffa-${sid2}`);
  const oreMin0 = await page.inputValue(`#oreMin-${sid2}`);
  t('T&M: ore precompilate dal catalogo', oreMin0 !== '' && Number(oreMin0) > 0);
  await page.fill(`#tariffa-${sid2}`, '200');
  await page.waitForSelector(`[data-budget="${sid2}"]:has-text("Budget stimato")`);
  t('T&M: budget = tariffa × ore', (await page.textContent(`[data-budget="${sid2}"]`)).includes(new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, useGrouping: 'always' }).format(200 * Number(oreMin0))));
  const opz = page.locator(`.srv[data-id="${sid2}"] .att input[type=checkbox]`);
  if (await opz.count()) {
    await opz.first().check();
    await page.waitForSelector(`.srv[data-id="${sid2}"] .a-qta`);
    t('attività opzionale: ore aggiornate', Number(await page.inputValue(`#oreMax-${sid2}`)) >= Number(oreMin0));
  }
  await page.fill(`#oreMin-${sid2}`, '1');
  await page.fill(`#oreMax-${sid2}`, '2');
  await page.waitForSelector(`[data-budget="${sid2}"]:has-text("400,00")`);
  t('ore modificate a mano → ripristino disponibile', await page.isVisible(`.srv[data-id="${sid2}"] button.link`));
  t('riepilogo: corpo + T&M', /Totale1\.700,00€–1\.900,00€/.test((await page.textContent('#riepilogo')).replace(/\s/g, '')));
  await page.screenshot({ path: `${OUT}/08_servizi.png`, fullPage: true });
  await page.reload();
  await page.waitForSelector('.srv.scelto');
  t('dopo ricarica: servizi e importi conservati', (await page.locator('.srv.scelto').count()) === 2 &&
    (await page.inputValue('#importo-ICL-RED')) === '1500' && (await page.inputValue(`#oreMax-${sid2}`)) === '2');
  bz = JSON.parse(await page.evaluate(() => localStorage.getItem('prv_draft_v1')));
  t('bozza: solo ID e valori inseriti', Object.keys(bz.servizi).length === 2 && !JSON.stringify(bz).includes('Redazione'));
  // togliere un ambito con servizi scelti chiede conferma e li toglie
  await page.click('.stepper li:nth-child(3) button');
  await page.waitForSelector('.ambito-card[aria-pressed="true"]');
  page.once('dialog', (dlg) => dlg.accept());
  await page.click('.ambito-card[data-ambito="Operazioni straordinarie"]');
  await page.waitForSelector('#ambitoStato:has-text("1 ambito")');
  bz = JSON.parse(await page.evaluate(() => localStorage.getItem('prv_draft_v1')));
  t('ambito tolto: servizi relativi tolti dalla bozza', Object.keys(bz.servizi).join() === 'ICL-RED');
  // cambio pillar azzera ambiti e servizi
  await page.click('.stepper li:nth-child(1) button');
  await page.click('.pillar-card[data-pillar="Corporate Finance"]');
  await page.waitForSelector('.pillar-card[aria-pressed="true"][data-pillar="Corporate Finance"]');
  bz = JSON.parse(await page.evaluate(() => localStorage.getItem('prv_draft_v1')));
  t('cambio pillar: ambiti e servizi azzerati', !bz.ambiti && !bz.servizi);
  await page.click('.stepper li:nth-child(4) button');
  await page.waitForSelector('#stepAvviso');
  t('servizi senza ambito → rimando al passo Ambito', (await page.textContent('#stepAvviso')).includes('ambito'));

  // ---- Corporate Finance (BPCF): dati entità incompleti → conferma bloccata
  await page.click('.stepper li:nth-child(3) button');
  await page.click('.ambito-card >> nth=0');
  await page.click('.stepper li:nth-child(4) button');
  await page.waitForSelector('.srv');
  await page.check('.srv input[type=checkbox] >> nth=0');
  await page.fill('.srv-body input[id^=importo]', '5000');
  await page.click('.stepper li:nth-child(6) button');
  await page.waitForSelector('.ent-card');
  t('Dati Studio: BPCF incompleta segnalata', (await page.textContent('.ent-card[data-entita="BPCF Srl"]')).includes('Dati incompleti'));
  await page.click('.stepper li:nth-child(7) button');
  await page.waitForSelector('#verificaErrori');
  t('Verifica: errore sull\'entità BPCF, niente conferma', (await page.textContent('#verificaErrori')).includes('BPCF') && !(await page.isVisible('#btnConferma')));
  await page.click('#verificaErrori button.link');
  t('"Vai al passo" porta a Dati Studio', (await page.textContent('.step h1')) === 'Dati Studio');

  // ---- flusso completo SLB fino alla conferma
  await page.click('.stepper li:nth-child(1) button');
  await page.click('.pillar-card[data-pillar="Legal & Corporate"]');
  await page.waitForSelector('.pillar-card[aria-pressed="true"][data-pillar="Legal & Corporate"]');
  await page.click('.stepper li:nth-child(2) button');
  await page.waitForSelector('#clienteScelto h2');
  await page.click('#btnCambiaCliente');
  await page.fill('#clienteQ', 'alfa meccanica');
  await page.waitForSelector('.result');
  await page.click('.result');
  await page.waitForSelector('#clienteReferente');
  await page.selectOption('#clienteReferente', 'REF-000001');
  await page.click('.stepper li:nth-child(3) button');
  await page.click('.ambito-card[data-ambito="Contrattualistica commerciale"]');
  await page.click('.stepper li:nth-child(4) button');
  await page.waitForSelector('#chk-ICL-RED');
  await page.check('#chk-ICL-RED');
  await page.fill('#importo-ICL-RED', '2400');
  await page.check('#chk-ICL-NEG');
  await page.click('.srv[data-id="ICL-NEG"] .modalita label:has-text("Time & Material")');
  await page.fill('#tariffa-ICL-NEG', '180');
  // ---- Note
  await page.click('.stepper li:nth-child(5) button');
  await page.waitForSelector('#noteEditor');
  await page.click('#noteEditor');
  await page.keyboard.type('Tempi di consegna: ');
  await page.click('.toolbar button[title=Grassetto]');
  await page.keyboard.type('10 giorni lavorativi');
  await page.click('.toolbar button[title=Grassetto]');
  await page.keyboard.type(' dalla ricezione dei documenti.');
  t('note: contatore caratteri', /\d+ \/ 1000 caratteri/.test(await page.textContent('#noteContatore')));
  bz = JSON.parse(await page.evaluate(() => localStorage.getItem('prv_draft_v1')));
  t('note: HTML ripulito nella bozza', /<b>10 giorni lavorativi<\/b>/.test(bz.note) && !/style=|class=/.test(bz.note));
  await page.evaluate(() => { const e = document.getElementById('noteEditor'); e.focus(); });
  await page.keyboard.press('End');
  await page.evaluate(() => document.execCommand('insertText', false, ' ' + 'x'.repeat(1000)));
  t('note oltre 1000 caratteri: segnalate', (await page.getAttribute('#noteContatore', 'class')).includes('over'));
  await page.evaluate(() => document.execCommand('undo'));
  await page.waitForFunction(() => !document.getElementById('noteContatore').className.includes('over'));
  // ---- Dati Studio
  await page.click('.stepper li:nth-child(6) button');
  await page.waitForSelector('.ent-card');
  const studio = await page.textContent('#studioBox');
  t('Dati Studio: carta intestata SLB e firmatario capofila', studio.includes('Studio Legale Associato Bacciardi') && studio.includes('01207830413') &&
    studio.includes('Orciari') && studio.includes('Tommaso Mancini'));
  await page.screenshot({ path: `${OUT}/10_studio.png` });
  // ---- Verifica
  await page.click('.stepper li:nth-child(7) button');
  await page.waitForSelector('#btnConferma');
  t('Verifica: tutto a posto e anteprima BOZZA', (await page.textContent('#verificaEsito')).includes('Tutto a posto') &&
    (await page.frameLocator('.doc-frame').locator('.bozza').count()) === 1);
  const fr = page.frameLocator('.doc-frame');
  t('anteprima: cliente, referente, importi, note', (await fr.locator('.testa').textContent()).includes('Alfa Meccanica Srl') &&
    (await fr.locator('.testa').textContent()).includes('Anna Bianchi') && (await fr.locator('.riep').textContent()).includes('2.400,00 €') &&
    (await fr.locator('.note b').textContent()) === '10 giorni lavorativi');
  t('anteprima: font Manrope e logo caricati (CSP ok)', await page.evaluate(async () => {
    const d = document.querySelector('.doc-frame').contentDocument; await d.fonts.ready;
    const img = d.querySelector('.logo img');
    return getComputedStyle(d.body).fontFamily.includes('Manrope') && img.naturalWidth > 0 && getComputedStyle(d.querySelector('h1')).color === 'rgb(34, 40, 56)';
  }));
  await page.screenshot({ path: `${OUT}/11_verifica.png` });
  page.once('dialog', (dlg) => dlg.accept());
  await page.click('#btnConferma');
  await page.waitForSelector('#verificaEsito:has-text("confermato")');
  const numero = (await page.textContent('#verificaEsito')).match(/PRV-\d{4}-\d{4}/)[0];
  t('conferma: numero assegnato e documento definitivo', !!numero && (await page.frameLocator('.doc-frame').locator('.bozza').count()) === 0 &&
    (await page.frameLocator('.doc-frame').locator('.testa .n').textContent()) === numero);
  t('dopo la conferma gli altri passi sono bloccati', await page.isDisabled('.stepper li:nth-child(1) button'));
  // PDF di esempio (stessa pagina che l'utente salva con "Salva PDF")
  const docHtml = await page.evaluate(() => document.querySelector('.doc-frame').srcdoc);
  const pdfPage = await browser.newPage();
  await pdfPage.goto(BASE + '/');
  await pdfPage.setContent(docHtml.replace('<head>', '<head><base href="' + BASE + '/">'), { waitUntil: 'networkidle' });
  await pdfPage.pdf({ path: `${OUT}/${numero}.pdf`, format: 'A4', printBackground: true, preferCSSPageSize: true });
  await pdfPage.screenshot({ path: `${OUT}/12_documento.png`, fullPage: true });
  await pdfPage.close();
  const dlP = page.waitForEvent('download');
  await page.click('button:has-text("Copia d\'archivio")');
  const dl = await dlP;
  t('download copia d\'archivio', dl.suggestedFilename() === numero + '.pdf');
  await page.reload();
  await page.waitForSelector('.doc-frame');
  t('dopo ricarica: documento confermato riaperto da Drive', (await page.frameLocator('.doc-frame').locator('.testa .n').textContent()) === numero);
  page.once('dialog', (dlg) => dlg.accept());
  await page.click('#btnNuovo');
  await page.waitForSelector('.pillar-card');
  bz = JSON.parse(await page.evaluate(() => localStorage.getItem('prv_draft_v1')));
  t('nuovo preventivo: bozza azzerata', !bz.pillar && !bz.servizi && !bz.confermato);

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await mobile.goto(BASE);
  const sw = await mobile.evaluate(() => document.documentElement.scrollWidth);
  t('mobile 390px senza scroll orizzontale', sw <= 390);
  await mobile.screenshot({ path: `${OUT}/03_login_mobile.png` });
  await mobile.fill('#email', 'mario.rossi@test.invalid');
  await mobile.click('button[type=submit]');
  await mobile.waitForSelector('#otp');
  const m = await (await mobile.request.get(`${BASE}/__dev/otp?email=mario.rossi@test.invalid`)).json();
  await mobile.fill('#otp', m.otp);
  await mobile.click('button[type=submit]');
  await mobile.waitForSelector('.pillar-card');
  t('mobile: pillar senza scroll orizzontale', (await mobile.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await mobile.screenshot({ path: `${OUT}/02c_pillar_mobile.png` });
  await mobile.click('.pillar-card[data-pillar="Tax & Cross-border"]');
  await mobile.click('.stepper li:nth-child(3) button');
  await mobile.waitForSelector('.ambito-card');
  await mobile.click('.ambito-card >> nth=0');
  await mobile.click('.stepper li:nth-child(4) button');
  await mobile.waitForSelector('.srv');
  await mobile.check('.srv input[type=checkbox] >> nth=0');
  await mobile.waitForSelector('.srv-body');
  await mobile.click('.srv-body .modalita label >> nth=1');
  await mobile.waitForSelector('.srv-body input[id^=tariffa]');
  t('mobile: servizi senza scroll orizzontale', (await mobile.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await mobile.screenshot({ path: `${OUT}/09_servizi_mobile.png`, fullPage: true });
  await mobile.click('.stepper li:nth-child(2) button');
  await mobile.fill('#clienteQ', 'alfa');
  await mobile.waitForSelector('.result');
  t('mobile: ricerca cliente senza scroll orizzontale', (await mobile.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await mobile.screenshot({ path: `${OUT}/06_cliente_mobile.png` });

  await page.click('#btnLogout');
  await page.waitForSelector('#email');
  t('logout → login', true);
  const r = await page.request.post(`${BASE}/api/gas`, { data: { action: 'auth.me', token: 'a'.repeat(64) } });
  t('API: token falso → SESSION_EXPIRED', (await r.json()).error === 'SESSION_EXPIRED');
  const r2 = await page.request.post(`${BASE}/api/gas`, { data: { action: 'x; drop' } });
  t('proxy: azione malformata → 400', r2.status() === 400);
  t('nessun errore JS in console', errors.length === 0);
  if (errors.length) console.log(errors);
  await browser.close();
  console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST E2E PASSATI');
  process.exit(fails ? 1 : 0);
})();
