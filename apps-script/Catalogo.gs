/**
 * Catalogo pubblicato (passo 1 "Pillar" e seguenti).
 *
 * Il portale NON legge DB_Catalogo "vivo" (i professionisti ci stanno lavorando): legge l'ultima versione
 * pubblicata da un admin con il menu "Verifica e pubblica catalogo", che
 *   1. legge SERVIZI, ATTIVITA, PILLAR, _LISTE da DB_Catalogo e lancia il validatore (stesse regole di
 *      scripts/validate.py); errori e avvisi vanno nel foglio Report_catalogo del Registro;
 *   2. se non ci sono errori bloccanti e l'admin conferma, salva la versione (solo i servizi con STATO tra
 *      quelli del parametro stati_pubblicabili) come file JSON nella cartella Drive "catalogo" e aggiorna
 *      versione_catalogo e catalogo_file_id in Parametri. Le versioni precedenti restano nella cartella:
 *      un preventivo potrà sempre risalire alla versione usata.
 * Lettura: CacheService a blocchi (6 h), poi il file su Drive.
 */
var CATALOGO_CACHE_KEY = 'cat_v1_';
var CATALOGO_CHUNK = 40000;   // caratteri per blocco (limite CacheService: 100 KB per valore)
var CATALOGO_CACHE_TTL = 21600;

// ------------------------------------------------------------------ menu
function menuPubblicaCatalogo() {
  var ui = SpreadsheetApp.getUi();
  var v = verificaCatalogo_();
  if (v.erroreLettura) {
    return ui.alert('Catalogo non leggibile', v.erroreLettura + '\n\nControllare DB_CATALOGO_ID (Proprietà script) e i fogli di ' +
      'DB_Catalogo.', ui.ButtonSet.OK);
  }
  var head = ['Servizi nel catalogo: ' + v.servizi.length + ' · attività: ' + v.attivita.length,
    'Errori bloccanti: ' + v.errori.length + ' · avvisi (dati da completare): ' + v.avvisi.length];
  if (v.errori.length) {
    return ui.alert('Catalogo NON pubblicato', head.concat(['', 'Primi errori:'], v.errori.slice(0, 10).map(function (x) {
      return '• ' + x[0] + (x[1] ? ' riga ' + x[1] : '') + (x[2] ? ' ' + x[2] : '') + ': ' + x[4];
    }), ['', 'Elenco completo nel foglio Report_catalogo. Correggere DB_Catalogo e rilanciare.']).join('\n'), ui.ButtonSet.OK);
  }
  var anteprima = buildCatalogoVersione_(v.servizi, v.attivita, v.pillar, v.liste, v.stati, '(anteprima)', v.ts, v.practice);
  var lista = pillarPubblici_(anteprima).map(function (p) { return '• ' + p.nome + ': ' + p.nServizi + ' servizi'; });
  var ok = ui.alert('Verifica superata', head.concat(['', 'Stati pubblicati: ' + v.stati.join(', '),
    'Servizi pubblicati: ' + anteprima.conteggi.servizi, 'Pillar visibili nel portale:'],
    lista.length ? lista : ['(nessuno)'], ['', 'Pubblico questa versione nel portale?']).join('\n'), ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  var cat = pubblicaCatalogo_(v);
  ui.alert('Catalogo pubblicato', 'Versione ' + cat.versione + ' pubblicata: ' + cat.conteggi.servizi + ' servizi, ' +
    cat.conteggi.attivita + ' attività.\nIl portale la usa da subito.', ui.ButtonSet.OK);
}

/**
 * Menu "Allinea pillar ufficiali": porta DB_Catalogo ai 4 pillar ufficiali (piano in pianoAllineaPillar_, Logic.gs).
 * Anteprima → conferma → copia di sicurezza del file nella cartella "catalogo" → scrittura. Non pubblica: il portale
 * vede i nuovi pillar dopo "Verifica e pubblica catalogo".
 */
function menuAllineaPillar() {
  var ui = SpreadsheetApp.getUi();
  var piano;
  try { piano = pianoAllineaPillar_(leggiDbCatalogo_()); } catch (e) {
    return ui.alert('Catalogo non leggibile', 'DB_Catalogo: ' + String(e && e.message || e), ui.ButtonSet.OK);
  }
  var punti = function (l) { return l.map(function (x) { return '• ' + x; }); };
  var segn = piano.segnalazioni.length ? ['', 'Da sistemare a mano (non bloccano):'].concat(punti(piano.segnalazioni.slice(0, 10))) : [];
  if (piano.errori.length) {
    return ui.alert('Allineamento NON eseguito', ['Nessuna modifica fatta. Da sistemare prima in DB_Catalogo:']
      .concat(punti(piano.errori.slice(0, 15))).join('\n'), ui.ButtonSet.OK);
  }
  if (!piano.scritture.length) {
    return ui.alert('Pillar già allineati', ['DB_Catalogo usa già i 4 pillar ufficiali: nessuna modifica.'].concat(segn).join('\n'),
      ui.ButtonSet.OK);
  }
  var ok = ui.alert('Allinea pillar ufficiali', ['Modifiche a DB_Catalogo:'].concat(punti(piano.riepilogo), segn,
    ['', 'Prima di scrivere faccio una copia di sicurezza di DB_Catalogo nella cartella "catalogo". Procedo?']).join('\n'),
    ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  var r;
  try { r = allineaPillar_(piano); } catch (e) {
    return ui.alert('Allineamento NON eseguito', String(e && e.message || e), ui.ButtonSet.OK);
  }
  ui.alert('Pillar allineati', 'DB_Catalogo aggiornato. Copia di sicurezza: ' + r.backup + ' (cartella "catalogo").\n\n' +
    'Ora lanciare "Verifica e pubblica catalogo": il portale usa i nuovi pillar solo dopo la pubblicazione.', ui.ButtonSet.OK);
}

/**
 * Esegue un piano confermato: rilegge DB_Catalogo (se nel frattempo il piano è cambiato non scrive nulla), fa la
 * copia di sicurezza e scrive. Ritorna {backup: nome della copia}.
 */
function allineaPillar_(piano) {
  var c = cfg_();
  if (!c.CATALOGO_FOLDER_ID) throw new Error('Manca la cartella "catalogo": eseguire "Inizializza / verifica struttura".');
  var ora = pianoAllineaPillar_(leggiDbCatalogo_());
  if (ora.errori.length || JSON.stringify(ora.scritture) !== JSON.stringify(piano.scritture)) {
    throw new Error('DB_Catalogo è cambiato dopo l\'anteprima: nessuna modifica fatta. Rilanciare il menu.');
  }
  var nome = 'DB_Catalogo_backup_' + Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyyMMdd-HHmmss');
  DriveApp.getFileById(c.DB_CATALOGO_ID).makeCopy(nome, DriveApp.getFolderById(c.CATALOGO_FOLDER_ID));
  var db = SpreadsheetApp.openById(c.DB_CATALOGO_ID);
  piano.scritture.forEach(function (w) {
    db.getSheetByName(w.foglio).getRange(w.riga, w.col, w.valori.length, w.valori[0].length).setValues(w.valori);
  });
  SpreadsheetApp.flush();
  log_('INFO', 'catalogo.allineaPillar', '', piano.riepilogo.join(' | ') + ' · copia ' + nome);
  return { backup: nome };
}

/**
 * Menu "Allinea practice": crea il foglio PRACTICE e la colonna SERVIZI › PRACTICE e assegna la practice ai servizi
 * che non ce l'hanno (piano in pianoAllineaPractice_, Logic.gs). Anteprima → conferma → copia di sicurezza →
 * scrittura. Non pubblica.
 */
function menuAllineaPractice() {
  var ui = SpreadsheetApp.getUi();
  var piano;
  try { piano = pianoAllineaPractice_(leggiDbCatalogo_()); } catch (e) {
    return ui.alert('Catalogo non leggibile', 'DB_Catalogo: ' + String(e && e.message || e), ui.ButtonSet.OK);
  }
  var punti = function (l) { return l.map(function (x) { return '• ' + x; }); };
  var segn = piano.segnalazioni.length ? ['', 'Da sistemare a mano (non bloccano):'].concat(punti(piano.segnalazioni.slice(0, 12)),
    piano.segnalazioni.length > 12 ? ['• … altre ' + (piano.segnalazioni.length - 12)] : []) : [];
  if (piano.errori.length) {
    return ui.alert('Allineamento NON eseguito', ['Nessuna modifica fatta. Da sistemare prima in DB_Catalogo:']
      .concat(punti(piano.errori.slice(0, 15))).join('\n'), ui.ButtonSet.OK);
  }
  if (!piano.scritture.length) {
    return ui.alert('Practice già allineate', ['DB_Catalogo ha già il foglio PRACTICE e la colonna SERVIZI › PRACTICE: nessuna modifica.']
      .concat(segn).join('\n'), ui.ButtonSet.OK);
  }
  var ok = ui.alert('Allinea practice', ['Modifiche a DB_Catalogo:'].concat(punti(piano.riepilogo), segn,
    ['', 'Le practice già scritte in SERVIZI non si toccano. Prima di scrivere faccio una copia di sicurezza di DB_Catalogo ' +
      'nella cartella "catalogo". Procedo?']).join('\n'), ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  var r;
  try { r = allineaPractice_(piano); } catch (e) {
    return ui.alert('Allineamento NON eseguito', String(e && e.message || e), ui.ButtonSet.OK);
  }
  ui.alert('Practice allineate', 'DB_Catalogo aggiornato. Copia di sicurezza: ' + r.backup + ' (cartella "catalogo").\n\n' +
    'Ora lanciare "Verifica e pubblica catalogo": il portale raggruppa gli ambiti per practice solo dopo la pubblicazione.',
    ui.ButtonSet.OK);
}

/** Esegue un piano di pianoAllineaPractice_ confermato (stesse garanzie di allineaPillar_). Ritorna {backup}. */
function allineaPractice_(piano) {
  var c = cfg_();
  if (!c.CATALOGO_FOLDER_ID) throw new Error('Manca la cartella "catalogo": eseguire "Inizializza / verifica struttura".');
  var ora = pianoAllineaPractice_(leggiDbCatalogo_());
  if (ora.errori.length || JSON.stringify([ora.scritture, ora.convalida]) !== JSON.stringify([piano.scritture, piano.convalida])) {
    throw new Error('DB_Catalogo è cambiato dopo l\'anteprima: nessuna modifica fatta. Rilanciare il menu.');
  }
  var nome = 'DB_Catalogo_backup_' + Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyyMMdd-HHmmss');
  DriveApp.getFileById(c.DB_CATALOGO_ID).makeCopy(nome, DriveApp.getFolderById(c.CATALOGO_FOLDER_ID));
  var db = SpreadsheetApp.openById(c.DB_CATALOGO_ID);
  piano.scritture.forEach(function (w) {
    var sh = w.crea ? db.insertSheet(w.foglio) : db.getSheetByName(w.foglio);
    var nc = w.col + w.valori[0].length - 1, nr = w.riga + w.valori.length - 1;
    if (sh.getMaxColumns() < nc) sh.insertColumnsAfter(sh.getMaxColumns(), nc - sh.getMaxColumns());
    if (sh.getMaxRows() < nr) sh.insertRowsAfter(sh.getMaxRows(), nr - sh.getMaxRows());
    sh.getRange(w.riga, w.col, w.valori.length, w.valori[0].length).setValues(w.valori);
    if (w.crea || w.nuovaColonna) sh.getRange(1, w.col, 1, w.valori[0].length).setFontWeight('bold');
    if (w.crea) sh.setFrozenRows(1);
  });
  var cv = piano.convalida;
  if (cv && cv.valori.length) {
    var sv = db.getSheetByName(cv.foglio);
    var n = Math.min(cv.righe, sv.getMaxRows() - cv.riga + 1);
    if (n > 0) {
      sv.getRange(cv.riga, cv.col, n, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(cv.valori, true)
        .setAllowInvalid(true).setHelpText('Practice del foglio PRACTICE, dello stesso pillar del servizio').build());
    }
  }
  SpreadsheetApp.flush();
  log_('INFO', 'catalogo.allineaPractice', '', piano.riepilogo.join(' | ') + ' · copia ' + nome);
  return { backup: nome };
}

// ------------------------------------------------------------------ verifica e pubblicazione
/** Valori dei fogli di DB_Catalogo (eccezione se il file o un foglio non è raggiungibile). */
function leggiDbCatalogo_() {
  var db = SpreadsheetApp.openById(cfg_().DB_CATALOGO_ID);
  var out = {};
  DB_CATALOGO_SHEETS.forEach(function (n) {
    var sh = db.getSheetByName(n);
    if (!sh) throw new Error('manca il foglio ' + n);
    out[n] = sh.getDataRange().getValues();
  });
  DB_CATALOGO_SHEETS_OPZ.forEach(function (n) {
    var sh = db.getSheetByName(n);
    if (sh) out[n] = sh.getDataRange().getValues();
  });
  return out;
}

/**
 * Legge e valida DB_Catalogo, scrive Report_catalogo e il Log. Non pubblica nulla.
 * Ritorna {erroreLettura} oppure {ts, servizi, attivita, pillar, liste, stati, errori, avvisi}.
 */
function verificaCatalogo_() {
  var ts = Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd HH:mm');
  var vals;
  try { vals = leggiDbCatalogo_(); } catch (e) { return { erroreLettura: 'DB_Catalogo: ' + String(e && e.message || e) }; }
  var s = catSheetRows_(vals.SERVIZI, CATALOGO_COLS.SERVIZI, CATALOGO_COLS_OPZ.SERVIZI);
  var a = catSheetRows_(vals.ATTIVITA, CATALOGO_COLS.ATTIVITA);
  var p = catSheetRows_(vals.PILLAR, CATALOGO_COLS.PILLAR);
  var q = vals.PRACTICE ? catSheetRows_(vals.PRACTICE, CATALOGO_COLS.PRACTICE) : { rows: null };
  var bad = [['SERVIZI', s], ['ATTIVITA', a], ['PILLAR', p], ['PRACTICE', q]].filter(function (x) { return x[1].error; });
  if (bad.length) return { erroreLettura: bad.map(function (x) { return 'Foglio ' + x[0] + ': ' + x[1].error; }).join('\n') };
  var liste = catListe_(vals._LISTE);
  var stati = parseStatiPubblicabili_(param_('stati_pubblicabili'));
  var v = validateCatalogo_(s.rows, a.rows, p.rows, liste, { rows: q.rows, colonna: s.opz.indexOf('PRACTICE') >= 0 });
  stati.forEach(function (x) {
    if ((liste.liste.STATO || []).indexOf(x) < 0) {
      v.errori.push(['Parametri', '', 'stati_pubblicabili', 'R5', "Stato non previsto in _LISTE: '" + x + "'"]);
    }
  });
  writeReportCatalogo_(ts, v.errori, v.avvisi);
  log_(v.errori.length ? 'WARN' : 'INFO', 'catalogo.verifica', '', 'errori ' + v.errori.length + ', avvisi ' + v.avvisi.length);
  return { ts: ts, servizi: s.rows, attivita: a.rows, pillar: p.rows, practice: q.rows || [], liste: liste, stati: stati,
    errori: v.errori, avvisi: v.avvisi };
}

/** Pubblica una verifica senza errori: file JSON su Drive, Parametri, cache. Ritorna la versione. */
function pubblicaCatalogo_(v) {
  if (!v || v.erroreLettura || v.errori.length) fail_('CATALOGO_NON_PUBBLICABILE');
  var folderId = cfg_().CATALOGO_FOLDER_ID;
  if (!folderId) throw new Error('Manca la cartella "catalogo": eseguire "Inizializza / verifica struttura".');
  var versione = Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyyMMdd-HHmmss');
  var cat = buildCatalogoVersione_(v.servizi, v.attivita, v.pillar, v.liste, v.stati, versione, v.ts, v.practice);
  var file = DriveApp.getFolderById(folderId).createFile('catalogo_' + versione + '.json', JSON.stringify(cat), 'application/json');
  setParams_({ catalogo_file_id: file.getId(), versione_catalogo: versione });
  putCatalogoCache_(cat);
  log_('INFO', 'catalogo.pubblica', '', 'versione ' + versione + ': ' + cat.conteggi.servizi + ' servizi, ' +
    cat.conteggi.attivita + ' attività, stati ' + v.stati.join('/'));
  return cat;
}

/** Report della verifica: una riga di sintesi, poi errori e avvisi (troncati a CATALOGO_REPORT_MAX). */
function writeReportCatalogo_(ts, errori, avvisi) {
  var rows = [{ TS: ts, ESITO: errori.length ? 'BLOCCATO' : 'PUBBLICABILE', FOGLIO: '', RIGA: '', ID: '', REGOLA: '',
    MESSAGGIO: errori.length + ' errori bloccanti, ' + avvisi.length + ' avvisi' }];
  var all = errori.map(function (x) { return ['errore', x]; }).concat(avvisi.map(function (x) { return ['avviso', x]; }));
  all.slice(0, CATALOGO_REPORT_MAX).forEach(function (y) {
    var x = y[1];
    rows.push({ TS: ts, ESITO: y[0], FOGLIO: x[0], RIGA: String(x[1]), ID: x[2] === null ? '' : String(x[2]), REGOLA: x[3], MESSAGGIO: x[4] });
  });
  if (all.length > CATALOGO_REPORT_MAX) {
    rows.push({ TS: ts, ESITO: 'troncato', FOGLIO: '', RIGA: '', ID: '', REGOLA: '',
      MESSAGGIO: 'altre ' + (all.length - CATALOGO_REPORT_MAX) + ' righe non mostrate' });
  }
  writeTable_('Report_catalogo', rows);
}

/** Aggiorna (o aggiunge) più parametri con una sola scrittura del foglio Parametri. */
function setParams_(map) {
  var rows = readTable_('Parametri');
  Object.keys(map).forEach(function (k) {
    var r = rows.filter(function (x) { return x.CHIAVE === k; })[0];
    if (r) r.VALORE = String(map[k]);
    else rows.push({ CHIAVE: k, VALORE: String(map[k]), DESCRIZIONE: '' });
  });
  writeTable_('Parametri', rows);
}

// ------------------------------------------------------------------ lettura (portale)
function putCatalogoCache_(cat) {
  var s = JSON.stringify(cat), put = {}, n = 0, key = CATALOGO_CACHE_KEY + cat.versione;
  for (var i = 0; i < s.length; i += CATALOGO_CHUNK) put[key + '_' + n++] = s.slice(i, i + CATALOGO_CHUNK);
  try {
    var cache = CacheService.getScriptCache();
    cache.putAll(put, CATALOGO_CACHE_TTL);
    cache.put(key + '_n', String(n), CATALOGO_CACHE_TTL);   // per ultimo: la versione in cache è completa
  } catch (e) { /* cache piena o non disponibile: si rilegge da Drive */ }
}

/** Versione pubblicata (oggetto) oppure null se non è mai stata pubblicata. */
function catalogo_() {
  var versione = param_('versione_catalogo');
  if (!versione) return null;
  var cache = CacheService.getScriptCache(), key = CATALOGO_CACHE_KEY + versione;
  var n = Number(cache.get(key + '_n') || 0);
  if (n > 0) {
    var keys = [];
    for (var i = 0; i < n; i++) keys.push(key + '_' + i);
    var got = cache.getAll(keys);
    if (keys.every(function (k) { return got[k] !== undefined && got[k] !== null; })) {
      try { return JSON.parse(keys.map(function (k) { return got[k]; }).join('')); } catch (e) { /* rilegge */ }
    }
  }
  var cat = null;
  try {
    cat = JSON.parse(DriveApp.getFileById(param_('catalogo_file_id')).getBlob().getDataAsString('UTF-8'));
  } catch (e) {
    log_('ERROR', 'catalogo.leggi', '', 'versione ' + versione + ': file non leggibile (' + String(e && e.message || e) + ')');
  }
  if (!cat || cat.versione !== versione) fail_('CATALOGO_NON_DISPONIBILE');
  putCatalogoCache_(cat);
  return cat;
}

// ------------------------------------------------------------------ azioni
/** Passi Ambito e Servizi: ambiti e servizi del pillar scelto. */
function actCatalogoServizi_(p) {
  var pillar = String(p.pillar || '').slice(0, 200);
  var cat = catalogo_();
  if (!cat) fail_('CATALOGO_NON_DISPONIBILE');
  var out = serviziPillar_(cat, pillar);
  if (!out) fail_('PILLAR_NON_DISPONIBILE');
  return out;
}

/** Passo 1: pillar attivi con almeno un servizio pubblicato. versione '' = catalogo mai pubblicato. */
function actCatalogoPillar_() {
  var cat = catalogo_();
  if (!cat) return { versione: '', pillar: [] };
  return { versione: cat.versione, pillar: pillarPubblici_(cat) };
}
