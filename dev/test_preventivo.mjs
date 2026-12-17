/**
 * Test del registro preventivi v1 nel simulatore (docs/SPEC_v1_preventivi.md): bozze sul server, blocco esclusivo,
 * versioni, StoricoPreventivi campo per campo, emissione N/AAAA e revisioni, stati, permessi (gerarchia attiva con
 * permessi_gerarchia = Sì; senza: tutti vedono e modificano tutto, funzioni admin agli admin),
 * eliminazione/cestino/ripristino, duplica, totali con sconti/CPA/IVA, entità miste, PDF, note, CSP.
 * Uso: node dev/test_preventivo.mjs   (python3 + openpyxl per il catalogo)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGas, seedSheets, seedClienti } from './gas-mock.mjs';
import { docCssHash } from './doc_css_hash.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = 'test-secret';
let fails = 0;
const t = (name, cond, extra = '') => { console.log(`${cond ? '✔' : '✖'} ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };
const fx = JSON.parse(execFileSync('python3', ['-I', path.join(ROOT, 'dev/catalogo_fixture.py'), ROOT], { maxBuffer: 64 << 20 }).toString());
const PROPS = { PROXY_SECRET: S, ALLOWED_DOMAINS: 'test.invalid', DB_CATALOGO_ID: 'db', CATALOGO_FOLDER_ID: 'cat', PREVENTIVI_FOLDER_ID: 'prev' };
const UTENTI = [
  ['anna@test.invalid', 'Anna', 'Autrice', 'CL', 'Senior', 'utente', 'Sì'],
  ['bruno@test.invalid', 'Bruno', 'Head', 'CL', 'Head', 'utente', 'Sì'],
  ['carla@test.invalid', 'Carla', 'Tax', 'TAX', 'Senior', 'utente', 'Sì'],
];

function setup(opts = {}) {
  const sh = seedSheets();
  UTENTI.forEach((u) => sh.Utenti.push(u));
  if (opts.gerarchia !== false) sh.Parametri.push(['permessi_gerarchia', 'Sì', '']);   // i test storici sono con gerarchia
  const g = createGas({ root: ROOT, sheets: sh, catalogo: opts.catalogo || fx.sheets, pdfFails: !!opts.pdfFails, props: { ...PROPS } });
  seedClienti(g);
  g.ctx.pubblicaCatalogo_(g.ctx.verificaCatalogo_());
  g.ctx.writeTable_('Entita', JSON.parse(JSON.stringify(g.ctx.ENTITA_PROPOSTA)));
  return g;
}
let g = setup();
let L = g.ctx;
const call = (action, payload, token) => g.doPost({ action, payload, token, proxySecret: S });
const login = (email) => { call('auth.requestOtp', { email }); return call('auth.verifyOtp', { email, code: g.lastOtp(email) }).data.token; };
let tk = { anna: login('anna@test.invalid'), bruno: login('bruno@test.invalid'), carla: login('carla@test.invalid'), admin: login('mario.rossi@test.invalid') };

// ---------------------------------------------------------------- note (invariato)
const n = L.sanitizeNote_('<p>Ciao <strong>mondo</strong> <script>alert(1)</script><a href="x" onclick="y">link</a><img src=x onerror=alert(1)></p><div>riga</div>');
t('note: tag ammessi, script e attributi tolti', n.html === '<p>Ciao <b>mondo</b> link</p><p>riga</p>', n.html);
t('note: tag non chiusi bilanciati, solo spazi → vuote', L.sanitizeNote_('<b><i>x').html === '<b><i>x</i></b>' && L.sanitizeNote_('<p> &nbsp; </p>').html === '');

// ---------------------------------------------------------------- contenuto di prova
const sv = call('catalogo.servizi', { pillar: 'Legal & Corporate' }, tk.anna).data.servizi;
const red = sv.find((s) => s.id === 'ICL-RED');
const opz = red.attivita.find((a) => a.quando !== 'Sempre');
const tm = sv.find((s) => s.id === 'ICL-NEG');
const contenuto = () => ({
  pillar: { nome: 'Legal & Corporate' }, ambiti: ['Contrattualistica commerciale'], cliente: { id: 'CLI-000001' }, referente: 'REF-000002',
  oggetto: 'Contratti di distribuzione Germania', oggettoInterno: 'lead fiera',
  servizi: {
    'ICL-RED': { modalita: 'Corpo', importo: '1500', sconto: '10', opz: { [opz.id]: '2' }, mostraDescrizione: true },
    'ICL-NEG': { modalita: 'T&M', tariffa: '200', oreMin: '10', oreMax: '12,5' }
  },
  scontoTotale: '', note: '<p>Valido <b>30 giorni</b></p>'
});

// ---------------------------------------------------------------- totali (puri)
{
  const cat = L.catalogo_();
  const ctx = L.ctxPreventivo_(contenuto(), { email: 'anna@test.invalid', dip: 'CL' }, 'CL');
  let p = L.componiPreventivo_(cat, contenuto(), ctx);
  const d = p.documenti[0], tt = d.totali;
  t('composizione senza errori', p.errori.length === 0, JSON.stringify(p.errori));
  t('riga a corpo con sconto 10%: 1500 → 1350', d.servizi.find((s) => s.id === 'ICL-RED').min === 1350);
  t('riga T&M: 200 × 10–12,5 = 2000–2500', d.servizi.find((s) => s.id === 'ICL-NEG').min === 2000 && d.servizi.find((s) => s.id === 'ICL-NEG').max === 2500);
  t('imponibile 3350–3850, CPA 4% (SLB), IVA 22%', tt.imponibileMin === 3350 && tt.imponibileMax === 3850 && tt.cpaMin === 134 && tt.cpaMax === 154 &&
    tt.ivaMin === 766.48 && tt.totaleMin === 4250.48 && tt.totaleMax === 4884.88, JSON.stringify(tt));
  const c2 = contenuto(); c2.scontoTotale = '5';
  p = L.componiPreventivo_(cat, c2, ctx);
  t('sconto sul totale 5%: imponibile 3182,5–3657,5', p.documenti[0].totali.imponibileMin === 3182.5 && p.documenti[0].totali.imponibileMax === 3657.5);
  const c3 = contenuto(); c3.servizi['ICL-RED'].sconto = '120'; c3.scontoTotale = '-1';
  p = L.componiPreventivo_(cat, c3, ctx);
  t('sconti fuori 0–100 rifiutati', p.errori.filter((e) => /percentuale/.test(e.msg)).length === 2, JSON.stringify(p.errori));
  const c4 = contenuto(); c4.cliente.dati = { denominazione: 'Alfa Meccanica S.r.l. – sede Germania', citta: 'München', paese: 'Germania' };
  p = L.componiPreventivo_(cat, c4, ctx);
  t('dati cliente corretti sul preventivo, il resto dall\'anagrafica', p.cliente.denominazione.includes('Germania') && p.cliente.citta === 'München' && p.cliente.piva === '01234567897');
  // D16 (SPEC v1.5 §3): per i clienti esteri l'IVA NON si toglie, totali identici a quelli di un cliente italiano
  const tIt = L.componiPreventivo_(cat, contenuto(), ctx).documenti[0].totali, tEs = p.documenti[0].totali;
  t('cliente estero: IVA 22% applicata come per l\'Italia', tEs.iva === 22 && tEs.ivaMin === tIt.ivaMin && tEs.ivaMin > 0 && tEs.totaleMin === tIt.totaleMin &&
    /IVA 22%/.test(L.htmlPreventivo_(p, { i: 0, bozza: true })), JSON.stringify(tEs));
  const c5 = contenuto(); c5.pagamento = { SLB: { testo: 'Bonifico a 30 giorni', iban: 'IT60X0542811101000000123456' } };
  p = L.componiPreventivo_(cat, c5, ctx);
  t('pagamento per entità modificabile sul preventivo', p.documenti[0].pagamento.testo === 'Bonifico a 30 giorni' && p.errori.length === 0);
  c5.pagamento.SLB.iban = 'XX123';
  t('IBAN non valido rifiutato', L.componiPreventivo_(cat, c5, ctx).errori.some((e) => /IBAN/.test(e.msg)));
  // 1.7.0: T&M con più figure (profilo, tariffa, ore), PDF con solo totale o dettaglio per figura
  const c6 = contenuto();
  c6.servizi['ICL-NEG'] = { modalita: 'T&M', figure: [{ profilo: 'Socio', tariffa: '300', oreMin: '2', oreMax: '4' },
    { profilo: 'Coll. Junior', tariffa: '100', oreMin: '10', oreMax: '12,5' }] };
  p = L.componiPreventivo_(cat, c6, ctx);
  const neg = p.documenti[0].servizi.find((s) => s.id === 'ICL-NEG');
  t('T&M con 2 figure: 300×2–4 + 100×10–12,5 = 1600–2450, ore 12–16,5', p.errori.length === 0 && neg.min === 1600 && neg.max === 2450 &&
    neg.oreMin === 12 && neg.oreMax === 16.5 && neg.figure.length === 2, JSON.stringify(p.errori) + JSON.stringify(neg));
  let html = L.htmlPreventivo_(p, { i: 0, bozza: true });
  t('PDF solo totale: ore complessive, niente profili', /complessivo 12–16,5 ore \(2 figure/.test(html) && !/Coll\. Junior/.test(html));
  c6.servizi['ICL-NEG'].dettaglioFigure = true;
  html = L.htmlPreventivo_(L.componiPreventivo_(cat, c6, ctx), { i: 0, bozza: true });
  t('PDF dettaglio per figura: profilo, tariffa e importo di ciascuna', /class="figure"/.test(html) && /Socio/.test(html) && /Coll\. Junior/.test(html) &&
    /600,00/.test(html), html.slice(html.indexOf('figure'), html.indexOf('figure') + 400));
  const c7 = contenuto();
  c7.servizi['ICL-NEG'] = { modalita: 'T&M', figure: [{ profilo: '', tariffa: '100', oreMin: '1', oreMax: '2' }] };
  t('figura senza profilo rifiutata', L.componiPreventivo_(cat, c7, ctx).errori.some((e) => /profilo della figura 1/.test(e.msg)));
  c7.servizi['ICL-NEG'].figure = [{ profilo: 'Socio', tariffa: '100', oreMin: '1', oreMax: '2' }, { profilo: 'Socio', tariffa: '90', oreMin: '1', oreMax: '2' }];
  t('stesso profilo due volte rifiutato', L.componiPreventivo_(cat, c7, ctx).errori.some((e) => /due volte/.test(e.msg)));
  c7.servizi['ICL-NEG'].figure = [];
  t('T&M senza figure rifiutato', L.componiPreventivo_(cat, c7, ctx).errori.some((e) => /almeno una figura/.test(e.msg)));
  const df = L.diffContenuto_(contenuto(), c6, {});
  t('storico: figure e dettaglio nel PDF tra le differenze', df.some((x) => /figure T&M/.test(x[0]) && /Socio 300/.test(x[2])) &&
    df.some((x) => /dettaglio per figura/.test(x[0])), JSON.stringify(df));
}

// ---------------------------------------------------------------- crea, blocco, salva, log
let r = call('preventivo.crea', { contenuto: { pillar: { nome: 'Legal & Corporate' } } }, tk.anna);
t('crea: bozza PRE-000001 con blocco dell\'autrice', r.ok && r.data.id === 'PRE-000001' && r.data.stato === 'Bozza' && r.data.modificabile && !r.data.numero, JSON.stringify(r));
const id = r.data.id;
let ver = r.data.versione;
r = call('preventivo.apri', { id }, tk.bruno);
t('Head dello stesso dipartimento: vede, ma è in modifica da Anna', r.ok && !r.data.modificabile && r.data.bloccatoDa === 'anna@test.invalid');
t('salva di un altro utente mentre è bloccato → IN_MODIFICA', call('preventivo.salva', { id, versione: ver, contenuto: contenuto() }, tk.bruno).error === 'IN_MODIFICA');
t('utente di altro dipartimento → FORBIDDEN', call('preventivo.apri', { id }, tk.carla).error === 'FORBIDDEN');
r = call('preventivo.salva', { id, versione: ver, contenuto: contenuto() }, tk.anna);
t('salva: nuova versione, nessun errore', r.ok && r.data.versione === ver + 1 && r.data.errori.length === 0, JSON.stringify(r).slice(0, 300));
t('salva con versione vecchia → VERSIONE_SUPERATA', call('preventivo.salva', { id, versione: ver, contenuto: contenuto() }, tk.anna).error === 'VERSIONE_SUPERATA');
ver = r.data.versione;
let st = L.readTable_('StoricoPreventivi').filter((x) => x.ID === id);
t('log: servizi aggiunti, cliente e oggetto', st.some((x) => x.AZIONE === 'salva' && x.CAMPO === 'Servizio aggiunto' && x.DOPO.includes('ICL-RED')) &&
  st.some((x) => x.CAMPO === 'Cliente' && x.DOPO === 'CLI-000001') && st.some((x) => x.CAMPO === 'Oggetto'));
const c6 = contenuto(); delete c6.servizi['ICL-NEG']; c6.servizi['ICL-RED'].importo = '1800'; c6.ambiti = [];
r = call('preventivo.salva', { id, versione: ver, contenuto: c6 }, tk.anna);
ver = r.data.versione;
st = L.readTable_('StoricoPreventivi').filter((x) => x.ID === id);
t('log: servizio tolto, importo prima→dopo, ambito tolto', st.some((x) => x.CAMPO === 'Servizio tolto' && x.PRIMA.includes('ICL-NEG')) &&
  st.some((x) => /importo a corpo/.test(x.CAMPO) && x.PRIMA === '1500' && x.DOPO === '1800') && st.some((x) => x.CAMPO === 'Ambito tolto'));
r = call('preventivo.salva', { id, versione: ver, contenuto: c6 }, tk.anna);
t('salva senza modifiche: nessuna versione e nessun log', r.data.invariato && r.data.versione === ver);
let reg = L.rigaRegistro_(id);
t('registro: sintesi (cliente, pillar, totale)', reg.CLIENTE === 'Alfa Meccanica Srl' && reg.PILLAR === 'Legal & Corporate' && reg.TOTALE === '2055.46', reg.TOTALE);

// ---------------------------------------------------------------- anteprima ed emissione
r = call('preventivo.anteprima', { id }, tk.anna);
t('anteprima BOZZA', r.ok && r.data.errori.length === 0 && /BOZZA/.test(r.data.documenti[0].html));
const ht = r.data.documenti[0].html;
t('PDF: oggetto, cliente, sconto, CPA, IVA, totale, descrizione', ht.includes('Contratti di distribuzione Germania') && ht.includes('Alfa Meccanica Srl') &&
  ht.includes('Sconto 10%') && ht.includes('Contributo CPA 4%') && ht.includes('IVA 22%') && ht.includes('2.055,46 €') && ht.includes(red.descrizione.slice(0, 30)));
t('PDF: nessun codice interno, oggetto interno non stampato', !/\((ICL|CL|TAX)-[A-Z]{2,4}\)/.test(ht) && !ht.includes('lead fiera'));
r = call('preventivo.emetti', { id, versione: ver }, tk.anna);
const anno = new Date().getFullYear();
t('emetti: numero 1/AAAA Rev 1, stato Da approvare', r.ok && r.data.emesso && r.data.numero === `1/${anno}` && r.data.rev === '1' && r.data.stato === 'Da approvare', JSON.stringify(r).slice(0, 300));
t('emetti: documento definitivo con "nr. 1/AAAA del"', r.data.documenti[0].html.includes(`nr. 1/${anno} del`) && !/BOZZA/.test(r.data.documenti[0].html));
const files = [...g.driveFiles.values()].filter((f) => f.folder === 'Preventivi/' + anno).map((f) => f.name);
t('Drive: JSON, HTML, PDF Rev1', [`1_${anno}_Rev1.json`, `1_${anno}_Rev1.html`, `1_${anno}_Rev1.pdf`].every((x) => files.includes(x)), files.join(','));
t('emetti di nuovo senza modifiche → NESSUNA_MODIFICA', call('preventivo.emetti', { id, versione: ver }, tk.anna).error === 'NESSUNA_MODIFICA');
// revisione
const c7 = JSON.parse(JSON.stringify(c6)); c7.servizi['ICL-RED'].importo = '2000';
r = call('preventivo.salva', { id, versione: ver, contenuto: c7 }, tk.anna);
ver = r.data.versione;
t('modifica dopo emissione → da riemettere', L.rigaRegistro_(id).DA_RIEMETTERE === 'Sì');
t('approvare con modifiche non emesse → MODIFICHE_NON_EMESSE', call('preventivo.stato', { id, stato: 'Approvato' }, tk.anna).error === 'MODIFICHE_NON_EMESSE');
r = call('preventivo.emetti', { id, versione: ver }, tk.anna);
t('riemissione: stesso numero, Rev 2', r.ok && r.data.numero === `1/${anno}` && r.data.rev === '2' && r.data.documenti[0].html.includes(`1/${anno} Rev 2`));
t('Rev 1 conservata su Drive', [...g.driveFiles.values()].some((f) => f.name === `1_${anno}_Rev1.pdf`) && [...g.driveFiles.values()].some((f) => f.name === `1_${anno}_Rev2.pdf`));
r = call('preventivo.documenti', { id }, tk.anna);
t('documenti archiviati (ultima revisione)', r.ok && r.data.documenti[0].html.includes('Rev 2'));
r = call('preventivo.pdf', { id, numero: `1/${anno}` }, tk.anna);
t('PDF d\'archivio scaricabile', r.ok && Buffer.from(r.data.base64, 'base64').toString().startsWith('%PDF') && r.data.nome === `Preventivo_1_${anno}_Rev2.pdf`);

// ---------------------------------------------------------------- stati
call('preventivo.rilascia', { id }, tk.anna);
t('Rifiutato da altro dipartimento → FORBIDDEN', call('preventivo.stato', { id, stato: 'Rifiutato' }, tk.carla).error === 'FORBIDDEN');
r = call('preventivo.stato', { id, stato: 'Approvato' }, tk.bruno);
t('Head del dipartimento approva', r.ok && r.data.stato === 'Approvato' && !r.data.modificabile);
t('approvato: non modificabile', call('preventivo.salva', { id, versione: ver + 1, contenuto: c7 }, tk.anna).error === 'NON_MODIFICABILE');
t('approvato: utente non può riportarlo a Da approvare', call('preventivo.stato', { id, stato: 'Da approvare' }, tk.anna).error === 'STATO_NON_AMMESSO');
t('approvato: l\'autrice non può eliminarlo', call('preventivo.elimina', { id }, tk.anna).error === 'FORBIDDEN');
st = L.readTable_('StoricoPreventivi').filter((x) => x.ID === id && x.AZIONE === 'stato');
t('log del cambio stato con autore', st.length === 1 && st[0].UTENTE === 'bruno@test.invalid' && st[0].PRIMA === 'Da approvare' && st[0].DOPO === 'Approvato');

// ---------------------------------------------------------------- duplica, elimina, cestino, ripristina
r = call('preventivo.duplica', { id }, tk.anna);
const id2 = r.data && r.data.id;
t('duplica: nuova bozza senza numero, stesso contenuto', r.ok && id2 === 'PRE-000002' && r.data.stato === 'Bozza' && !r.data.numero &&
  JSON.stringify(call('preventivo.apri', { id: id2 }, tk.anna).data.contenuto.servizi) === JSON.stringify(c7.servizi));
t('duplica: registro con cliente e totale', L.rigaRegistro_(id2).CLIENTE === 'Alfa Meccanica Srl');
r = call('preventivo.elimina', { id: id2 }, tk.anna);
t('elimina: tolto dalla lista dell\'autrice', r.ok && !call('preventivi.lista', {}, tk.anna).data.righe.some((x) => x.id === id2));
t('eliminato: non apribile da utente', call('preventivo.apri', { id: id2 }, tk.anna).error === 'NOT_FOUND');
t('cestino: solo admin', call('preventivi.lista', { cestino: true }, tk.anna).error === 'FORBIDDEN' &&
  call('preventivi.lista', { cestino: true }, tk.admin).data.righe.some((x) => x.id === id2));
r = call('preventivo.ripristina', { id: id2 }, tk.admin);
t('ripristina (admin): torna in lista', r.ok && call('preventivi.lista', {}, tk.anna).data.righe.some((x) => x.id === id2));
t('ripristina da utente → FORBIDDEN', call('preventivo.ripristina', { id: id2 }, tk.anna).error === 'FORBIDDEN');

// ---------------------------------------------------------------- lista e permessi
r = call('preventivi.lista', {}, tk.carla);
t('lista: Carla (altro dipartimento) non vede i preventivi CL', r.ok && r.data.righe.length === 0 && r.data.vede === 'propri');
r = call('preventivi.lista', {}, tk.bruno);
t('lista: Head vede quelli del dipartimento', r.ok && r.data.righe.length === 2 && r.data.vede === 'dipartimento');
const riga = call('preventivi.lista', {}, tk.admin).data.righe.find((x) => x.id === id);
t('lista: campi per tabella e filtri', riga.numero === `1/${anno}` && riga.rev === '2' && riga.stato === 'Approvato' && riga.cliente === 'Alfa Meccanica Srl' &&
  riga.pillar === 'Legal & Corporate' && riga.emessoIl && riga.totale && riga.autore === 'anna@test.invalid' && !('BLOCCO_FINO' in riga));
r = call('preventivo.storico', { id }, tk.bruno);
t('storico consultabile dall\'Head', r.ok && r.data.righe.length > 5 && r.data.righe.some((x) => x.azione === 'emetti revisione'));
t('storico negato ad altro dipartimento', call('preventivo.storico', { id }, tk.carla).error === 'FORBIDDEN');

// blocco: scadenza e sblocco admin
r = call('preventivo.apri', { id: id2 }, tk.anna);
t('riapertura bozza: blocco di Anna', r.data.modificabile);
const row2 = L.rigaRegistro_(id2); L.aggiornaRiga_(row2, { BLOCCO_FINO: String(Date.now() - 1000) });
r = call('preventivo.apri', { id: id2 }, tk.bruno);
t('blocco scaduto: l\'Head può prenderlo', r.ok && r.data.modificabile);
t('Anna ora non può salvare (blocco di Bruno)', call('preventivo.salva', { id: id2, versione: r.data.versione, contenuto: contenuto() }, tk.anna).error === 'IN_MODIFICA');
r = call('preventivo.sblocca', { id: id2 }, tk.admin);
t('sblocco admin con log', r.ok && L.readTable_('StoricoPreventivi').some((x) => x.ID === id2 && x.AZIONE === 'sblocca' && x.PRIMA === 'bruno@test.invalid'));
t('sblocca da non admin → FORBIDDEN', call('preventivo.sblocca', { id: id2 }, tk.anna).error === 'FORBIDDEN');
t('id malformato → NOT_FOUND', call('preventivo.apri', { id: '../x' }, tk.anna).error === 'NOT_FOUND');
t('contenuto con campi estranei: ignorati', (() => {
  const x = call('preventivo.crea', { contenuto: { pillar: { nome: 'Legal & Corporate' }, hack: '<script>', STATO: 'Approvato' } }, tk.anna);
  return x.ok && x.data.stato === 'Bozza' && !('hack' in call('preventivo.apri', { id: x.data.id }, tk.anna).data.contenuto);
})());

// ---------------------------------------------------------------- numerazione progressiva e entità miste
{
  const sheets = JSON.parse(JSON.stringify(fx.sheets));
  const hp = sheets.PILLAR[0], pr = new Array(hp.length).fill('');
  pr[hp.indexOf('PILLAR')] = 'Internazionalizzazione'; pr[hp.indexOf('TIPO')] = 'Trasversale'; pr[hp.indexOf('ORDINE')] = 40; pr[hp.indexOf('ATTIVO')] = 'Sì';
  sheets.PILLAR.push(pr);
  const hs = sheets.SERVIZI[0];
  const iCF = sheets.SERVIZI.findIndex((row) => row[hs.indexOf('ENTITA')] === 'BPCF Srl' && row[hs.indexOf('STATO')] === 'Da validare');
  sheets.SERVIZI[1][hs.indexOf('PILLAR_AGGIUNTIVI')] = 'Internazionalizzazione';
  sheets.SERVIZI[iCF][hs.indexOf('PILLAR_AGGIUNTIVI')] = 'Internazionalizzazione';
  const idCF = sheets.SERVIZI[iCF][0], idSLB = sheets.SERVIZI[1][0];
  g = setup({ catalogo: sheets }); L = g.ctx;
  tk = { anna: login('anna@test.invalid') };
  const cm = { pillar: { nome: 'Internazionalizzazione' }, cliente: { id: 'CLI-000003' },
    servizi: { [idSLB]: { modalita: 'Corpo', importo: '1000' }, [idCF]: { modalita: 'Corpo', importo: '2000' } } };
  r = call('preventivo.crea', { contenuto: cm }, tk.anna);
  const idm = r.data.id;
  r = call('preventivo.emetti', { id: idm, versione: r.data.versione }, tk.anna);
  t('BPCF senza dati → emissione bloccata (passo studio)', r.ok && r.data.emesso === false && r.data.errori.some((e) => e.passo === 'studio'));
  const rows = L.readTable_('Entita'); rows[1].SEDE_LEGALE = 'Via Test 1, Pesaro'; rows[1].PIVA = '12345678903'; L.writeTable_('Entita', rows);
  r = call('preventivo.emetti', { id: idm, versione: 1 }, tk.anna);
  t('entità miste: 1/AAAA-SLB e 1/AAAA-BPCF', r.ok && r.data.documenti.map((d) => d.numero).join() === `1/${anno}-SLB,1/${anno}-BPCF`, JSON.stringify(r).slice(0, 300));
  t('BPCF: niente CPA, solo IVA; SLB con CPA', !r.data.documenti[1].html.includes('Contributo CPA') && r.data.documenti[0].html.includes('Contributo CPA') &&
    r.data.documenti[1].html.includes('2.440,00 €') && r.data.documenti[1].html.includes(`collegato: 1/${anno}-SLB`));
  r = call('preventivo.crea', { contenuto: { pillar: { nome: 'Internazionalizzazione' }, cliente: { id: 'CLI-000003' }, servizi: { [idSLB]: { modalita: 'Corpo', importo: '500' } } } }, tk.anna);
  r = call('preventivo.emetti', { id: r.data.id, versione: 1 }, tk.anna);
  t('contatore unico: secondo preventivo 2/AAAA', r.ok && r.data.numero === `2/${anno}`);
}

// ---------------------------------------------------------------- senza gerarchia (permessi_gerarchia assente = No)
{
  g = setup({ gerarchia: false }); L = g.ctx;
  tk = { anna: login('anna@test.invalid'), carla: login('carla@test.invalid'), admin: login('mario.rossi@test.invalid') };
  t('parametro assente → gerarchia spenta', L.gerarchiaAttiva_() === false);
  r = call('preventivo.crea', { contenuto: contenuto() }, tk.anna);
  const idA = r.data.id;
  call('preventivo.rilascia', { id: idA }, tk.anna);
  r = call('preventivi.lista', {}, tk.carla);
  t('senza gerarchia: Carla (altro dipartimento) vede il preventivo di Anna', r.ok && r.data.vede === 'tutti' && r.data.righe.some((x) => x.id === idA));
  r = call('preventivo.apri', { id: idA }, tk.carla);
  t('senza gerarchia: Carla lo apre in modifica', r.ok && r.data.modificabile);
  const c2 = contenuto(); c2.oggetto = 'Modificato da Carla';
  r = call('preventivo.salva', { id: idA, versione: r.data.versione, contenuto: c2 }, tk.carla);
  t('senza gerarchia: Carla salva', r.ok, JSON.stringify(r).slice(0, 200));
  t('senza gerarchia: il blocco vale ancora (Anna in sola lettura mentre Carla modifica)', call('preventivo.apri', { id: idA }, tk.anna).data.bloccatoDa === 'carla@test.invalid');
  r = call('preventivo.emetti', { id: idA, versione: r.data.versione }, tk.carla);
  t('senza gerarchia: Carla emette', r.ok && r.data.emesso);
  r = call('preventivo.stato', { id: idA, stato: 'Approvato' }, tk.carla);
  t('senza gerarchia: Carla segna Approvato', r.ok && r.data.stato === 'Approvato');
  t('senza gerarchia: storico consultabile', call('preventivo.storico', { id: idA }, tk.carla).ok);
  t('funzioni admin restano admin: eliminare un Approvato', call('preventivo.elimina', { id: idA }, tk.carla).error === 'FORBIDDEN');
  t('funzioni admin restano admin: Cestino', call('preventivi.lista', { cestino: true }, tk.carla).error === 'FORBIDDEN');
  t('funzioni admin restano admin: Sblocca, Ripristina', call('preventivo.sblocca', { id: idA }, tk.carla).error === 'FORBIDDEN' &&
    call('preventivo.ripristina', { id: idA }, tk.carla).error === 'FORBIDDEN');
  t('funzioni admin restano admin: riaprire un Approvato', call('preventivo.stato', { id: idA, stato: 'Da approvare' }, tk.carla).error === 'STATO_NON_AMMESSO');
  // riattivazione dal foglio Parametri
  L.sheet_('Parametri').appendRow(['permessi_gerarchia', 'Si', '']); L.svuotaCacheFogli_();   // come onEdit del foglio
  t('permessi_gerarchia = Si → gerarchia attiva', L.gerarchiaAttiva_() === true);
  r = call('preventivi.lista', {}, tk.carla);
  t('gerarchia riattivata: Carla non vede più il preventivo di Anna', r.ok && r.data.vede === 'propri' && !r.data.righe.some((x) => x.id === idA));
  t('gerarchia riattivata: Carla non lo apre', call('preventivo.apri', { id: idA }, tk.carla).error === 'FORBIDDEN');
}

// ---------------------------------------------------------------- PDF d'archivio non riuscito
g = setup({ pdfFails: true }); L = g.ctx;
tk = { anna: login('anna@test.invalid') };
r = call('preventivo.crea', { contenuto: contenuto() }, tk.anna);
r = call('preventivo.emetti', { id: r.data.id, versione: 1 }, tk.anna);
t('conversione PDF fallita: emesso comunque, avviso nel Log', r.ok && r.data.emesso && r.data.documenti[0].pdf === false &&
  L.readTable_('Log').some((o) => o.AZIONE === 'preventivo.pdf' && o.LIVELLO === 'WARN'));

{ // P.IVA dell'entità salvata come numero da Sheets (zero iniziale perso) → ripristinata
  const gz = setup(); const rows = gz.ctx.readTable_('Entita'); rows[0].PIVA = '1207830413'; gz.ctx.writeTable_('Entita', rows);
  gz.ctx.MEMO_ = {}; gz.cache.delete('entita_v1');
  t('Entita: P.IVA con zero iniziale ripristinata', gz.ctx.entitaRighe_()[0].PIVA === '01207830413');
  t('Entita scritto come testo', gz.formats.some((f) => f.sheet === 'Entita' && f.f === '@'));
}
t('CSP: hash dello stile del documento allineato in public/_headers', fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8').includes(docCssHash()),
  'rigenerare con node dev/doc_css_hash.mjs');

console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST PREVENTIVO PASSATI');
process.exit(fails ? 1 : 0);
