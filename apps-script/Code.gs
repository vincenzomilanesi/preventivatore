/**
 * Router delle azioni. Unico punto di ingresso: doPost, chiamato SOLO dalla Pages Function Cloudflare
 * (functions/api/gas.js), che aggiunge il PROXY_SECRET. Risposte sempre {ok:true,data} | {ok:false,error:'CODICE'}.
 *
 * Per aggiungere un'azione: una riga in routes_() + la funzione handler. auth:true = serve sessione valida,
 * admin:true = serve PROFILO admin. Con l'accesso esclusivo (Accesso.gs, parametro utente_unico) le azioni autenticate
 * passano solo a chi è dentro (POSTO_OCCUPATO agli altri), tranne quelle con libero:true (coda, battito, uscita).
 */
// Funzione e non variabile globale: gli handler stanno in altri file .gs e l'ordine di caricamento
// dei file non è garantito; così la tabella si costruisce quando tutti i file sono già valutati.
function routes_() {
  return {
    'ping':            { fn: actPing_ },
    'auth.requestOtp': { fn: actRequestOtp_ },
    'auth.verifyOtp':  { fn: actVerifyOtp_ },
    'auth.me':         { fn: actMe_, auth: true, libero: true },
    'auth.logout':     { fn: actLogout_, auth: true, libero: true },
    'accesso.pubblico': { fn: actAccessoPubblico_ },
    'accesso.battito': { fn: actAccessoBattito_, auth: true, libero: true },
    'accesso.entra':   { fn: actAccessoEntra_, auth: true, libero: true },
    'accesso.esciCoda': { fn: actAccessoEsciCoda_, auth: true, libero: true },
    'accesso.lascia':  { fn: actAccessoLascia_, auth: true, libero: true },
    'accesso.forza':   { fn: actAccessoForza_, auth: true, libero: true, admin: true },
    'app.bootstrap':   { fn: actBootstrap_, auth: true },
    'clienti.search':  { fn: actClientiSearch_, auth: true },
    'clienti.get':     { fn: actClientiGet_, auth: true },
    'clienti.liste':   { fn: actClientiListe_, auth: true },
    'clienti.crea':    { fn: actClientiCrea_, auth: true },
    'clienti.completa': { fn: actClientiCompleta_, auth: true },
    'hubspot.stato':   { fn: actHubspotStato_, auth: true, admin: true },
    'hubspot.export':  { fn: actHubspotExport_, auth: true, admin: true },
    'hubspot.scarica': { fn: actHubspotScarica_, auth: true, admin: true },
    'catalogo.pillar': { fn: actCatalogoPillar_, auth: true },
    'catalogo.servizi': { fn: actCatalogoServizi_, auth: true },
    'studio.dati':     { fn: actStudioDati_, auth: true },
    'preventivi.lista':      { fn: actPreventiviLista_, auth: true },
    'preventivo.crea':       { fn: actPreventivoCrea_, auth: true },
    'preventivo.apri':       { fn: actPreventivoApri_, auth: true },
    'preventivo.blocco':     { fn: actPreventivoBlocco_, auth: true },
    'preventivo.rilascia':   { fn: actPreventivoRilascia_, auth: true },
    'preventivo.sblocca':    { fn: actPreventivoSblocca_, auth: true, admin: true },
    'preventivo.salva':      { fn: actPreventivoSalva_, auth: true },
    'preventivo.anteprima':  { fn: actPreventivoAnteprima_, auth: true },
    'preventivo.emetti':     { fn: actPreventivoEmetti_, auth: true },
    'preventivo.stato':      { fn: actPreventivoStato_, auth: true },
    'preventivo.elimina':    { fn: actPreventivoElimina_, auth: true },
    'preventivo.ripristina': { fn: actPreventivoRipristina_, auth: true, admin: true },
    'preventivo.duplica':    { fn: actPreventivoDuplica_, auth: true },
    'preventivo.storico':    { fn: actPreventivoStorico_, auth: true },
    'preventivo.documenti':  { fn: actPreventivoDocumenti_, auth: true },
    'preventivo.pdf':        { fn: actPreventivoPdf_, auth: true }
  };
}

function doPost(e) {
  var req, user = null;
  MEMO_ = {};   // una richiesta = una esecuzione: i memo non devono sopravvivere (nel simulatore sì)
  try {
    req = JSON.parse(e && e.postData ? e.postData.contents : '');
  } catch (err) {
    return json_({ ok: false, error: 'BAD_REQUEST' });
  }
  if (!req || typeof req !== 'object' || typeof req.action !== 'string') return json_({ ok: false, error: 'BAD_REQUEST' });
  var c = cfg_();
  if (!c.PROXY_SECRET || req.proxySecret !== c.PROXY_SECRET) return json_({ ok: false, error: 'FORBIDDEN' });
  var routes = routes_();
  var route = Object.prototype.hasOwnProperty.call(routes, req.action) ? routes[req.action] : null;
  if (!route) return json_({ ok: false, error: 'UNKNOWN_ACTION' });
  try {
    if (route.auth) {
      user = sessionUser_(req.token);
      if (!user) return json_({ ok: false, error: 'SESSION_EXPIRED' });
      if (!route.libero && utenteUnico_() && !accessoRichiesta_(user, req.token)) return json_({ ok: false, error: 'POSTO_OCCUPATO' });
      if (route.admin && user.profilo !== 'admin') return json_({ ok: false, error: 'FORBIDDEN' });
    }
    var data = route.fn(req.payload || {}, user, req);
    return json_({ ok: true, data: data === undefined ? null : data });
  } catch (err) {
    if (err && err.code) return json_(err.extra ? { ok: false, error: err.code, extra: err.extra } : { ok: false, error: err.code });
    log_('ERROR', req.action, user ? user.email : '', String(err && err.stack || err));
    return json_({ ok: false, error: 'SERVER_ERROR' });
  }
}

/** Health check senza segreto: non espone dati. Utile per verificare il deploy dal browser. */
function doGet() {
  return json_({ ok: true, data: { app: 'preventivatore', version: APP_VERSION } });
}

// ------------------------------------------------------------------ azioni
function actPing_() {
  return { version: APP_VERSION, ts: new Date().toISOString(), versioneCatalogo: param_('versione_catalogo') };
}

function actMe_(p, user) {
  return user;
}

/** Dopo il login, in una sola chiamata: utente, versioni, pillar del catalogo e dati dello Studio (meno attese). */
function actBootstrap_(p, user, req) {
  var out = { user: user, version: APP_VERSION, versioneCatalogo: param_('versione_catalogo') };
  try { out.accesso = utenteUnico_() ? conAccesso_(function (st, now) { return vistaAccesso_(st, now, user.email, req.token, true); })
    : { unico: false, posto: 'dentro' }; } catch (e) { out.accesso = null; }
  try { out.pillar = actCatalogoPillar_(); } catch (e) { out.pillar = null; }
  try { out.studio = actStudioDati_(p, user); } catch (e) { out.studio = null; }
  return out;
}

// ------------------------------------------------------------------ helper
function fail_(code) {
  var e = new Error(code);
  e.code = code;
  throw e;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_(name) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) fail_('CONFIG_ERROR');
  return sh;
}

// ------------------------------------------------------------------ letture frequenti in cache
// Parametri ed Entita si leggono a ogni richiesta: una sola lettura per esecuzione (memo) e CacheService per 10 minuti.
// La cache si svuota quando il foglio cambia (writeTable_, onEdit, menu "Svuota cache").
var MEMO_ = {};
var CACHE_TTL_FOGLI = 600;

function memoFoglio_(key, leggi) {
  if (Object.prototype.hasOwnProperty.call(MEMO_, key)) return MEMO_[key];
  var cache = CacheService.getScriptCache(), raw = null;
  try { raw = cache.get(key); } catch (e) { raw = null; }
  var v = raw ? JSON.parse(raw) : leggi();
  if (!raw) { try { cache.put(key, JSON.stringify(v), CACHE_TTL_FOGLI); } catch (e) { /* troppo grande: niente cache */ } }
  MEMO_[key] = v;
  return v;
}

function svuotaCacheFogli_() {
  MEMO_ = {};
  try { var c = CacheService.getScriptCache(); c.remove('params_v1'); c.remove('entita_v1'); } catch (e) { /* niente */ }
}

/** Parametri come mappa CHIAVE → VALORE. */
function params_() {
  return memoFoglio_('params_v1', function () {
    var m = {};
    rowsToObjects_(sheet_('Parametri').getDataRange().getValues()).forEach(function (r) { if (r.CHIAVE) m[r.CHIAVE] = String(r.VALORE); });
    return m;
  });
}

function param_(key) {
  var m = params_();
  return Object.prototype.hasOwnProperty.call(m, key) ? m[key] : '';
}

/** Righe del foglio Entita (carta intestata). */
function entitaRighe_() {
  return memoFoglio_('entita_v1', function () {
    // P.IVA/CF scritti come numero da Sheets perdono lo zero iniziale (01207830413 → 1207830413): si ripristina
    return readTable_('Entita').map(function (e) {
      ['PIVA', 'CF'].forEach(function (k) { if (/^\d{9,10}$/.test(e[k])) e[k] = ('00' + e[k]).slice(-11); });
      return e;
    });
  });
}

function log_(level, action, email, detail) {
  try {
    var lock = LockService.getScriptLock();
    lock.waitLock(5000);
    try {
      sheet_('Log').appendRow([new Date(), level, safeCell_(action), safeCell_(email), safeCell_(String(detail)
        .slice(0, 2000))]);
    } finally {
      lock.releaseLock();
    }
  } catch (e) { /* il log non deve mai rompere una richiesta */ }
}
