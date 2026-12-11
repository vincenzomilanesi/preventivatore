/**
 * Accesso esclusivo con lista d'attesa (docs/SPEC_v1_5.md §5, decisioni D21–D23).
 *
 * Un solo utente "dentro" alla volta: le azioni autenticate (tranne quelle marcate libero:true nel router) passano
 * solo con il token di chi è dentro. Gli altri, dopo l'OTP, finiscono in coda; quando il posto si libera il primo
 * della coda viene chiamato (avviso nella pagina + mail) e ha ACC_TURNO_MIN minuti per entrare, poi tocca al successivo.
 * Il posto si libera con Esci, chiudendo la scheda (nessun battito per ACC_BATTITO_MIN) o per inattività
 * (parametro accesso_inattivita_minuti, default 30); l'admin può forzare l'uscita.
 *
 * Stato in PropertiesService (ACCESSO_STATO), letto e scritto sotto LockService: {dentro, coda}.
 * Parametro utente_unico = No → nessun limite (comportamento fino alla 1.4). Riga assente = Sì.
 * Le funzioni *Pure_ non usano servizi Google (testabili); i tempi sono in millisecondi.
 */
var ACC_KEY = 'ACCESSO_STATO';
var ACC_BATTITO_MIN = 5;        // pagina chiusa / PC spento: senza battito per 5 minuti il posto si libera
var ACC_TURNO_MIN = 5;          // minuti per entrare quando si è chiamati dalla coda
var ACC_CODA_MAX_ORE = 4;       // un posto in coda vale al massimo quanto una sessione
var ACC_USCITA_PAGINA_MS = 60000; // chiusura/ricarica della pagina: il posto resta 1 minuto (la ricarica lo riprende)

function utenteUnico_() { return !/^no$/i.test(String(param_('utente_unico') || '').trim()); }

function accessoCfg_() {
  var n = Number(param_('accesso_inattivita_minuti'));
  return { inattivitaMs: (isFinite(n) && n >= 5 && n <= 240 ? n : 30) * 60000, battitoMs: ACC_BATTITO_MIN * 60000,
    turnoMs: ACC_TURNO_MIN * 60000, codaMs: ACC_CODA_MAX_ORE * 3600000 };
}

// ------------------------------------------------------------------ regole pure
function accessoVuoto_() { return { dentro: null, coda: [] }; }

/**
 * Applica le scadenze: libera il posto (inattività, nessun battito), toglie dalla coda chi non è entrato nel suo turno
 * o aspetta da troppo, chiama il primo della coda se il posto è libero. Ritorna {st, eventi[{tipo, email}]}.
 */
function normalizzaAccessoPure_(st, now, cfg) {
  st = st && typeof st === 'object' ? st : accessoVuoto_();
  st.coda = Array.isArray(st.coda) ? st.coda : [];
  var eventi = [];
  var d = st.dentro;
  if (d && (now - d.attivita > cfg.inattivitaMs || now - d.battito > cfg.battitoMs)) {
    eventi.push({ tipo: now - d.attivita > cfg.inattivitaMs ? 'uscito per inattività' : 'uscito (pagina chiusa)', email: d.email });
    st.dentro = null;
  }
  st.coda = st.coda.filter(function (c) {
    if (c.chiamatoIl && now - c.chiamatoIl > cfg.turnoMs) { eventi.push({ tipo: 'turno scaduto', email: c.email }); return false; }
    if (!c.chiamatoIl && now - c.da > cfg.codaMs) { eventi.push({ tipo: 'coda scaduta', email: c.email }); return false; }
    return true;
  });
  if (!st.dentro && st.coda.length && !st.coda[0].chiamatoIl) {
    st.coda[0].chiamatoIl = now;
    eventi.push({ tipo: 'chiamato', email: st.coda[0].email });
  }
  return { st: st, eventi: eventi };
}

/** Entra se il posto è libero (e nessuno lo precede in coda) o se è già suo; altrimenti si mette in coda. */
function entraAccessoPure_(st, email, token, now) {
  var d = st.dentro;
  if (d && d.email === email) {
    d.token = token; d.attivita = now; d.battito = now;
    return 'dentro';
  }
  if (!d && (!st.coda.length || st.coda[0].email === email)) {
    st.coda = st.coda.filter(function (c) { return c.email !== email; });
    st.dentro = { email: email, token: token, da: now, attivita: now, battito: now };
    return 'dentro';
  }
  if (!st.coda.some(function (c) { return c.email === email; })) st.coda.push({ email: email, da: now, battito: now, chiamatoIl: 0 });
  return 'coda';
}

/** Esce (posto e coda). Ritorna true se era dentro. */
function esciAccessoPure_(st, email) {
  var era = !!(st.dentro && st.dentro.email === email);
  if (era) st.dentro = null;
  st.coda = st.coda.filter(function (c) { return c.email !== email; });
  return era;
}

/** Posto dell'utente con questo token: dentro | chiamato | coda | fuori. */
function postoPure_(st, email, token) {
  if (st.dentro && st.dentro.email === email && st.dentro.token === token) return 'dentro';
  for (var i = 0; i < st.coda.length; i++) if (st.coda[i].email === email) return st.coda[i].chiamatoIl ? 'chiamato' : 'coda';
  return 'fuori';
}

// ------------------------------------------------------------------ stato condiviso (sotto lock)
function leggiAccesso_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(ACC_KEY) || '') || accessoVuoto_(); } catch (e) { return accessoVuoto_(); }
}

/**
 * Esegue fn(st, now) sotto lock con lo stato normalizzato, salva, poi manda le mail delle chiamate e scrive il Log.
 * Se fn restituisce una funzione, questa si calcola sullo stato finale (dopo un'uscita il primo della coda è già chiamato).
 */
function conAccesso_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var out, eventi;
  try {
    var now = Date.now(), n = normalizzaAccessoPure_(leggiAccesso_(), now, accessoCfg_());
    out = fn(n.st, now);
    var n2 = normalizzaAccessoPure_(n.st, now, accessoCfg_());   // dopo un'uscita può toccare al primo della coda
    eventi = n.eventi.concat(n2.eventi);
    if (typeof out === 'function') out = out(n2.st, now);
    PropertiesService.getScriptProperties().setProperty(ACC_KEY, JSON.stringify(n2.st));
  } finally {
    lock.releaseLock();
  }
  eventi.forEach(function (ev) {
    log_('INFO', 'accesso', ev.email, ev.tipo);
    if (ev.tipo === 'chiamato') avvisaTurno_(ev.email);
  });
  return out;
}

function avvisaTurno_(email) {
  try {
    var url = param_('url_portale') || 'https://preventivi-bacciardi.pages.dev';
    MailApp.sendEmail({ to: email, subject: 'Preventivatore: è il tuo turno',
      body: 'Il Preventivatore Bacciardi Partners è libero ed è il tuo turno.\n\nEntra entro ' + ACC_TURNO_MIN +
        ' minuti da ' + url + ' (se la pagina d\'attesa è aperta basta premere "Entra ora"), poi il posto passa al successivo in coda.' });
  } catch (e) { log_('WARN', 'accesso', email, 'mail del turno non inviata: ' + String(e && e.message || e)); }
}

/** Nome e cognome dal foglio Utenti (cache). */
function nomeUtente_(email) {
  var u = findActiveUser_(users_(), email);
  return u ? { nome: u.nome, cognome: u.cognome } : { nome: '', cognome: '' };
}

/** Vista dello stato per il portale. dettagli=false → solo occupato/in coda (pagina di login senza e-mail). */
function vistaAccesso_(st, now, email, token, dettagli) {
  var cfg = accessoCfg_();
  var out = { unico: true, occupato: !!st.dentro, inCoda: st.coda.length };
  if (email) out.posto = postoPure_(st, email, token);
  if (!dettagli) return out;
  var chi = function (x) { var n = nomeUtente_(x.email); return { email: x.email, nome: n.nome, cognome: n.cognome, da: new Date(x.da).toISOString() }; };
  out.dentro = st.dentro ? chi(st.dentro) : null;
  out.coda = st.coda.map(function (c) { var o = chi(c); o.chiamato = !!c.chiamatoIl; return o; });
  if (email) {
    var pos = st.coda.map(function (c) { return c.email; }).indexOf(email);
    out.posizione = pos >= 0 ? pos + 1 : 0;
    if (out.posto === 'dentro') out.scadeTra = Math.max(0, cfg.inattivitaMs - (now - st.dentro.attivita));
    if (out.posto === 'chiamato') out.turnoTra = Math.max(0, cfg.turnoMs - (now - st.coda[pos].chiamatoIl));
  }
  return out;
}

// ------------------------------------------------------------------ usate dal router e dal login
/** Controllo del posto per un'azione autenticata: true se può proseguire (conta come attività). */
function accessoRichiesta_(user, token) {
  return conAccesso_(function (st, now) {
    var posto = postoPure_(st, user.email, token);
    if (posto !== 'dentro' && !st.dentro && (!st.coda.length || st.coda[0].email === user.email)) {
      posto = entraAccessoPure_(st, user.email, token, now);   // posto libero e nessuno prima: si rientra da soli
    }
    if (posto !== 'dentro') return false;
    st.dentro.attivita = now; st.dentro.battito = now;
    return true;
  });
}

/** Dopo l'OTP: entra o si mette in coda. Ritorna la vista. */
function accessoDopoLogin_(user, token) {
  if (!utenteUnico_()) return { unico: false, posto: 'dentro' };
  return conAccesso_(function (st, now) {
    entraAccessoPure_(st, user.email, token, now);
    return function (s2, t2) { return vistaAccesso_(s2, t2, user.email, token, true); };
  });
}

function accessoLogout_(user) {
  if (!utenteUnico_()) return;
  conAccesso_(function (st) { if (esciAccessoPure_(st, user.email)) log_('INFO', 'accesso', user.email, 'uscito (Esci)'); });
}

// ------------------------------------------------------------------ azioni
/** Pagina di login (senza sessione): occupato e quanti in coda; con un'e-mail dello Studio anche chi è dentro e la coda. */
function actAccessoPubblico_(p) {
  if (!utenteUnico_()) return { unico: false, occupato: false, inCoda: 0 };
  var email = normalizeEmail_(p.email || '');
  var dettagli = isValidEmail_(email) && isEmailDomainAllowed_(email, cfg_().ALLOWED_DOMAINS);
  return conAccesso_(function (st, now) { return vistaAccesso_(st, now, '', '', dettagli); });
}

/**
 * Battito della pagina aperta (ogni minuto da dentro, ogni 30 s dalla coda). attivo=true se l'utente ha usato la
 * pagina dall'ultimo battito: conta come attività (così chi compila a lungo senza salvare non perde il posto).
 */
function actAccessoBattito_(p, user, req) {
  if (!utenteUnico_()) return { unico: false, posto: 'dentro' };
  return conAccesso_(function (st, now) {
    var posto = postoPure_(st, user.email, req.token);
    if (posto === 'dentro') { st.dentro.battito = now; if (p.attivo) st.dentro.attivita = now; }
    st.coda.forEach(function (c) { if (c.email === user.email) c.battito = now; });
    return vistaAccesso_(st, now, user.email, req.token, true);
  });
}

/** "Entra ora" (turno) o "Mettiti in coda". */
function actAccessoEntra_(p, user, req) {
  if (!utenteUnico_()) return { unico: false, posto: 'dentro' };
  return conAccesso_(function (st, now) {
    entraAccessoPure_(st, user.email, req.token, now);
    return function (s2, t2) { return vistaAccesso_(s2, t2, user.email, req.token, true); };
  });
}

function actAccessoEsciCoda_(p, user, req) {
  if (!utenteUnico_()) return { unico: false, posto: 'dentro' };
  return conAccesso_(function (st, now) {
    st.coda = st.coda.filter(function (c) { return c.email !== user.email; });
    return function (s2, t2) { return vistaAccesso_(s2, t2, user.email, req.token, true); };
  });
}

/** Chiusura o ricarica della pagina di chi è dentro: il posto resta ancora 1 minuto (la ricarica lo riprende). */
function actAccessoLascia_(p, user, req) {
  if (!utenteUnico_()) return { ok: true };
  return conAccesso_(function (st, now) {
    var c = accessoCfg_();
    if (postoPure_(st, user.email, req.token) === 'dentro') st.dentro.battito = Math.min(st.dentro.battito, now - c.battitoMs + ACC_USCITA_PAGINA_MS);
    return { ok: true };
  });
}

/** Admin: libera il posto di chi è dentro (es. scheda dimenticata aperta). */
function actAccessoForza_(p, user, req) {
  return conAccesso_(function (st, now) {
    if (st.dentro && st.dentro.email !== user.email) {
      log_('INFO', 'accesso', st.dentro.email, 'uscita forzata da ' + user.email);
      st.dentro = null;
    }
    return function (s2, t2) { return vistaAccesso_(s2, t2, user.email, req.token, true); };
  });
}

/** Trigger a tempo (ogni minuto, creato da "Inizializza / verifica struttura"): scadenze e chiamate anche a pagine chiuse. */
function controllaAccessi() {
  if (!utenteUnico_()) return;
  conAccesso_(function () { return null; });
}

/** Menu admin: libera il posto (senza portale). */
function menuLiberaAccesso() {
  var ui = SpreadsheetApp.getUi();
  var st = leggiAccesso_();
  if (!st.dentro) return ui.alert('Nessun utente dentro.' + (st.coda && st.coda.length ? ' In coda: ' + st.coda.length + '.' : ''));
  if (ui.alert('Libera accesso', 'Dentro: ' + st.dentro.email + ' dal ' + new Date(st.dentro.da).toLocaleString('it-IT') +
    '.\nFarlo uscire? Le modifiche non salvate nel suo browser andranno perse.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  conAccesso_(function (s) { if (s.dentro) { log_('INFO', 'accesso', s.dentro.email, 'uscita forzata dal menu'); s.dentro = null; } });
  ui.alert('Posto liberato.');
}
