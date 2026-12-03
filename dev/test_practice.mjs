/**
 * Test delle practice (cluster degli ambiti dentro il pillar): configurazione, menu "Allinea practice"
 * (pianoAllineaPractice_, allineaPractice_, menuAllineaPractice), regole del validatore, pubblicazione e risposta
 * catalogo.servizi con i gruppi per practice.
 * Uso: node dev/test_practice.mjs [DB_Catalogo.xlsx]
 *   senza argomento usa db/DB_Catalogo.xlsx del repo (prima allineato ai pillar ufficiali nel simulatore); con un file
 *   (es. il foglio reale scaricato da Drive, da NON mettere nel repo) ripete i controlli su quello. Python3 + openpyxl.
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGas, seedSheets } from './gas-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const XLSX = process.argv[2] ? path.resolve(process.argv[2]) : '';
let fails = 0;
const t = (name, cond, extra = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };
const BASE = JSON.parse(execFileSync('python3', ['-I', path.join(ROOT, 'dev/catalogo_fixture.py'), ROOT, ...(XLSX ? [XLSX] : [])],
  { maxBuffer: 64 * 1024 * 1024 }).toString()).sheets;
const clone = (x) => JSON.parse(JSON.stringify(x));
const S = 's';
const mk = (cat) => {
  const sh = seedSheets();
  sh.Parametri = [['CHIAVE', 'VALORE', 'DESCRIZIONE'], ['versione_catalogo', '', ''], ['nota_mail_otp', 'x', '']];
  return createGas({ root: ROOT, sheets: sh, catalogo: cat,
    props: { PROXY_SECRET: S, ALLOWED_DOMAINS: 'test.invalid', DB_CATALOGO_ID: 'db1', CATALOGO_FOLDER_ID: 'cat-folder' } });
};
const col = (sheet, name) => sheet[0].indexOf(name);
/** Catalogo allineato ai 4 pillar ufficiali (menu "Allinea pillar ufficiali" nel simulatore), se non lo è già. */
function allineato() {
  const cat = clone(BASE);
  const g = mk(cat);
  const p = g.ctx.pianoAllineaPillar_(g.ctx.leggiDbCatalogo_());
  if (p.errori.length) throw new Error('allineamento pillar: ' + p.errori.join(' | '));
  if (p.scritture.length) g.ctx.allineaPillar_(p);
  delete cat.PRACTICE;   // se il file ha già il foglio, si riparte da zero
  const h = cat.SERVIZI[0], j = h.indexOf('PRACTICE');
  if (j >= 0) cat.SERVIZI.forEach((r) => r.splice(j, 1));
  return cat;
}

// ---------------------------------------------------------------- configurazione
{
  const L = mk(clone(BASE)).ctx;
  const nomi = L.PRACTICE_UFFICIALI.map((p) => p.PRACTICE), pil = L.PILLAR_UFFICIALI.map((p) => p.PILLAR);
  t('20 practice, nomi unici, senza ";"', nomi.length === 20 && new Set(nomi).size === 20 && nomi.every((n) => !n.includes(';')));
  t('practice per pillar: Legal & Tax 10, Strategic Advisory 5, Private Wealth 2, Tech & Law 3',
    pil.map((p) => L.PRACTICE_UFFICIALI.filter((x) => x.PILLAR === p).length).join('/') === '10/5/2/3');
  t('ordine crescente dentro ogni pillar', pil.every((p) => L.PRACTICE_UFFICIALI.filter((x) => x.PILLAR === p)
    .every((x, i, l) => !i || x.ORDINE > l[i - 1].ORDINE)));
  t('mappa dipartimenti ed eccezioni: solo practice ufficiali',
    [...Object.values(L.PRACTICE_DIP), ...Object.values(L.PRACTICE_SERVIZI)].every((n) => nomi.includes(n)));
  t('mappa coerente con il pillar del dipartimento (PILLAR_DIP)', Object.entries(L.PRACTICE_DIP).every(([d, n]) =>
    L.PRACTICE_UFFICIALI.find((p) => p.PRACTICE === n).PILLAR === L.PILLAR_DIP[d]));
  const dip = L.catListe_(BASE._LISTE).dipartimenti.map((d) => d.COD);
  t('mappa: tutti i dipartimenti tranne CNT (diviso per servizio)', dip.filter((c) => !(c in L.PRACTICE_DIP)).join(',') === 'CNT',
    dip.filter((c) => !(c in L.PRACTICE_DIP)).join(','));
}

// ---------------------------------------------------------------- prerequisito: pillar ufficiali
if (!XLSX) {
  const g = mk(clone(BASE));
  const p = g.ctx.pianoAllineaPractice_(g.ctx.leggiDbCatalogo_());
  t('catalogo con i pillar vecchi → errore "Allinea pillar ufficiali", nessuna scrittura',
    p.errori.some((e) => /Allinea pillar ufficiali/.test(e)) && p.scritture.length === 0 && p.convalida === null);
  g.ctx.menuAllineaPractice();
  t('menu: finestra di errore, nessuna copia', g.alerts.at(-1).title === 'Allineamento NON eseguito' && g.copies.length === 0);
}

// ---------------------------------------------------------------- piano + menu
const cat = allineato();
const g = mk(cat);
const L = g.ctx;
const prima = clone(cat);
const piano = L.pianoAllineaPractice_(L.leggiDbCatalogo_());
t('piano senza errori', piano.errori.length === 0, piano.errori.join(' | '));
t('piano: foglio PRACTICE nuovo + colonna SERVIZI', piano.scritture.map((w) => w.foglio + (w.crea ? '+' : '') + (w.nuovaColonna ? '*' : '')).join(',') === 'PRACTICE+,SERVIZI*');
console.log('  riepilogo:\n   ' + piano.riepilogo.join('\n   ') + (piano.segnalazioni.length ? '\n  segnalazioni:\n   ' + piano.segnalazioni.join('\n   ') : ''));

g.answers.push('NO');
L.menuAllineaPractice();
t('menu, risposta No → nessuna modifica, nessuna copia', JSON.stringify(cat) === JSON.stringify(prima) && g.copies.length === 0);
t('anteprima: riepilogo, valori manuali non toccati, copia', /Modifiche a DB_Catalogo/.test(g.alerts[0].msg) &&
  /non si toccano/.test(g.alerts[0].msg) && /copia di sicurezza/.test(g.alerts[0].msg));
L.menuAllineaPractice();
t('menu, risposta Sì → copia di sicurezza fatta prima', g.copies.length === 1 && !('PRACTICE' in g.copies[0].data));
t('messaggio finale: lanciare Verifica e pubblica', g.alerts.at(-1).title === 'Practice allineate' && /Verifica e pubblica catalogo/.test(g.alerts.at(-1).msg));
t('Log: catalogo.allineaPractice', L.readTable_('Log').some((r) => r.AZIONE === 'catalogo.allineaPractice'));

const PR = cat.PRACTICE;
t('foglio PRACTICE: intestazione + 20 practice ufficiali', JSON.stringify(PR[0]) === '["PRACTICE","PILLAR","ORDINE"]' &&
  JSON.stringify(PR.slice(1).map((r) => r[0])) === JSON.stringify(L.PRACTICE_UFFICIALI.map((p) => p.PRACTICE)));
const SV = cat.SERVIZI, iId = col(SV, 'ID_SERVIZIO'), iPr = col(SV, 'PRACTICE'), iP = col(SV, 'PILLAR'), iD = col(SV, 'DIP_OWNER');
t('SERVIZI: colonna PRACTICE in fondo', iPr === prima.SERVIZI[0].length);
const srv = SV.slice(1).filter((r) => r[iId]);
const pr = Object.fromEntries(srv.map((r) => [r[iId], r[iPr]]));
const atteso = (id, dip) => L.PRACTICE_SERVIZI[id] || L.PRACTICE_DIP[dip] || '';
t('ogni servizio con la practice della mappa', srv.every((r) => r[iPr] === atteso(r[iId], r[iD])),
  srv.filter((r) => r[iPr] !== atteso(r[iId], r[iD])).map((r) => r[iId] + '=' + r[iPr]).slice(0, 5).join(','));
const pilPr = Object.fromEntries(L.PRACTICE_UFFICIALI.map((p) => [p.PRACTICE, p.PILLAR]));
t('practice sempre dello stesso pillar del servizio', srv.every((r) => !r[iPr] || pilPr[r[iPr]] === r[iP]));
if (!XLSX) {
  t('esempi: TP → Tax, TAX-DOG → Customs Law, ICL-CTE → Litigation, RE-SUC → Succession, CF-BIL → Controllo di gestione, CF-SEL → M&A',
    pr['TP-LF-V01'] === 'Tax' && pr['TAX-IVA'] === 'Tax' && pr['TAX-DOG'] === 'Customs Law' && pr['ICL-CTE'] === 'International Litigation and Arbitration' &&
    pr['RE-SUC'] === 'Succession & Estate Planning' && pr['RE-PRJ'] === 'Real Estate – Legal & Tax' &&
    pr['CF-BIL'] === 'Controllo di gestione e performance management' && pr['CF-SEL'] === 'M&A' && pr['CF-GEN'] === 'Organization & People');
}
t('SERVIZI: altre colonne invariate', SV.every((r, i) => prima.SERVIZI[i].every((v, j) => (r[j] ?? '') === (v ?? ''))));
t('ATTIVITA, PILLAR, _LISTE invariati', ['ATTIVITA', 'PILLAR', '_LISTE'].every((n) => JSON.stringify(cat[n]) === JSON.stringify(prima[n])));
const dv = g.validations.filter((v) => v.sheet === 'SERVIZI');
t('menu a tendina sulla colonna PRACTICE con le 20 practice', dv.length === 1 && dv[0].col === iPr + 1 && dv[0].row === 2 &&
  dv[0].rule.values.length === 20 && dv[0].rule.allowInvalid === true);

// rilancio
g.alerts.length = 0;
L.menuAllineaPractice();
t('rilancio: "già allineate", nessuna scrittura né copia', g.alerts[0].title === 'Practice già allineate' && g.copies.length === 1);

// valori scritti a mano: restano; celle vuote: riempite; practice ufficiale tolta dal foglio: riaggiunta in fondo
{
  const c2 = clone(cat), g2 = mk(c2), r1 = c2.SERVIZI.findIndex((r) => r[iId] === srv[0][iId]), r2 = c2.SERVIZI.findIndex((r) => r[iId] === srv[1][iId]);
  const manuale = c2.PRACTICE.slice(1).find((r) => r[1] === c2.SERVIZI[r1][iP] && r[0] !== c2.SERVIZI[r1][iPr])[0];
  c2.SERVIZI[r1][iPr] = manuale;
  c2.SERVIZI[r2][iPr] = '';
  const tolta = c2.PRACTICE.splice(c2.PRACTICE.findIndex((r) => r[0] === 'Customs Law'), 1)[0];
  const p2 = g2.ctx.pianoAllineaPractice_(g2.ctx.leggiDbCatalogo_());
  t('rilancio parziale: aggiunge la practice mancante e riempie solo la cella vuota', p2.errori.length === 0 &&
    p2.riepilogo.some((x) => /aggiunte Customs Law/.test(x)) && p2.riepilogo.some((x) => /SERVIZI › PRACTICE: 1 servizio \(/.test(x)), p2.riepilogo.join(' | '));
  t('segnalato il valore manuale diverso dalla mappa', p2.segnalazioni.some((x) => x.startsWith(srv[0][iId]) && /lasciata/.test(x)));
  g2.ctx.allineaPractice_(p2);
  t('valore manuale intatto, cella vuota riempita, Customs Law in fondo', c2.SERVIZI[r1][iPr] === manuale &&
    c2.SERVIZI[r2][iPr] === atteso(srv[1][iId], srv[1][iD]) && c2.PRACTICE.at(-1)[0] === 'Customs Law' && tolta[0] === 'Customs Law');
  c2.SERVIZI[r1][iPr] = 'Practice inventata';
  const p3 = g2.ctx.pianoAllineaPractice_(g2.ctx.leggiDbCatalogo_());
  t('practice inesistente in SERVIZI: segnalata, non toccata', p3.scritture.length === 0 && p3.segnalazioni.some((x) => /Practice inventata/.test(x)));
  // intestazioni del foglio PRACTICE diverse → errore
  c2.PRACTICE[0] = ['NOME', 'PILLAR', 'ORDINE'];
  t('foglio PRACTICE con colonne diverse → errore', g2.ctx.pianoAllineaPractice_(g2.ctx.leggiDbCatalogo_()).errori.some((x) => /PRACTICE: le colonne/.test(x)));
  // il piano confermato non vale più se il foglio cambia
  const c4 = allineato(), g4 = mk(c4), p4 = g4.ctx.pianoAllineaPractice_(g4.ctx.leggiDbCatalogo_());
  c4.SERVIZI[1].push('x');
  c4.SERVIZI[0].push('ALTRA');
  let errore = '';
  try { g4.ctx.allineaPractice_(p4); } catch (e) { errore = e.message; }
  t('foglio cambiato dopo l\'anteprima → nessuna scrittura, nessuna copia', /cambiato dopo l'anteprima/.test(errore) && g4.copies.length === 0 && !c4.PRACTICE);
}

// ---------------------------------------------------------------- verifica (regole del validatore)
const ver0 = mk(allineato()).ctx.verificaCatalogo_();
const v = L.verificaCatalogo_();
t('verifica dopo l\'allineamento: 0 errori', !v.erroreLettura && v.errori.length === 0, (v.erroreLettura || '') + v.errori.slice(0, 3).map((x) => x.join(' ')).join(' | '));
const nuoviAvvisi = v.avvisi.filter((x) => /PRACTICE/.test(x[4]));
t('nessun avviso "PRACTICE mancante" (tutti assegnati)', nuoviAvvisi.length === 0 && v.avvisi.length === ver0.avvisi.length,
  `${v.avvisi.length} vs ${ver0.avvisi.length}`);
t('senza foglio né colonna: nessuna regola practice', !ver0.errori.length && !ver0.avvisi.some((x) => /PRACTICE/.test(x[4])));
{
  const c5 = clone(cat), g5 = mk(c5);
  const riga = (id) => c5.SERVIZI.findIndex((r) => r[iId] === id);
  const ids = srv.filter((r) => r[col(SV, 'STATO')] !== 'Disattivo').map((r) => r[iId]);
  const altroPillar = (id) => L.PRACTICE_UFFICIALI.find((p) => p.PILLAR !== c5.SERVIZI[riga(id)][iP]).PRACTICE;
  c5.SERVIZI[riga(ids[0])][iPr] = 'Inesistente';
  c5.SERVIZI[riga(ids[1])][iPr] = altroPillar(ids[1]);
  c5.SERVIZI[riga(ids[2])][iPr] = '';
  c5.PRACTICE.push(['Tax', 'Legal & Tax', 999], ['Senza pillar', '', 1], ['Pillar ignoto', 'Boh', 'x']);
  const v5 = g5.ctx.verificaCatalogo_();
  const has = (re, id) => v5.errori.some((x) => re.test(x[4]) && (!id || x[2] === id));
  t('practice inesistente → errore', has(/PRACTICE non presente nel foglio PRACTICE/, ids[0]));
  t('practice di un altro pillar → errore', has(/è del pillar/, ids[1]));
  t('practice vuota → avviso', v5.avvisi.some((x) => x[2] === ids[2] && /PRACTICE mancante/.test(x[4])));
  t('foglio PRACTICE: duplicato, pillar vuoto o ignoto, ORDINE non numerico → errori',
    has(/Practice duplicata/) && has(/PILLAR obbligatorio/) && has(/PILLAR non presente/) && has(/ORDINE deve essere un numero/));
  const c6 = clone(cat);
  c6.PRACTICE[0] = ['PRACTICE', 'PILLAR'];
  t('foglio PRACTICE senza colonna ORDINE → catalogo non leggibile', /Foglio PRACTICE: colonne mancanti: ORDINE/.test(mk(c6).ctx.verificaCatalogo_().erroreLettura || ''));
}

// ---------------------------------------------------------------- pubblicazione e catalogo.servizi
const pub = L.pubblicaCatalogo_(v);
t('versione pubblicata: 20 practice nell\'ordine pillar → ORDINE', JSON.stringify(pub.practice.map((p) => p.PRACTICE)) ===
  JSON.stringify(L.PRACTICE_UFFICIALI.map((p) => p.PRACTICE)));
t('servizi pubblicati con PRACTICE', pub.servizi.every((s) => s.PRACTICE === pr[s.ID_SERVIZIO]));
const call = (action, payload, token) => g.doPost({ action, payload, token, proxySecret: S });
call('auth.requestOtp', { email: 'mario.rossi@test.invalid' });
const tok = call('auth.verifyOtp', { email: 'mario.rossi@test.invalid', code: g.lastOtp('mario.rossi@test.invalid') }).data.token;
const ordine = L.PRACTICE_UFFICIALI.map((p) => p.PRACTICE);
for (const pil of call('catalogo.pillar', {}, tok).data.pillar.map((p) => p.nome)) {
  const r = call('catalogo.servizi', { pillar: pil }, tok).data;
  const nomi = r.gruppi.map((x) => x.practice);
  const propri = r.gruppi.filter((x) => x.pillar === pil).map((x) => x.practice);
  const altri = r.gruppi.filter((x) => x.pillar !== pil);
  t(`${pil}: gruppi = practice dei servizi, prima le proprie in ordine, poi quelle di altri pillar`,
    nomi.length === new Set(r.servizi.map((s) => s.practice)).size && nomi.every((n) => n) &&
    JSON.stringify(nomi) === JSON.stringify([...propri, ...altri.map((x) => x.practice)]) &&
    propri.every((n, i) => !i || ordine.indexOf(n) > ordine.indexOf(propri[i - 1])), nomi.join(' | '));
  const tot = r.gruppi.reduce((n, x) => n + x.ambiti.reduce((m, a) => m + a.nServizi, 0), 0);
  t(`${pil}: conteggi dei gruppi = servizi (${r.servizi.length}); elenco piatto "ambiti" invariato`, tot === r.servizi.length &&
    r.ambiti.reduce((n, a) => n + a.nServizi, 0) === r.servizi.length);
  r.gruppi.forEach((x) => x.ambiti.forEach((a) => {
    if (a.nServizi !== r.servizi.filter((s) => s.practice === x.practice && s.ambito === a.nome).length) t(`${pil} › ${x.practice} › ${a.nome}: conteggio`, false);
  }));
  if (pil === 'Legal & Tax') {
    const pareri = r.gruppi.filter((x) => x.ambiti.some((a) => a.nome === 'Pareri e quesiti')).map((x) => x.practice);
    t('Legal & Tax: "Pareri e quesiti" separato per practice', pareri.length >= 3 && pareri.includes('Tax') && pareri.includes('Global Mobility'), pareri.join(', '));
    console.log('  Legal & Tax: ' + r.gruppi.map((x) => `${x.practice} (${x.ambiti.length})`).join(' · '));
  }
  if (pil === 'Private Wealth') {
    t('Private Wealth: servizi condivisi sotto la practice di origine (Legal & Tax)', altri.length === r.gruppi.length &&
      altri.every((x) => x.pillar === 'Legal & Tax'), r.gruppi.map((x) => x.practice + '/' + x.pillar).join(', '));
  }
}
{
  // catalogo pubblicato prima delle practice: un solo gruppo senza nome (portale come prima)
  const vecchio = clone(pub);
  delete vecchio.practice;
  vecchio.servizi.forEach((s) => delete s.PRACTICE);
  const r = L.serviziPillar_(vecchio, 'Legal & Tax');
  t('catalogo senza practice: un solo gruppo "" con tutti gli ambiti', r.gruppi.length === 1 && r.gruppi[0].practice === '' &&
    JSON.stringify(r.gruppi[0].ambiti) === JSON.stringify(r.ambiti) && r.servizi.every((s) => s.practice === ''));
  const parz = clone(pub);
  parz.servizi[0].PRACTICE = null;
  const p0 = parz.pillar.find((p) => p.SERVIZI.includes(parz.servizi[0].ID_SERVIZIO)).PILLAR;
  const rp = L.serviziPillar_(parz, p0);
  t('servizio senza practice: gruppo "" in fondo', rp.gruppi.at(-1).practice === '' && rp.gruppi.at(-1).pillar === '');
}

console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST PRACTICE PASSATI');
process.exit(fails ? 1 : 0);
