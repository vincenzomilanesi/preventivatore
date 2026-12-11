/**
 * Test dell'accesso esclusivo con lista d'attesa (apps-script/Accesso.gs, docs/SPEC_v1_5.md §5) nel simulatore.
 * Il tempo è simulato (Date.now nel contesto dei .gs) per inattività, battito, turno.
 * Uso: node dev/test_accesso.mjs
 */
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createGas, seedSheets } from './gas-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = 'test-secret';
let fails = 0;
const t = (name, cond, extra = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };

function setup(unico = 'Sì') {
  const sh = seedSheets();
  sh.Parametri.forEach((r) => { if (r[0] === 'utente_unico') r[1] = unico; });
  sh.Utenti.push(['anna@test.invalid', 'Anna', 'Prima', 'CL', 'Senior', 'utente', 'Sì']);
  sh.Utenti.push(['bruno@test.invalid', 'Bruno', 'Secondo', 'CL', 'Senior', 'utente', 'Sì']);
  sh.Utenti.push(['carla@test.invalid', 'Carla', 'Terza', 'TAX', 'Senior', 'utente', 'Sì']);
  const g = createGas({ root: ROOT, sheets: sh, props: { PROXY_SECRET: S, ALLOWED_DOMAINS: 'test.invalid' } });
  // orologio simulato per i .gs (le scadenze di cache del simulatore usano l'orologio vero: sessioni sempre valide)
  g.ora = 1_800_000_000_000;
  vm.runInContext('Date.now = function () { return __ora(); };', Object.assign(g.ctx, { __ora: () => g.ora }));
  return g;
}

let g = setup();
const call = (action, payload, token) => g.doPost({ action, payload, token, proxySecret: S });
const login = (email) => { call('auth.requestOtp', { email }); return call('auth.verifyOtp', { email, code: g.lastOtp(email) }).data; };
const min = (n) => { g.ora += n * 60000; };
/** n minuti con la pagina aperta (un battito al minuto, senza attività). */
const aperta = (n, tok) => { let x; for (let i = 0; i < n; i++) { min(1); x = call('accesso.battito', {}, tok); } return x; };

// ---------------------------------------------------------------- pagina di login senza sessione
let r = call('accesso.pubblico', {});
t('login, portale libero: occupato=false, nessun dettaglio', r.ok && r.data.occupato === false && r.data.inCoda === 0 && !('dentro' in r.data));

const A = login('anna@test.invalid');
t('primo utente: dentro', A.accesso.posto === 'dentro' && A.accesso.dentro.email === 'anna@test.invalid', JSON.stringify(A.accesso));
t('chi è dentro lavora (app.bootstrap ok, con vista accesso)', (r = call('app.bootstrap', {}, A.token)).ok && r.data.accesso.posto === 'dentro' && r.data.accesso.scadeTra > 29 * 60000);

r = call('accesso.pubblico', {});
t('login senza e-mail: solo "in uso" e numero in coda, nessuna e-mail', r.data.occupato && r.data.inCoda === 0 && !r.data.dentro && !JSON.stringify(r.data).includes('@'));
r = call('accesso.pubblico', { email: 'chiunque@altro.example' });
t('e-mail di un altro dominio: nessun dettaglio', !r.data.dentro && !JSON.stringify(r.data).includes('@'));
r = call('accesso.pubblico', { email: 'nuovo@test.invalid' });
t('e-mail dello Studio: chi è dentro con nome, cognome, e-mail e da quando', r.data.dentro && r.data.dentro.email === 'anna@test.invalid' &&
  r.data.dentro.nome === 'Anna' && r.data.dentro.cognome === 'Prima' && /^\d{4}-/.test(r.data.dentro.da));

const B = login('bruno@test.invalid');
t('secondo utente: in coda, posizione 1', B.accesso.posto === 'coda' && B.accesso.posizione === 1 && B.accesso.dentro.email === 'anna@test.invalid');
t('chi è in coda non lavora: POSTO_OCCUPATO', call('app.bootstrap', {}, B.token).error === 'POSTO_OCCUPATO' &&
  call('preventivi.lista', {}, B.token).error === 'POSTO_OCCUPATO');
t('chi è in coda vede il battito', (r = call('accesso.battito', {}, B.token)).ok && r.data.posto === 'coda' && r.data.coda.length === 1);
const C = login('carla@test.invalid');
t('terzo utente: posizione 2', C.accesso.posto === 'coda' && C.accesso.posizione === 2);
t('login con e-mail: coda visibile nell\'ordine', (r = call('accesso.pubblico', { email: 'x@test.invalid' })).data.coda.map((c) => c.email).join(',') === 'bruno@test.invalid,carla@test.invalid');
t('non admin non può forzare l\'uscita', call('accesso.forza', {}, B.token).error === 'FORBIDDEN');

// ---------------------------------------------------------------- uscita con Esci → chiamato il primo
const mailPrima = g.mails.length;
call('auth.logout', {}, A.token);
r = call('accesso.battito', {}, B.token);
t('Esci: il primo della coda è chiamato', r.data.posto === 'chiamato' && r.data.turnoTra > 4 * 60000 && !r.data.dentro);
const mail = g.mails.slice(mailPrima).find((m) => m.to === 'bruno@test.invalid');
t('mail "è il tuo turno" al chiamato (una sola)', !!mail && /turno/.test(mail.subject) && g.mails.slice(mailPrima).length === 1);
t('mentre Bruno è chiamato Carla non entra', call('app.bootstrap', {}, C.token).error === 'POSTO_OCCUPATO' && call('accesso.entra', {}, C.token).data.posto === 'coda');
r = call('accesso.entra', {}, B.token);
t('Entra ora: Bruno dentro, Carla prima in coda', r.data.posto === 'dentro' && r.data.coda.length === 1 && r.data.coda[0].email === 'carla@test.invalid');
t('Bruno lavora', call('preventivi.lista', {}, B.token).ok);
t('la vecchia sessione di Anna non lavora più', call('app.bootstrap', {}, A.token).error === 'SESSION_EXPIRED');

// ---------------------------------------------------------------- inattività
r = aperta(29, B.token);                             // pagina aperta ma nessuna azione
t('battito senza attività non rinnova: scade tra ~1 min', r.data.posto === 'dentro' && r.data.scadeTra <= 60000 && r.data.scadeTra > 0, String(r.data.scadeTra));
r = call('accesso.battito', { attivo: true }, B.token);
t('"Resto dentro" / attività nella pagina: inattività azzerata', r.data.scadeTra === 30 * 60000);
r = aperta(31, B.token);
t('30 min senza attività: Bruno fuori, Carla chiamata', r.data.posto === 'fuori' && r.data.coda[0].email === 'carla@test.invalid' && r.data.coda[0].chiamato);
t('Bruno fuori: POSTO_OCCUPATO (Carla ha il turno)', call('preventivi.lista', {}, B.token).error === 'POSTO_OCCUPATO');

// ---------------------------------------------------------------- turno scaduto → successivo; posto libero → rientro da soli
r = call('accesso.entra', {}, B.token);
t('Bruno si rimette in coda dietro Carla', r.data.posto === 'coda' && r.data.posizione === 2);
r = aperta(6, B.token);
t('Carla non entra in 5 min: tolta, chiamato Bruno', r.data.posto === 'chiamato' && r.data.coda.length === 1);
t('Bruno chiamato entra anche con un\'azione qualsiasi', call('preventivi.lista', {}, B.token).ok && call('accesso.battito', {}, B.token).data.posto === 'dentro');

// ---------------------------------------------------------------- pagina chiusa (nessun battito), ricarica
const D = login('carla@test.invalid');
t('Carla di nuovo in coda', D.accesso.posto === 'coda');
call('accesso.lascia', {}, B.token);                 // chiusura/ricarica della scheda
r = call('accesso.battito', {}, D.token);
t('subito dopo "lascia" il posto è ancora di Bruno (ricarica)', r.data.dentro && r.data.dentro.email === 'bruno@test.invalid');
r = aperta(2, D.token);
t('pagina chiusa: dopo ~1 min il posto passa a Carla', r.data.posto === 'chiamato');
call('accesso.entra', {}, D.token);
min(6); g.ctx.controllaAccessi();
t('trigger ogni minuto: 6 min senza battito → Carla fuori, posto libero', !JSON.parse(g.ctx.PropertiesService.getScriptProperties().getProperty('ACCESSO_STATO')).dentro);
t('posto libero e coda vuota: si rientra da soli', call('preventivi.lista', {}, D.token).ok);

// ---------------------------------------------------------------- admin
const M = login('mario.rossi@test.invalid');
t('admin in coda', M.accesso.posto === 'coda');
r = call('accesso.forza', {}, M.token);
t('admin forza l\'uscita: chiamato (primo in coda)', r.ok && r.data.posto === 'chiamato' && g.ctx.readTable_('Log').some((x) => /uscita forzata/.test(x.DETTAGLIO)));
g.answers.push('YES');
g.ctx.menuLiberaAccesso();
t('menu Libera accesso senza nessuno dentro: messaggio', /Nessun utente dentro/.test(g.alerts[g.alerts.length - 1].title));
t('stesso utente da un altro PC: riprende il proprio posto, il vecchio token no', (() => {
  call('accesso.entra', {}, M.token);
  const M2 = login('mario.rossi@test.invalid');
  return M2.accesso.posto === 'dentro' && call('preventivi.lista', {}, M.token).error === 'POSTO_OCCUPATO' && call('preventivi.lista', {}, M2.token).ok;
})());

// ---------------------------------------------------------------- setup e parametro
g.ctx.installaTriggerAccessi_();
t('trigger installato una volta sola', g.ctx.installaTriggerAccessi_().startsWith('✔') && g.triggers.length === 1 && g.triggers[0].min === 1);
g = setup('No');
const a = login('anna@test.invalid'), b = login('bruno@test.invalid');
t('utente_unico = No: tutti dentro, nessun limite', a.accesso.posto === 'dentro' && b.accesso.posto === 'dentro' &&
  call('preventivi.lista', {}, a.token).ok && call('preventivi.lista', {}, b.token).ok);

console.log(fails ? `\n✖ ${fails} test falliti` : '\nESITO: TUTTI I TEST PASSATI');
process.exit(fails ? 1 : 0);
