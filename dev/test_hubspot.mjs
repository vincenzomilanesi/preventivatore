/**
 * Test della tranche B (SPEC v1.5): cliente nuovo, completa anagrafica, export HubSpot a lotti, pulizia dei clienti senza
 * P.IVA né CF, import che non perde gli aggiornamenti in attesa. Dati inventati (dominio test.invalid).
 * Uso: node dev/test_hubspot.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGas, seedSheets, seedClienti } from './gas-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = 'test-secret';
let fails = 0;
const t = (name, cond, extra = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };

const sheets = seedSheets();
sheets.Utenti.push(['lucia.verdi@test.invalid', 'Lucia', 'Verdi', 'CL', 'Senior', 'utente', 'Sì']);
const g = createGas({ root: ROOT, props: { PROXY_SECRET: S, ALLOWED_DOMAINS: 'test.invalid' }, sheets });
seedClienti(g);
const L = g.ctx;
const call = (action, payload, token) => g.doPost({ action, payload, token, proxySecret: S });
const login = (email) => { call('auth.requestOtp', { email }); return call('auth.verifyOtp', { email, code: g.lastOtp(email) }).data.token; };
const tok = login('mario.rossi@test.invalid');
const tokU = login('lucia.verdi@test.invalid');
const riga = (sh, col, v) => L.readTable_(sh).find((o) => o[col] === v);
const dbg = (x) => console.log(JSON.stringify(x));

// ------------------------------------------------------------------ funzioni pure
const liste = L.listeHubspotPure_(L.readTable_('Liste_HubSpot'));
t('liste: aree di interesse separate dalla cella ";A;B;"', liste['Aree di interesse'].join('|') === 'Corporate Law|Labour Law|Tax|M&A|Succession & Estate Planning');
t('liste: valori come nel template (spazio finale di "Dott. ")', liste.Titolo.includes('Dott. '));
t('provincia da sigla', JSON.stringify(L.provinciaPure_('PU')) === '{"sigla":"PU","nome":"Pesaro-Urbino","regione":"Marche"}');
t('provincia da nome e da "(pu)"', L.provinciaPure_('pesaro urbino').sigla === 'PU' && L.provinciaPure_('(pu)').sigla === 'PU');
t('provincia soppressa CI → Sud Sardegna', L.provinciaPure_('CI').sigla === 'SU' && L.provinciaPure_('CI').nome === 'Sud Sardegna');
t('provincia sconosciuta → null', L.provinciaPure_('XX') === null && L.provinciaPure_('') === null);
t('109 province del template + CI/VS, tutte con regione', Object.keys(L.HS_PROVINCE).length === 111 && new Set(Object.values(L.HS_PROVINCE).map((p) => p[0])).size === 109 && Object.values(L.HS_PROVINCE).every((p) => p[1]));
t('nazione: Italia/ITALIA/Italy → Italy', ['Italia', 'ITALIA', 'Italy', 'it'].every((x) => L.nazionePure_(x, liste.Nazioni) === 'Italy' || x === 'it'));
t('nazione: Germania → Germany, sconosciuta → ""', L.nazionePure_('Germania', liste.Nazioni) === 'Germany' && L.nazionePure_('Narnia', liste.Nazioni) === '');
t('aree proposte dalle practice (D8)', L.areeDaPracticePure_(['Tax', 'labour law', 'Diritto penale'], liste['Aree di interesse']).join('|') === 'Tax|Labour Law');
t('46 colonne di export (44 template + 2 Record ID)', L.HS_COLONNE.length === 46 && L.HS_COLONNE[44][0] === 'Record ID (contatto)');

// ------------------------------------------------------------------ liste dal portale
let r = call('clienti.liste', {}, tokU);
t('clienti.liste per tutti gli utenti, fase proposta Opportunità', r.ok && r.data.faseDefault === 'Opportunità' && r.data.liste.Nazioni.length === 5);

// ------------------------------------------------------------------ cliente nuovo: azienda
const contatto = { TITOLO: 'Dott.', NOME: 'Paolo', COGNOME: 'Gialli', EMAIL: 'paolo.gialli@delta.test.invalid', LINGUA: 'Italiano',
  PROFESSIONE: 'Imprenditore / Vertice aziendale', AREE_INTERESSE: ['Tax', 'Corporate Law'], ORIGINE_CONTATTO: 'Contatto diretto / telefonata',
  CONSENSO_TRATTAMENTO: true, SETTORE: 'Avvocato' };
const azienda = { RAGIONE_SOCIALE: 'Delta Impianti Srl', PIVA: '00743110157', EMAIL: 'info@delta.test.invalid', CITTA: 'Pesaro',
  PROVINCIA: 'Pesaro-Urbino', PAESE: 'Italy', CAP: '61121', INDIRIZZO: 'Via Mare 3', SETTORE: 'Automotive', FASE: 'Opportunità' };
r = call('clienti.crea', { tipo: 'azienda', cliente: { RAGIONE_SOCIALE: 'X' }, referente: {} }, tokU);
t('azienda incompleta → FORM_NON_VALIDO con i campi', r.error === 'FORM_NON_VALIDO' && r.extra.campi['cliente.PIVA'] &&
  r.extra.campi['cliente.CITTA'] && r.extra.campi['referente.EMAIL'] && r.extra.campi['referente.CONSENSO_TRATTAMENTO'], JSON.stringify(r.extra && Object.keys(r.extra.campi)));
r = call('clienti.crea', { tipo: 'azienda', cliente: { ...azienda, PIVA: '12345678901' }, referente: contatto }, tokU);
t('P.IVA italiana con controllo errato → errore', r.error === 'FORM_NON_VALIDO' && Object.keys(r.extra.campi).join() === 'cliente.PIVA');
r = call('clienti.crea', { tipo: 'azienda', cliente: azienda, referente: { ...contatto, TITOLO: 'Re' } }, tokU);
t('valore fuori elenco → errore sul campo', r.error === 'FORM_NON_VALIDO' && r.extra.campi['referente.TITOLO']);
r = call('clienti.crea', { tipo: 'azienda', cliente: azienda, referente: { ...contatto, ORIGINE_CONTATTO: 'Segnalatore' } }, tokU);
t('Origine = Segnalatore → Segnalatore obbligatorio (B5)', r.error === 'FORM_NON_VALIDO' && r.extra.campi['referente.SEGNALATORE']);
r = call('clienti.crea', { tipo: 'azienda', cliente: azienda, referente: contatto }, tokU);
t('azienda creata', r.ok && /^CLI-\d{6}$/.test(r.data.id) && /^REF-\d{6}$/.test(r.data.referente), JSON.stringify(r));
const idDelta = r.data.id, refDelta = r.data.referente;
let c = riga('Clienti', 'ID_CLIENTE', idDelta);
t('riga Clienti: da esportare, origine configuratore, creatore', c.STATO_HUBSPOT === 'da esportare' && c.ORIGINE === 'configuratore' &&
  c.CREATO_DA === 'lucia.verdi@test.invalid' && c.TIPO === 'azienda');
t('provincia salvata come sigla, Italia in italiano, dominio dall\'e-mail', c.PROVINCIA === 'PU' && c.PAESE === 'Italia' && c.DOMINIO === 'delta.test.invalid');
let rf = riga('Referenti', 'ID_REFERENTE', refDelta);
t('referente collegato, aree e consenso', rf.ID_CLIENTE === idDelta && rf.AREE_INTERESSE === 'Tax;Corporate Law' && rf.CONSENSO_TRATTAMENTO === 'Sì' &&
  rf.TITOLO === 'Dott.' && rf.SETTORE === 'Avvocato');
r = call('clienti.search', { q: 'delta impianti' }, tokU);
t('cliente nuovo subito ricercabile', r.ok && r.data.risultati[0].id === idDelta);
r = call('clienti.crea', { tipo: 'azienda', cliente: { ...azienda, RAGIONE_SOCIALE: 'Delta Bis' }, referente: contatto }, tokU);
t('stessa P.IVA → CLIENTE_ESISTENTE con il cliente', r.error === 'CLIENTE_ESISTENTE' && r.extra.cliente.id === idDelta);

// ------------------------------------------------------------------ cliente nuovo: persona fisica
const persona = { ...contatto, NOME: 'Giulia', COGNOME: 'Azzurri', EMAIL: 'giulia@privato.test.invalid', CITTA: 'Milano', PROVINCIA: 'MI', PAESE: 'Italy' };
r = call('clienti.crea', { tipo: 'persona', cliente: persona }, tokU);
t('persona senza CF → errore (D4)', r.error === 'FORM_NON_VALIDO' && r.extra.campi['cliente.CF']);
r = call('clienti.crea', { tipo: 'persona', cliente: { ...persona, CF: 'BNCGLI85M41F205B' } }, tokU);
t('persona creata con CF', r.ok && riga('Clienti', 'ID_CLIENTE', r.data.id).CF === 'BNCGLI85M41F205B' && r.data.referente === '', JSON.stringify(r.extra || ''));
const idGiulia = r.data.id;
r = call('clienti.crea', { tipo: 'persona', cliente: { ...persona, NOME: 'Hans', CF: 'DE-12345678', PAESE: 'Germany', PROVINCIA: 'MI', CAP: 'D-1000' } }, tokU);
t('persona estera: CF estero e CAP libero, provincia tolta', r.ok && riga('Clienti', 'ID_CLIENTE', r.data.id).CF === 'DE12345678' &&
  riga('Clienti', 'ID_CLIENTE', r.data.id).PROVINCIA === '' && riga('Clienti', 'ID_CLIENTE', r.data.id).PAESE === 'Germany');

// ------------------------------------------------------------------ completa anagrafica (D11)
r = call('clienti.get', { id: 'CLI-000001' }, tokU);
t('dettaglio con campi HubSpot e mancanti del referente', r.ok && r.data.hs.SDI === '' && r.data.mancanti.referenti['REF-000001'].includes('Titolo'));
r = call('clienti.completa', { id: 'CLI-000001', cliente: { RAGIONE_SOCIALE: 'Nome cambiato', SDI: 'abc1234', PEC: 'alfa@pec.test.invalid' },
  referente: { id: 'REF-000001', TITOLO: 'Dott.ssa', LINGUA: 'Italiano', PROFESSIONE: 'Responsabile HR / Personale',
    AREE_INTERESSE: ['Labour Law'], ORIGINE_CONTATTO: 'Altro', CONSENSO_TRATTAMENTO: true, NOME: 'Annina' } }, tokU);
t('completa cliente + referente', r.ok && r.data.cambiati === 2, JSON.stringify(r));
c = riga('Clienti', 'ID_CLIENTE', 'CLI-000001');
t('campi pieni bloccati: ragione sociale invariata', c.RAGIONE_SOCIALE === 'Alfa Meccanica Srl');
t('campi vuoti scritti, stato da aggiornare, campi tracciati', c.SDI === 'ABC1234' && c.PEC === 'alfa@pec.test.invalid' &&
  c.STATO_HUBSPOT === 'da aggiornare' && c.CAMPI_AGGIORNATI === 'SDI;PEC');
rf = riga('Referenti', 'ID_REFERENTE', 'REF-000001');
t('referente completato, nome non sovrascritto', rf.NOME === 'Anna' && rf.TITOLO === 'Dott.ssa' && rf.STATO_HUBSPOT === 'da aggiornare' &&
  rf.CAMPI_AGGIORNATI.split(';').sort().join() === 'AREE_INTERESSE,CONSENSO_TRATTAMENTO,LINGUA,ORIGINE_CONTATTO,PROFESSIONE,TITOLO');
r = call('clienti.completa', { id: 'CLI-000001', referente: { id: 'REF-000002', TITOLO: 'Sig.' } }, tokU);
t('completa referente con obbligatori mancanti → errore', r.error === 'FORM_NON_VALIDO' && r.extra.campi['referente.LINGUA']);
r = call('clienti.completa', { id: 'CLI-000003', referente: { ...contatto, NOME: 'Elena', COGNOME: 'Viola', EMAIL: 'elena@beta.test.invalid' } }, tokU);
t('nuovo referente su azienda esistente → da esportare', r.ok && riga('Referenti', 'ID_REFERENTE', r.data.referente).STATO_HUBSPOT === 'da esportare' &&
  riga('Referenti', 'ID_REFERENTE', r.data.referente).ID_CLIENTE === 'CLI-000003');
const refElena = r.data.referente;
r = call('clienti.completa', { id: 'CLI-000001', referente: { id: 'REF-000003', TITOLO: 'Sig.' } }, tokU);
t('referente di un altro cliente → NOT_FOUND', r.error === 'NOT_FOUND');
r = call('clienti.completa', { id: 'CLI-000003', cliente: { SDI: '0000000' } }, tokU);
t('secondo completamento: campi accumulati', r.ok && riga('Clienti', 'ID_CLIENTE', 'CLI-000003').CAMPI_AGGIORNATI === 'SDI');

// ------------------------------------------------------------------ export (admin)
t('stato export: solo admin', call('hubspot.stato', {}, tokU).error === 'FORBIDDEN' && call('hubspot.export', {}, tokU).error === 'FORBIDDEN');
r = call('hubspot.stato', {}, tok);
t('anteprima: righe in attesa', r.ok && r.data.righe === 5 && r.data.lotti.length === 0, JSON.stringify(r.data));
r = call('hubspot.export', {}, tok);
t('export lotto HS-0001', r.ok && r.data.lotto === 'HS-0001' && r.data.righe === 5 && /^HubSpot_HS-0001_\d{8}-\d{4}\.xlsx$/.test(r.data.nome), JSON.stringify(r).slice(0, 300));
const book = JSON.parse(Buffer.from(r.data.base64, 'base64').toString('utf8'));
const f1 = book.Foglio1, H = f1[0];
const col = (row, name, n = 0) => { let k = -1; for (let i = 0; i <= n; i++) k = H.indexOf(name, k + 1); return row[k]; };
t('file: Foglio1 con le 46 intestazioni del template + Opzioni scelta', H.length === 46 && H[0] === 'Titolo' && H[43] === 'Nazione' &&
  book['Opzioni scelta'][0][0] === 'Province');
const rDelta = f1.find((x) => col(x, 'Nome azienda') === 'Delta Impianti Srl');
t('riga azienda nuova: contatto + azienda completi', rDelta && col(rDelta, 'Nome') === 'Paolo' && col(rDelta, 'Partita IVA') === '00743110157' &&
  col(rDelta, 'Provincia', 1) === 'Pesaro-Urbino' && col(rDelta, 'Regione', 1) === 'Marche' && col(rDelta, 'Nazione', 1) === 'Italy');
t('titolo come nel template ("Dott. "), aree ";A;B;", fase', rDelta && col(rDelta, 'Titolo') === 'Dott. ' &&
  col(rDelta, 'Area di interesse') === ';Tax;Corporate Law;' && col(rDelta, 'Fase del ciclo di vita', 1) === 'Opportunità');
t('indirizzo del referente = indirizzo dell\'azienda', rDelta && col(rDelta, 'Città') === 'Pesaro' && col(rDelta, 'Nazione') === 'Italy' &&
  col(rDelta, 'Codice Postale') === '61121');
t('consensi marketing e tracciamento vuoti (D9)', rDelta && col(rDelta, 'Consenso comunicazioni di marketing') === '' &&
  col(rDelta, 'Consenso al tracciamento e-mail') === '');
const rAlfa = f1.find((x) => col(x, 'Nome') === 'Anna');
t('aggiornamento: Record ID contatto e azienda, solo campi cambiati', rAlfa && col(rAlfa, 'Record ID (contatto)') === '3001' &&
  col(rAlfa, 'Record ID (azienda)') === '1001' && col(rAlfa, 'SDI') === 'ABC1234' && col(rAlfa, 'Lingua') === 'Italiano' &&
  col(rAlfa, 'Numero di telefono', 1) === '' && col(rAlfa, 'Partita IVA') === '' && col(rAlfa, 'Nome azienda') === 'Alfa Meccanica Srl');
const rElena = f1.find((x) => col(x, 'Nome') === 'Elena');
t('referente nuovo di azienda non in attesa? (Beta in attesa per SDI) → riga con ID azienda', rElena && col(rElena, 'Record ID (azienda)') === '1003' &&
  col(rElena, 'Record ID (contatto)') === '' && col(rElena, 'SDI') === '0000000');
const rGiulia = f1.find((x) => col(x, 'Nome') === 'Giulia');
t('persona: riga senza azienda, CF, provincia MI → Milano/Lombardia', rGiulia && col(rGiulia, 'Nome azienda') === '' &&
  col(rGiulia, 'Codice fiscale') === 'BNCGLI85M41F205B' && col(rGiulia, 'Provincia') === 'Milano' && col(rGiulia, 'Regione') === 'Lombardia');
t('dopo l\'export: record esportati con lotto e data, campi aggiornati svuotati', ['CLI-000001', idDelta, idGiulia, 'CLI-000003'].every((id) => {
  const x = riga('Clienti', 'ID_CLIENTE', id); return x.STATO_HUBSPOT === 'esportato' && x.LOTTO_EXPORT === 'HS-0001' && x.ESPORTATO_IL && !x.CAMPI_AGGIORNATI;
}) && ['REF-000001', refDelta, refElena].every((id) => riga('Referenti', 'ID_REFERENTE', id).STATO_HUBSPOT === 'esportato'));
const lotto = L.readTable_('Export_HubSpot')[0];
t('registro Export_HubSpot', lotto.LOTTO === 'HS-0001' && lotto.UTENTE === 'mario.rossi@test.invalid' && lotto.RIGHE === '5' &&
  lotto.NUOVI === '5' && lotto.AGGIORNAMENTI === '3');
t('Google Sheet temporaneo nel cestino, file nella cartella export_hubspot', [...g.created.values()].every((x) => x.trashed) &&
  [...g.driveFiles.values()].some((f) => f.folder === 'PREVENTIVATORE/export_hubspot' && f.name === r.data.nome));
t('secondo export senza novità → NIENTE_DA_ESPORTARE', call('hubspot.export', {}, tok).error === 'NIENTE_DA_ESPORTARE');
r = call('hubspot.scarica', { lotto: 'HS-0001' }, tok);
t('riscarica il lotto: stesso file, stati invariati (D13)', r.ok && JSON.parse(Buffer.from(r.data.base64, 'base64').toString('utf8')).Foglio1.length === 6 &&
  riga('Clienti', 'ID_CLIENTE', idDelta).STATO_HUBSPOT === 'esportato');
t('lotto inesistente → NOT_FOUND', call('hubspot.scarica', { lotto: 'HS-0009' }, tok).error === 'NOT_FOUND' &&
  call('hubspot.scarica', { lotto: '../x' }, tok).error === 'NOT_FOUND');
t('Log senza dati personali dei clienti', !L.readTable_('Log').some((o) => /Gialli|Azzurri|paolo|giulia/i.test(o.DETTAGLIO)));

// ------------------------------------------------------------------ import: attesa preservata e niente clienti senza documento
const ex = [{ ID_CLIENTE: 'CLI-1', ID_HUBSPOT: '9', TIPO: 'azienda', RAGIONE_SOCIALE: 'A', PIVA: '1', STATO_HUBSPOT: 'da aggiornare' }];
const opt = { idField: 'ID_HUBSPOT', scope: () => true, fields: ['RAGIONE_SOCIALE', 'PIVA'], onMatch: { STATO_HUBSPOT: 'sincronizzato' },
  idCol: 'ID_CLIENTE', prefix: 'CLI-', nextNum: 2, now: 'x', origine: 'hubspot', tipo: 'azienda', nuovoOk: L.CON_DOC };
const m = L.mergeSource_(ex, [{ ID_HUBSPOT: '9', RAGIONE_SOCIALE: 'A', PIVA: '1' }, { ID_HUBSPOT: '10', RAGIONE_SOCIALE: 'Senza doc' },
  { ID_HUBSPOT: '11', RAGIONE_SOCIALE: 'Con CF', CF: 'X' }], opt);
t('import: un record in attesa resta "da aggiornare"', m.rows[0].STATO_HUBSPOT === 'da aggiornare');
t('import: cliente nuovo senza P.IVA né CF non entra (D1)', m.senzaDoc === 1 && m.nuovi === 1 && m.rows.length === 2);

// ------------------------------------------------------------------ pulizia clienti senza P.IVA/CF (D1–D3)
const prima = L.readTable_('Clienti').length;
g.answers.push('YES');
L.menuPulisciClientiSenzaDoc();
const dopo = L.readTable_('Clienti');
t('pulizia: tolti i clienti senza P.IVA né CF (CLI-000002, CLI-000005)', dopo.length === prima - 2 && !dopo.some((x) => !x.PIVA && !x.CF));
t('pulizia: copia di sicurezza prima', g.copies.some((x) => /_backup_/.test(x.name)));
t('pulizia: referenti degli altri clienti intatti', L.readTable_('Referenti').length === 5);
r = call('clienti.search', { q: 'gamma alfabeto' }, tokU);
t('pulizia: indice aggiornato', r.ok && r.data.totale === 0);

// ------------------------------------------------------------------ liste assenti
L.writeTable_('Liste_HubSpot', []);
g.cache.delete('liste_hs_v1');
t('liste vuote → LISTE_HUBSPOT_ASSENTI', call('clienti.liste', {}, tokU).error === 'LISTE_HUBSPOT_ASSENTI' &&
  call('clienti.crea', { tipo: 'azienda', cliente: azienda, referente: contatto }, tokU).error === 'LISTE_HUBSPOT_ASSENTI');

console.log(fails ? `\nESITO: ${fails} test falliti` : '\nESITO: tutti i test superati');
process.exit(fails ? 1 : 0);
