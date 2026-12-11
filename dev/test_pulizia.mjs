/**
 * Test del menu "Azzera preventivi di prova" (apps-script/Pulizia.gs, docs/SPEC_v1_5.md §7) nel simulatore:
 * conferma con testo, copia di sicurezza del Registro, cancellazione preventivi/storico/contenuti, file Drive nel
 * cestino, clienti dal portale tolti (importati tenuti), Log svuotato con una riga di traccia, contatori a 0 e
 * numerazione che riparte da 1/AAAA e PRE-000001.
 * Uso: node dev/test_pulizia.mjs   (python3 + openpyxl per il catalogo)
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGas, seedSheets, seedClienti } from './gas-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = 'test-secret';
let fails = 0;
const t = (name, cond, extra = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };
const fx = JSON.parse(execFileSync('python3', ['-I', path.join(ROOT, 'dev/catalogo_fixture.py'), ROOT], { maxBuffer: 64 << 20 }).toString());

const sh = seedSheets();
sh.Utenti.push(['anna@test.invalid', 'Anna', 'Autrice', 'CL', 'Senior', 'utente', 'Sì']);
sh.Parametri.push(['permessi_gerarchia', 'No', '']);
const g = createGas({ root: ROOT, sheets: sh, catalogo: fx.sheets,
  props: { PROXY_SECRET: S, ALLOWED_DOMAINS: 'test.invalid', DB_CATALOGO_ID: 'db', CATALOGO_FOLDER_ID: 'cat', PREVENTIVI_FOLDER_ID: 'prev' } });
seedClienti(g);
const L = g.ctx;
L.pubblicaCatalogo_(L.verificaCatalogo_());
L.writeTable_('Entita', JSON.parse(JSON.stringify(L.ENTITA_PROPOSTA)));
const call = (action, payload, token) => g.doPost({ action, payload, token, proxySecret: S });
const login = (email) => { call('auth.requestOtp', { email }); return call('auth.verifyOtp', { email, code: g.lastOtp(email) }).data.token; };
const tk = login('anna@test.invalid');
const anno = new Date().getFullYear();

const sv = call('catalogo.servizi', { pillar: 'Legal & Corporate' }, tk).data.servizi;
const contenuto = () => ({ pillar: { nome: 'Legal & Corporate' }, ambiti: [sv[0].ambito], cliente: { id: 'CLI-000001' },
  oggetto: 'Prova', servizi: { [sv[0].id]: { modalita: 'Corpo', importo: '1000' } } });

/** Due preventivi, uno emesso (file su Drive). */
function creaProve() {
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const c = call('preventivo.crea', { contenuto: contenuto() }, tk);
    ids.push(c.data);
  }
  const e = call('preventivo.emetti', { id: ids[0].id, versione: ids[0].versione }, tk);
  return { ids, e };
}

let { ids, e } = creaProve();
t('prove create: 2 bozze, una emessa 1/AAAA', ids.length === 2 && e.ok && e.data.numero === `1/${anno}`, JSON.stringify(e).slice(0, 200));
// cliente e referente "dal portale" (come li scriverà la creazione cliente della tranche B)
const cli = L.readTable_('Clienti');
cli.push({ ID_CLIENTE: 'CLI-000099', TIPO: 'azienda', RAGIONE_SOCIALE: 'Prova Portale Srl', PIVA: '01234567897', ORIGINE: 'configuratore', STATO_HUBSPOT: 'da esportare' });
L.writeTable_('Clienti', cli);
const ref = L.readTable_('Referenti');
ref.push({ ID_REFERENTE: 'REF-000099', ID_CLIENTE: 'CLI-000099', NOME: 'Pia', COGNOME: 'Prova', ORIGINE: 'configuratore' });
L.writeTable_('Referenti', ref);
t('prima: il cliente dal portale si trova nella ricerca', call('clienti.search', { q: 'Prova Portale' }, tk).data.risultati.length === 1);
L.log_('INFO', 'test', 'anna@test.invalid', 'riga di log prima della pulizia');

const p = L.pianoAzzeraProve_();
t('anteprima: righe dei 3 fogli, file Drive, clienti/referenti del portale, contatori', p.fogli.RegistroPreventivi === 2 &&
  p.fogli.PreventiviContenuti === 2 && p.fogli.StoricoPreventivi > 2 && p.file === 3 && p.clienti === 1 && p.referenti === 1 &&
  p.log > 0 && p.contatori.some((x) => x === `PRV-${anno} = 1`) && p.contatori.some((x) => x === 'PRE = 2'), JSON.stringify(p));

// conferma sbagliata e annulla: nessuna modifica
g.answers.push('azzera');
L.menuAzzeraProve();
t('conferma diversa da AZZERA → nessuna modifica', L.readTable_('RegistroPreventivi').length === 2 && g.copies.length === 0 &&
  /Nessuna modifica/.test(g.alerts[g.alerts.length - 1].title || g.alerts[g.alerts.length - 1].msg || ''));
g.answers.push(null);
const nAlert = g.alerts.length;
L.menuAzzeraProve();
t('Annulla → nessuna modifica, nessun altro messaggio', L.readTable_('RegistroPreventivi').length === 2 && g.alerts.length === nAlert + 1);

// conferma corretta
g.answers.push('AZZERA');
L.menuAzzeraProve();
const fine = g.alerts[g.alerts.length - 1];
t('pulizia eseguita con messaggio finale', fine.title === 'Pulizia eseguita' && fine.msg.includes(`1/${anno}`), fine.title + ' ' + (fine.msg || '').slice(0, 120));
t('copia di sicurezza del Registro fatta PRIMA (contiene preventivi e Log)', g.copies.length === 1 &&
  /^Preventivatore_Registro_backup_\d{8}-\d{6}$/.test(g.copies[0].name) && g.copies[0].data.RegistroPreventivi.length === 3 &&
  g.copies[0].data.Log.some((r) => r[4] === 'riga di log prima della pulizia'));
t('preventivi, contenuti e storico vuoti', ['RegistroPreventivi', 'PreventiviContenuti', 'StoricoPreventivi'].every((n) => L.readTable_(n).length === 0));
t('file dei preventivi nel cestino di Drive', [...g.driveFiles.values()].filter((f) => f.folder && f.folder.startsWith('Preventivi/')).every((f) => f.trashed));
const cli2 = L.readTable_('Clienti'), ref2 = L.readTable_('Referenti');
t('clienti/referenti dal portale tolti, importati tenuti', !cli2.some((c) => c.ID_CLIENTE === 'CLI-000099') && cli2.length === 5 &&
  !ref2.some((r) => r.ID_REFERENTE === 'REF-000099') && ref2.length === 3);
t('ricerca: il cliente tolto non si trova più', call('clienti.search', { q: 'Prova Portale' }, tk).data.risultati.length === 0);
const cnt = L.readTable_('Contatori');
t('contatori PRV-AAAA e PRE a 0', cnt.find((r) => r.CHIAVE === `PRV-${anno}`).VALORE === '0' && cnt.find((r) => r.CHIAVE === 'PRE').VALORE === '0');
const log = L.readTable_('Log');
t('Log svuotato: resta solo la riga della pulizia', log.length === 1 && log[0].AZIONE === 'admin.azzeraProve' && log[0].DETTAGLIO.includes('backup'), JSON.stringify(log).slice(0, 200));
t('Utenti, Parametri, Entita intatti', L.readTable_('Utenti').length === 3 && L.param_('permessi_gerarchia') === 'No' && L.readTable_('Entita').length === 2);

// la numerazione riparte
({ ids, e } = creaProve());
t('dopo la pulizia: PRE-000001 e numero 1/AAAA', ids[0].id === 'PRE-000001' && e.ok && e.data.numero === `1/${anno}`, ids[0].id + ' ' + (e.data && e.data.numero));
t('i file nuovi su Drive non sono nel cestino', [...g.driveFiles.values()].filter((f) => f.folder && !f.trashed).length === 3);
t('rilanciabile (seconda pulizia)', (g.answers.push('AZZERA'), L.menuAzzeraProve(), L.readTable_('RegistroPreventivi').length === 0 && g.copies.length === 2));

console.log(fails ? `\n✖ ${fails} test falliti` : '\nESITO: TUTTI I TEST PASSATI');
process.exit(fails ? 1 : 0);
