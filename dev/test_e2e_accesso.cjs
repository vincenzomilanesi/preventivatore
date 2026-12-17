/**
 * Collaudo end-to-end dell'accesso esclusivo con lista d'attesa (SPEC v1.5 §5) con due browser separati.
 * Prerequisito: DEV_UTENTE_UNICO=1 node dev/server.mjs 8787 appena avviato. Uso: node dev/test_e2e_accesso.cjs [cartella]
 * Dura ~3 minuti: la pagina d'attesa si aggiorna ogni 30 s e il battito di chi è dentro è ogni 60 s.
 */
const { chromium } = require('playwright');
const BASE = 'http://localhost:8787';
const OUT = process.argv[2] || '.';
let fails = 0;
const t = (n, c, extra) => { console.log(`${c ? '✔' : '✖'} ${n}${extra ? '  ' + extra : ''}`); if (!c) fails++; };

async function otp(page, email) {
  await page.fill('#email', email);
  await page.click('button[type=submit]');
  await page.waitForSelector('#otp');
  const { otp: code } = await (await page.request.get(`${BASE}/__dev/otp?email=${email}`)).json();
  await page.fill('#otp', code);
  await page.click('button[type=submit]');
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const nuova = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error' && !/409|403|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    return p;
  };
  const A = await nuova(), B = await nuova();

  // ---- portale libero: entra Mario (admin)
  await A.goto(BASE);
  await A.waitForSelector('#accessoInfo');
  t('login: "Portale libero."', (await A.textContent('#accessoInfo')).includes('Portale libero'));
  await otp(A, 'mario.rossi@test.invalid');
  await A.waitForSelector('.stepper');
  t('Mario dentro', true);

  // ---- Bruno: login senza e-mail → solo "in uso"; dopo l'e-mail → chi è dentro
  await B.goto(BASE);
  await B.waitForSelector('#accessoInfo');
  const pub = await B.textContent('#accessoInfo');
  t('login senza e-mail: "in uso", nessuna e-mail mostrata', /in uso/i.test(pub) && !pub.includes('@'), pub);
  t('login senza e-mail: "Nessuno in coda: inserisci la tua e-mail per vedere il nome"',
    pub.includes('Portale in uso da un collega. Nessuno in coda: inserisci la tua e-mail per vedere il nome.'), pub);
  // codice sbagliato → "Richiedi un nuovo codice" (niente "Usa un'altra e-mail"), il vecchio codice non vale più
  await B.fill('#email', 'bruno.head@test.invalid');
  await B.click('button[type=submit]');
  await B.waitForSelector('#otp');
  const vecchio = (await (await B.request.get(`${BASE}/__dev/otp?email=bruno.head@test.invalid`)).json()).otp;
  await B.fill('#otp', vecchio === '000000' ? '111111' : '000000');
  await B.click('button[type=submit]');
  await B.waitForSelector('.msg:has-text("Codice non corretto")');
  t('codice sbagliato: "Richiedi un nuovo codice", nessun "Usa un\'altra e-mail"', await B.isVisible('#btnNuovoCodice') &&
    !(await B.locator('text=altra e-mail').count()));
  await B.click('#btnNuovoCodice');
  await B.waitForSelector('.msg:has-text("Nuovo codice inviato")');
  const nuovoCod = (await (await B.request.get(`${BASE}/__dev/otp?email=bruno.head@test.invalid`)).json()).otp;
  t('nuovo codice inviato alla stessa e-mail', !!nuovoCod);
  await B.fill('#otp', nuovoCod);
  await B.click('button[type=submit]');
  await B.waitForSelector('#paginaAttesa');
  const att = await B.textContent('#paginaAttesa');
  t('dopo il codice: pagina d\'attesa, posizione 1, chi è dentro (nome ed e-mail)', att.includes('posizione 1') && att.includes('Mario Rossi') &&
    att.includes('mario.rossi@test.invalid'), att.slice(0, 200));
  t('in attesa: niente menu né Esci in testata', !(await B.isVisible('#menuBox')) && !(await B.isVisible('#btnLogout')));
  t('in attesa (non admin): nessun "Fai uscire"', !(await B.isVisible('#btnForza')));
  await B.screenshot({ path: `${OUT}/a01_attesa.png` });

  // ---- Mario esce → Bruno chiamato (pagina aggiornata entro 30 s), Entra ora
  await A.click('#btnLogout');
  await A.waitForSelector('#email');
  await B.waitForSelector('#btnEntraOra', { timeout: 40000 });
  t('Mario esce: Bruno vede "È il tuo turno"', (await B.textContent('#paginaAttesa')).includes('È il tuo turno') && (await B.title()).startsWith('▶'));
  await B.screenshot({ path: `${OUT}/a02_turno.png` });
  await B.click('#btnEntraOra');
  await B.waitForSelector('.stepper');
  t('Bruno entra: preventivo nuovo, titolo ripristinato', (await B.textContent('#wizNumero')) === 'Nuovo preventivo' && !(await B.title()).startsWith('▶'));

  // ---- avviso di inattività (risposta del battito ritoccata: scade tra 1 minuto)
  await B.route('**/api/gas', async (route) => {
    const body = route.request().postData() || '';
    if (!body.includes('accesso.battito')) return route.continue();
    const r = await route.fetch();
    const j = await r.json();
    if (j.ok && j.data.posto === 'dentro') j.data.scadeTra = 60000;
    return route.fulfill({ response: r, json: j });
  });
  await B.waitForSelector('#avvisoInattivita', { timeout: 70000 });
  t('avviso "Sei ancora qui?" con Resto dentro', (await B.textContent('#avvisoInattivita')).includes('Sei ancora qui'));
  await B.screenshot({ path: `${OUT}/a03_inattivita.png` });
  await B.unroute('**/api/gas');
  await B.click('#btnRestoDentro');
  await B.waitForSelector('#avvisoInattivita', { state: 'detached' });
  t('Resto dentro: avviso chiuso, si continua', await B.isVisible('.stepper'));

  // ---- Mario rientra: in coda; da admin fa uscire Bruno ed entra
  await A.goto(BASE);
  await otp(A, 'mario.rossi@test.invalid');
  await A.waitForSelector('#paginaAttesa');
  t('Mario in coda, vede "Fai uscire Bruno"', (await A.textContent('#paginaAttesa')).includes('posizione 1') && await A.isVisible('#btnForza'));
  A.once('dialog', (d) => d.accept());
  await A.click('#btnForza');
  await A.waitForSelector('#btnEntraOra');
  await A.click('#btnEntraOra');
  await A.waitForSelector('.stepper');
  t('Mario entra dopo l\'uscita forzata', true);

  // ---- Bruno, fuori, prova a lavorare → pagina d'attesa
  await B.click('#navLista');
  await B.waitForSelector('#paginaAttesa');
  t('Bruno fuori: alla prima azione pagina d\'attesa con "Mettiti in coda"', await B.isVisible('#btnInCoda') &&
    (await B.textContent('#paginaAttesa')).includes('Mario Rossi'));
  await B.click('#btnInCoda');
  await B.waitForSelector('#accessoPosizione');
  t('Bruno di nuovo in coda (posizione 1)', (await B.textContent('#accessoPosizione')).includes('posizione 1'));
  await B.click('#btnEsciCoda');
  await B.waitForSelector('#email');
  t('Esci dalla coda → login', true);

  t('nessun errore JS', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST E2E ACCESSO PASSATI');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
