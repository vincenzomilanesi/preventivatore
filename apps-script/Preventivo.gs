/**
 * Passi "Dati Studio" e "Verifica ed esporta" (SPEC §1 passi 7–8, decisioni A, D, F, H).
 *
 * - studio.dati: entità (carta intestata, foglio Entita) e capofila (head del dipartimento dell'utente).
 * - preventivo.verifica {draft}: ricontrolla la bozza sul catalogo pubblicato, ricalcola i totali, restituisce
 *   errori/avvisi e, se tutto è a posto, l'anteprima HTML (con scritta BOZZA) di ogni documento.
 * - preventivo.conferma {draft, submissionId}: come verifica, poi sotto LockService assegna PRV-AAAA-NNNN
 *   (suffisso -SLB/-BPCF se le entità sono due), salva in Drive › Preventivi › AAAA il JSON, l'HTML e il PDF
 *   di ogni documento, scrive RegistroPreventivi e il Log. Idempotente sul submissionId (doppio clic, rete lenta).
 * - preventivo.documento {numero} / preventivo.pdf {numero}: riapre l'HTML o scarica il PDF archiviato
 *   (solo chi l'ha creato o un admin).
 * Il PDF "ufficiale" si ottiene dal browser (Salva come PDF dell'anteprima, con il font del sito); quello su Drive
 * è la copia d'archivio fatta dal convertitore di Apps Script (font Arial).
 */

function actStudioDati_(p, user) {
  var cat = catalogo_();
  var dip = {};
  ((cat && cat.dipartimenti) || []).forEach(function (d) { dip[d.COD] = d; });
  var d = dip[user.dip] || {};
  return {
    entita: readTable_('Entita').filter(function (e) { return e.ENTITA; }).map(function (e) {
      var o = {};
      REGISTRO_SCHEMA.Entita.forEach(function (k) { o[k] = e[k]; });
      o.mancanti = ENTITA_OBBLIGATORI.filter(function (k) { return !String(e[k] || '').trim(); });
      return o;
    }),
    capofila: { dip: user.dip, dipNome: d.NOME || '', head: d.HEAD || '' }
  };
}

/** Contesto per componiPreventivo_: cliente e referenti (lettura mirata), entità, utente, data, testi. */
function ctxPreventivo_(draft, user) {
  var idc = draft && draft.cliente && /^CLI-\d{6}$/.test(String(draft.cliente.id || '')) ? String(draft.cliente.id) : '';
  var ent = {};
  readTable_('Entita').forEach(function (e) { if (e.ENTITA) ent[e.ENTITA] = e; });
  return {
    cliente: idc ? rowsWhere_('Clienti', 'ID_CLIENTE', idc)[0] || null : null,
    referenti: idc ? rowsWhere_('Referenti', 'ID_CLIENTE', idc) : [],
    entita: ent, utente: user,
    oggi: Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd'),
    testi: { oggetto: paramODefault_('preventivo_oggetto'), intro: paramODefault_('preventivo_intro'),
      chiusura: paramODefault_('preventivo_chiusura'), notaImporti: paramODefault_('preventivo_nota_importi') }
  };
}

/** Parametro dal foglio; se la riga manca (setup non rilanciato) il testo predefinito di PARAMETRI_DEFAULT. */
function paramODefault_(key) {
  var rows = rowsToObjects_(sheet_('Parametri').getDataRange().getValues());
  for (var i = 0; i < rows.length; i++) if (rows[i].CHIAVE === key) return String(rows[i].VALORE);
  var d = PARAMETRI_DEFAULT.filter(function (r) { return r[0] === key; })[0];
  return d ? d[1] : '';
}

function componi_(p, user) {
  var cat = catalogo_();
  if (!cat) fail_('CATALOGO_NON_DISPONIBILE');
  var draft = p && typeof p.draft === 'object' && p.draft ? p.draft : {};
  return componiPreventivo_(cat, draft, ctxPreventivo_(draft, user));
}

function sintesi_(c) {
  return { errori: c.errori, avvisi: c.avvisi, totali: c.totali, versione: c.versione,
    note: { lunghezza: c.note.lunghezza },
    documenti: c.documenti.map(function (d) { return { entita: d.entita, nServizi: d.servizi.length, totali: d.totali }; }) };
}

function actPreventivoVerifica_(p, user) {
  var c = componi_(p, user);
  var out = sintesi_(c);
  if (!c.errori.length) {
    out.documenti.forEach(function (d, i) { d.html = htmlPreventivo_(c, { i: i, numero: '', collegati: [], bozza: true }); });
  }
  return out;
}

function actPreventivoConferma_(p, user) {
  var sid = String(p.submissionId || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(sid)) fail_('BAD_REQUEST');
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var gia = rowsWhere_('RegistroPreventivi', 'SUBMISSION_ID', sid);
    if (gia.length) return confermato_(gia, true);
    var c = componi_(p, user);
    if (c.errori.length) return sintesi_(c);
    var anno = c.oggi.slice(0, 4), key = 'PRV-' + anno;
    var n = counter_(key);
    var base = formatPreventivoNumber_(anno, n);
    var numeri = numeriDocumenti_(base, c.documenti);
    var folder = cartellaAnno_(anno);
    folder.createFile(base + '.json', JSON.stringify({ numeri: numeri, preventivo: c, submissionId: sid }), 'application/json');
    var righe = c.documenti.map(function (d, i) {
      var html = htmlPreventivo_(c, { i: i, numero: numeri[i], collegati: numeri.filter(function (x, j) { return j !== i; }), bozza: false });
      folder.createFile(numeri[i] + '.html', html, 'text/html');
      var link = '';
      try {
        var pdf = Utilities.newBlob(html, 'text/html', numeri[i] + '.html').getAs('application/pdf').setName(numeri[i] + '.pdf');
        link = folder.createFile(pdf).getUrl();
      } catch (e) {
        log_('WARN', 'preventivo.pdf', user.email, numeri[i] + ': PDF d\'archivio non creato (' + String(e && e.message || e) + ')');
      }
      return [numeri[i], c.oggi, user.email, c.pillar, c.cliente.id, c.cliente.denominazione, d.entita,
        d.servizi.map(function (s) { return s.id; }).join(';'),
        d.totali.min === d.totali.max ? d.totali.min.toFixed(2) : d.totali.min.toFixed(2) + '-' + d.totali.max.toFixed(2),
        c.versione, link, '', numeri.filter(function (x, j) { return j !== i; }).join(';'), sid, c.note.html].map(safeCell_);
    });
    var reg = sheet_('RegistroPreventivi');
    righe.forEach(function (r) { reg.appendRow(r); });
    setCounter_(key, n + 1);
    log_('INFO', 'preventivo.conferma', user.email, numeri.join(', ') + ' – ' + c.cliente.id + ' – totale ' +
      fmtRangeEuro_(c.totali.min, c.totali.max));
    return confermato_(rowsWhere_('RegistroPreventivi', 'SUBMISSION_ID', sid), false);
  } finally {
    lock.releaseLock();
  }
}

/** Risposta di una conferma (anche ripetuta): numeri + HTML di ogni documento riletto da Drive. */
function confermato_(rows, ripetuta) {
  return {
    confermato: true, ripetuta: ripetuta,
    documenti: rows.map(function (r) {
      return { numero: r.NUMERO, entita: r.ENTITA, totale: r.TOTALE, pdf: !!r.LINK_PDF, html: htmlArchiviato_(r.NUMERO) };
    })
  };
}

/** Cartella Drive Preventivi › AAAA (creata se manca). */
function cartellaAnno_(anno) {
  var id = cfg_().PREVENTIVI_FOLDER_ID;
  if (!id) fail_('CONFIG_ERROR');
  var root = DriveApp.getFolderById(id);
  var it = root.getFoldersByName(anno);
  return it.hasNext() ? it.next() : root.createFolder(anno);
}

function fileArchiviato_(numero, ext) {
  var it = cartellaAnno_(String(numero).slice(4, 8)).getFilesByName(numero + ext);
  return it.hasNext() ? it.next() : null;
}

function htmlArchiviato_(numero) {
  var f = fileArchiviato_(numero, '.html');
  return f ? f.getBlob().getDataAsString('UTF-8') : '';
}

/** Riga del registro del preventivo, se l'utente può vederla (autore o admin). */
function registroVisibile_(numero, user) {
  if (!/^PRV-\d{4}-\d{4}(-[A-Z0-9]{2,8})?$/.test(String(numero || ''))) fail_('NOT_FOUND');
  var r = rowsWhere_('RegistroPreventivi', 'NUMERO', String(numero))[0];
  if (!r) fail_('NOT_FOUND');
  if (r.UTENTE !== user.email && user.profilo !== 'admin') fail_('FORBIDDEN');
  return r;
}

function actPreventivoDocumento_(p, user) {
  var r = registroVisibile_(p.numero, user);
  return { numero: r.NUMERO, entita: r.ENTITA, html: htmlArchiviato_(r.NUMERO), pdf: !!r.LINK_PDF };
}

function actPreventivoPdf_(p, user) {
  var r = registroVisibile_(p.numero, user);
  var f = fileArchiviato_(r.NUMERO, '.pdf');
  if (!f) fail_('NOT_FOUND');
  return { nome: r.NUMERO + '.pdf', base64: Utilities.base64Encode(f.getBlob().getBytes()) };
}
