/**
 * Logica di business PURA: nessuna chiamata a SpreadsheetApp, CacheService, MailApp…
 * Così si porta 1:1 in JavaScript sul Worker Cloudflare in fase 2 (handoff §7.4.3)
 * e si testa in Node (dev/test_backend.mjs).
 */

function normalizeEmail_(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail_(email) {
  return /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(email) && email.length <= 254;
}

/** true se il dominio dell'e-mail è tra quelli ammessi (match esatto, niente sottodomini impliciti). */
function isEmailDomainAllowed_(email, allowedDomains) {
  var dom = email.split('@')[1] || '';
  return allowedDomains.indexOf(dom) >= 0;
}

function isValidOtpFormat_(code) {
  return /^\d{6}$/.test(String(code || ''));
}

/** Codice OTP a 6 cifre da una stringa casuale esadecimale (es. due UUID senza trattini). */
function otpFromRandomHex_(hex) {
  var n = parseInt(String(hex).replace(/[^0-9a-f]/gi, '').slice(0, 12), 16);
  return String(n % 1000000).padStart(6, '0');
}

/** Numero preventivo N/AAAA (+ suffisso entità se preventivi collegati, decisione F): 12/2026, 12/2026-SLB. */
function formatPreventivoNumber_(year, n, suffix) {
  return n + '/' + year + (suffix ? '-' + suffix : '');
}

/** Converte le righe di un foglio (prima riga = intestazioni) in oggetti. */
function rowsToObjects_(values) {
  if (!values || values.length < 1) return [];
  var hdr = values[0].map(String);
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    if (r.every(function (v) { return v === '' || v === null; })) continue;
    var o = {};
    for (var j = 0; j < hdr.length; j++) o[hdr[j]] = r[j];
    out.push(o);
  }
  return out;
}

/**
 * true se il valore significa "Sì": accetta Sì / Si / SI / sì / sí (spazi e maiuscole ignorati) e la casella
 * di controllo spuntata (true). Tutto il resto (No, vuoto, "Sìx"…) è false.
 */
function isYes_(v) {
  if (v === true) return true;
  var s = String(v === null || v === undefined ? '' : v).trim().toLowerCase();
  s = s.normalize ? s.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : s;
  return s === 'si';
}

/** Utente abilitato al login: presente in Utenti con ATTIVO = Sì (vedi isYes_). */
function findActiveUser_(users, email) {
  for (var i = 0; i < users.length; i++) {
    var u = users[i];
    if (normalizeEmail_(u.EMAIL) === email && isYes_(u.ATTIVO)) {
      return {
        email: email,
        nome: String(u.NOME || ''),
        cognome: String(u.COGNOME || ''),
        dip: String(u.DIP || ''),
        ruolo: String(u.RUOLO || ''),
        profilo: String(u.PROFILO || 'utente') === 'admin' ? 'admin' : 'utente'
      };
    }
  }
  return null;
}

/** Confronto intestazioni foglio vs schema atteso: ritorna l'elenco delle differenze (vuoto = ok). */
function diffHeaders_(actual, expected) {
  var diffs = [];
  for (var i = 0; i < expected.length; i++) {
    if (String(actual[i] || '') !== expected[i]) diffs.push('col ' + (i + 1) + ': atteso "' + expected[i] +
      '", trovato "' + (actual[i] || '') + '"');
  }
  return diffs;
}

/** Chiavi di cache da rimuovere per sbloccare un utente (limite richieste OTP + codice in corso). */
function unlockCacheKeys_(email) {
  return ['otp_rl_' + email, 'otp_' + email];
}

/** Testo sicuro per celle di export (no formule iniettate: =, +, -, @). */
function safeCell_(v) {
  var s = v === null || v === undefined ? '' : String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

// ================================================================== CLIENTI: normalizzazione e import HubSpot
// Funzioni pure: ricevono tabelle (array di array) e oggetti, restituiscono oggetti. Nessun accesso a fogli/Drive.

/** Testo ripulito: spazi multipli compressi, trim, lunghezza massima opzionale. */
function cleanText_(v, max) {
  var s = String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim();
  return max ? s.slice(0, max) : s;
}

/** Chiave di confronto/ricerca: minuscole, senza accenti, solo lettere e cifre separate da uno spazio. */
function normKey_(v) {
  var s = String(v === null || v === undefined ? '' : v).toLowerCase();
  if (s.normalize) s = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return s.replace(/[^a-z0-9]+/g, ' ').trim();
}

/** P.IVA italiana: 11 cifre con cifra di controllo corretta (00000000000 esclusa). */
function isValidPivaIt_(p) {
  if (!/^\d{11}$/.test(p) || /^0+$/.test(p)) return false;
  var s = 0;
  for (var i = 0; i < 10; i++) {
    var n = Number(p.charAt(i));
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    s += n;
  }
  return (10 - s % 10) % 10 === Number(p.charAt(10));
}

/**
 * P.IVA normalizzata o '' se non valida. Italiana: 11 cifre (prefisso IT, spazi, punti e trattini tolti) con
 * controllo. Estera UE: prefisso paese + 2–13 caratteri alfanumerici, accettata così com'è (non verificabile).
 */
function normPiva_(v) {
  var s = String(v === null || v === undefined ? '' : v).toUpperCase().replace(/[\s.\-]/g, '');
  if (!s) return '';
  var it = s.replace(/^IT/, '');
  if (/^\d+$/.test(it)) return isValidPivaIt_(it) ? it : '';
  return /^(AT|BE|BG|CY|CZ|DE|DK|EE|EL|ES|FI|FR|HR|HU|IE|LT|LU|LV|MT|NL|PL|PT|RO|SE|SI|SK|XI|CHE|GB|SM)[A-Z0-9]{2,13}$/
    .test(s) ? s : '';
}

/** Codice fiscale: persona fisica (16 caratteri con carattere di controllo) o soggetto diverso (11 cifre). */
function isValidCf_(cf) {
  var s = String(cf || '').toUpperCase();
  if (/^\d{11}$/.test(s)) return isValidPivaIt_(s);
  if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(s)) return false;
  var odd = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];
  var sum = 0;
  for (var i = 0; i < 15; i++) {
    var c = s.charAt(i);
    var v = /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 65;
    sum += i % 2 === 0 ? odd[v] : v;   // posizioni dispari (1ª, 3ª…) = indice pari
  }
  return String.fromCharCode(65 + sum % 26) === s.charAt(15);
}

/** CF normalizzato (maiuscolo, senza spazi) o '' se non valido. */
function normCf_(v) {
  var s = String(v === null || v === undefined ? '' : v).toUpperCase().replace(/\s/g, '');
  return s && isValidCf_(s) ? s : '';
}

/** Dominio web/e-mail: minuscolo, senza protocollo, www. e percorso. */
function normDomain_(v) {
  return String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[\/?#].*$/, '');
}

/** true se il dominio è (o è sottodominio di) un provider di posta/PEC: l'azienda è stata creata da un'e-mail privata. */
function isMailProviderDomain_(d) {
  for (var i = 0; i < MAIL_PROVIDER_DOMAINS.length; i++) {
    var g = MAIL_PROVIDER_DOMAINS[i];
    if (d === g || d.slice(-(g.length + 1)) === '.' + g) return true;
  }
  return false;
}

function normPaese_(v) {
  var s = cleanText_(v, 60);
  var k = s.toLowerCase();
  return Object.prototype.hasOwnProperty.call(PAESE_ALIAS, k) ? PAESE_ALIAS[k] : titleIfUpper_(s);
}

/**
 * Parser CSV (RFC 4180): virgolette, virgolette raddoppiate, a capo dentro i campi, CRLF, BOM UTF-8.
 * Separatore: virgola o punto e virgola, scelto contando quelli della prima riga fuori dalle virgolette.
 */
function parseCsv_(text) {
  var t = String(text || '').replace(/^﻿/, '');
  var first = '', q = false;
  for (var k = 0; k < t.length; k++) {
    var ch = t.charAt(k);
    if (ch === '"') q = !q;
    else if (!q && (ch === '\n' || ch === '\r')) break;
    else if (!q) first += ch;
  }
  var sep = (first.split(';').length > first.split(',').length) ? ';' : ',';
  var rows = [], row = [], field = '', inQ = false, i = 0, n = t.length;
  while (i < n) {
    var c = t.charAt(i);
    if (inQ) {
      if (c === '"') {
        if (t.charAt(i + 1) === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === sep) { row.push(field); field = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); field = '';
      if (!(row.length === 1 && row[0] === '')) rows.push(row);
      row = [];
      i += (c === '\r' && t.charAt(i + 1) === '\n') ? 2 : 1;
      continue;
    }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Indici delle colonne per chiave logica (primo alias trovato nell'intestazione), -1 se assente. */
function headerIndex_(hdr, aliases) {
  var h = hdr.map(function (x) { return String(x).replace(/^﻿/, '').trim(); });
  var out = {};
  Object.keys(aliases).forEach(function (k) {
    out[k] = -1;
    for (var i = 0; i < aliases[k].length && out[k] < 0; i++) out[k] = h.indexOf(aliases[k][i]);
  });
  return out;
}

/** 'elibra_pg' | 'elibra_pf' | 'aziende' | 'contatti' | '' secondo le intestazioni dell'export. */
function detectHubspotExport_(hdr) {
  var pf = headerIndex_(hdr, ELIBRA_COLS.pf);
  if (pf.ID >= 0 && pf.NOMINATIVO >= 0 && pf.PG >= 0) return 'elibra_pf';
  var pg = headerIndex_(hdr, ELIBRA_COLS.pg);
  if (pg.ID >= 0 && pg.NOME >= 0 && pg.CLIENTE >= 0) return 'elibra_pg';
  var c = headerIndex_(hdr, HUBSPOT_COLS.contatti);
  if (c.ID >= 0 && c.COGNOME >= 0 && c.EMAIL >= 0) return 'contatti';
  var a = headerIndex_(hdr, HUBSPOT_COLS.aziende);
  if (a.ID >= 0 && a.NOME >= 0) return 'aziende';
  return '';
}

function missingCols_(idx, required) {
  return required.filter(function (k) { return idx[k] < 0; });
}

/**
 * Export Aziende → record pronti per il foglio Clienti.
 * Scarti: senza ID, senza nome, dominio di un provider di posta/PEC senza P.IVA (aziende create in automatico
 * da e-mail private, es. le "Artidea" su 191.it). P.IVA non valida → campo vuoto + avviso.
 * Doppioni di P.IVA: resta il record più completo (poi il più recente, poi l'ID minore); gli altri ID HubSpot
 * vanno in ID_HUBSPOT_ALTRI e nel report doppioni.
 */
function prepareAziende_(table) {
  var idx = headerIndex_(table[0] || [], HUBSPOT_COLS.aziende);
  var miss = missingCols_(idx, ['ID', 'NOME']);
  if (miss.length) return { error: 'IMPORT_INTESTAZIONI', mancanti: miss };
  var get = function (r, k) { return idx[k] >= 0 ? r[idx[k]] : ''; };
  var out = { righe: table.length - 1, records: [], scarti: [], avvisi: [], doppioni: [],
    colonneAssenti: Object.keys(idx).filter(function (k) { return idx[k] < 0; }) };
  var seenId = {};
  for (var i = 1; i < table.length; i++) {
    var r = table[i];
    var id = String(get(r, 'ID')).replace(/\D/g, '');
    var nome = cleanText_(get(r, 'NOME'), 200);
    if (!id) { out.scarti.push({ id: '', nome: nome, motivo: 'senza ID record' }); continue; }
    if (seenId[id]) { out.scarti.push({ id: id, nome: nome, motivo: 'ID record ripetuto nel file' }); continue; }
    seenId[id] = true;
    if (!nome) { out.scarti.push({ id: id, nome: '', motivo: 'senza nome azienda' }); continue; }
    var dom = normDomain_(get(r, 'DOMINIO'));
    var pivaRaw = cleanText_(get(r, 'PIVA'));
    var piva = normPiva_(pivaRaw);
    if (!piva && isMailProviderDomain_(dom)) {
      out.scarti.push({ id: id, nome: nome, motivo: 'creata da e-mail di un provider di posta (' + dom + ')' });
      continue;
    }
    if (pivaRaw && !piva) out.avvisi.push({ id: id, nome: nome, motivo: 'P.IVA non valida, non importata: ' + pivaRaw });
    var ind = [cleanText_(get(r, 'INDIRIZZO'), 150), cleanText_(get(r, 'INDIRIZZO2'), 100)].filter(String).join(', ');
    out.records.push({
      ID_HUBSPOT: id, ID_HUBSPOT_ALTRI: '', TIPO: 'azienda', RAGIONE_SOCIALE: nome, PIVA: piva,
      TELEFONO: cleanText_(get(r, 'TELEFONO'), 40), INDIRIZZO: ind, CAP: cleanText_(get(r, 'CAP'), 12),
      CITTA: cleanText_(get(r, 'CITTA'), 80), PROVINCIA: cleanText_(get(r, 'PROVINCIA'), 60),
      PAESE: normPaese_(get(r, 'PAESE')) || normPaese_(get(r, 'NAZIONE')), DOMINIO: dom,
      _mod: cleanText_(get(r, 'MODIFICATO'))
    });
  }
  // doppioni di P.IVA
  var byPiva = {};
  out.records.forEach(function (rec) { if (rec.PIVA) (byPiva[rec.PIVA] = byPiva[rec.PIVA] || []).push(rec); });
  var drop = {};
  Object.keys(byPiva).forEach(function (p) {
    var g = byPiva[p];
    if (g.length < 2) return;
    g.sort(function (a, b) {
      return completeness_(b) - completeness_(a) || (b._mod > a._mod ? 1 : b._mod < a._mod ? -1 : 0) ||
        (a.ID_HUBSPOT.length - b.ID_HUBSPOT.length) || (a.ID_HUBSPOT < b.ID_HUBSPOT ? -1 : 1);
    });
    var others = g.slice(1).map(function (x) { drop[x.ID_HUBSPOT] = true; return x.ID_HUBSPOT; });
    g[0].ID_HUBSPOT_ALTRI = others.join(';');
    out.doppioni.push({ piva: p, tenuto: g[0].ID_HUBSPOT, nome: g[0].RAGIONE_SOCIALE, uniti: others });
  });
  out.records = out.records.filter(function (rec) { return !drop[rec.ID_HUBSPOT]; });
  out.records.forEach(function (rec) { delete rec._mod; });
  return out;
}

function completeness_(rec) {
  return ['PIVA', 'TELEFONO', 'INDIRIZZO', 'CAP', 'CITTA', 'PROVINCIA', 'PAESE', 'DOMINIO']
    .filter(function (k) { return rec[k]; }).length;
}

/**
 * Export Contatti → referenti (contatti associati a un'azienda presente in Clienti) e persone fisiche
 * (contatti senza azienda importata ma con fase del ciclo di vita oltre Lead, decisione C4). Il resto è scartato
 * e conteggiato senza nomi (minimizzazione). aziendaIdx: ID HubSpot azienda → ID_CLIENTE.
 */
function prepareContatti_(table, aziendaIdx) {
  var idx = headerIndex_(table[0] || [], HUBSPOT_COLS.contatti);
  var miss = missingCols_(idx, ['ID', 'NOME', 'COGNOME', 'EMAIL', 'FASE']);
  if (idx.AZIENDA_PRIMARIA < 0 && idx.AZIENDE < 0) miss.push('AZIENDE');
  if (miss.length) return { error: 'IMPORT_INTESTAZIONI', mancanti: miss };
  var get = function (r, k) { return idx[k] >= 0 ? r[idx[k]] : ''; };
  var fasi = HUBSPOT_FASI_AVANZATE.map(normKey_);
  var out = { righe: table.length - 1, referenti: [], persone: [], scarti: [], avvisi: [],
    colonneAssenti: Object.keys(idx).filter(function (k) { return idx[k] < 0; }) };
  var seenId = {};
  for (var i = 1; i < table.length; i++) {
    var r = table[i];
    var id = String(get(r, 'ID')).replace(/\D/g, '');
    if (!id) { out.scarti.push({ id: '', motivo: 'senza ID record' }); continue; }
    if (seenId[id]) { out.scarti.push({ id: id, motivo: 'ID record ripetuto nel file' }); continue; }
    seenId[id] = true;
    var nome = cleanText_(get(r, 'NOME'), 80), cognome = cleanText_(get(r, 'COGNOME'), 80);
    var emailRaw = cleanText_(get(r, 'EMAIL'));
    var email = normalizeEmail_(emailRaw);
    if (email && !isValidEmail_(email)) { out.avvisi.push({ id: id, motivo: 'e-mail non valida, non importata' }); email = ''; }
    if (!nome && !cognome && !email) { out.scarti.push({ id: id, motivo: 'senza nome, cognome ed e-mail' }); continue; }
    var aziende = [String(get(r, 'AZIENDA_PRIMARIA'))].concat(String(get(r, 'AZIENDE')).split(/[;,]/))
      .map(function (x) { return x.replace(/\D/g, ''); }).filter(String);
    var idCliente = '';
    for (var j = 0; j < aziende.length && !idCliente; j++) {
      if (Object.prototype.hasOwnProperty.call(aziendaIdx, aziende[j])) idCliente = aziendaIdx[aziende[j]];
    }
    var tel = cleanText_(get(r, 'TELEFONO'), 40);
    if (idCliente) {
      out.referenti.push({ ID_HUBSPOT: id, ID_CLIENTE: idCliente, NOME: nome, COGNOME: cognome, EMAIL: email, TELEFONO: tel });
    } else if (fasi.indexOf(normKey_(get(r, 'FASE'))) >= 0) {
      var cfRaw = cleanText_(get(r, 'CF'));
      var cf = normCf_(cfRaw);
      if (cfRaw && !cf) out.avvisi.push({ id: id, motivo: 'codice fiscale non valido, non importato' });
      out.persone.push({ ID_HUBSPOT: id, TIPO: 'persona', NOME: nome, COGNOME: cognome, EMAIL: email, TELEFONO: tel, CF: cf });
    } else {
      out.scarti.push({ id: id, motivo: aziende.length ? 'azienda non importata e fase Lead o inferiore'
        : 'senza azienda e fase Lead o inferiore' });
    }
  }
  return out;
}

/** Testo di ricerca di una riga Clienti/Referenti (colonna RICERCA). */
function searchText_(o) {
  var parts = [o.RAGIONE_SOCIALE, o.NOME, o.COGNOME, o.CITTA, o.DOMINIO].map(normKey_);
  [o.PIVA, o.CF, o.EMAIL].forEach(function (x) { if (x) parts.push(String(x).toLowerCase()); });
  return parts.filter(String).join(' ');
}

/**
 * Aggiorna/inserisce i record di una fonte (eLibra o HubSpot) in una tabella (Clienti o Referenti).
 * Idempotente: rieseguito sullo stesso export non cambia nulla. Non cancella: le righe della fonte che non sono
 * più nell'export sono restituite in `assenti`.
 *  - aggancio per ID della fonte (opt.idField, più opt.altField per gli ID HubSpot uniti); se non c'è, aggancio
 *    "di riserva" (opt.fallbackKey: P.IVA, CF, nome del referente…) solo su righe che non hanno ancora quell'ID;
 *  - campi scritti: opt.fields, oppure opt.fieldsOnOwned se la riga appartiene già alla fonte principale
 *    (opt.ownerField valorizzato, cioè ID_ELIBRA): così HubSpot non sovrascrive mai i dati di eLibra.
 * opt: {idField, altField, scope(o), fallbackKey(o|rec), fields, fieldsOnOwned, ownerField, onMatch{},
 *       newDefaults{}, idCol, prefix, nextNum, now, origine, tipo}
 * Ritorna {rows, nuovi, aggiornati, invariati, agganciati, assenti[], nextNum}.
 */
function mergeSource_(existing, incoming, opt) {
  var own = Object.prototype.hasOwnProperty;
  var rows = existing.map(function (o) { var c = {}; Object.keys(o).forEach(function (k) { c[k] = o[k]; }); return c; });
  var str = function (v) { return v === undefined || v === null ? '' : String(v); };
  var byKey = {}, byFb = {};
  rows.forEach(function (o, i) {
    if (!opt.scope(o)) return;
    if (str(o[opt.idField])) {
      [str(o[opt.idField])].concat(opt.altField ? str(o[opt.altField]).split(';') : []).forEach(function (k) {
        if (k && !own.call(byKey, k)) byKey[k] = i;
      });
    } else if (opt.fallbackKey) {
      var fk = opt.fallbackKey(o);
      if (fk && !own.call(byFb, fk)) byFb[fk] = i;
    }
  });
  var used = {};
  var res = { nuovi: 0, aggiornati: 0, invariati: 0, agganciati: 0, senzaDoc: 0, assenti: [], nextNum: opt.nextNum };
  incoming.forEach(function (rec) {
    var keys = [str(rec[opt.idField])].concat(opt.altField ? str(rec[opt.altField]).split(';') : []).filter(String);
    var at = -1;
    for (var i = 0; i < keys.length && at < 0; i++) {
      if (own.call(byKey, keys[i]) && !used[byKey[keys[i]]]) at = byKey[keys[i]];
    }
    var fb = false;
    if (at < 0 && opt.fallbackKey) {
      var fk = opt.fallbackKey(rec);
      if (fk && own.call(byFb, fk) && !used[byFb[fk]]) { at = byFb[fk]; fb = true; }
    }
    if (at >= 0) {
      used[at] = true;
      var o = rows[at], changed = false;
      var fields = (opt.ownerField && str(o[opt.ownerField]) && opt.ownerField !== opt.idField) ? opt.fieldsOnOwned : opt.fields;
      var set = function (f, v) { if (str(o[f]) !== str(v)) { o[f] = str(v); changed = true; } };
      set(opt.idField, rec[opt.idField]);
      if (opt.altField) set(opt.altField, rec[opt.altField]);
      fields.forEach(function (f) { set(f, rec[f]); });
      Object.keys(opt.onMatch || {}).forEach(function (f) {
        // un record in attesa di export verso HubSpot resta in attesa (non si perde l'aggiornamento)
        if (f === 'STATO_HUBSPOT' && /^da /.test(str(o[f]))) return;
        set(f, opt.onMatch[f]);
      });
      var rt = searchText_(o);
      if (str(o.RICERCA) !== rt) { o.RICERCA = rt; changed = true; }
      if (fb) res.agganciati++;
      if (changed) { o.AGGIORNATO_IL = opt.now; res.aggiornati++; } else res.invariati++;
    } else if (opt.nuovoOk && !opt.nuovoOk(rec)) {
      res.senzaDoc++;   // D1: un cliente nuovo senza P.IVA né CF non entra in anagrafica
    } else {
      var n = {};
      n[opt.idCol] = opt.prefix + String(res.nextNum++).padStart(6, '0');
      [opt.idField].concat(opt.altField ? [opt.altField] : [], opt.fields).forEach(function (f) { n[f] = str(rec[f]); });
      if (opt.tipo) n.TIPO = opt.tipo;
      n.ORIGINE = opt.origine; n.CREATO_DA = 'import ' + opt.origine; n.CREATO_IL = opt.now; n.AGGIORNATO_IL = opt.now;
      n.STATO_HUBSPOT = ''; n.ESPORTATO_IL = '';
      Object.keys(opt.newDefaults || {}).forEach(function (f) { n[f] = opt.newDefaults[f]; });
      n.RICERCA = searchText_(n);
      rows.push(n);
      used[rows.length - 1] = true;
      res.nuovi++;
    }
  });
  rows.forEach(function (o, i) {
    if (opt.scope(o) && str(o[opt.idField]) && !used[i]) res.assenti.push(str(o[opt.idField]));
  });
  res.rows = rows;
  return res;
}

/** Testo in maiuscolo → iniziali maiuscole ("ITALIA" → "Italia"); il resto invariato. */
function titleIfUpper_(s) {
  return s && s === s.toUpperCase() && /[A-Z]/.test(s)
    ? s.toLowerCase().replace(/(^|[\s\-'(])([a-zà-ÿ])/g, function (m, a, b) { return a + b.toUpperCase(); }) : s;
}

/** Chiave del nominativo indipendente dall'ordine (cognome nome = nome cognome). */
function personKey_(nome, cognome) {
  return normKey_([nome, cognome].join(' ')).split(' ').filter(String).sort().join(' ');
}

/**
 * Export eLibra Persone giuridiche → record azienda per Clienti. Scarti: senza ID, senza ragione sociale,
 * ID ripetuto. P.IVA: "Partita IVA", se vuota "Partita IVA UE". P.IVA/CF non validi → vuoti + avviso.
 * Le P.IVA ripetute in eLibra NON si uniscono (sono anagrafiche distinte): vanno nel report per la pulizia.
 */
function prepareElibraPg_(table) {
  var idx = headerIndex_(table[0] || [], ELIBRA_COLS.pg);
  var miss = missingCols_(idx, ['ID', 'NOME', 'CLIENTE']);
  if (miss.length) return { error: 'IMPORT_INTESTAZIONI', mancanti: miss };
  var get = function (r, k) { return idx[k] >= 0 && r[idx[k]] !== undefined ? r[idx[k]] : ''; };
  var out = { righe: table.length - 1, records: [], scarti: [], avvisi: [], doppioni: [],
    colonneAssenti: Object.keys(idx).filter(function (k) { return idx[k] < 0; }) };
  var seen = {}, byPiva = {};
  for (var i = 1; i < table.length; i++) {
    var r = table[i];
    var id = String(get(r, 'ID')).replace(/\D/g, '');
    var nome = cleanText_(get(r, 'NOME'), 200);
    if (!id) { out.scarti.push({ id: '', nome: nome, motivo: 'senza ID' }); continue; }
    if (seen[id]) { out.scarti.push({ id: id, nome: nome, motivo: 'ID ripetuto nel file' }); continue; }
    seen[id] = true;
    if (!nome) { out.scarti.push({ id: id, nome: '', motivo: 'senza ragione sociale' }); continue; }
    var pRaw = cleanText_(get(r, 'PIVA')) || cleanText_(get(r, 'PIVA_UE'));
    var piva = normPiva_(pRaw);
    if (pRaw && !piva) out.avvisi.push({ id: id, nome: nome, motivo: 'P.IVA non valida, non importata: ' + pRaw });
    var cRaw = cleanText_(get(r, 'CF'));
    if (/^null$/i.test(cRaw)) cRaw = '';
    var cf = normCf_(cRaw);
    if (cRaw && !cf) out.avvisi.push({ id: id, nome: nome, motivo: 'codice fiscale non valido, non importato: ' + cRaw });
    var rec = { ID_ELIBRA: id, TIPO: 'azienda', RAGIONE_SOCIALE: nome, PIVA: piva, CF: cf === piva ? '' : cf,
      INDIRIZZO: cleanText_(get(r, 'INDIRIZZO'), 150), CAP: cleanText_(get(r, 'CAP'), 12),
      CITTA: titleIfUpper_(cleanText_(get(r, 'CITTA'), 80)), PROVINCIA: cleanText_(get(r, 'PROVINCIA'), 60),
      PAESE: normPaese_(get(r, 'PAESE')), CLIENTE_ELIBRA: isYes_(get(r, 'CLIENTE')) ? 'Sì' : 'No' };
    out.records.push(rec);
    if (piva) (byPiva[piva] = byPiva[piva] || []).push(rec);
  }
  Object.keys(byPiva).forEach(function (p) {
    if (byPiva[p].length > 1) out.doppioni.push({ piva: p, ids: byPiva[p].map(function (x) { return x.ID_ELIBRA; }),
      nome: byPiva[p][0].RAGIONE_SOCIALE });
  });
  return out;
}

/**
 * Colonna "PG collegata" di eLibra: "Ragione sociale - Ruolo: … - Segmento: …", ripetuta e concatenata senza
 * separatore quando la persona è collegata a più aziende. Restituisce le ragioni sociali riconosciute: dopo il
 * primo nome, il successivo è il suffisso più lungo del testo dopo "Segmento:" che corrisponde a un'azienda nota.
 */
function parsePgCollegata_(s, known) {
  var parts = String(s || '').split(' - Ruolo: ');
  var names = [];
  if (parts.length < 2) return names;
  if (normKey_(parts[0])) names.push(cleanText_(parts[0]));
  for (var i = 1; i < parts.length - 1; i++) {
    var seg = parts[i].split(' - Segmento: ');
    var rest = seg.length > 1 ? seg.slice(1).join(' - Segmento: ') : '';
    for (var k = 0; k < rest.length; k++) {
      var cand = rest.slice(k);
      if (own_(known, normKey_(cand))) { names.push(cleanText_(cand)); break; }
    }
  }
  return names;
}

function own_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

/**
 * Export eLibra Persone fisiche → clienti persona (Cliente = SI) e referenti (persone collegate ad aziende già in
 * Clienti con ID eLibra; aggancio per ragione sociale). Solo nominativo (eLibra ha cognome e nome in un unico
 * campo: va in COGNOME); ruolo e professione esclusi (decisione 24/11). Scartate le persone non clienti e non
 * collegate. pgIdx: ragione sociale normalizzata → [ID_CLIENTE…] delle aziende eLibra.
 * Nel report non compaiono nomi di persone.
 */
function prepareElibraPf_(table, pgIdx) {
  var idx = headerIndex_(table[0] || [], ELIBRA_COLS.pf);
  var miss = missingCols_(idx, ['ID', 'NOMINATIVO', 'CLIENTE', 'PG']);
  if (miss.length) return { error: 'IMPORT_INTESTAZIONI', mancanti: miss };
  var get = function (r, k) { return idx[k] >= 0 && r[idx[k]] !== undefined ? r[idx[k]] : ''; };
  var out = { righe: table.length - 1, persone: [], referenti: [], scarti: [], avvisi: [],
    colonneAssenti: Object.keys(idx).filter(function (k) { return idx[k] < 0; }) };
  var seen = {};
  for (var i = 1; i < table.length; i++) {
    var r = table[i];
    var id = String(get(r, 'ID')).replace(/\D/g, '');
    if (!id) { out.scarti.push({ id: '', motivo: 'senza ID' }); continue; }
    if (seen[id]) { out.scarti.push({ id: id, motivo: 'ID ripetuto nel file' }); continue; }
    seen[id] = true;
    var nom = cleanText_(get(r, 'NOMINATIVO'), 120);
    if (!nom) { out.scarti.push({ id: id, motivo: 'senza nominativo' }); continue; }
    var cliente = isYes_(get(r, 'CLIENTE'));
    var links = parsePgCollegata_(get(r, 'PG'), pgIdx);
    if (cliente) {
      var cRaw = cleanText_(get(r, 'CF'));
      if (/^null$/i.test(cRaw)) cRaw = '';
      var cf = normCf_(cRaw);
      if (cRaw && !cf) out.avvisi.push({ id: id, motivo: 'codice fiscale non valido, non importato' });
      var pRaw = cleanText_(get(r, 'PIVA'));
      var piva = normPiva_(pRaw);
      if (pRaw && !piva) out.avvisi.push({ id: id, motivo: 'P.IVA non valida, non importata' });
      out.persone.push({ ID_ELIBRA: id, TIPO: 'persona', NOME: '', COGNOME: nom, CF: cf, PIVA: piva,
        INDIRIZZO: cleanText_(get(r, 'INDIRIZZO'), 150), CAP: cleanText_(get(r, 'CAP'), 12),
        CITTA: titleIfUpper_(cleanText_(get(r, 'CITTA'), 80)), PROVINCIA: cleanText_(get(r, 'PROVINCIA'), 60),
        PAESE: normPaese_(get(r, 'PAESE')), CLIENTE_ELIBRA: 'Sì' });
    }
    var linked = 0, seenCli = {};
    links.forEach(function (n) {
      var ids = pgIdx[normKey_(n)] || [];
      if (ids.length !== 1) {
        out.avvisi.push({ id: id, motivo: ids.length ? 'azienda collegata ambigua (più aziende con lo stesso nome), referente non creato'
          : 'azienda collegata non trovata tra le aziende eLibra' });
        return;
      }
      if (seenCli[ids[0]]) return;
      seenCli[ids[0]] = true;
      out.referenti.push({ ID_ELIBRA: id + '/' + ids[0], ID_CLIENTE: ids[0], NOME: '', COGNOME: nom });
      linked++;
    });
    if (!cliente && !linked && !links.length) out.scarti.push({ id: id, motivo: 'non cliente e non collegata ad aziende' });
  }
  return out;
}

// ================================================================== CLIENTI: ricerca
/** Nome da mostrare: ragione sociale (azienda) o nome + cognome (persona). */
function clienteLabel_(o) {
  var pers = cleanText_([o.NOME, o.COGNOME].join(' '));
  return o.TIPO === 'persona' ? (pers || cleanText_(o.RAGIONE_SOCIALE)) : (cleanText_(o.RAGIONE_SOCIALE) || pers);
}

/**
 * Indice compatto per la ricerca: c = clienti [id, tipo, nome, città, P.IVA o CF, testo ricerca],
 * r = referenti [id cliente, nome referente, testo ricerca]. Solo i campi che servono a mostrare i risultati.
 */
function buildClientiIndex_(clienti, referenti) {
  return {
    c: clienti.filter(function (o) { return o.ID_CLIENTE; }).map(function (o) {
      return [o.ID_CLIENTE, o.TIPO, clienteLabel_(o), cleanText_(o.CITTA), o.PIVA || o.CF || '', o.RICERCA || searchText_(o),
        o.CLIENTE_ELIBRA === 'Sì' ? 1 : 0];
    }),
    r: referenti.filter(function (o) { return o.ID_CLIENTE; }).map(function (o) {
      return [o.ID_CLIENTE, cleanText_([o.NOME, o.COGNOME].join(' ')), o.RICERCA || searchText_(o)];
    })
  };
}

/**
 * Ricerca: tutti i termini devono comparire (anche come parte di parola) nel testo di ricerca del cliente o di un
 * suo referente. Con "@" si cerca l'e-mail per intero. Ordine: nome uguale, nome che inizia con la ricerca,
 * tutti i termini a inizio parola del nome, altro, trovato tramite referente; a parità prima i clienti eLibra
 * (con pratiche), poi alfabetico.
 * Ritorna {risultati: [{id, tipo, nome, citta, doc, via, cliente}], totale}.
 */
function searchIndex_(idx, q, limit) {
  var raw = String(q || '').trim().toLowerCase();
  var nq = normKey_(raw);
  var email = raw.indexOf('@') >= 0 ? raw.replace(/\s/g, '') : '';
  var tokens = nq ? nq.split(' ') : [];
  var test = function (s) {
    if (email) return s.indexOf(email) >= 0;
    for (var i = 0; i < tokens.length; i++) if (s.indexOf(tokens[i]) < 0) return false;
    return true;
  };
  var hits = {};
  idx.c.forEach(function (c) {
    if (!test(c[5])) return;
    var nn = normKey_(c[2]);
    var words = nn.split(' ');
    var atStart = tokens.every(function (t) { return words.some(function (w) { return w.indexOf(t) === 0; }); });
    var score = nn === nq ? 0 : nn.indexOf(nq) === 0 ? 1 : atStart ? 2 : 3;
    hits[c[0]] = { c: c, score: score, via: '' };
  });
  var byId = null;
  idx.r.forEach(function (r) {
    if (hits[r[0]] || !test(r[2])) return;
    if (!byId) { byId = {}; idx.c.forEach(function (c) { byId[c[0]] = c; }); }
    if (byId[r[0]]) hits[r[0]] = { c: byId[r[0]], score: 4, via: r[1] };
  });
  var list = Object.keys(hits).map(function (k) { return hits[k]; });
  list.sort(function (a, b) {
    return a.score - b.score || ((b.c[6] || 0) - (a.c[6] || 0)) || (a.c[2].toLowerCase() < b.c[2].toLowerCase() ? -1 : a.c[2].toLowerCase() > b.c[2].toLowerCase() ? 1 : 0);
  });
  return {
    totale: list.length,
    risultati: list.slice(0, limit).map(function (h) {
      return { id: h.c[0], tipo: h.c[1], nome: h.c[2], citta: h.c[3], doc: h.c[4], via: h.via, cliente: !!h.c[6] };
    })
  };
}

/** Ricerca valida: almeno 2 caratteri utili (lettere/cifre), oppure un'e-mail. */
function isSearchQueryOk_(q) {
  var s = String(q || '');
  return s.length <= 80 && (normKey_(s).replace(/ /g, '').length >= 2);
}

// ================================================================== CATALOGO: lettura, validatore, versione pubblicata
// Porting 1:1 di scripts/validate.py (stessi errori e avvisi, stessi messaggi: verificato da dev/test_catalogo.mjs)
// ed export.py. Funzioni pure: ricevono i valori dei fogli (getValues) e restituiscono oggetti.

/** Valore di cella "pulito" come clean() di common.py: testo senza spazi ai bordi, vuoto → null. */
function catClean_(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') { var s = v.trim(); return s ? s : null; }
  return v;
}

function catIsNum_(v) { return typeof v === 'number' && isFinite(v); }

/**
 * Righe di un foglio del catalogo come oggetti (solo le colonne attese), con _row = numero di riga del foglio.
 * Si saltano le righe vuote nelle colonne non formula. Colonne mancanti → {error}.
 */
function catSheetRows_(values, cols, opz) {
  var hdr = (values[0] || []).map(function (x) { return String(x === null ? '' : x).trim(); });
  var missing = cols.filter(function (c) { return hdr.indexOf(c) < 0; });
  if (missing.length) return { error: 'colonne mancanti: ' + missing.join(', ') };
  // colonne facoltative (CATALOGO_COLS_OPZ): lette solo se l'intestazione c'è; `opz` del risultato = quelle trovate
  var presenti = (opz || []).filter(function (c) { return hdr.indexOf(c) >= 0 && cols.indexOf(c) < 0; });
  var tutte = cols.concat(presenti);
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var d = {}, any = false;
    tutte.forEach(function (c) {
      var j = hdr.indexOf(c);
      d[c] = catClean_(values[i][j]);
      if (d[c] !== null && CATALOGO_FORMULA_COLS.indexOf(c) < 0) any = true;
    });
    if (any) { d._row = i + 1; rows.push(d); }
  }
  return { rows: rows, opz: presenti };
}

/**
 * Foglio _LISTE → {liste: {NOME: [valori]}, dipartimenti: [{COD, NOME, PILLAR, HEAD, ENTITA}]}.
 * Le liste sono le colonne con intestazione in riga 1; i dipartimenti sono il blocco "DIPARTIMENTI"
 * (intestazioni in riga 2: COD, DIPARTIMENTO, PILLAR, HEAD_TO_BE, ENTITA).
 */
function catListe_(values) {
  var h = (values[0] || []).map(function (x) { return String(x === null ? '' : x).trim(); });
  var liste = {};
  CATALOGO_LISTE.forEach(function (k) {
    var j = h.indexOf(k), out = [];
    if (j >= 0) for (var i = 1; i < values.length; i++) {
      var v = catClean_(values[i][j]);
      if (v !== null && out.indexOf(v) < 0) out.push(v);
    }
    liste[k] = out;
  });
  var dip = [], d = h.indexOf('DIPARTIMENTI');
  if (d >= 0 && values.length > 2) {
    var sub = values[1].map(function (x) { return String(x === null ? '' : x).trim(); });
    var col = function (name) { var j = sub.indexOf(name, d); return j >= d && j < d + 8 ? j : -1; };
    var jc = col('COD'), jn = col('DIPARTIMENTO'), jp = col('PILLAR'), jh = col('HEAD_TO_BE'), je = col('ENTITA');
    for (var i = 2; i < values.length && jc >= 0; i++) {
      var cod = catClean_(values[i][jc]);
      if (!cod) continue;
      var g = function (j) { return j >= 0 ? catClean_(values[i][j]) || '' : ''; };
      dip.push({ COD: cod, NOME: g(jn), PILLAR: g(jp), HEAD: g(jh), ENTITA: g(je) });
    }
  }
  return { liste: liste, dipartimenti: dip };
}

function catSplitPillars_(v) {
  return String(v === null || v === undefined ? '' : v).split(CATALOGO_PILLAR_SEP)
    .map(function (x) { return x.trim(); }).filter(String);
}

/** Come str() di Python per i messaggi (null → None). */
function catStr_(v) { return v === null || v === undefined ? 'None' : String(v); }

/**
 * Validatore (porting di validate.validate): ritorna {errori, avvisi}, ciascuno lista di
 * [foglio, riga, id, regola, messaggio]. `liste` è il risultato di catListe_.
 */
function validateCatalogo_(servizi, attivita, pillars, liste, practice) {
  var E = [], W = [];
  var e = function (a, b, c, d, m) { E.push([a, b, c, d, m]); };
  var w = function (a, b, c, d, m) { W.push([a, b, c, d, m]); };
  var L = liste.liste, has = function (list, v) { return (L[list] || []).indexOf(v) >= 0; };
  var own = Object.prototype.hasOwnProperty;
  var dips = L.DIP || [];
  var reId = new RegExp('^(' + dips.map(function (x) { return String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') +
    ')-[A-Z0-9]{2,4}(-V\\d{2})?$');
  // ---------------- PILLAR
  var pil = {}, uso = {};
  pillars.forEach(function (p) {
    var n = p.PILLAR, r = p._row;
    if (!n) { e('PILLAR', r, '', 'R3', 'Nome pillar vuoto'); return; }
    if (own.call(pil, n)) e('PILLAR', r, n, 'R3', 'Pillar duplicato (anche riga ' + pil[n]._row + ')');
    if (!own.call(pil, n)) pil[n] = p;
    if (String(n).indexOf(CATALOGO_PILLAR_SEP) >= 0) e('PILLAR', r, n, 'R5', "Il nome non può contenere '" + CATALOGO_PILLAR_SEP + "'");
    if (!has('TIPO_PILLAR', p.TIPO)) e('PILLAR', r, n, 'R5', "TIPO fuori dominio: '" + catStr_(p.TIPO) + "'");
    if (!has('SINO', p.ATTIVO)) e('PILLAR', r, n, 'R5', "ATTIVO fuori dominio: '" + catStr_(p.ATTIVO) + "'");
  });
  Object.keys(pil).forEach(function (n) { uso[n] = 0; });
  // ---------------- PRACTICE (facoltativo: `practice` = {rows: righe del foglio o null, colonna: SERVIZI.PRACTICE presente})
  // Senza foglio e senza colonna nessuna regola: stesso risultato di scripts/validate.py.
  var prc = {}, usaPrc = !!(practice && (practice.rows || practice.colonna));
  ((practice && practice.rows) || []).forEach(function (p) {
    var n = p.PRACTICE, r = p._row;
    if (!n) { e('PRACTICE', r, '', 'R3', 'Nome practice vuoto'); return; }
    if (own.call(prc, n)) { e('PRACTICE', r, n, 'R3', 'Practice duplicata (anche riga ' + prc[n]._row + ')'); return; }
    prc[n] = p;
    if (String(n).indexOf(CATALOGO_PILLAR_SEP) >= 0) e('PRACTICE', r, n, 'R5', "Il nome non può contenere '" + CATALOGO_PILLAR_SEP + "'");
    if (!p.PILLAR) e('PRACTICE', r, n, 'R5', 'PILLAR obbligatorio');
    else if (!own.call(pil, p.PILLAR)) e('PRACTICE', r, n, 'R5', "PILLAR non presente nel foglio PILLAR: '" + p.PILLAR + "'");
    if (p.ORDINE !== null && !catIsNum_(p.ORDINE)) e('PRACTICE', r, n, 'R4', 'ORDINE deve essere un numero');
  });
  // ---------------- SERVIZI
  var seen = {};
  var domini = [['ENTITA', 'ENTITA'], ['VENDIBILITA', 'VENDIBILITA'], ['NATURA', 'NATURA'], ['MODELLO_PREZZO', 'MODELLO_PREZZO'],
    ['MODALITA_AMMESSE', 'MODALITA'], ['ESTERNI', 'ESTERNI'], ['STATO', 'STATO'], ['DIP_OWNER', 'DIP']];
  servizi.forEach(function (s) {
    var sid = s.ID_SERVIZIO, r = s._row;
    if (!sid) { e('SERVIZI', r, '', 'R3', 'ID_SERVIZIO vuoto'); return; }
    if (own.call(seen, sid)) e('SERVIZI', r, sid, 'R3', 'ID duplicato (anche riga ' + seen[sid] + ')');
    if (!own.call(seen, sid)) seen[sid] = r;
    if (!reId.test(String(sid))) e('SERVIZI', r, sid, 'R3', 'Formato ID non valido (atteso DIP-XXX[-Vnn])');
    else if (String(sid).split('-')[0] !== s.DIP_OWNER) e('SERVIZI', r, sid, 'R5', 'Prefisso ID diverso da DIP_OWNER (' + catStr_(s.DIP_OWNER) + ')');
    ['SERVIZIO', 'PILLAR', 'DIP_OWNER', 'ENTITA', 'STATO', 'FONTE'].forEach(function (c) {
      if (!s[c]) e('SERVIZI', r, sid, 'R5', c + ' obbligatorio');
    });
    if (s.PILLAR !== null) {
      if (!own.call(pil, s.PILLAR)) e('SERVIZI', r, sid, 'R5', "PILLAR non presente nel foglio PILLAR: '" + s.PILLAR + "'");
      else {
        uso[s.PILLAR]++;
        if (pil[s.PILLAR].TIPO === 'Trasversale') w('SERVIZI', r, sid, 'W', 'Pillar di origine trasversale: di norma è quello del dipartimento');
      }
    }
    catSplitPillars_(s.PILLAR_AGGIUNTIVI).forEach(function (x) {
      if (!own.call(pil, x)) e('SERVIZI', r, sid, 'R5', "PILLAR_AGGIUNTIVI: '" + x + "' non presente nel foglio PILLAR");
      else if (x === s.PILLAR) w('SERVIZI', r, sid, 'W', "PILLAR_AGGIUNTIVI ripete il pillar di origine '" + x + "'");
      else uso[x]++;
    });
    domini.forEach(function (cd) {
      if (s[cd[0]] !== null && !has(cd[1], s[cd[0]])) e('SERVIZI', r, sid, 'R5', cd[0] + " fuori dominio: '" + s[cd[0]] + "'");
    });
    if (s.AMBITO !== null && !has('AMBITO', s.AMBITO)) e('SERVIZI', r, sid, 'R5', "AMBITO non presente in _LISTE: '" + s.AMBITO + "'");
    var lv = s.LIVELLO_COMPLETEZZA;
    if (lv !== null && (!catIsNum_(lv) || Math.floor(lv) !== lv || CATALOGO_LIVELLO.indexOf(lv) < 0)) {
      e('SERVIZI', r, sid, 'R5', 'LIVELLO_COMPLETEZZA fuori dominio: ' + lv);
    }
    ['ROUND_INCLUSI', 'PRATICHE_ANNO'].forEach(function (c) {
      if (s[c] !== null && (!catIsNum_(s[c]) || s[c] < 0)) e('SERVIZI', r, sid, 'R4', c + ' deve essere un numero ≥ 0');
    });
    if (usaPrc && s.PRACTICE !== null && s.PRACTICE !== undefined) {
      if (!own.call(prc, s.PRACTICE)) e('SERVIZI', r, sid, 'R5', "PRACTICE non presente nel foglio PRACTICE: '" + s.PRACTICE + "'");
      else if (s.PILLAR && prc[s.PRACTICE].PILLAR !== s.PILLAR) {
        e('SERVIZI', r, sid, 'R5', "PRACTICE '" + s.PRACTICE + "' è del pillar " + catStr_(prc[s.PRACTICE].PILLAR) + ', il servizio di ' + s.PILLAR);
      }
    }
    if (s.STATO !== 'Disattivo') {
      if (usaPrc && (s.PRACTICE === null || s.PRACTICE === undefined)) w('SERVIZI', r, sid, 'W', 'PRACTICE mancante (il servizio compare in "Altri servizi")');
      if (!s.AMBITO) w('SERVIZI', r, sid, 'W', 'AMBITO mancante');
      if (!s.DESCRIZIONE_PREVENTIVO) w('SERVIZI', r, sid, 'W', 'Descrizione per il preventivo mancante');
      if (!s.MODELLO_PREZZO) w('SERVIZI', r, sid, 'W', 'Modello di prezzo da definire');
      if (!s.MODALITA_AMMESSE) w('SERVIZI', r, sid, 'W', 'Modalità di pagamento (Corpo/T&M) mancante');
    }
  });
  // ---------------- ATTIVITA
  var nBySrv = {}, seenA = {}, seqSeen = {};
  attivita.forEach(function (a) {
    var aid = a.ID_ATTIVITA, sid = a.ID_SERVIZIO, r = a._row;
    if (!aid) e('ATTIVITA', r, '', 'R3', 'ID_ATTIVITA vuoto');
    else if (own.call(seenA, aid)) e('ATTIVITA', r, aid, 'R3', 'ID duplicato (anche riga ' + seenA[aid] + ')');
    else seenA[aid] = r;
    if (!sid) { e('ATTIVITA', r, aid, 'R1', 'Attività non allocata a un servizio'); return; }
    if (!own.call(seen, sid)) e('ATTIVITA', r, aid, 'R1', "ID_SERVIZIO inesistente: '" + sid + "'");
    nBySrv[sid] = (nBySrv[sid] || 0) + 1;
    if (aid && String(aid).indexOf(sid + '-') !== 0) e('ATTIVITA', r, aid, 'R3', 'ID_ATTIVITA non coerente con ID_SERVIZIO ' + sid);
    if (a.SEQ !== null) {
      var k = sid + '\u0000' + a.SEQ;
      if (!catIsNum_(a.SEQ)) e('ATTIVITA', r, aid, 'R4', 'SEQ non numerico');
      else if (own.call(seqSeen, k)) w('ATTIVITA', r, aid, 'W', 'SEQ ' + a.SEQ + ' ripetuta nel servizio (riga ' + seqSeen[k] + ')');
      if (!own.call(seqSeen, k)) seqSeen[k] = r;
    }
    if (!a.ATTIVITA) e('ATTIVITA', r, aid, 'R5', 'Descrizione attività obbligatoria');
    if (!a.FONTE) e('ATTIVITA', r, aid, 'R5', 'FONTE obbligatoria');
    [['COD_LIBRERIA', 'COD_LIBRERIA'], ['QUANDO', 'QUANDO'], ['RUOLO', 'RUOLO'], ['MILESTONE_FATT', 'SINO']].forEach(function (cd) {
      if (a[cd[0]] !== null && !has(cd[1], a[cd[0]])) e('ATTIVITA', r, aid, 'R5', cd[0] + " fuori dominio: '" + a[cd[0]] + "'");
    });
    [['ORE_MIN', 'ORE_MAX', 2000], ['GG_MIN', 'GG_MAX', 3650]].forEach(function (x) {
      var lo = x[0], hi = x[1], lim = x[2];
      [lo, hi].forEach(function (c) {
        if (a[c] !== null && (!catIsNum_(a[c]) || !(a[c] >= 0 && a[c] <= lim))) e('ATTIVITA', r, aid, 'R4', c + ' deve essere un numero tra 0 e ' + lim);
      });
      if (catIsNum_(a[lo]) && catIsNum_(a[hi]) && a[hi] < a[lo]) e('ATTIVITA', r, aid, 'R4', hi + ' (' + a[hi] + ') < ' + lo + ' (' + a[lo] + ')');
    });
    if (a.QTA_STD !== null && (!catIsNum_(a.QTA_STD) || a.QTA_STD < 0)) e('ATTIVITA', r, aid, 'R4', 'QTA_STD deve essere ≥ 0');
    var miss = ['QUANDO', 'RUOLO', 'COD_LIBRERIA', 'MILESTONE_FATT'].filter(function (c) { return a[c] === null; });
    if (a.ORE_MIN === null || a.ORE_MAX === null) miss.unshift('ORE');
    if (miss.length) w('ATTIVITA', r, aid, 'W', 'Da completare: ' + miss.join(', '));
    if ((a.ORE_MIN !== null || a.ORE_MAX !== null) && !a.TESTO_FONTE_EFFORT) w('ATTIVITA', r, aid, 'W', "Testo originale dell'effort non conservato");
  });
  Object.keys(pil).forEach(function (n) {
    if (pil[n].ATTIVO === 'Sì' && !uso[n]) w('PILLAR', pil[n]._row, n, 'W', 'Pillar attivo senza servizi');
  });
  servizi.forEach(function (s) {
    var sid = s.ID_SERVIZIO;
    if (!sid) return;
    var n = nBySrv[sid] || 0;
    if (n === 0 && CATALOGO_STATI_ATTIVI.indexOf(s.STATO) >= 0) e('SERVIZI', s._row, sid, 'R2', "Servizio '" + s.STATO + "' senza attività");
    else if (n === 0 && s.STATO === 'Bozza') w('SERVIZI', s._row, sid, 'W', 'Bozza senza attività (non pubblicabile come attivo)');
  });
  return { errori: E, avvisi: W };
}

/**
 * Piano dell'allineamento ai pillar ufficiali (PILLAR_UFFICIALI, PILLAR_DIP, PILLAR_RINOMINATI,
 * PILLAR_AGGIUNTIVI_SERVIZI) sui valori getValues() di DB_Catalogo {SERVIZI, PILLAR, _LISTE}. Non scrive nulla.
 * Ritorna {errori, segnalazioni, riepilogo, scritture: [{foglio, riga, col, valori}]}: le scritture toccano solo
 * PILLAR A:E, SERVIZI › PILLAR e PILLAR_AGGIUNTIVI, _LISTE › DIPARTIMENTI › PILLAR (mai formule né altre colonne).
 * Con errori (pillar sconosciuto, intestazioni diverse dal previsto) le scritture sono vuote. Foglio già allineato
 * → nessuna scrittura (si può rilanciare senza effetti).
 */
function pianoAllineaPillar_(vals) {
  var E = [], N = [], W = [], R = [];
  var own = Object.prototype.hasOwnProperty;
  var txt = function (v) { return v === null || v === undefined ? '' : String(v).trim(); };
  var same = function (a, b) { return txt(a) === txt(b); };
  var hdr = function (row) { return (row || []).map(txt); };
  var uff = PILLAR_UFFICIALI.map(function (p) { return p.PILLAR; });
  var conta = function (o) { return Object.keys(o).map(function (k) { return k + ' ' + o[k]; }).join(', '); };
  // ---------------- PILLAR: le prime righe diventano i 4 ufficiali, le altre righe compilate si svuotano (A:E)
  var P = vals.PILLAR || [], colsP = ['PILLAR', 'DESCRIZIONE', 'TIPO', 'ORDINE', 'ATTIVO'], hp = hdr(P[0]);
  if (colsP.some(function (c, j) { return hp[j] !== c; })) {
    E.push('Foglio PILLAR: le colonne A:E devono essere ' + colsP.join(', '));
  } else {
    var last = 1, prima = [];
    for (var i = 1; i < P.length; i++) {
      var n = txt(P[i][0]);
      if (colsP.some(function (c, j) { return txt(P[i][j]) !== ''; })) last = i + 1;
      if (!n) continue;
      if (uff.indexOf(n) < 0 && !own.call(PILLAR_RINOMINATI, n)) {
        E.push("Foglio PILLAR riga " + (i + 1) + ": pillar non previsto '" + n + "' (né ufficiale né tra i nomi superati)");
      }
      prima.push(n);
    }
    var block = [];
    for (var k = 0; k < Math.max(last - 1, PILLAR_UFFICIALI.length); k++) {
      block.push(colsP.map(function (c) { return k < PILLAR_UFFICIALI.length ? PILLAR_UFFICIALI[k][c] : ''; }));
    }
    if (block.some(function (r, k) { return r.some(function (v, j) { return !same(v, (P[k + 1] || [])[j]); }); })) {
      W.push({ foglio: 'PILLAR', riga: 2, col: 1, valori: block });
      R.push('PILLAR: ' + (prima.join(', ') || '(vuoto)') + ' → ' + uff.join(', '));
    }
  }
  // ---------------- SERVIZI: pillar di origine dal dipartimento, pillar aggiuntivi tradotti e completati
  var S = vals.SERVIZI || [], hs = hdr(S[0]);
  var jId = hs.indexOf('ID_SERVIZIO'), jP = hs.indexOf('PILLAR'), jA = hs.indexOf('PILLAR_AGGIUNTIVI'), jD = hs.indexOf('DIP_OWNER');
  if (jId < 0 || jP < 0 || jA < 0 || jD < 0) {
    E.push('Foglio SERVIZI: mancano colonne tra ID_SERVIZIO, PILLAR, PILLAR_AGGIUNTIVI, DIP_OWNER');
  } else {
    var colP = [], colA = [], lastS = 1, perPillar = {}, nP = 0, cambiA = [], trovati = {};
    for (var i2 = 1; i2 < S.length; i2++) {
      var r = S[i2], id = txt(r[jId]), p0 = txt(r[jP]), a0 = txt(r[jA]), p1 = p0, a1 = a0;
      if (id) {
        lastS = i2 + 1;
        trovati[id] = true;
        var dip = txt(r[jD]);
        if (own.call(PILLAR_DIP, dip)) p1 = PILLAR_DIP[dip];
        else if (uff.indexOf(p0) < 0) N.push(id + ': dipartimento ' + (dip || '(vuoto)') + " fuori mappa, pillar '" + p0 + "' da sistemare a mano");
        var agg = [];
        catSplitPillars_(a0).concat(PILLAR_AGGIUNTIVI_SERVIZI[id] || []).forEach(function (x) {
          var y = uff.indexOf(x) >= 0 ? x : own.call(PILLAR_RINOMINATI, x) ? PILLAR_RINOMINATI[x] : null;
          if (y === null) E.push(id + ": PILLAR_AGGIUNTIVI non previsto '" + x + "'");
          else if (y && y !== p1 && agg.indexOf(y) < 0) agg.push(y);
        });
        agg.sort(function (a, b) { return uff.indexOf(a) - uff.indexOf(b); });
        a1 = agg.join(CATALOGO_PILLAR_SEP + ' ');
        if (!same(p0, p1)) { nP++; perPillar[p1] = (perPillar[p1] || 0) + 1; }
        if (!same(a0, a1)) cambiA.push(id + ' → ' + (a1 || '(vuoto)'));
      }
      colP.push([p1]);
      colA.push([a1]);
    }
    colP = colP.slice(0, lastS - 1);
    colA = colA.slice(0, lastS - 1);
    if (nP) {
      W.push({ foglio: 'SERVIZI', riga: 2, col: jP + 1, valori: colP });
      R.push('SERVIZI › PILLAR: ' + nP + ' servizi (' + conta(perPillar) + ')');
    }
    if (cambiA.length) {
      W.push({ foglio: 'SERVIZI', riga: 2, col: jA + 1, valori: colA });
      R.push('SERVIZI › PILLAR_AGGIUNTIVI: ' + cambiA.join('; '));
    }
    Object.keys(PILLAR_AGGIUNTIVI_SERVIZI).forEach(function (id) {
      if (!trovati[id]) N.push(id + ': servizio non trovato, pillar aggiuntivi non assegnati');
    });
  }
  // ---------------- _LISTE › DIPARTIMENTI › PILLAR
  var L = vals._LISTE || [], d = hdr(L[0]).indexOf('DIPARTIMENTI');
  var sub = hdr(L[1]);
  var col = function (name) { var j = sub.indexOf(name, d); return j >= d && j < d + 8 ? j : -1; };
  var jc = d >= 0 ? col('COD') : -1, jp = d >= 0 ? col('PILLAR') : -1;
  if (jc < 0 || jp < 0) {
    E.push('Foglio _LISTE: blocco DIPARTIMENTI (COD, PILLAR) non trovato');
  } else {
    var colL = [], lastL = 2, nL = 0;
    for (var i3 = 2; i3 < L.length; i3++) {
      var cod = txt(L[i3][jc]), v0 = txt(L[i3][jp]), v1 = v0;
      if (cod) {
        lastL = i3 + 1;
        if (own.call(PILLAR_DIP, cod)) v1 = PILLAR_DIP[cod];
        else N.push('_LISTE › DIPARTIMENTI: ' + cod + " fuori mappa, pillar '" + v0 + "' da sistemare a mano");
        if (!same(v0, v1)) nL++;
      }
      colL.push([v1]);
    }
    colL = colL.slice(0, lastL - 2);
    if (nL) {
      W.push({ foglio: '_LISTE', riga: 3, col: jp + 1, valori: colL });
      R.push('_LISTE › DIPARTIMENTI › PILLAR: ' + nL + ' dipartimenti');
    }
  }
  return { errori: E, segnalazioni: N, riepilogo: R, scritture: E.length ? [] : W };
}

/**
 * Piano del menu "Allinea practice" (PRACTICE_UFFICIALI, PRACTICE_DIP, PRACTICE_SERVIZI) sui valori getValues() di
 * DB_Catalogo {SERVIZI, PILLAR, PRACTICE (assente se il foglio non c'è)}. Non scrive nulla.
 * Ritorna {errori, segnalazioni, riepilogo, scritture: [{foglio, riga, col, valori, crea?, nuovaColonna?}], convalida}.
 * Scritture: foglio PRACTICE (creato, oppure solo le practice ufficiali mancanti in fondo: le righe esistenti non si
 * toccano), SERVIZI › PRACTICE (colonna aggiunta in fondo se manca; si riempiono solo le celle vuote, con la practice
 * della mappa e solo se è dello stesso pillar del servizio). convalida = menu a tendina della colonna (valori del
 * foglio PRACTICE). Pillar ufficiali assenti dal foglio PILLAR → errore (prima "Allinea pillar ufficiali").
 * Già allineato → nessuna scrittura.
 */
function pianoAllineaPractice_(vals) {
  var E = [], N = [], W = [], R = [];
  var own = Object.prototype.hasOwnProperty;
  var txt = function (v) { return v === null || v === undefined ? '' : String(v).trim(); };
  var hdr = function (row) { return (row || []).map(txt); };
  var cols = ['PRACTICE', 'PILLAR', 'ORDINE'];
  var riga = function (p) { return cols.map(function (c) { return p[c]; }); };
  var ordineUff = PRACTICE_UFFICIALI.map(function (p) { return p.PRACTICE; });
  var conta = function (o) {
    return Object.keys(o).sort(function (a, b) { return ordineUff.indexOf(a) - ordineUff.indexOf(b); })
      .map(function (k) { return k + ' ' + o[k]; }).join(', ');
  };
  // ---------------- PILLAR: i pillar delle practice devono esistere
  var P = vals.PILLAR || [], jPn = hdr(P[0]).indexOf('PILLAR'), pil = {};
  if (jPn < 0) E.push('Foglio PILLAR: colonna PILLAR non trovata');
  for (var i = 1; i < P.length && jPn >= 0; i++) if (txt(P[i][jPn])) pil[txt(P[i][jPn])] = true;
  var mancano = [];
  PRACTICE_UFFICIALI.forEach(function (p) { if (!pil[p.PILLAR] && mancano.indexOf(p.PILLAR) < 0) mancano.push(p.PILLAR); });
  if (jPn >= 0 && mancano.length) E.push('Foglio PILLAR: mancano ' + mancano.join(', ') + '. Lanciare prima "Allinea pillar ufficiali".');
  // ---------------- PRACTICE
  var esist = {}, Q = vals.PRACTICE;
  if (!Q) {
    W.push({ foglio: 'PRACTICE', crea: true, riga: 1, col: 1, valori: [cols].concat(PRACTICE_UFFICIALI.map(riga)) });
    var perP = {};
    PRACTICE_UFFICIALI.forEach(function (p) { esist[p.PRACTICE] = p.PILLAR; perP[p.PILLAR] = (perP[p.PILLAR] || 0) + 1; });
    R.push('PRACTICE: foglio nuovo con ' + PRACTICE_UFFICIALI.length + ' practice (' +
      Object.keys(perP).map(function (k) { return k + ' ' + perP[k]; }).join(', ') + ')');
  } else {
    var hq = hdr(Q[0]);
    if (cols.some(function (c, j) { return hq[j] !== c; })) E.push('Foglio PRACTICE: le colonne A:C devono essere ' + cols.join(', '));
    else {
      var last = 1;
      for (var q = 1; q < Q.length; q++) {
        if (cols.some(function (c, j) { return txt(Q[q][j]) !== ''; })) last = q + 1;
        if (txt(Q[q][0])) esist[txt(Q[q][0])] = txt(Q[q][1]);
      }
      var nuove = PRACTICE_UFFICIALI.filter(function (p) { return !own.call(esist, p.PRACTICE); });
      PRACTICE_UFFICIALI.forEach(function (p) {
        if (own.call(esist, p.PRACTICE) && esist[p.PRACTICE] !== p.PILLAR) {
          N.push("Foglio PRACTICE: '" + p.PRACTICE + "' è sotto " + (esist[p.PRACTICE] || '(vuoto)') + ' (previsto ' + p.PILLAR + '), lasciata com\'è');
        }
      });
      if (nuove.length) {
        W.push({ foglio: 'PRACTICE', riga: last + 1, col: 1, valori: nuove.map(riga) });
        R.push('PRACTICE: aggiunte ' + nuove.map(function (p) { return p.PRACTICE; }).join(', '));
        nuove.forEach(function (p) { esist[p.PRACTICE] = p.PILLAR; });
      }
    }
  }
  // ---------------- SERVIZI › PRACTICE
  var S = vals.SERVIZI || [], hs = hdr(S[0]), conv = null;
  var jId = hs.indexOf('ID_SERVIZIO'), jP = hs.indexOf('PILLAR'), jD = hs.indexOf('DIP_OWNER'), jPr = hs.indexOf('PRACTICE');
  if (jId < 0 || jP < 0 || jD < 0) {
    E.push('Foglio SERVIZI: mancano colonne tra ID_SERVIZIO, PILLAR, DIP_OWNER');
  } else {
    var colV = [], lastS = 1, nuovi = 0, per = {};
    for (var k = 1; k < S.length; k++) {
      var r = S[k], id = txt(r[jId]), pi = txt(r[jP]), dip = txt(r[jD]), cur = jPr >= 0 ? txt(r[jPr]) : '';
      if (id) lastS = k + 1;
      var map = own.call(PRACTICE_SERVIZI, id) ? PRACTICE_SERVIZI[id] : own.call(PRACTICE_DIP, dip) ? PRACTICE_DIP[dip] : '';
      if (!id || cur) {
        if (id && cur && !own.call(esist, cur)) N.push(id + ": practice '" + cur + "' non presente nel foglio PRACTICE");
        else if (id && cur && map && map !== cur) N.push(id + ": practice '" + cur + "' lasciata (la mappa indica '" + map + "')");
        colV.push([cur]);
        continue;
      }
      if (!map) { N.push(id + ': dipartimento ' + (dip || '(vuoto)') + ' senza practice in mappa, da assegnare a mano'); colV.push(['']); continue; }
      if (esist[map] !== pi) {
        N.push(id + ": practice '" + map + "' è di " + (esist[map] || '(assente)') + ', il servizio di ' + (pi || '(vuoto)') + ': non assegnata');
        colV.push(['']);
        continue;
      }
      colV.push([map]);
      nuovi++;
      per[map] = (per[map] || 0) + 1;
    }
    colV = colV.slice(0, lastS - 1);
    var c = jPr >= 0 ? jPr + 1 : hs.length + 1;
    if (jPr < 0) {
      W.push({ foglio: 'SERVIZI', riga: 1, col: c, nuovaColonna: true, valori: [['PRACTICE']].concat(colV) });
      R.push('SERVIZI: nuova colonna PRACTICE (colonna ' + c + ')');
    } else if (nuovi) {
      W.push({ foglio: 'SERVIZI', riga: 2, col: c, valori: colV });
    }
    if (nuovi) R.push('SERVIZI › PRACTICE: ' + nuovi + (nuovi === 1 ? ' servizio (' : ' servizi (') + conta(per) + ')');
    conv = { foglio: 'SERVIZI', riga: 2, col: c, righe: Math.max(lastS - 1, 1) + 300,
      valori: Object.keys(esist).sort(function (a, b) {
        var ia = ordineUff.indexOf(a), ib = ordineUff.indexOf(b);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || (a < b ? -1 : 1);
      }) };
  }
  var ok = !E.length && W.length;
  return { errori: E, segnalazioni: N, riepilogo: R, scritture: ok ? W : [], convalida: ok ? conv : null };
}

/** "Da validare;Validato" → ['Da validare', 'Validato'] (vuoto → valore di default). */
function parseStatiPubblicabili_(v) {
  var l = catSplitPillars_(v);
  return l.length ? l : ['Da validare', 'Validato'];
}

/**
 * Versione pubblicata del catalogo (porting di export.py): pillar (tutti, con gli ID dei servizi pubblicati),
 * servizi pubblicabili (STATO in `stati`) con totali ricalcolati, loro attività, dipartimenti (per gli head),
 * ambiti. `servizi`/`attivita`/`pillars` sono righe già validate (nessun errore bloccante).
 */
function buildCatalogoVersione_(servizi, attivita, pillars, liste, stati, versione, pubblicatoIl, practice) {
  var clean = function (o, cols) {
    var r = {};
    cols.forEach(function (c) { if (CATALOGO_FORMULA_COLS.indexOf(c) < 0) r[c] = o[c] === undefined ? null : o[c]; });
    return r;
  };
  var pub = servizi.filter(function (s) { return stati.indexOf(s.STATO) >= 0; });
  var ids = {};
  pub.forEach(function (s) { ids[s.ID_SERVIZIO] = true; });
  var att = attivita.filter(function (a) { return ids[a.ID_SERVIZIO]; }).map(function (a) { return clean(a, CATALOGO_COLS.ATTIVITA); });
  var tot = {};
  att.forEach(function (a) {
    var t = tot[a.ID_SERVIZIO] || (tot[a.ID_SERVIZIO] = [0, 0, 0]);
    t[0]++;
    if (a.QUANDO === 'Sempre') { t[1] += catIsNum_(a.ORE_MIN) ? a.ORE_MIN : 0; t[2] += catIsNum_(a.ORE_MAX) ? a.ORE_MAX : 0; }
  });
  var srv = pub.map(function (s) {
    var o = clean(s, CATALOGO_COLS.SERVIZI), t = tot[s.ID_SERVIZIO] || [0, 0, 0];
    o.PILLAR_AGGIUNTIVI = catSplitPillars_(s.PILLAR_AGGIUNTIVI);
    o.PRACTICE = s.PRACTICE === undefined ? null : s.PRACTICE;
    o.N_ATTIVITA = t[0];
    o.ORE_MIN_TOT = Math.round(t[1] * 100) / 100;
    o.ORE_MAX_TOT = Math.round(t[2] * 100) / 100;
    return o;
  });
  var ord = function (p) { return catIsNum_(p.ORDINE) ? p.ORDINE : 999; };
  var pil = pillars.filter(function (p) { return p.PILLAR; }).slice().sort(function (a, b) {
    return ord(a) - ord(b) || (String(a.PILLAR) < String(b.PILLAR) ? -1 : 1);
  }).map(function (p) {
    return { PILLAR: p.PILLAR, DESCRIZIONE: p.DESCRIZIONE || '', TIPO: p.TIPO, ORDINE: p.ORDINE, ATTIVO: p.ATTIVO,
      SERVIZI: srv.filter(function (s) { return s.PILLAR === p.PILLAR || s.PILLAR_AGGIUNTIVI.indexOf(p.PILLAR) >= 0; })
        .map(function (s) { return s.ID_SERVIZIO; }) };
  });
  // practice (foglio PRACTICE, facoltativo) nell'ordine pillar → ORDINE → nome
  var pOrd = {};
  pil.forEach(function (p, i) { pOrd[p.PILLAR] = i; });
  var prc = (practice || []).filter(function (p) { return p.PRACTICE; }).map(function (p) {
    return { PRACTICE: p.PRACTICE, PILLAR: p.PILLAR || '', ORDINE: catIsNum_(p.ORDINE) ? p.ORDINE : null };
  }).sort(function (a, b) {
    var x = a.PILLAR in pOrd ? pOrd[a.PILLAR] : 999, y = b.PILLAR in pOrd ? pOrd[b.PILLAR] : 999;
    return x - y || (a.ORDINE === null ? 999 : a.ORDINE) - (b.ORDINE === null ? 999 : b.ORDINE) || (a.PRACTICE < b.PRACTICE ? -1 : 1);
  });
  return {
    versione: versione, pubblicato_il: pubblicatoIl, stati_pubblicabili: stati,
    conteggi: { servizi_catalogo: servizi.length, servizi: srv.length, attivita: att.length },
    pillar: pil, practice: prc, servizi: srv, attivita: att, dipartimenti: liste.dipartimenti, ambiti: liste.liste.AMBITO || []
  };
}

/** Pillar da mostrare nel passo 1: attivi e con almeno un servizio pubblicato, nell'ordine del foglio. */
function pillarPubblici_(cat) {
  return cat.pillar.filter(function (p) { return p.ATTIVO === 'Sì' && p.SERVIZI.length > 0; }).map(function (p) {
    return { nome: p.PILLAR, descrizione: p.DESCRIZIONE, tipo: p.TIPO, nServizi: p.SERVIZI.length, tema: temaPillar_(p.PILLAR) };
  });
}

/**
 * Passi Ambito e Servizi: servizi pubblicati di un pillar (origine o PILLAR_AGGIUNTIVI), con attività, dipartimento
 * e head. Solo i campi che servono al portale: niente FONTE, NOTE, testi originali delle schede.
 * `ambiti` = elenco piatto per nome (portale fino alla 1.3); `gruppi` = ambiti raggruppati per practice:
 * [{practice, pillar, ambiti: [{nome, nServizi}]}], prima le practice del pillar (ORDINE), poi quelle di altri pillar
 * (servizi condivisi con PILLAR_AGGIUNTIVI, sotto la practice di origine), in fondo practice '' (servizi senza
 * practice o catalogo pubblicato prima delle practice).
 * Ritorna null se il pillar non è tra quelli visibili (pillarPubblici_).
 */
function serviziPillar_(cat, pillar) {
  if (!pillarPubblici_(cat).some(function (p) { return p.nome === pillar; })) return null;
  var p = cat.pillar.filter(function (x) { return x.PILLAR === pillar; })[0];
  var dip = {};
  (cat.dipartimenti || []).forEach(function (d) { dip[d.COD] = d; });
  var att = {};
  cat.attivita.forEach(function (a) { (att[a.ID_SERVIZIO] = att[a.ID_SERVIZIO] || []).push(a); });
  var num = function (v) { return catIsNum_(v) ? v : null; };
  var txt = function (v) { return v === null || v === undefined ? '' : String(v); };
  var prc = {};
  (cat.practice || []).forEach(function (x, i) { prc[x.PRACTICE] = { pillar: x.PILLAR, ord: i }; });
  var srv = cat.servizi.filter(function (s) { return p.SERVIZI.indexOf(s.ID_SERVIZIO) >= 0; }).map(function (s) {
    var d = dip[s.DIP_OWNER] || {};
    var mod = s.MODALITA_AMMESSE === 'Entrambe' || !s.MODALITA_AMMESSE ? ['Corpo', 'T&M'] : [s.MODALITA_AMMESSE];
    var list = (att[s.ID_SERVIZIO] || []).slice().sort(function (a, b) { return (num(a.SEQ) || 0) - (num(b.SEQ) || 0); });
    return {
      id: s.ID_SERVIZIO, nome: txt(s.SERVIZIO), ambito: txt(s.AMBITO) || 'Altri servizi',
      practice: s.PRACTICE && prc[s.PRACTICE] ? String(s.PRACTICE) : '', descrizione: txt(s.DESCRIZIONE_PREVENTIVO),
      incluso: txt(s.INCLUSO), escluso: txt(s.ESCLUSO), modalita: mod, entita: txt(s.ENTITA), unita: txt(s.UNITA_PREZZO),
      dip: txt(s.DIP_OWNER), dipNome: txt(d.NOME), head: txt(d.HEAD), oreMin: s.ORE_MIN_TOT, oreMax: s.ORE_MAX_TOT,
      attivita: list.map(function (a) {
        return { id: a.ID_ATTIVITA, testo: txt(a.ATTIVITA), quando: txt(a.QUANDO) || 'Sempre', condizione: txt(a.CONDIZIONE_DRIVER),
          qta: num(a.QTA_STD), unita: txt(a.UNITA), oreMin: num(a.ORE_MIN), oreMax: num(a.ORE_MAX), ruolo: txt(a.RUOLO) };
      })
    };
  }).sort(function (a, b) { return a.ambito.localeCompare(b.ambito, 'it') || a.nome.localeCompare(b.nome, 'it'); });
  var amb = {}, grp = {};
  srv.forEach(function (s) {
    amb[s.ambito] = (amb[s.ambito] || 0) + 1;
    var g = grp[s.practice] || (grp[s.practice] = {});
    g[s.ambito] = (g[s.ambito] || 0) + 1;
  });
  var rango = function (k) {
    if (!k) return [2, 0];
    return [prc[k].pillar === pillar ? 0 : 1, prc[k].ord];
  };
  var conta = function (o) {
    return Object.keys(o).sort(function (a, b) { return a.localeCompare(b, 'it'); }).map(function (k) { return { nome: k, nServizi: o[k] }; });
  };
  return {
    versione: cat.versione, pillar: pillar,
    ambiti: conta(amb),
    gruppi: Object.keys(grp).sort(function (a, b) {
      var x = rango(a), y = rango(b);
      return x[0] - y[0] || x[1] - y[1];
    }).map(function (k) { return { practice: k, pillar: k ? prc[k].pillar : '', ambiti: conta(grp[k]) }; }),
    servizi: srv
  };
}

// ================================================================== PREVENTIVO: note, composizione, documento
// Funzioni pure. componiPreventivo_ ricontrolla TUTTO quello che arriva dal browser (bozza) contro la versione
// pubblicata del catalogo e ricalcola i totali: il browser mostra solo un'anteprima (SPEC §1, decisione D).

function escHtml_(v) {
  return String(v === null || v === undefined ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function decodeEntities_(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, function (m, e) {
    var map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    if (e.charAt(0) === '#') {
      var n = e.charAt(1).toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return Object.prototype.hasOwnProperty.call(map, e.toLowerCase()) ? map[e.toLowerCase()] : m;
  });
}

/**
 * Note in HTML ridotto (SPEC §3): restano solo b, i, u, ul, li, br, p senza attributi (strong→b, em→i, div→p);
 * script/style eliminati col contenuto; tutti gli altri tag tolti tenendo il testo; tag sempre bilanciati.
 * Ritorna {html, testo, lunghezza}: lunghezza = caratteri visibili (tag esclusi), come textContent nel browser.
 */
function sanitizeNote_(input) {
  var src = String(input === null || input === undefined ? '' : input).slice(0, 20000);
  var alias = { strong: 'b', em: 'i', div: 'p' };
  var re = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>|[^<]+|</g;
  var out = [], stack = [], testo = '', skip = '', m;
  while ((m = re.exec(src)) !== null) {
    var tok = m[0];
    if (tok.slice(0, 4) === '<!--') continue;
    if (m[1]) {
      var name = m[1].toLowerCase(), close = tok.charAt(1) === '/';
      if (skip) { if (close && name === skip) skip = ''; continue; }
      if (!close && (name === 'script' || name === 'style')) { skip = name; continue; }
      name = alias[name] || name;
      if (NOTE_TAG.indexOf(name) < 0) continue;
      if (name === 'br') { if (!close) out.push('<br>'); continue; }
      if (!close) { out.push('<' + name + '>'); stack.push(name); continue; }
      var at = stack.lastIndexOf(name);
      if (at < 0) continue;
      while (stack.length > at) out.push('</' + stack.pop() + '>');
      continue;
    }
    if (skip) continue;
    var t = decodeEntities_(tok === '<' ? '<' : tok);
    testo += t;
    out.push(escHtml_(t).replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
  }
  while (stack.length) out.push('</' + stack.pop() + '>');
  var html = out.join('');
  if (!testo.replace(/[\s ]/g, '')) html = '';
  return { html: html, testo: testo, lunghezza: testo.length };
}

/** Numero da input (numero o testo con virgola). null se vuoto, NaN se non valido o fuori [0, IMPORTO_MAX]. */
function parseNum_(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  var n = typeof v === 'number' ? v : Number(String(v).trim().replace(/\s/g, '').replace(',', '.'));
  return isFinite(n) && n >= 0 && n <= IMPORTO_MAX ? n : NaN;
}

function round2_(n) { return Math.round(n * 100) / 100; }

/** 1500 → "1.500,00 €" (senza Intl: il formato non dipende dal server). */
function fmtEuro_(n) {
  var neg = n < 0, s = Math.abs(round2_(n)).toFixed(2).split('.');
  return (neg ? '-' : '') + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + s[1] + ' €';
}

function fmtNum_(n) {
  var s = String(round2_(n)).split('.');
  return s[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (s[1] ? ',' + s[1] : '');
}

function fmtRangeEuro_(a, b) { return a === b ? fmtEuro_(a) : fmtEuro_(a) + ' – ' + fmtEuro_(b); }

var MESI_ = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre',
  'novembre', 'dicembre'];
/** '2026-12-02' → '2 dicembre 2026'. */
function fmtData_(iso) {
  var p = String(iso).split('-');
  return Number(p[2]) + ' ' + MESI_[Number(p[1]) - 1] + ' ' + p[0];
}


/** '2026-12-02' → '02/12/2026'. */
function fmtDataBreve_(iso) {
  var p = String(iso || '').slice(0, 10).split('-');
  return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : '';
}

/** Campi del cliente copiati sul preventivo e correggibili solo lì (decisione V10). */
var CLIENTE_CAMPI = ['denominazione', 'indirizzo', 'cap', 'citta', 'provincia', 'paese', 'piva', 'cf', 'email', 'telefono'];

/** Dati del cliente dall'anagrafica (riga Clienti) nel formato del preventivo. */
function clienteDaAnagrafica_(row) {
  return { denominazione: clienteLabel_(row), indirizzo: row.INDIRIZZO || '', cap: row.CAP || '', citta: row.CITTA || '',
    provincia: row.PROVINCIA || '', paese: row.PAESE || '', piva: row.PIVA || '', cf: row.CF || '', email: row.EMAIL || '',
    telefono: row.TELEFONO || '' };
}

function pct_(v, campo, err) {
  var n = parseNum_(v);
  if (n === null) return 0;
  if (isNaN(n) || n > 100) { err(campo + ': percentuale non valida (0–100).'); return 0; }
  return n;
}

/**
 * Compone il preventivo dal contenuto salvato (o in modifica). Ricontrolla TUTTO contro il catalogo pubblicato e
 * ricalcola i totali (decisione V11): riga = lordo − sconto di riga %; documento (entità) = somma righe − sconto
 * totale %, + CPA % (solo entità in cpaEntita) + IVA % su (imponibile + CPA). Gli importi T&M sono intervalli min–max.
 * ctx = {cliente (riga Clienti o null), referenti, entita {ENTITA: riga}, utente {email, nome, cognome, dip}, oggi,
 *        aliquote {cpa, iva, cpaEntita: []}}.
 * Ritorna {errori: [{passo, msg}], avvisi, documenti, totali, note, cliente, referente, oggetto, ...}.
 */
function componiPreventivo_(cat, draft, ctx) {
  var E = [], W = [];
  var err = function (passo, msg) { E.push({ passo: passo, msg: msg }); };
  var d = draft && typeof draft === 'object' ? draft : {};
  var str = function (v, max) { return cleanText_(v === null || v === undefined ? '' : v, max); };
  var lim = function (v, max, passo, campo) {
    var t = String(v === null || v === undefined ? '' : v);
    if (t.length > max) err(passo, campo + ': massimo ' + max + ' caratteri.');
    return str(t, max);
  };
  var pillar = d.pillar && typeof d.pillar === 'object' ? String(d.pillar.nome || '') : '';
  var sp = pillar ? serviziPillar_(cat, pillar) : null;
  if (!pillar) err('pillar', 'Pillar non scelto.');
  else if (!sp) err('pillar', 'Il pillar "' + pillar + '" non è più disponibile nel catalogo pubblicato.');
  // cliente (anagrafica + correzioni fatte sul preventivo) e referente
  var cli = null, ref = null;
  var idc = d.cliente && d.cliente.id ? String(d.cliente.id) : '';
  if (!idc) err('cliente', 'Cliente non scelto.');
  else if (!ctx.cliente) err('cliente', 'Il cliente scelto non è più in anagrafica: cercalo di nuovo.');
  else {
    cli = clienteDaAnagrafica_(ctx.cliente);
    cli.id = idc;
    var ov = d.cliente.dati && typeof d.cliente.dati === 'object' ? d.cliente.dati : {};
    CLIENTE_CAMPI.forEach(function (k) {
      if (Object.prototype.hasOwnProperty.call(ov, k)) cli[k] = lim(ov[k], LIMITI_TESTO.cliente, 'preventivo', 'Cliente – ' + k);
    });
    if (!cli.denominazione) err('preventivo', 'Il nome del cliente non può essere vuoto.');
    if (d.referente) {
      ref = (ctx.referenti || []).filter(function (r) { return r.ID_REFERENTE === String(d.referente); })[0] || null;
      if (!ref) err('cliente', 'Il referente scelto non è più collegato al cliente: sceglilo di nuovo.');
    }
  }
  var oggetto = lim(d.oggetto, LIMITI_TESTO.oggetto, 'preventivo', 'Oggetto');
  var oggettoInterno = lim(d.oggettoInterno, LIMITI_TESTO.oggettoInterno, 'preventivo', 'Oggetto interno');
  var note = sanitizeNote_(d.note || '');
  if (note.lunghezza > NOTE_MAX) err('preventivo', 'Le note superano ' + NOTE_MAX + ' caratteri (' + note.lunghezza + ').');
  var scontoTot = pct_(d.scontoTotale, 'Sconto sul totale', function (m) { err('preventivo', m); });
  // servizi
  var sel = d.servizi && typeof d.servizi === 'object' ? d.servizi : {};
  var ids = Object.keys(sel);
  var righe = [];
  if (sp) {
    if (!ids.length) err('servizi', 'Nessun servizio scelto.');
    var byId = {};
    sp.servizi.forEach(function (s, i) { byId[s.id] = { s: s, ord: i }; });
    ids.forEach(function (id) {
      var x = byId[id], c = sel[id] && typeof sel[id] === 'object' ? sel[id] : {};
      if (!x) { err('servizi', 'Il servizio ' + id + ' non è più disponibile nel pillar: toglilo.'); return; }
      var s = x.s, nome = s.nome, ok = true;
      var e1 = function (m) { err('servizi', nome + ': ' + m); ok = false; };
      var mod = String(c.modalita || '');
      if (s.modalita.indexOf(mod) < 0) { e1('modalità non ammessa (' + (mod || 'vuota') + ').'); return; }
      var opzAmm = {};
      s.attivita.forEach(function (a) { if (a.quando !== 'Sempre') opzAmm[a.id] = a; });
      var opz = [];
      Object.keys(c.opz && typeof c.opz === 'object' ? c.opz : {}).forEach(function (aid) {
        var a = opzAmm[aid];
        if (!a) { e1('attività opzionale non valida (' + aid + ').'); return; }
        var q = parseNum_(c.opz[aid]);
        if (q === null) q = a.qta || 1;
        if (isNaN(q) || q <= 0) { e1('quantità non valida per "' + a.testo + '".'); return; }
        opz.push({ id: a.id, testo: a.testo, qta: q, unita: a.unita });
      });
      var sconto = pct_(c.sconto, 'sconto', e1);
      var desc = c.descrizione === undefined || c.descrizione === null ? s.descrizione
        : lim(c.descrizione, LIMITI_TESTO.descrizione, 'servizi', nome + ' – descrizione');
      var r = { id: s.id, ord: x.ord, nome: nome, ambito: s.ambito, descrizione: desc, mostraDescrizione: !!c.mostraDescrizione,
        escluso: s.escluso, entita: s.entita, dip: s.dip, dipNome: s.dipNome, head: s.head, modalita: mod, sconto: sconto,
        incluse: s.attivita.filter(function (a) { return a.quando === 'Sempre'; }).map(function (a) { return a.testo; }),
        opzionali: opz };
      if (mod === 'Corpo') {
        var imp = parseNum_(c.importo);
        if (imp === null) { e1('importo a corpo mancante.'); return; }
        if (isNaN(imp)) { e1('importo a corpo non valido.'); return; }
        if (imp === 0) W.push(nome + ': importo a corpo pari a zero.');
        r.importo = round2_(imp); r.lordoMin = r.importo; r.lordoMax = r.importo;
      } else {
        // più figure, ognuna con tariffa e ore (1.7.0); i preventivi di prima hanno tariffa/ore sul servizio = una figura senza profilo
        var legacy = !Array.isArray(c.figure);
        var fig = legacy ? [{ profilo: '', tariffa: c.tariffa, oreMin: c.oreMin, oreMax: c.oreMax }] : c.figure;
        if (!fig.length) { e1('aggiungi almeno una figura (profilo, tariffa e ore) in Time & Material.'); return; }
        if (fig.length > FIGURE_TM_MAX) { e1('massimo ' + FIGURE_TM_MAX + ' figure.'); return; }
        var figure = [], lMin = 0, lMax = 0, oMin = 0, oMax = 0, visti = {};
        for (var k = 0; k < fig.length; k++) {
          var f = fig[k] && typeof fig[k] === 'object' ? fig[k] : {};
          var prof = cleanText_(f.profilo || '', 60), qual = prof ? '"' + prof + '"' : 'figura ' + (k + 1);
          if (!legacy && !prof) { e1('scegli il profilo della figura ' + (k + 1) + '.'); return; }
          if (prof && visti[prof]) { e1('profilo ' + qual + ' indicato due volte.'); return; }
          visti[prof] = true;
          var t = parseNum_(f.tariffa), a1 = parseNum_(f.oreMin), a2 = parseNum_(f.oreMax);
          if (t === null || a1 === null || a2 === null) { e1(legacy ? 'tariffa e ore (min e max) obbligatorie in Time & Material.' : qual + ': tariffa e ore (min e max) obbligatorie.'); return; }
          if (isNaN(t) || isNaN(a1) || isNaN(a2)) { e1(legacy ? 'tariffa o ore non valide.' : qual + ': tariffa o ore non valide.'); return; }
          if (a2 < a1) { e1(legacy ? 'ore massime inferiori alle minime.' : qual + ': ore massime inferiori alle minime.'); return; }
          var x1 = round2_(t * a1), x2 = round2_(t * a2);
          figure.push({ profilo: prof, tariffa: round2_(t), oreMin: round2_(a1), oreMax: round2_(a2), importoMin: x1, importoMax: x2 });
          lMin += x1; lMax += x2; oMin += a1; oMax += a2;
        }
        r.figure = figure;
        r.dettaglioFigure = !legacy && !!c.dettaglioFigure;
        r.oreMin = round2_(oMin); r.oreMax = round2_(oMax);
        if (figure.length === 1) r.tariffa = figure[0].tariffa;
        r.lordoMin = round2_(lMin); r.lordoMax = round2_(lMax);
      }
      r.min = round2_(r.lordoMin * (1 - sconto / 100));
      r.max = round2_(r.lordoMax * (1 - sconto / 100));
      if (ok) righe.push(r);
    });
  }
  righe.sort(function (a, b) { return a.ord - b.ord; });
  // documenti per entità (decisione F), totali con CPA e IVA
  var al = ctx.aliquote || { cpa: 4, iva: 22, cpaEntita: ['SLB'] };
  var dipHead = {};
  (cat.dipartimenti || []).forEach(function (x) { dipHead[x.COD] = x; });
  var capDip = ctx.utente && ctx.utente.dip ? ctx.utente.dip : '';
  var capofila = { dip: capDip, dipNome: (dipHead[capDip] || {}).NOME || '', head: (dipHead[capDip] || {}).HEAD || '' };
  var perEnt = {}, ordEnt = [];
  righe.forEach(function (r) {
    if (!perEnt[r.entita]) { perEnt[r.entita] = []; ordEnt.push(r.entita); }
    perEnt[r.entita].push(r);
  });
  var pag = d.pagamento && typeof d.pagamento === 'object' ? d.pagamento : {};
  var documenti = ordEnt.map(function (en) {
    var row = (ctx.entita || {})[en] || null;
    var manca = ENTITA_OBBLIGATORI.filter(function (k) { return !row || !String(row[k] || '').trim(); });
    if (manca.length) err('studio', 'Dati di "' + en + '" incompleti nel foglio Entita (' + manca.join(', ') + '): li completa l\'amministratore.');
    var rr = perEnt[en];
    var t = { lordoMin: 0, lordoMax: 0, subMin: 0, subMax: 0 };
    rr.forEach(function (r) { t.lordoMin += r.lordoMin; t.lordoMax += r.lordoMax; t.subMin += r.min; t.subMax += r.max; });
    t.scontoTotale = scontoTot;
    t.imponibileMin = round2_(t.subMin * (1 - scontoTot / 100));
    t.imponibileMax = round2_(t.subMax * (1 - scontoTot / 100));
    t.scontoMin = round2_(t.lordoMin - t.imponibileMin);
    t.scontoMax = round2_(t.lordoMax - t.imponibileMax);
    t.cpa = (al.cpaEntita || []).indexOf(en) >= 0 ? al.cpa : 0;
    t.cpaMin = round2_(t.imponibileMin * t.cpa / 100);
    t.cpaMax = round2_(t.imponibileMax * t.cpa / 100);
    t.iva = al.iva;
    t.ivaMin = round2_((t.imponibileMin + t.cpaMin) * al.iva / 100);
    t.ivaMax = round2_((t.imponibileMax + t.cpaMax) * al.iva / 100);
    t.totaleMin = round2_(t.imponibileMin + t.cpaMin + t.ivaMin);
    t.totaleMax = round2_(t.imponibileMax + t.cpaMax + t.ivaMax);
    ['lordoMin', 'lordoMax', 'subMin', 'subMax'].forEach(function (k) { t[k] = round2_(t[k]); });
    var refs = {}, referenti = [];
    rr.forEach(function (r) { if (!refs[r.dip]) { refs[r.dip] = true; referenti.push({ dip: r.dip, dipNome: r.dipNome, head: r.head }); } });
    var pp = pag[en] && typeof pag[en] === 'object' ? pag[en] : {};
    var pagamento = {
      testo: pp.testo !== undefined ? lim(pp.testo, LIMITI_TESTO.pagamento, 'preventivo', 'Pagamento ' + en) : str((row || {}).PAGAMENTO, 300),
      iban: pp.iban !== undefined ? lim(pp.iban, LIMITI_TESTO.iban, 'preventivo', 'IBAN ' + en) : str((row || {}).IBAN, 40)
    };
    var ib = pagamento.iban.replace(/\s/g, '').toUpperCase();
    if (ib && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(ib)) err('preventivo', 'IBAN di ' + en + ' non valido.');
    return { entita: en, entitaDati: row || { ENTITA: en }, servizi: rr, totali: t, referenti: referenti, pagamento: pagamento };
  });
  var totali = { imponibileMin: 0, imponibileMax: 0, totaleMin: 0, totaleMax: 0 };
  documenti.forEach(function (x) { Object.keys(totali).forEach(function (k) { totali[k] = round2_(totali[k] + x.totali[k]); }); });
  // compatibilità con chi legge min/max
  totali.min = totali.imponibileMin; totali.max = totali.imponibileMax;
  return {
    errori: E, avvisi: W, documenti: documenti, totali: totali, pillar: pillar, versione: cat.versione,
    ambiti: uniq_(righe.map(function (r) { return r.ambito; })),
    note: note, capofila: capofila, oggi: ctx.oggi, oggetto: oggetto, oggettoInterno: oggettoInterno,
    cliente: cli, referente: ref ? { id: ref.ID_REFERENTE, nome: cleanText_([ref.NOME, ref.COGNOME].join(' ')) } : null,
    utente: ctx.utente ? { email: ctx.utente.email, nome: cleanText_([ctx.utente.nome, ctx.utente.cognome].join(' ')) } : null
  };
}

/** Numeri dei documenti: uno solo → 12/2026; più entità → 12/2026-SLB, 12/2026-BPCF (decisione F). */
function numeriDocumenti_(base, documenti) {
  return documenti.map(function (x) {
    return documenti.length > 1 ? base + '-' + (ENTITA_SUFFISSO[x.entita] || String(x.entita).replace(/[^A-Za-z0-9]/g, '').toUpperCase()) : base;
  });
}

/** Etichetta di numero con revisione: "12/2026" oppure "12/2026 Rev 2". */
function numeroRev_(numero, rev) { return numero + (Number(rev) > 1 ? ' Rev ' + rev : ''); }

/**
 * Documento HTML A4 compatto (decisione V13, modello del PDF di riferimento) di un'entità del preventivo p.
 * opt = {i, numero, rev, data 'AAAA-MM-GG', collegati: [numeri], bozza}.
 */
function htmlPreventivo_(p, opt) {
  var doc = p.documenti[opt.i], e = doc.entitaDati || {}, t = doc.totali, esc = escHtml_;
  var h = [], c = p.cliente || {};
  var tema = temaPillar_(p.pillar);     // colore del pillar (PILLAR_TEMI); '' = tema neutro
  var nz = function (l) { return l.filter(function (x) { return x; }); };
  var etichetta = opt.numero ? 'nr. ' + numeroRev_(opt.numero, opt.rev) + ' del ' + fmtDataBreve_(opt.data || p.oggi) : 'BOZZA del ' + fmtDataBreve_(p.oggi);
  h.push('<!doctype html><html lang="it"><head><meta charset="utf-8"><title>' + esc(opt.numero ? 'Preventivo ' + numeroRev_(opt.numero, opt.rev) : 'Bozza di preventivo') +
    '</title><style>' + DOC_CSS + '</style></head><body' + (tema ? ' class="t-' + tema + '"' : '') + '><div class="foglio">');
  // intestazione: logo standard | emittente + numero (con la freccia del pillar)
  h.push('<table class="intest"><tr><td class="logo"><img src="data:image/png;base64,' + LOGO_PNG_B64 + '" alt="Bacciardi Partners"></td>' +
    '<td class="ent"><b>' + esc(e.RAGIONE_SOCIALE || e.ENTITA || '') + '</b><br>' +
    nz([esc(e.SEDE_LEGALE), esc(nz([e.PIVA ? 'P.IVA ' + e.PIVA : '', e.CF && e.CF !== e.PIVA ? 'C.F. ' + e.CF : '']).join(' – ')),
      esc(nz([e.PEC ? 'PEC ' + e.PEC : '', e.TELEFONO ? 'Tel. ' + e.TELEFONO : '']).join(' – '))]).join('<br>') +
    '<div class="numdoc">' + (tema ? '<img src="data:image/png;base64,' + FRECCIA_PNG_B64[tema] + '" alt="">' : '') +
    '<span>PREVENTIVO</span> ' + esc(etichetta) + '</div></td></tr></table>');
  if (opt.bozza) h.push('<div class="bozza">BOZZA – ANTEPRIMA NON VALIDA COME OFFERTA</div>');
  // cliente: dati fiscali | destinatario
  var fisc = nz([c.piva ? '<b>P.IVA</b> ' + esc(c.piva) : '', c.cf && c.cf !== c.piva ? '<b>CF</b> ' + esc(c.cf) : '',
    c.telefono ? '<b>TEL.</b> ' + esc(c.telefono) : '', c.email ? '<b>EMAIL</b> ' + esc(c.email) : '']);
  var ind = nz([esc(c.indirizzo), esc(nz([c.cap, c.citta, c.provincia ? '(' + c.provincia + ')' : '']).join(' ')),
    c.paese && c.paese !== 'Italia' ? esc(c.paese) : '']);
  h.push('<table class="cli"><tr><td class="fisc">' + fisc.join('<br>') + '</td><td class="dest"><div class="lab">Destinatario</div><b>' +
    esc(c.denominazione || '') + '</b><br>' + ind.join('<br>') +
    (p.referente ? '<br>Alla c.a. di ' + esc(p.referente.nome) : '') + '</td></tr></table>');
  // oggetto
  var ogg = p.oggetto || ('Proposta di servizi professionali – ' + p.pillar);
  h.push('<div class="ogg"><div class="lab">Oggetto</div><b>' + esc(ogg) + '</b>' +
    (opt.collegati && opt.collegati.length ? '<div class="coll">Preventivo collegato: ' + esc(opt.collegati.join(', ')) + '</div>' : '') + '</div>');
  // tabella servizi
  h.push('<table class="righe"><tr><th class="n">#</th><th>Descrizione</th><th class="mod">Modalità</th><th class="imp">Importo</th></tr>');
  doc.servizi.forEach(function (s, i) {
    var sub = [];
    if (s.mostraDescrizione && s.descrizione) sub.push(esc(s.descrizione));
    if (s.opzionali.length) sub.push('Comprende anche: ' + s.opzionali.map(function (o) {
      return esc(o.testo) + (o.qta !== 1 ? ' (' + esc(fmtNum_(o.qta)) + (o.unita ? ' ' + esc(o.unita.toLowerCase()) : '') + ')' : '');
    }).join('; ') + '.');
    if (s.modalita !== 'Corpo') {
      var ore = function (a, b) { return esc(a === b ? fmtNum_(a) : fmtNum_(a) + '–' + fmtNum_(b)); };
      var fig = s.figure || [{ profilo: '', tariffa: s.tariffa, oreMin: s.oreMin, oreMax: s.oreMax }];
      if (s.dettaglioFigure) {
        // dettaglio per figura (scelta del servizio): profilo, tariffa, ore e importo di ciascuna
        sub.push('<table class="figure">' + fig.map(function (f) {
          return '<tr><td>' + esc(f.profilo) + '</td><td class="imp">' + esc(fmtEuro_(f.tariffa)) + '/h</td><td class="imp">' +
            ore(f.oreMin, f.oreMax) + ' h</td><td class="imp">' + esc(fmtRangeEuro_(f.importoMin, f.importoMax)) + '</td></tr>';
        }).join('') + '</table>Impegno stimato complessivo ' + ore(s.oreMin, s.oreMax) + ' ore.');
      } else if (fig.length === 1) {
        sub.push('Tariffa ' + esc(fmtEuro_(fig[0].tariffa)) + '/h, impegno stimato ' + ore(s.oreMin, s.oreMax) + ' ore.');
      } else {
        sub.push('Impegno stimato complessivo ' + ore(s.oreMin, s.oreMax) + ' ore (' + fig.length + ' figure professionali).');
      }
    }
    if (s.sconto) sub.push('Sconto ' + esc(fmtNum_(s.sconto)) + '% (importo pieno ' + esc(fmtRangeEuro_(s.lordoMin, s.lordoMax)) + ').');
    h.push('<tr><td class="n">' + (i + 1) + '</td><td><b>' + esc(s.nome) + '</b>' + (sub.length ? '<div class="sub">' + sub.join('<br>') + '</div>' : '') +
      '</td><td class="mod">' + (s.modalita === 'Corpo' ? 'A corpo' : 'Time &amp; Material') + '</td><td class="imp">' +
      esc(fmtRangeEuro_(s.min, s.max)) + '</td></tr>');
  });
  h.push('</table>');
  if (p.note && p.note.html) h.push('<div class="note"><div class="lab">Note</div>' + p.note.html + '</div>');
  // pagamento | totali
  var rng = function (a, b) { return esc(fmtRangeEuro_(a, b)); };
  var tot = [];
  if (t.scontoTotale) {
    tot.push(['Totale servizi', rng(t.subMin, t.subMax)]);
    tot.push(['Sconto ' + fmtNum_(t.scontoTotale) + '%', '– ' + rng(round2_(t.subMin - t.imponibileMin), round2_(t.subMax - t.imponibileMax))]);
  }
  tot.push(['Imponibile', rng(t.imponibileMin, t.imponibileMax)]);
  if (t.cpa) tot.push(['Contributo CPA ' + fmtNum_(t.cpa) + '%', rng(t.cpaMin, t.cpaMax)]);
  tot.push(['IVA ' + fmtNum_(t.iva) + '%', rng(t.ivaMin, t.ivaMax)]);
  h.push('<table class="piedi"><tr><td class="pag">' + (doc.pagamento.testo || doc.pagamento.iban
    ? '<div class="lab">Modalità di pagamento</div><b>' + esc(doc.pagamento.testo) + '</b>' + (doc.pagamento.iban ? '<br>IBAN ' + esc(doc.pagamento.iban) : '') +
      '<br>' + esc(e.RAGIONE_SOCIALE || '') : '') +
    (t.totaleMin !== t.totaleMax ? '<div class="avv">Per i servizi in Time &amp; Material gli importi sono stime: si fattura il tempo effettivamente impiegato alle tariffe concordate.</div>' : '') +
    '</td><td class="tot"><table>' + tot.map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td class="imp">' + x[1] + '</td></tr>'; }).join('') +
    '</table><div class="grande">' + rng(t.totaleMin, t.totaleMax) + '</div><div class="lab">Totale' + (t.totaleMin !== t.totaleMax ? ' stimato' : '') +
    '</div></td></tr></table>');
  // firme
  var cap = p.capofila || {};
  var altri = doc.referenti.filter(function (r) { return r.head && r.head !== cap.head; });
  h.push('<table class="firme"><tr><td><div class="lab">Per ' + esc(e.RAGIONE_SOCIALE || e.ENTITA || '') + '</div><div class="linea"></div>' +
    esc(cap.head || '') + (altri.length ? '<div class="refs">Referenti: ' + altri.map(function (r) { return esc(r.head) + ' (' + esc(r.dipNome || r.dip) + ')'; }).join('; ') + '</div>' : '') +
    '</td><td><div class="lab">Per accettazione – il Cliente</div><div class="linea"></div>' + esc(c.denominazione || '') + '</td></tr></table>');
  h.push('<div class="piede"><span>' + esc(opt.numero ? 'Preventivo ' + etichetta : 'Bozza di preventivo') + '</span><span>' +
    esc(nz([e.RAGIONE_SOCIALE, e.SITO, e.EMAIL]).join(' – ')) + '</span></div>');
  h.push('</div></body></html>');
  return h.join('');
}

/** Testo per il cliente senza i codici interni del catalogo: "Negoziazione (ICL-NEG); round" → "Negoziazione; round". */
function senzaCodici_(s) {
  return String(s || '').replace(/\s*\((?:[A-Z]{2,4}-[A-Z0-9]{2,4}(?:-V\d{2})?)(?:\s*[,;\/]\s*[A-Z]{2,4}-[A-Z0-9]{2,4}(?:-V\d{2})?)*\)/g, '');
}

function uniq_(list) { return list.filter(function (x, i) { return x && list.indexOf(x) === i; }); }

/**
 * Differenze tra due contenuti di preventivo per lo StoricoPreventivi (decisione V8): [[campo, prima, dopo]].
 * nomi = {ID_SERVIZIO: nome} per scrivere righe leggibili.
 */
function diffContenuto_(a, b, nomi) {
  a = a || {}; b = b || {}; nomi = nomi || {};
  var out = [];
  var txt = function (v) {
    if (v === undefined || v === null) return '';
    return (typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, 500);
  };
  var cmp = function (campo, x, y) { if (txt(x) !== txt(y)) out.push([campo, txt(x), txt(y)]); };
  var get = function (o, path) { return path.split('.').reduce(function (v, k) { return v && typeof v === 'object' ? v[k] : undefined; }, o); };
  cmp('Pillar', get(a, 'pillar.nome'), get(b, 'pillar.nome'));
  var la = a.ambiti || [], lb = b.ambiti || [];
  la.filter(function (x) { return lb.indexOf(x) < 0; }).forEach(function (x) { out.push(['Ambito tolto', x, '']); });
  lb.filter(function (x) { return la.indexOf(x) < 0; }).forEach(function (x) { out.push(['Ambito aggiunto', '', x]); });
  cmp('Cliente', get(a, 'cliente.id'), get(b, 'cliente.id'));
  CLIENTE_CAMPI.forEach(function (k) { cmp('Cliente – ' + k + ' (sul preventivo)', get(a, 'cliente.dati.' + k), get(b, 'cliente.dati.' + k)); });
  cmp('Referente', a.referente, b.referente);
  cmp('Oggetto', a.oggetto, b.oggetto);
  cmp('Oggetto interno', a.oggettoInterno, b.oggettoInterno);
  cmp('Sconto sul totale %', a.scontoTotale, b.scontoTotale);
  cmp('Note', sanitizeNote_(a.note || '').testo, sanitizeNote_(b.note || '').testo);
  var pa = a.pagamento || {}, pb = b.pagamento || {};
  uniq_(Object.keys(pa).concat(Object.keys(pb))).forEach(function (en) {
    cmp('Pagamento ' + en + ' – testo', get(pa, en + '.testo'), get(pb, en + '.testo'));
    cmp('Pagamento ' + en + ' – IBAN', get(pa, en + '.iban'), get(pb, en + '.iban'));
  });
  var sa = a.servizi || {}, sb = b.servizi || {};
  var nome = function (id) { return (nomi[id] || id) + ' [' + id + ']'; };
  Object.keys(sa).filter(function (id) { return !sb[id]; }).forEach(function (id) { out.push(['Servizio tolto', nome(id), '']); });
  Object.keys(sb).filter(function (id) { return !sa[id]; }).forEach(function (id) { out.push(['Servizio aggiunto', '', nome(id)]); });
  Object.keys(sb).filter(function (id) { return sa[id]; }).forEach(function (id) {
    var x = sa[id] || {}, y = sb[id] || {}, n = nome(id);
    [['modalita', 'modalità'], ['importo', 'importo a corpo'], ['tariffa', 'tariffa €/h'], ['oreMin', 'ore min'], ['oreMax', 'ore max'],
      ['sconto', 'sconto %'], ['mostraDescrizione', 'descrizione nel PDF'], ['descrizione', 'descrizione'],
      ['dettaglioFigure', 'dettaglio per figura nel PDF']].forEach(function (f) {
      cmp(n + ' – ' + f[1], x[f[0]], y[f[0]]);
    });
    var fTxt = function (l) {
      return Array.isArray(l) ? l.map(function (f) { f = f || {}; return (f.profilo || '?') + ' ' + txt(f.tariffa) + ' €/h ' + txt(f.oreMin) + '–' + txt(f.oreMax) + ' h'; }).join('; ') : undefined;
    };
    cmp(n + ' – figure T&M', fTxt(x.figure), fTxt(y.figure));
    var oa = x.opz || {}, ob = y.opz || {};
    Object.keys(oa).filter(function (k) { return !(k in ob); }).forEach(function (k) { out.push([n + ' – opzionale tolta', k, '']); });
    Object.keys(ob).filter(function (k) { return !(k in oa); }).forEach(function (k) { out.push([n + ' – opzionale aggiunta', '', k + ' × ' + txt(ob[k])]); });
    Object.keys(ob).filter(function (k) { return k in oa; }).forEach(function (k) { cmp(n + ' – quantità ' + k, oa[k], ob[k]); });
  });
  return out;
}

/**
 * Chi vede e gestisce un preventivo. gerarchia=false (parametro permessi_gerarchia ≠ Sì, decisione 02/12): tutti.
 * gerarchia=true (decisione V6): autore, Head del dipartimento dell'autore, admin.
 */
function puoGestire_(row, user, gerarchia) {
  if (!row || !user) return false;
  if (user.profilo === 'admin' || gerarchia === false) return true;
  if (String(row.UTENTE) === user.email) return true;
  return String(user.ruolo) === 'Head' && !!user.dip && String(row.DIP) === user.dip;
}
