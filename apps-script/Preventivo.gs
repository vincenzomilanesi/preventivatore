/**
 * Registro dei preventivi (docs/SPEC_v1_preventivi.md): bozze sul server, emissione numerata N/AAAA con revisioni,
 * stati Da approvare / Approvato / Rifiutato, eliminazione logica con cestino, duplica, blocco di modifica esclusivo,
 * StoricoPreventivi campo per campo. Ogni azione verifica i permessi (puoGestire_; gerarchia solo se il parametro
 * permessi_gerarchia = Sì, altrimenti tutti vedono e modificano tutto; le funzioni admin restano agli admin).
 *
 * Fogli: RegistroPreventivi (una riga per preventivo), PreventiviContenuti (JSON modificabile), StoricoPreventivi.
 * Drive › Preventivi › AAAA: per ogni emissione JSON, HTML e PDF di ciascun documento (12_2026-SLB_Rev2.pdf).
 * Il PDF "ufficiale" si salva dal browser (anteprima con il font del sito); quello su Drive è la copia d'archivio
 * fatta dal convertitore di Apps Script.
 */

// ------------------------------------------------------------------ lettura/scrittura righe
/** Riga del registro per ID (oggetto con tutte le colonne) e numero di riga del foglio, oppure null. */
function rigaRegistro_(id) {
  if (!/^PRE-\d{6}$/.test(String(id || ''))) return null;
  var sh = sheet_('RegistroPreventivi'), hdr = REGISTRO_SCHEMA.RegistroPreventivi, last = sh.getLastRow();
  if (last < 2) return null;
  var cell = sh.getRange(2, 1, last - 1, 1).createTextFinder(String(id)).matchEntireCell(true).matchCase(true).findNext();
  if (!cell) return null;
  var v = sh.getRange(cell.getRow(), 1, 1, hdr.length).getValues()[0];
  var o = { _riga: cell.getRow() };
  hdr.forEach(function (h, i) { o[h] = v[i] === null || v[i] === undefined ? '' : (v[i] instanceof Date ? isoData_(v[i]) : String(v[i])); });
  return o;
}

function isoData_(d) { return Utilities.formatDate(d, 'Europe/Rome', 'yyyy-MM-dd'); }

/** Scrive i campi indicati di una riga del registro (solo quelle celle). */
function aggiornaRiga_(row, campi) {
  var sh = sheet_('RegistroPreventivi'), hdr = REGISTRO_SCHEMA.RegistroPreventivi;
  var vals = hdr.map(function (h) { return Object.prototype.hasOwnProperty.call(campi, h) ? campi[h] : row[h]; });
  sh.getRange(row._riga, 1, 1, hdr.length).setNumberFormat('@').setValues([vals.map(function (v) { return safeCell_(v); })]);
  Object.keys(campi).forEach(function (k) { row[k] = String(campi[k]); });
}

function nuovaRiga_(campi) {
  var sh = sheet_('RegistroPreventivi'), hdr = REGISTRO_SCHEMA.RegistroPreventivi;
  var r = sh.getLastRow() + 1;
  if (sh.getMaxRows() < r) sh.insertRowsAfter(sh.getMaxRows(), r - sh.getMaxRows());
  sh.getRange(r, 1, 1, hdr.length).setNumberFormat('@').setValues([hdr.map(function (h) { return safeCell_(campi[h] === undefined ? '' : campi[h]); })]);
}

function leggiContenuto_(id) {
  var r = rowsWhere_('PreventiviContenuti', 'ID', id)[0];
  if (!r) return {};
  try { return JSON.parse(r.JSON); } catch (e) { return {}; }
}

function scriviContenuto_(id, versione, contenuto) {
  var json = JSON.stringify(contenuto);
  if (json.length > CONTENUTO_MAX) fail_('PREVENTIVO_TROPPO_GRANDE');
  var sh = sheet_('PreventiviContenuti'), last = sh.getLastRow();
  var cell = last >= 2 ? sh.getRange(2, 1, last - 1, 1).createTextFinder(id).matchEntireCell(true).matchCase(true).findNext() : null;
  var r = cell ? cell.getRow() : last + 1;
  if (!cell && sh.getMaxRows() < r) sh.insertRowsAfter(sh.getMaxRows(), r - sh.getMaxRows());
  sh.getRange(r, 1, 1, 3).setNumberFormat('@').setValues([[id, String(versione), json]]);
}

/** Righe nello StoricoPreventivi: diff = [[campo, prima, dopo]] (vuoto → una riga senza campo). */
function storico_(row, user, azione, diff) {
  var now = Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd HH:mm:ss');
  var righe = (diff && diff.length ? diff : [['', '', '']]).map(function (d) {
    return [now, row.ID, row.NUMERO || '', row.REV || '', user.email, azione, d[0], d[1], d[2]].map(safeCell_);
  });
  var sh = sheet_('StoricoPreventivi'), r = sh.getLastRow() + 1;
  if (sh.getMaxRows() < r + righe.length - 1) sh.insertRowsAfter(sh.getMaxRows(), r + righe.length - 1 - sh.getMaxRows());
  sh.getRange(r, 1, righe.length, 9).setNumberFormat('@').setValues(righe);
}

function adesso_() { return Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd HH:mm'); }
function oggi_() { return Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd'); }

function conLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

// ------------------------------------------------------------------ permessi e blocco
/** Gerarchia dei permessi attiva (parametro permessi_gerarchia = Sì)? Riga assente o altro valore = no: tutti vedono tutto. */
function gerarchiaAttiva_() { return /^s[iì]$/i.test(String(param_('permessi_gerarchia') || '').trim()); }

/** Riga visibile all'utente (eliminati solo admin) o errore. */
function rigaVisibile_(id, user) {
  var row = rigaRegistro_(id);
  if (!row || (row.ELIMINATO === 'Sì' && user.profilo !== 'admin')) fail_('NOT_FOUND');
  if (!puoGestire_(row, user, gerarchiaAttiva_())) fail_('FORBIDDEN');
  return row;
}

function modificabile_(row) { return row.ELIMINATO !== 'Sì' && (row.STATO === 'Bozza' || row.STATO === 'Da approvare'); }

function bloccoAttivo_(row) { return row.BLOCCO_UTENTE && Number(row.BLOCCO_FINO) > Date.now(); }

/** Prende o rinnova il blocco di modifica; fallisce se lo tiene un altro utente. */
function prendiBlocco_(row, user) {
  if (bloccoAttivo_(row) && row.BLOCCO_UTENTE !== user.email) fail_('IN_MODIFICA');
  var min = Math.min(Math.max(Number(param_('blocco_minuti')) || 15, 5), 120);
  aggiornaRiga_(row, { BLOCCO_UTENTE: user.email, BLOCCO_FINO: String(Date.now() + min * 60000) });
}

/** Il blocco deve essere dell'utente (per salvare/emettere). */
function richiediBlocco_(row, user) {
  if (!(bloccoAttivo_(row) && row.BLOCCO_UTENTE === user.email)) {
    fail_(bloccoAttivo_(row) ? 'IN_MODIFICA' : 'BLOCCO_SCADUTO');
  }
}

/** Nessun altro lo sta modificando (per stato, elimina…). */
function nonBloccatoDaAltri_(row, user) {
  if (bloccoAttivo_(row) && row.BLOCCO_UTENTE !== user.email) fail_('IN_MODIFICA');
}

// ------------------------------------------------------------------ composizione
function ctxPreventivo_(contenuto, user, autoreDip) {
  var idc = contenuto && contenuto.cliente && /^CLI-\d{6}$/.test(String(contenuto.cliente.id || '')) ? String(contenuto.cliente.id) : '';
  var ent = {};
  entitaRighe_().forEach(function (e) { if (e.ENTITA) ent[e.ENTITA] = e; });
  var num = function (k, d) { var n = Number(String(param_(k)).replace(',', '.')); return isFinite(n) && String(param_(k)) !== '' ? n : d; };
  return {
    cliente: idc ? rowsWhere_('Clienti', 'ID_CLIENTE', idc)[0] || null : null,
    referenti: idc ? rowsWhere_('Referenti', 'ID_CLIENTE', idc) : [],
    entita: ent, utente: { email: user.email, nome: user.nome, cognome: user.cognome, dip: autoreDip || user.dip },
    oggi: oggi_(),
    aliquote: { cpa: num('cpa_percentuale', 4), iva: num('iva_percentuale', 22),
      cpaEntita: (param_('cpa_entita') || 'SLB').split(';').map(function (x) { return x.trim(); }).filter(String) },
    profiliTm: profiliTm_()
  };
}

/** Figure selezionabili nei servizi T&M: parametro profili_tm (separate da ;), altrimenti l'elenco standard. */
function profiliTm_() {
  var l = String(param_('profili_tm') || '').split(';').map(function (x) { return cleanText_(x, 60); }).filter(String);
  return l.length ? uniq_(l) : PROFILI_TM_DEFAULT.slice();
}

function componiDa_(contenuto, user, autoreDip) {
  var cat = catalogo_();
  if (!cat) fail_('CATALOGO_NON_DISPONIBILE');
  return { cat: cat, p: componiPreventivo_(cat, contenuto, ctxPreventivo_(contenuto, user, autoreDip)) };
}

/** Riepilogo per il registro (colonne di ricerca della tabella), anche da un preventivo incompleto. */
function sintesiRegistro_(p, contenuto) {
  return {
    PILLAR: p.pillar, AMBITI: (contenuto.ambiti && contenuto.ambiti.length ? contenuto.ambiti : p.ambiti).join('; '),
    ID_CLIENTE: p.cliente ? p.cliente.id : (contenuto.cliente && contenuto.cliente.id) || '',
    CLIENTE: p.cliente ? p.cliente.denominazione : '', ENTITA: p.documenti.map(function (d) { return d.entita; }).join(' + '),
    OGGETTO: p.oggetto, OGGETTO_INTERNO: p.oggettoInterno,
    IMPONIBILE: p.totali.imponibileMin === p.totali.imponibileMax ? p.totali.imponibileMin.toFixed(2) : p.totali.imponibileMin.toFixed(2) + '-' + p.totali.imponibileMax.toFixed(2),
    TOTALE: p.totali.totaleMin === p.totali.totaleMax ? p.totali.totaleMin.toFixed(2) : p.totali.totaleMin.toFixed(2) + '-' + p.totali.totaleMax.toFixed(2)
  };
}

/** Contenuto ammesso dal browser: solo i campi del preventivo, niente altro. */
function pulisciContenuto_(c) {
  c = c && typeof c === 'object' ? c : {};
  var out = {};
  ['pillar', 'ambiti', 'cliente', 'referente', 'oggetto', 'oggettoInterno', 'servizi', 'scontoTotale', 'note', 'pagamento'].forEach(function (k) {
    if (c[k] !== undefined) out[k] = c[k];
  });
  return JSON.parse(JSON.stringify(out));
}

function nomiServizi_(cat, pillar) {
  var sp = pillar ? serviziPillar_(cat, pillar) : null, n = {};
  (sp ? sp.servizi : []).forEach(function (s) { n[s.id] = s.nome; });
  return n;
}

/** Stato del preventivo per il portale (senza dati interni del blocco). */
function vista_(row, user) {
  var mio = bloccoAttivo_(row) && row.BLOCCO_UTENTE === user.email;
  return { id: row.ID, numero: row.NUMERO, rev: row.REV, stato: row.STATO, eliminato: row.ELIMINATO === 'Sì', versione: Number(row.VERSIONE) || 1,
    daRiemettere: row.DA_RIEMETTERE === 'Sì', emessoIl: row.EMESSO_IL, autore: row.UTENTE,
    modificabile: modificabile_(row) && (!bloccoAttivo_(row) || mio), bloccatoDa: bloccoAttivo_(row) && !mio ? row.BLOCCO_UTENTE : '',
    documenti: documentiDi_(row) };
}

function documentiDi_(row) {
  return String(row.DOCUMENTI || '').split('|').filter(String).map(function (x) {
    var p = x.split(';');
    return { numero: p[0], entita: p[1] || '', pdf: !!p[2] };
  });
}

// ------------------------------------------------------------------ azioni
/** Nuova bozza dal contenuto (anche parziale); l'autore prende il blocco. */
function actPreventivoCrea_(p, user) {
  var contenuto = pulisciContenuto_(p.contenuto);
  return conLock_(function () {
    var n = counter_('PRE'), id = 'PRE-' + String(n).padStart(6, '0'), now = adesso_();
    setCounter_('PRE', n + 1);
    nuovaRiga_({ ID: id, STATO: 'Bozza', ANNO: now.slice(0, 4), CREATO_IL: now, UTENTE: user.email, DIP: user.dip, VERSIONE: '1',
      AGGIORNATO_IL: now, AGGIORNATO_DA: user.email, ELIMINATO: '', PILLAR: contenuto.pillar && contenuto.pillar.nome || '' });
    scriviContenuto_(id, 1, contenuto);
    var row = rigaRegistro_(id);
    try { if (contenuto.pillar) aggiornaRiga_(row, sintesiRegistro_(componiDa_(contenuto, user, user.dip).p, contenuto)); } catch (e) { /* catalogo assente */ }
    prendiBlocco_(row, user);
    // v1.5: il primo salvataggio porta già tutto il contenuto (passi 1–4 fatti nel browser) → nello storico campo per campo
    var diff = [];
    try { diff = diffContenuto_({}, contenuto, nomiServizi_(catalogo_(), contenuto.pillar && contenuto.pillar.nome)); } catch (e) { diff = []; }
    storico_(row, user, 'crea', diff);
    return vista_(row, user);
  });
}

/** Apre un preventivo: contenuto + stato; se modificabile e libero prende il blocco. */
function actPreventivoApri_(p, user) {
  return conLock_(function () {
    var row = rigaVisibile_(p.id, user);
    if (modificabile_(row) && !(bloccoAttivo_(row) && row.BLOCCO_UTENTE !== user.email) && p.modifica !== false) prendiBlocco_(row, user);
    var out = vista_(row, user);
    out.contenuto = leggiContenuto_(row.ID);
    // cliente già pronto per la pagina unica: una chiamata in meno
    var idc = out.contenuto.cliente && out.contenuto.cliente.id;
    if (idc) { try { out.cliente = actClientiGet_({ id: idc }); } catch (e) { out.cliente = null; } }
    // e ambiti/servizi del pillar: la pagina unica si apre senza altre chiamate
    var pil = out.contenuto.pillar && out.contenuto.pillar.nome;
    if (pil) { try { var cat = catalogo_(); out.servizi = cat ? serviziPillar_(cat, pil) : null; } catch (e) { out.servizi = null; } }
    return out;
  });
}

/** Rinnova il blocco (la pagina lo chiama ogni 2 minuti). */
function actPreventivoBlocco_(p, user) {
  return conLock_(function () {
    var row = rigaVisibile_(p.id, user);
    if (!modificabile_(row)) fail_('NON_MODIFICABILE');
    prendiBlocco_(row, user);
    return { fino: Number(row.BLOCCO_FINO) };
  });
}

function actPreventivoRilascia_(p, user) {
  return conLock_(function () {
    var row = rigaRegistro_(p.id);
    if (row && row.BLOCCO_UTENTE === user.email) aggiornaRiga_(row, { BLOCCO_UTENTE: '', BLOCCO_FINO: '' });
    return { rilasciato: true };
  });
}

/** Admin: toglie il blocco di un altro utente (es. pagina chiusa male). */
function actPreventivoSblocca_(p, user) {
  return conLock_(function () {
    var row = rigaVisibile_(p.id, user);
    var prima = row.BLOCCO_UTENTE;
    aggiornaRiga_(row, { BLOCCO_UTENTE: '', BLOCCO_FINO: '' });
    storico_(row, user, 'sblocca', [['Blocco', prima, '']]);
    return vista_(row, user);
  });
}

/** Salva il contenuto (bozza o "Da approvare" da riemettere): blocco dell'utente, versione attesa, diff nel log. */
function actPreventivoSalva_(p, user) {
  var nuovo = pulisciContenuto_(p.contenuto);
  return conLock_(function () {
    var row = rigaVisibile_(p.id, user);
    if (!modificabile_(row)) fail_('NON_MODIFICABILE');
    richiediBlocco_(row, user);
    if (Number(p.versione) !== Number(row.VERSIONE)) fail_('VERSIONE_SUPERATA');
    var vecchio = leggiContenuto_(row.ID);
    var c = componiDa_(nuovo, user, row.DIP);
    var diff = diffContenuto_(vecchio, nuovo, nomiServizi_(c.cat, c.p.pillar || (vecchio.pillar && vecchio.pillar.nome)));
    if (!diff.length) return { versione: Number(row.VERSIONE), errori: c.p.errori, avvisi: c.p.avvisi, totali: c.p.totali, invariato: true };
    var ver = Number(row.VERSIONE) + 1;
    scriviContenuto_(row.ID, ver, nuovo);
    var campi = sintesiRegistro_(c.p, nuovo);
    campi.VERSIONE = String(ver); campi.AGGIORNATO_IL = adesso_(); campi.AGGIORNATO_DA = user.email;
    if (row.STATO === 'Da approvare') campi.DA_RIEMETTERE = 'Sì';
    aggiornaRiga_(row, campi);
    storico_(row, user, 'salva', diff);
    return { versione: ver, errori: c.p.errori, avvisi: c.p.avvisi, totali: c.p.totali, daRiemettere: row.DA_RIEMETTERE === 'Sì' };
  });
}

/** Anteprima (BOZZA) del contenuto salvato: errori/avvisi, totali e HTML di ogni documento. */
function actPreventivoAnteprima_(p, user) {
  var row = rigaVisibile_(p.id, user);
  var c = componiDa_(leggiContenuto_(row.ID), user, row.DIP).p;
  var out = { errori: c.errori, avvisi: c.avvisi, totali: c.totali,
    documenti: c.documenti.map(function (d) { return { entita: d.entita, totali: d.totali, nServizi: d.servizi.length }; }) };
  if (!c.errori.length) out.documenti.forEach(function (d, i) { d.html = htmlPreventivo_(c, { i: i, bozza: true }); });
  return out;
}

/**
 * Emissione: prima volta → numero N/AAAA (contatore unico dello Studio), Rev 1, stato "Da approvare";
 * riemissione di un "Da approvare" modificato → stesso numero, Rev + 1. Archivia JSON, HTML, PDF su Drive.
 */
function actPreventivoEmetti_(p, user) {
  return conLock_(function () {
    var row = rigaVisibile_(p.id, user);
    if (!modificabile_(row)) fail_('NON_MODIFICABILE');
    richiediBlocco_(row, user);
    if (Number(p.versione) !== Number(row.VERSIONE)) fail_('VERSIONE_SUPERATA');
    if (row.STATO === 'Da approvare' && row.DA_RIEMETTERE !== 'Sì') fail_('NESSUNA_MODIFICA');
    var contenuto = leggiContenuto_(row.ID);
    var c = componiDa_(contenuto, user, row.DIP).p;
    if (c.errori.length) return { emesso: false, errori: c.errori, avvisi: c.avvisi };
    var oggi = c.oggi, anno = row.NUMERO ? row.ANNO : oggi.slice(0, 4), base = row.NUMERO, rev = row.NUMERO ? Number(row.REV) + 1 : 1;
    if (!base) {
      var key = 'PRV-' + anno, n = counter_(key);
      base = formatPreventivoNumber_(anno, n);
      setCounter_(key, n + 1);
    }
    var numeri = numeriDocumenti_(base, c.documenti);
    var folder = cartellaAnno_(anno);
    var file = function (num, ext) { return num.replace('/', '_') + '_Rev' + rev + ext; };
    folder.createFile(file(base, '.json'), JSON.stringify({ id: row.ID, numeri: numeri, rev: rev, contenuto: contenuto, preventivo: c }), 'application/json');
    var docs = c.documenti.map(function (d, i) {
      var html = htmlPreventivo_(c, { i: i, numero: numeri[i], rev: rev, data: oggi, collegati: numeri.filter(function (x, j) { return j !== i; }) });
      folder.createFile(file(numeri[i], '.html'), html, 'text/html');
      var pdf = '';
      try {
        pdf = folder.createFile(Utilities.newBlob(html, 'text/html', file(numeri[i], '.html')).getAs('application/pdf').setName(file(numeri[i], '.pdf'))).getUrl();
      } catch (e) {
        log_('WARN', 'preventivo.pdf', user.email, numeri[i] + ' Rev ' + rev + ': PDF d\'archivio non creato (' + String(e && e.message || e) + ')');
      }
      return numeri[i] + ';' + d.entita + ';' + pdf;
    });
    var campi = sintesiRegistro_(c, contenuto);
    campi.NUMERO = base; campi.REV = String(rev); campi.ANNO = anno; campi.STATO = 'Da approvare'; campi.EMESSO_IL = oggi;
    campi.STATO_IL = adesso_(); campi.DOCUMENTI = docs.join('|'); campi.DA_RIEMETTERE = ''; campi.VERSIONE_CATALOGO = c.versione;
    campi.AGGIORNATO_IL = adesso_(); campi.AGGIORNATO_DA = user.email;
    aggiornaRiga_(row, campi);
    storico_(row, user, rev === 1 ? 'emetti' : 'emetti revisione', [['Numero', '', numeroRev_(base, rev)], ['Totale', '', fmtRangeEuro_(c.totali.totaleMin, c.totali.totaleMax)]]);
    log_('INFO', 'preventivo.emetti', user.email, numeroRev_(base, rev) + ' – ' + row.ID + ' – ' + (c.cliente && c.cliente.id));
    var out = vista_(row, user);
    out.emesso = true;
    out.documenti.forEach(function (d, i) { d.html = htmlArchiviato_(file(numeri[i], '.html'), anno); });
    return out;
  });
}

/** Cambio di stato: Da approvare → Approvato / Rifiutato; l'admin può riportare a Da approvare. */
function actPreventivoStato_(p, user) {
  var nuovo = String(p.stato || '');
  if (['Approvato', 'Rifiutato', 'Da approvare'].indexOf(nuovo) < 0) fail_('BAD_REQUEST');
  return conLock_(function () {
    var row = rigaVisibile_(p.id, user);
    if (row.ELIMINATO === 'Sì') fail_('NON_MODIFICABILE');
    nonBloccatoDaAltri_(row, user);
    var ok = (row.STATO === 'Da approvare' && nuovo !== 'Da approvare') ||
      (user.profilo === 'admin' && nuovo === 'Da approvare' && (row.STATO === 'Approvato' || row.STATO === 'Rifiutato'));
    if (!ok) fail_('STATO_NON_AMMESSO');
    if (nuovo !== 'Da approvare' && row.DA_RIEMETTERE === 'Sì') fail_('MODIFICHE_NON_EMESSE');
    var prima = row.STATO;
    aggiornaRiga_(row, { STATO: nuovo, STATO_IL: adesso_(), AGGIORNATO_IL: adesso_(), AGGIORNATO_DA: user.email, BLOCCO_UTENTE: '', BLOCCO_FINO: '' });
    storico_(row, user, 'stato', [['Stato', prima, nuovo]].concat(p.motivo ? [['Motivo', '', String(p.motivo).slice(0, 500)]] : []));
    return vista_(row, user);
  });
}

/** Eliminazione logica (nascosto agli utenti, nel Cestino per gli admin). Un Approvato lo elimina solo l'admin. */
function actPreventivoElimina_(p, user) {
  return conLock_(function () {
    var row = rigaVisibile_(p.id, user);
    if (row.ELIMINATO === 'Sì') fail_('NOT_FOUND');
    nonBloccatoDaAltri_(row, user);
    if (row.STATO === 'Approvato' && user.profilo !== 'admin') fail_('FORBIDDEN');
    aggiornaRiga_(row, { ELIMINATO: 'Sì', ELIMINATO_DA: user.email, ELIMINATO_IL: adesso_(), BLOCCO_UTENTE: '', BLOCCO_FINO: '' });
    storico_(row, user, 'elimina', [['Eliminato', '', 'Sì']].concat(p.motivo ? [['Motivo', '', String(p.motivo).slice(0, 500)]] : []));
    return { eliminato: true };
  });
}

function actPreventivoRipristina_(p, user) {
  if (user.profilo !== 'admin') fail_('FORBIDDEN');
  return conLock_(function () {
    var row = rigaRegistro_(p.id);
    if (!row || row.ELIMINATO !== 'Sì') fail_('NOT_FOUND');
    aggiornaRiga_(row, { ELIMINATO: '', ELIMINATO_DA: '', ELIMINATO_IL: '' });
    storico_(row, user, 'ripristina', [['Eliminato', 'Sì', '']]);
    return vista_(row, user);
  });
}

/** Duplica in una nuova bozza (stesso contenuto, nessun numero); l'utente che duplica è l'autore. */
function actPreventivoDuplica_(p, user) {
  var src = rigaVisibile_(p.id, user);
  var contenuto = leggiContenuto_(src.ID);
  var out = actPreventivoCrea_({ contenuto: contenuto }, user);
  conLock_(function () {
    storico_(src, user, 'duplica', [['Duplicato in', '', out.id]]);
    storico_(rigaRegistro_(out.id), user, 'duplica', [['Duplicato da', '', numeroRev_(src.NUMERO || src.ID, src.REV)]]);
  });
  // riepilogo del registro della nuova bozza
  return actPreventivoSalvaSintesi_(out.id, user);
}

function actPreventivoSalvaSintesi_(id, user) {
  return conLock_(function () {
    var row = rigaRegistro_(id), contenuto = leggiContenuto_(id);
    try { aggiornaRiga_(row, sintesiRegistro_(componiDa_(contenuto, user, row.DIP).p, contenuto)); } catch (e) { /* catalogo assente */ }
    return vista_(row, user);
  });
}

/**
 * Elenco per la tabella (filtri, ordinamento, CSV nel browser: i volumi di uno Studio sono piccoli).
 * cestino=true → solo gli eliminati (admin). Righe senza blocco/versione interni.
 */
function actPreventiviLista_(p, user) {
  var cestino = !!p.cestino;
  if (cestino && user.profilo !== 'admin') fail_('FORBIDDEN');
  var gerarchia = gerarchiaAttiva_();
  var righe = readTable_('RegistroPreventivi').filter(function (r) {
    return r.ID && (cestino ? r.ELIMINATO === 'Sì' : r.ELIMINATO !== 'Sì') && puoGestire_(r, user, gerarchia);
  });
  return {
    righe: righe.map(function (r) {
      return { id: r.ID, numero: r.NUMERO, rev: r.REV, anno: r.ANNO, stato: r.STATO, creatoIl: r.CREATO_IL, emessoIl: r.EMESSO_IL,
        statoIl: r.STATO_IL, autore: r.UTENTE, dip: r.DIP, pillar: r.PILLAR, ambiti: r.AMBITI, cliente: r.CLIENTE, idCliente: r.ID_CLIENTE,
        entita: r.ENTITA, oggetto: r.OGGETTO, oggettoInterno: r.OGGETTO_INTERNO, imponibile: r.IMPONIBILE, totale: r.TOTALE,
        daRiemettere: r.DA_RIEMETTERE === 'Sì', aggiornatoIl: r.AGGIORNATO_IL, aggiornatoDa: r.AGGIORNATO_DA,
        bloccatoDa: bloccoAttivo_(r) && r.BLOCCO_UTENTE !== user.email ? r.BLOCCO_UTENTE : '',
        eliminatoDa: r.ELIMINATO_DA, eliminatoIl: r.ELIMINATO_IL };
    }),
    vede: user.profilo === 'admin' || !gerarchia ? 'tutti' : (user.ruolo === 'Head' ? 'dipartimento' : 'propri')
  };
}

function actPreventivoStorico_(p, user) {
  var row = rigaVisibile_(p.id, user);
  return { righe: rowsWhere_('StoricoPreventivi', 'ID', row.ID).map(function (r) {
    return { ts: r.TS, utente: r.UTENTE, azione: r.AZIONE, campo: r.CAMPO, prima: r.PRIMA, dopo: r.DOPO, rev: r.REV };
  }) };
}

/** Documenti archiviati dell'ultima emissione (HTML) del preventivo. */
function actPreventivoDocumenti_(p, user) {
  var row = rigaVisibile_(p.id, user);
  if (!row.NUMERO) fail_('NOT_FOUND');
  return { documenti: documentiDi_(row).map(function (d) {
    return { numero: d.numero, entita: d.entita, pdf: d.pdf, html: htmlArchiviato_(d.numero.replace('/', '_') + '_Rev' + row.REV + '.html', row.ANNO) };
  }) };
}

function actPreventivoPdf_(p, user) {
  var row = rigaVisibile_(p.id, user);
  var d = documentiDi_(row).filter(function (x) { return x.numero === String(p.numero || ''); })[0];
  if (!d || !d.pdf) fail_('NOT_FOUND');
  var nome = d.numero.replace('/', '_') + '_Rev' + row.REV + '.pdf';
  var f = fileArchiviato_(nome, row.ANNO);
  if (!f) fail_('NOT_FOUND');
  return { nome: 'Preventivo_' + nome, base64: Utilities.base64Encode(f.getBlob().getBytes()) };
}

// ------------------------------------------------------------------ Drive e Dati Studio
function cartellaAnno_(anno) {
  var id = cfg_().PREVENTIVI_FOLDER_ID;
  if (!id) fail_('CONFIG_ERROR');
  var root = DriveApp.getFolderById(id);
  var it = root.getFoldersByName(String(anno));
  return it.hasNext() ? it.next() : root.createFolder(String(anno));
}

function fileArchiviato_(nome, anno) {
  var it = cartellaAnno_(anno).getFilesByName(nome);
  return it.hasNext() ? it.next() : null;
}

function htmlArchiviato_(nome, anno) {
  var f = fileArchiviato_(nome, anno);
  return f ? f.getBlob().getDataAsString('UTF-8') : '';
}

/** Entità (carta intestata, pagamento) e capofila per la pagina del preventivo. */
function actStudioDati_(p, user) {
  var cat = catalogo_();
  var dip = {};
  ((cat && cat.dipartimenti) || []).forEach(function (d) { dip[d.COD] = d; });
  var d = dip[user.dip] || {};
  var num = function (k, def) { var n = Number(String(param_(k)).replace(',', '.')); return String(param_(k)) !== '' && isFinite(n) ? n : def; };
  return {
    entita: entitaRighe_().filter(function (e) { return e.ENTITA; }).map(function (e) {
      var o = {};
      REGISTRO_SCHEMA.Entita.forEach(function (k) { o[k] = e[k]; });
      o.mancanti = ENTITA_OBBLIGATORI.filter(function (k) { return !String(e[k] || '').trim(); });
      return o;
    }),
    capofila: { dip: user.dip, dipNome: d.NOME || '', head: d.HEAD || '' },
    aliquote: { cpa: num('cpa_percentuale', 4), iva: num('iva_percentuale', 22),
      cpaEntita: (param_('cpa_entita') || 'SLB').split(';').map(function (x) { return x.trim(); }).filter(String) },
    profiliTm: profiliTm_()
  };
}

/** Figure selezionabili nei servizi T&M: parametro profili_tm (separate da ;), altrimenti l'elenco standard. */
function profiliTm_() {
  var l = String(param_('profili_tm') || '').split(';').map(function (x) { return cleanText_(x, 60); }).filter(String);
  return l.length ? uniq_(l) : PROFILI_TM_DEFAULT.slice();
}
