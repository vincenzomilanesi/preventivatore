/**
 * Test del menu "Allinea pillar ufficiali" (pianoAllineaPillar_, allineaPillar_, menuAllineaPillar) nel simulatore.
 * Uso: node dev/test_pillar_ufficiali.mjs [DB_Catalogo.xlsx]
 *   senza argomento usa db/DB_Catalogo.xlsx del repo; con un file (es. il foglio reale scaricato da Drive, da NON
 *   mettere nel repo) ripete i controlli principali su quello. Richiede python3 + openpyxl.
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGas, seedSheets } from './gas-mock.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const XLSX = process.argv[2] ? path.resolve(process.argv[2]) : '';
let fails = 0;
const t = (name, cond, extra = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };
const fixture = () => JSON.parse(execFileSync('python3', ['-I', path.join(ROOT, 'dev/catalogo_fixture.py'), ROOT, ...(XLSX ? [XLSX] : [])],
  { maxBuffer: 64 * 1024 * 1024 }).toString()).sheets;
const BASE = fixture();
const clone = () => JSON.parse(JSON.stringify(BASE));
const mk = (cat) => {
  const sh = seedSheets();
  sh.Parametri = [['CHIAVE', 'VALORE', 'DESCRIZIONE'], ['versione_catalogo', '', ''], ['nota_mail_otp', 'x', '']];
  return createGas({ root: ROOT, sheets: sh, catalogo: cat,
    props: { PROXY_SECRET: 's', ALLOWED_DOMAINS: 'test.invalid', DB_CATALOGO_ID: 'db1', CATALOGO_FOLDER_ID: 'cat-folder' } });
};
const col = (sheet, name) => sheet[0].indexOf(name);
const UFF = ['Legal & Tax', 'Strategic Advisory', 'Private Wealth', 'Tech & Law'];

// ---------------------------------------------------------------- configurazione
{
  const L = mk(clone()).ctx;
  const temi = Object.keys(L.PILLAR_TEMI).sort((a, b) => L.PILLAR_TEMI[a].freccia - L.PILLAR_TEMI[b].freccia).map((k) => L.PILLAR_TEMI[k].nome);
  t('PILLAR_UFFICIALI = i 4 pillar dei temi, nell\'ordine delle frecce', JSON.stringify(L.PILLAR_UFFICIALI.map((p) => p.PILLAR)) === JSON.stringify(temi));
  t('PILLAR_DIP: solo pillar ufficiali', Object.values(L.PILLAR_DIP).every((p) => UFF.includes(p)));
  const dip = L.catListe_(BASE._LISTE).dipartimenti.map((d) => d.COD);
  t('PILLAR_DIP copre tutti i dipartimenti di _LISTE', dip.length > 0 && dip.every((c) => c in L.PILLAR_DIP), dip.filter((c) => !(c in L.PILLAR_DIP)).join(','));
}

// ---------------------------------------------------------------- piano + scrittura via menu
const cat = clone();
const g = mk(cat);
const L = g.ctx;
const prima = clone();
const piano = L.pianoAllineaPillar_(L.leggiDbCatalogo_());
t('piano senza errori', piano.errori.length === 0, piano.errori.join(' | '));
t('piano: 4 scritture (PILLAR, SERVIZI ×2, _LISTE)', piano.scritture.map((w) => w.foglio).join(',') === 'PILLAR,SERVIZI,SERVIZI,_LISTE',
  piano.scritture.map((w) => w.foglio).join(','));
console.log('  riepilogo:\n   ' + piano.riepilogo.join('\n   ') + (piano.segnalazioni.length ? '\n  segnalazioni: ' + piano.segnalazioni.join(' | ') : ''));

g.answers.push('NO');
L.menuAllineaPillar();
t('menu, risposta No → nessuna modifica, nessuna copia', JSON.stringify(cat) === JSON.stringify(prima) && g.copies.length === 0);
t('anteprima: riepilogo e avviso copia', /Modifiche a DB_Catalogo/.test(g.alerts[0].msg) && /copia di sicurezza/.test(g.alerts[0].msg));

L.menuAllineaPillar();
t('menu, risposta Sì → copia di sicurezza fatta prima', g.copies.length === 1 && /^DB_Catalogo_backup_\d{8}-\d{6}$/.test(g.copies[0].name)
  && JSON.stringify(g.copies[0].data) === JSON.stringify(prima));
t('messaggio finale: lanciare Verifica e pubblica', /Verifica e pubblica catalogo/.test(g.alerts.at(-1).msg) && g.alerts.at(-1).title === 'Pillar allineati');
t('Log: catalogo.allineaPillar', L.readTable_('Log').some((r) => r.AZIONE === 'catalogo.allineaPillar' || JSON.stringify(r).includes('catalogo.allineaPillar')));

// PILLAR
const P = cat.PILLAR.slice(1).filter((r) => r[0] !== '');
t('PILLAR: esattamente i 4 ufficiali in ordine', JSON.stringify(P.map((r) => r[0])) === JSON.stringify(UFF));
t('PILLAR: TIPO Dipartimentale, ORDINE 10–40, ATTIVO Sì', P.every((r, i) => r[2] === 'Dipartimentale' && r[3] === (i + 1) * 10 && r[4] === 'Sì'));
t('PILLAR: colonna N_SERVIZI non toccata', cat.PILLAR.slice(0, 5).every((r, i) => r[5] === prima.PILLAR[i][5]));

// SERVIZI
const S = cat.SERVIZI, iId = col(S, 'ID_SERVIZIO'), iP = col(S, 'PILLAR'), iA = col(S, 'PILLAR_AGGIUNTIVI'), iD = col(S, 'DIP_OWNER');
const srv = S.slice(1).filter((r) => r[iId]);
t('SERVIZI: pillar di origine = mappa del dipartimento', srv.every((r) => r[iP] === L.PILLAR_DIP[r[iD]]),
  srv.filter((r) => r[iP] !== L.PILLAR_DIP[r[iD]]).map((r) => r[iId]).join(','));
const pw = srv.filter((r) => r[iA] === 'Private Wealth').map((r) => r[iId]).sort().join(',');
t('SERVIZI: Private Wealth aggiuntivo su RE-DIC, RE-LOC, RE-SUC', pw === 'RE-DIC,RE-LOC,RE-SUC', pw);
t('SERVIZI: RE-PRJ solo Legal & Tax', srv.some((r) => r[iId] === 'RE-PRJ' && r[iP] === 'Legal & Tax' && !r[iA]));
t('SERVIZI: nessun nome superato rimasto', !srv.some((r) => /Legal & Corporate|Tax & Cross-border|Corporate Finance|Da definire/.test(r[iP] + r[iA])));
const altre = S[0].map((h, j) => j).filter((j) => j !== iP && j !== iA);
t('SERVIZI: altre colonne invariate', S.every((r, i) => altre.every((j) => (r[j] ?? '') === (prima.SERVIZI[i][j] ?? ''))));
t('ATTIVITA invariata', JSON.stringify(cat.ATTIVITA) === JSON.stringify(prima.ATTIVITA));

// _LISTE
const dips = L.catListe_(cat._LISTE).dipartimenti;
t('_LISTE › DIPARTIMENTI: pillar dalla mappa', dips.every((d) => d.PILLAR === L.PILLAR_DIP[d.COD]));
t('_LISTE: CNT → Tech & Law, CF → Strategic Advisory', dips.find((d) => d.COD === 'CNT').PILLAR === 'Tech & Law' &&
  dips.find((d) => d.COD === 'CF').PILLAR === 'Strategic Advisory');

// validatore e pubblicazione
const v = L.verificaCatalogo_();
t('verifica dopo l\'allineamento: 0 errori', !v.erroreLettura && v.errori.length === 0, (v.errori || []).slice(0, 3).map((x) => x[4]).join(' | '));
t('avviso solo per Tech & Law senza servizi', v.avvisi.filter((x) => x[0] === 'PILLAR').map((x) => x[2]).join(',') === 'Tech & Law');
const pub = L.pillarPubblici_(L.pubblicaCatalogo_(v));
t('pillar pubblicati: Legal & Tax, Strategic Advisory, Private Wealth (3) con tema', pub.map((p) => p.nome).join(',') ===
  'Legal & Tax,Strategic Advisory,Private Wealth' && pub.every((p) => p.tema) && pub[2].nServizi === 3,
  pub.map((p) => p.nome + ' ' + p.nServizi + ' ' + p.tema).join(' | '));

// rilancio
const n = g.alerts.length;
L.menuAllineaPillar();
t('rilancio: "già allineati", nessuna scrittura né copia', g.alerts.length === n + 1 && g.alerts.at(-1).title === 'Pillar già allineati' && g.copies.length === 1);

// ---------------------------------------------------------------- casi di blocco
{
  const c2 = clone();
  c2.PILLAR.push(['Pillar inventato', 'x', 'Dipartimentale', 50, 'Sì', '']);
  const g2 = mk(c2), before = JSON.stringify(c2);
  const p2 = g2.ctx.pianoAllineaPillar_(g2.ctx.leggiDbCatalogo_());
  t('pillar sconosciuto in PILLAR → errore, nessuna scrittura', p2.errori.some((e) => /Pillar inventato/.test(e)) && p2.scritture.length === 0);
  g2.ctx.menuAllineaPillar();
  t('menu con errori: nessuna modifica, nessuna copia', JSON.stringify(c2) === before && g2.copies.length === 0 && g2.alerts[0].title === 'Allineamento NON eseguito');
}
{
  const c3 = clone(), iA3 = col(c3.SERVIZI, 'PILLAR_AGGIUNTIVI');
  c3.SERVIZI[1][iA3] = 'Boh; Corporate Finance';
  const p3 = mk(c3).ctx.pianoAllineaPillar_({ SERVIZI: c3.SERVIZI, PILLAR: c3.PILLAR, _LISTE: c3._LISTE });
  t('PILLAR_AGGIUNTIVI sconosciuto → errore', p3.errori.some((e) => /'Boh'/.test(e)) && p3.scritture.length === 0);
}
{
  const c4 = clone(), iA4 = col(c4.SERVIZI, 'PILLAR_AGGIUNTIVI'), iD4 = col(c4.SERVIZI, 'DIP_OWNER');
  const r = c4.SERVIZI.findIndex((x) => x[iD4] === 'CL');
  c4.SERVIZI[r][iA4] = 'Corporate Finance; Legal & Corporate; Da definire';
  const g4 = mk(c4);
  g4.ctx.allineaPillar_(g4.ctx.pianoAllineaPillar_(g4.ctx.leggiDbCatalogo_()));
  t('aggiuntivi superati tradotti (ripetizione dell\'origine e Da definire tolti)', c4.SERVIZI[r][iA4] === 'Strategic Advisory', c4.SERVIZI[r][iA4]);
}
{
  const c5 = clone(), iD5 = col(c5.SERVIZI, 'DIP_OWNER');
  const r = c5.SERVIZI.findIndex((x, i) => i > 0 && x[iD5]);
  c5.SERVIZI[r][iD5] = 'ZZZ';
  const p5 = mk(c5).ctx.pianoAllineaPillar_({ SERVIZI: c5.SERVIZI, PILLAR: c5.PILLAR, _LISTE: c5._LISTE });
  t('dipartimento fuori mappa → segnalazione (non blocca)', p5.errori.length === 0 && p5.segnalazioni.some((s) => /ZZZ/.test(s)));
}
{
  const c6 = clone(), g6 = mk(c6);
  const p6 = g6.ctx.pianoAllineaPillar_(g6.ctx.leggiDbCatalogo_());
  c6.SERVIZI[1][col(c6.SERVIZI, 'DIP_OWNER')] = 'CF';   // qualcuno modifica il foglio dopo l'anteprima
  const before = JSON.stringify(c6);
  let err = '';
  try { g6.ctx.allineaPillar_(p6); } catch (e) { err = e.message; }
  t('foglio cambiato dopo l\'anteprima → nessuna scrittura, nessuna copia', /cambiato/.test(err) && JSON.stringify(c6) === before && g6.copies.length === 0);
}
{
  const c7 = clone();
  const g8 = createGas({ root: ROOT, sheets: seedSheets(), catalogo: c7, props: { PROXY_SECRET: 's', DB_CATALOGO_ID: 'db1' } });
  const before = JSON.stringify(c7);
  let err = '';
  try { g8.ctx.allineaPillar_(g8.ctx.pianoAllineaPillar_(g8.ctx.leggiDbCatalogo_())); } catch (e) { err = e.message; }
  t('senza cartella "catalogo" → nessuna scrittura', /cartella "catalogo"/.test(err) && JSON.stringify(c7) === before);
}

console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST PILLAR UFFICIALI PASSATI');
process.exit(fails ? 1 : 0);
