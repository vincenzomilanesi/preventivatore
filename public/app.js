/* Preventivatore Bacciardi Partners – portale (fase 1, "in bianco").
 * JS vanilla, zero build. Macchina a viste: login → otp → home (stepper con i 7 passi del preventivo).
 * Tutte le chiamate passano da api() → POST /api/gas → Apps Script. I totali mostrati sono solo un'anteprima:
 * alla conferma il server ricontrolla e ricalcola tutto.
 */
(function () {
  'use strict';

  var WEB_VERSION = '1.7.0';
  var TOKEN_KEY = 'prv_token';        // sessionStorage: la sessione muore con la scheda
  // sessionStorage: copia di lavoro del preventivo aperto, solo in questa scheda (D26: rientrando si parte da un preventivo
  // nuovo). Sul server il preventivo si scrive solo con "Salva" (D24).
  var DRAFT_KEY = 'prv_draft_v3';

  // Passi del flusso concordato (SPEC v0.3 §1). Il login è il passo 0, fuori dallo stepper.
  var STEPS = [
    { id: 'pillar', label: 'Pillar' },
    { id: 'cliente', label: 'Cliente' },
    { id: 'ambito', label: 'Ambito' },
    { id: 'servizi', label: 'Servizi' },
    { id: 'preventivo', label: 'Preventivo' }
  ];

  var ERR = {
    BAD_REQUEST: 'Richiesta non valida.',
    FORBIDDEN: 'Operazione non consentita.',
    UNKNOWN_ACTION: 'Funzione non disponibile.',
    SESSION_EXPIRED: 'Sessione scaduta: accedi di nuovo.',
    EMAIL_INVALID: 'Indirizzo e-mail non valido.',
    DOMAIN_NOT_ALLOWED: 'Usa l\'indirizzo e-mail dello Studio.',
    RATE_LIMITED: 'Troppe richieste di codice. Riprova tra 15 minuti.',
    OTP_INVALID: 'Codice non corretto: riprova o richiedi un nuovo codice.',
    OTP_EXPIRED: 'Codice scaduto: richiedine uno nuovo.',
    OTP_LOCKED: 'Troppi tentativi: richiedi un nuovo codice.',
    CONFIG_ERROR: 'Configurazione del server incompleta. Contatta l\'amministratore.',
    UPSTREAM_UNREACHABLE: 'Server non raggiungibile. Riprova tra poco.',
    UPSTREAM_ERROR: 'Risposta del server non valida.',
    SERVER_ERROR: 'Errore interno. Riprova; se persiste contatta l\'amministratore.',
    NETWORK: 'Connessione assente o interrotta.',
    QUERY_INVALID: 'Scrivi almeno 2 lettere o cifre (massimo 80 caratteri).',
    NOT_FOUND: 'Cliente non trovato: potrebbe essere stato modificato. Cercalo di nuovo.',
    CATALOGO_NON_PUBBLICABILE: 'Catalogo non pubblicabile.',
    IN_MODIFICA: 'Il preventivo è in modifica da un altro utente.',
    BLOCCO_SCADUTO: 'La sessione di modifica è scaduta: ricarica il preventivo.',
    VERSIONE_SUPERATA: 'Il preventivo è stato modificato altrove: ricaricalo.',
    NON_MODIFICABILE: 'Il preventivo non è modificabile nel suo stato attuale.',
    NESSUNA_MODIFICA: 'Non ci sono modifiche da emettere.',
    STATO_NON_AMMESSO: 'Cambio di stato non ammesso.',
    MODIFICHE_NON_EMESSE: 'Ci sono modifiche non emesse: emetti la nuova revisione prima di cambiare lo stato.',
    PREVENTIVO_TROPPO_GRANDE: 'Il preventivo è troppo grande per essere salvato: riduci note o descrizioni.',
    POSTO_OCCUPATO: 'Il portale è in uso da un collega: sei in lista d\'attesa.',
    PILLAR_NON_DISPONIBILE: 'Il pillar scelto non è più disponibile: scegline un altro.',
    CATALOGO_NON_DISPONIBILE: 'Catalogo dei servizi non disponibile. Contatta l\'amministratore.'
  };

  var SEARCH_DELAY_MS = 350;

  // Colore dei 4 pillar ufficiali (presentazioni dei pillar): stessa tabella di PILLAR_TEMI in apps-script/Config.gs
  // (dev/test_temi.mjs controlla che coincidano). Colori e varianti del logo: style.css [data-tema] e assets/brand.
  var PILLAR_TEMI = { 'legal-tax': 'Legal & Tax', 'strategic-advisory': 'Strategic Advisory',
    'private-wealth': 'Private Wealth', 'tech-law': 'Tech & Law' };
  /** Id del tema del pillar o '' (tema neutro) se il pillar non è uno dei 4 ufficiali. */
  function temaPillar(nome) {
    var n = String(nome || '').trim().replace(/\s+/g, ' ').toLowerCase();
    for (var k in PILLAR_TEMI) if (PILLAR_TEMI[k].toLowerCase() === n) return k;
    return '';
  }
  /** Freccia a due toni del pillar (immagine decorativa) o null nel tema neutro. */
  function frecciaPillar(nome, cls) {
    var t = temaPillar(nome);
    return t ? el('img', { class: cls, src: 'assets/brand/freccia-' + t + '.svg', alt: '', 'aria-hidden': 'true' }) : null;
  }
  /** Tema della pagina: colori (attributo data-tema su <html>) e logo della testata con la freccia del pillar accesa. */
  function applicaTema(nome) {
    var t = temaPillar(nome), root = document.documentElement;
    if (t) root.setAttribute('data-tema', t); else root.removeAttribute('data-tema');
    var logo = document.querySelector('.brand-logo');
    if (logo) logo.setAttribute('src', 'assets/brand/logo-testata' + (t ? '-' + t : '') + '.svg');
  }

  var state = { view: 'login', email: '', user: null, server: null, step: 0,
    cliente: { q: '', seq: 0, timer: null, dettaglio: null }, pillar: { data: null },
    catalogo: { pillar: null, data: null }, documenti: null, studio: null, clienti: {} };
  var app = document.getElementById('app');

  // ------------------------------------------------------------------ util
  function errText(code) { return ERR[code] || ('Errore: ' + code); }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'on') Object.keys(attrs.on).forEach(function (ev) { n.addEventListener(ev, attrs.on[ev]); });
      else if (attrs[k] !== false && attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }

  function token() { try { return sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
  function setToken(t) { try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch (e) {} }
  function loadDraft() { try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY)) || {}; } catch (e) { return {}; } }
  /** Copia di lavoro nella scheda: NON va sul server (solo "Salva"); aggiorna l'indicatore delle modifiche da salvare. */
  function saveDraft(d) {
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch (e) {}
    aggiornaStatoSalva();
  }
  function clearDraft() { try { sessionStorage.removeItem(DRAFT_KEY); localStorage.removeItem('prv_draft_v2'); } catch (e) {} }

  // ------------------------------------------------------------------ salvataggio sul server (SPEC v1.5 §6)
  // Il preventivo va sul server SOLO con "Salva" (alla prima volta nasce la bozza PRE-…); niente salvataggio automatico.
  // Uscire con modifiche non salvate chiede conferma (popup). Il blocco di modifica si rinnova ogni 2 minuti finché la
  // pagina è aperta. Conflitti → sola lettura con avviso.
  var CAMPI_CONTENUTO = ['pillar', 'ambiti', 'cliente', 'referente', 'oggetto', 'oggettoInterno', 'servizi', 'scontoTotale', 'note', 'pagamento'];
  var sync = { timer: null, inVolo: false, ancora: false, ultimo: '', stato: '', errore: '' };

  function contenutoDi(d) {
    var c = {};
    CAMPI_CONTENUTO.forEach(function (k) { if (d[k] !== undefined) c[k] = d[k]; });
    return c;
  }

  function modificabileDraft(d) { return !d.meta || d.meta.modificabile !== false; }

  /** Ci sono modifiche nella scheda non ancora sul server? */
  function daSalvare(d) {
    d = d || loadDraft();
    return !!d.pillar && modificabileDraft(d) && (!d.id || JSON.stringify(contenutoDi(d)) !== sync.ultimo);
  }

  /** Indicatore e bottone Salva in testata. */
  function aggiornaStatoSalva() {
    var d = loadDraft(), b = document.getElementById('btnSalva');
    var dirty = daSalvare(d);
    if (b) b.disabled = !dirty || sync.inVolo;
    if (sync.errore) return;
    if (sync.inVolo) statoSync('Salvataggio…');
    else if (dirty) statoSync(d.id ? 'Modifiche non salvate' : 'Non ancora salvato', true);
    else statoSync(d.id ? 'Salvato' : '');
  }

  /**
   * Prima di lasciare il preventivo (nuovo, apertura di un altro, Esci): se ci sono modifiche non salvate, popup con
   * Salva ed esci / Esci senza salvare / Annulla. Promise<boolean>: true = si può uscire.
   */
  function confermaUscita(cosa) {
    var d = loadDraft();
    if (!daSalvare(d)) return Promise.resolve(true);
    return new Promise(function (res) {
      var chiudi = function (v) { ov.remove(); document.removeEventListener('keydown', esc); res(v); };
      var esc = function (e) { if (e.key === 'Escape') chiudi(false); };
      var bSalva = el('button', { type: 'button', class: 'primary', id: 'uscitaSalva', text: 'Salva ed esci', on: { click: function () {
        bSalva.disabled = true;
        salvaOra().then(function (ok) { chiudi(!!ok); });
      } } });
      var ov = el('div', { class: 'modale-sfondo', id: 'popupUscita' }, [el('div', { class: 'modale', role: 'alertdialog', 'aria-modal': 'true',
        'aria-labelledby': 'uscitaTit', 'aria-describedby': 'uscitaTesto' }, [
        el('h2', { id: 'uscitaTit', text: 'Modifiche non salvate' }),
        el('p', { id: 'uscitaTesto', text: (d.id ? 'Le ultime modifiche a questo preventivo non sono salvate' :
          'Questo preventivo non è mai stato salvato') + ': se ' + (cosa || 'esci') + ' senza salvare le perdi tutte.' }),
        el('div', { class: 'modale-az' }, [bSalva,
          el('button', { type: 'button', id: 'uscitaPerdi', class: 'link-danger', text: 'Esci senza salvare', on: { click: function () { chiudi(true); } } }),
          el('button', { type: 'button', id: 'uscitaAnnulla', text: 'Annulla', on: { click: function () { chiudi(false); } } })])])]);
      document.body.appendChild(ov);
      document.addEventListener('keydown', esc);
      bSalva.focus();
    });
  }
  // chiusura o ricarica della scheda con modifiche non salvate: avviso del browser (il testo lo decide il browser)
  window.addEventListener('beforeunload', function (e) {
    if (state.user && daSalvare()) { e.preventDefault(); e.returnValue = ''; }
  });

  /** Salva subito (prima di anteprima/emissione). Ritorna una promise che si risolve a sync finita. */
  function salvaOra() {
    clearTimeout(sync.timer);
    return new Promise(function (res) {
      (function attendi() {
        if (sync.inVolo) { setTimeout(attendi, 150); return; }
        eseguiSync().then(res);
      })();
    });
  }

  function eseguiSync() {
    var d = loadDraft();
    if (!d.pillar || !modificabileDraft(d)) return Promise.resolve(true);
    var c = contenutoDi(d), js = JSON.stringify(c);
    if (d.id && js === sync.ultimo) { aggiornaStatoSalva(); return Promise.resolve(true); }
    if (sync.inVolo) { sync.ancora = true; return Promise.resolve(true); }
    sync.inVolo = true;
    aggiornaStatoSalva();
    var p = d.id ? api('preventivo.salva', { id: d.id, versione: d.versione, contenuto: c }) : api('preventivo.crea', { contenuto: c });
    return p.then(function (r) {
      sync.inVolo = false;
      aggiornaStatoSalva();
      var d2 = loadDraft();
      if (!r.ok) {
        if (r.error === 'BLOCCO_SCADUTO' && d.id) {        // blocco scaduto (pausa lunga): si riprende e si riprova
          return api('preventivo.blocco', { id: d.id }).then(function (b) {
            if (b.ok) return eseguiSync();
            return conflitto(b.error);
          });
        }
        return conflitto(r.error);
      }
      if (!d.id) {
        d2.id = r.data.id; d2.meta = metaDa(r.data);
        var wn = document.getElementById('wizNumero');
        if (wn) wn.textContent = 'Bozza ' + r.data.id;
      }
      d2.versione = r.data.versione;
      if (r.data.daRiemettere && d2.meta) d2.meta.daRiemettere = true;
      sync.ultimo = js;
      sync.errore = '';
      saveDraft(d2);
      state.verifica = { errori: r.data.errori || [], avvisi: r.data.avvisi || [] };
      if (state.onSalvato) state.onSalvato();
      if (sync.ancora) { sync.ancora = false; return eseguiSync(); }
      return true;
    });
  }

  /** Errore di salvataggio: blocco perso, versione superata, preventivo non più modificabile. */
  function conflitto(code) {
    var d = loadDraft();
    var testi = {
      IN_MODIFICA: 'Il preventivo è stato aperto in modifica da un altro utente: le ultime modifiche non sono salvate.',
      VERSIONE_SUPERATA: 'Il preventivo è stato modificato altrove: ricaricalo per vedere la versione aggiornata.',
      NON_MODIFICABILE: 'Il preventivo non è più modificabile (stato cambiato o eliminato).'
    };
    sync.errore = testi[code] || errText(code);
    if (code === 'IN_MODIFICA' || code === 'VERSIONE_SUPERATA' || code === 'NON_MODIFICABILE' || code === 'NOT_FOUND' || code === 'FORBIDDEN') {
      d.meta = d.meta || {};
      d.meta.modificabile = false;
      saveDraft(d);
    }
    statoSync('Non salvato', true);
    render();
    return false;
  }

  function statoSync(t, errore) {
    sync.stato = t;
    var n = document.getElementById('syncStato');
    if (n) { n.textContent = t; n.className = 'sync' + (errore ? ' err' : ''); }
  }

  // rinnovo del blocco finché la pagina è aperta
  setInterval(function () {
    var d = loadDraft();
    if (state.user && d.id && modificabileDraft(d)) {
      api('preventivo.blocco', { id: d.id }).then(function (r) { if (!r.ok && r.error !== 'NETWORK') conflitto(r.error); });
    }
  }, 120000);
  // uscita dalla pagina: il blocco si rilascia (keepalive) così un collega può aprire il preventivo subito
  window.addEventListener('pagehide', function () {
    var d = loadDraft();
    if (d.id && modificabileDraft(d) && token()) {
      try {
        fetch('/api/gas', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'preventivo.rilascia', payload: { id: d.id }, token: token() }) });
      } catch (e) { /* niente */ }
    }
    // chi è dentro: il posto resta 1 minuto (ricarica), poi passa al primo in coda
    if (state.user && token()) {
      try {
        fetch('/api/gas', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'accesso.lascia', payload: {}, token: token() }) });
      } catch (e) { /* niente */ }
    }
  });

  /** Svuota la copia di lavoro (nessuna chiamata al server). */
  function azzeraLavoro() {
    clearDraft();
    sync.ultimo = ''; sync.errore = ''; sync.stato = ''; state.verifica = null; state.documenti = null;
    state.cliente.dettaglio = null; state.cliente.q = ''; state.cliente.form = null; state.catalogo.data = null;
  }

  /** Chiude il preventivo corrente (rilascia il blocco) e ne inizia uno nuovo vuoto; modifiche non salvate → popup. */
  function nuovoPreventivo() {
    return confermaUscita('inizi un preventivo nuovo').then(function (ok) {
      if (!ok) return;
      var d = loadDraft();
      if (d.id && modificabileDraft(d)) api('preventivo.rilascia', { id: d.id }, { velo: false });
      azzeraLavoro();
      go('home');
    });
  }

  // ------------------------------------------------------------------ velo d'attesa (SPEC v1.5 §4, D17–D19)
  // Le azioni dell'utente coprono la pagina se la risposta tarda più di 1 s (logo + barra): niente click ripetuti.
  // Dopo 60 s: "Il server non risponde" con Attendi ancora / Chiudi (la richiesta resta in corso: rifarla potrebbe
  // emettere due volte). Senza velo: ricerca cliente mentre si scrive e chiamate in background.
  var SENZA_VELO = { 'clienti.search': 1, 'preventivo.blocco': 1, 'preventivo.rilascia': 1, 'accesso.battito': 1,
    'accesso.pubblico': 1, 'accesso.lascia': 1 };
  var VELO_RITARDO_MS = 1000, VELO_TIMEOUT_MS = 60000;
  var velo = { n: 0, t1: null, t2: null, chiuso: false, nodo: null };

  function veloNodo() {
    if (velo.nodo) return velo.nodo;
    var msg = el('div', { class: 'velo-lento', id: 'veloLento', hidden: 'hidden' }, [
      el('p', { text: 'Il server non risponde. La richiesta è ancora in corso.' }),
      el('div', { class: 'velo-az' }, [
        el('button', { type: 'button', class: 'primary', id: 'veloAttendi', text: 'Attendi ancora', on: { click: function () { msg.hidden = true; avviaTimeout(); } } }),
        el('button', { type: 'button', id: 'veloChiudi', text: 'Chiudi', on: { click: function () { velo.chiuso = true; mostraVelo(false); } } })])]);
    velo.nodo = el('div', { class: 'velo', id: 'velo', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Attendere', hidden: 'hidden' }, [
      el('div', { class: 'velo-box' }, [
        el('img', { class: 'velo-logo', src: 'assets/brand/logo.svg', alt: 'Bacciardi Partners' }),
        el('div', { class: 'velo-barra', 'aria-hidden': 'true' }, [el('span', {})]),
        el('p', { class: 'velo-testo', role: 'status', text: 'Attendere…' }), msg])]);
    document.body.appendChild(velo.nodo);
    return velo.nodo;
  }
  function mostraVelo(on) {
    var n = veloNodo();
    n.hidden = !on;
    ['app', 'menuBox', 'userBox'].forEach(function (id) { var x = document.getElementById(id); if (x) { if (on) x.setAttribute('inert', ''); else x.removeAttribute('inert'); } });
    if (!on) document.getElementById('veloLento').hidden = true;
  }
  function avviaTimeout() {
    clearTimeout(velo.t2);
    velo.t2 = setTimeout(function () { if (velo.n > 0 && !velo.chiuso) document.getElementById('veloLento').hidden = false; }, VELO_TIMEOUT_MS);
  }
  function veloInizio() {
    if (velo.n++ > 0) return;
    velo.chiuso = false;
    velo.t1 = setTimeout(function () { if (velo.n > 0 && !velo.chiuso) mostraVelo(true); }, VELO_RITARDO_MS);
    avviaTimeout();
  }
  function veloFine() {
    if (--velo.n > 0) return;
    velo.n = 0;
    clearTimeout(velo.t1); clearTimeout(velo.t2);
    if (velo.nodo) mostraVelo(false);
  }

  /** Chiamata al server. opts.velo=false: senza velo (azioni in background). */
  function api(action, payload, opts) {
    var conVelo = !(opts && opts.velo === false) && !SENZA_VELO[action];
    if (conVelo) veloInizio();
    var fine = function (res) { if (conVelo) veloFine(); return res; };
    if (action !== 'accesso.battito' && action !== 'accesso.pubblico') accesso.interazione = true;
    return fetch('/api/gas', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: action, payload: payload || {}, token: token() })
    }).then(function (r) { return r.json(); }, function () { return { ok: false, error: 'NETWORK' }; })
      .then(function (res) {
        if (!res || typeof res.ok !== 'boolean') return { ok: false, error: 'UPSTREAM_ERROR' };
        if (!res.ok && res.error === 'SESSION_EXPIRED') { esciDalPortale(); }
        if (!res.ok && res.error === 'POSTO_OCCUPATO') { postoPerso(); }
        return res;
      }, function () { return { ok: false, error: 'UPSTREAM_ERROR' }; }).then(fine);
  }

  // ------------------------------------------------------------------ accesso esclusivo e lista d'attesa (SPEC v1.5 §5)
  // Un solo utente dentro; gli altri, dopo il codice, aspettano nella pagina d'attesa (aggiornata ogni 30 s, mail quando
  // tocca a loro). Chi è dentro manda un battito al minuto (con "attivo" se ha usato la pagina): 30 min di inattività
  // → avviso "Resto dentro" 2,5 min prima, poi il posto passa al prossimo in coda.
  var accesso = { vista: null, interazione: false, timer: null, avviso: null };
  var BATTITO_DENTRO_MS = 60000, BATTITO_CODA_MS = 30000, AVVISO_INATTIVITA_MS = 150000;
  ['pointerdown', 'keydown', 'input', 'wheel'].forEach(function (ev) {
    document.addEventListener(ev, function () { accesso.interazione = true; }, { passive: true, capture: true });
  });

  function avviaBattito() {
    clearTimeout(accesso.timer);
    if (!token() || (accesso.vista && accesso.vista.unico === false)) return;
    var inCoda = state.view === 'attesa';
    accesso.timer = setTimeout(battito, inCoda ? BATTITO_CODA_MS : BATTITO_DENTRO_MS);
  }

  function battito() {
    if (!token()) return;
    var attivo = accesso.interazione;
    accesso.interazione = false;
    api('accesso.battito', { attivo: attivo }).then(function (r) {
      if (r.ok) aggiornaAccesso(r.data);
      avviaBattito();
    });
  }

  /** Nuova vista dell'accesso dal server: entra, va in attesa o avvisa dell'inattività. */
  function aggiornaAccesso(v) {
    accesso.vista = v;
    if (!v || v.unico === false) return;
    if (state.view === 'attesa') {
      if (v.posto === 'dentro') { chiudiAvvisoInattivita(); bootstrap(); return; }
      document.title = (v.posto === 'chiamato' ? '▶ Tocca a te · ' : '') + 'Preventivatore · Bacciardi Partners';
      render();
      return;
    }
    if (state.user && v.posto !== 'dentro') { postoPerso(v); return; }
    if (state.user && v.posto === 'dentro' && v.scadeTra <= AVVISO_INATTIVITA_MS) avvisoInattivita(v.scadeTra);
    else chiudiAvvisoInattivita();
  }

  function avvisoInattivita(ms) {
    if (accesso.avviso) return;
    var resta = el('button', { type: 'button', class: 'primary', id: 'btnRestoDentro', text: 'Resto dentro', on: { click: function () {
      chiudiAvvisoInattivita();
      accesso.interazione = true;
      clearTimeout(accesso.timer);
      battito();
    } } });
    accesso.avviso = el('div', { class: 'modale-sfondo', id: 'avvisoInattivita' }, [el('div', { class: 'modale', role: 'alertdialog', 'aria-modal': 'true',
      'aria-labelledby': 'inattTit' }, [
      el('h2', { id: 'inattTit', text: 'Sei ancora qui?' }),
      el('p', { text: 'Da un po\' non usi il portale: ' + (function (m) { return m <= 1 ? 'tra circa un minuto' : 'tra circa ' + m + ' minuti'; })(Math.round(ms / 60000)) +
        ' esci in automatico e il posto passa al prossimo collega in coda. Le modifiche non salvate restano solo in questa scheda.' }),
      el('div', { class: 'modale-az' }, [resta])])]);
    document.body.appendChild(accesso.avviso);
    resta.focus();
  }
  function chiudiAvvisoInattivita() { if (accesso.avviso) { accesso.avviso.remove(); accesso.avviso = null; } }

  /** Il posto non è (più) nostro: pagina d'attesa. La copia di lavoro resta nella scheda (si riprende rientrando). */
  function postoPerso(v) {
    if (state.view === 'attesa') return;
    chiudiAvvisoInattivita();
    var vai = function (x) { accesso.vista = x; state.attesaUtente = state.user || state.attesaUtente; state.user = null; go('attesa'); avviaBattito(); };
    var chi = state.user || state.attesaUtente ? Promise.resolve() : api('auth.me', {}, { velo: false }).then(function (m) { if (m.ok) state.attesaUtente = m.data; });
    chi.then(function () {
      if (v) vai(v);
      else api('accesso.battito', {}).then(function (r) { if (r.ok) vai(r.data); });
    });
  }

  /** Uscita (Esci, sessione scaduta): tutto azzerato, si torna al login. */
  function esciDalPortale() {
    clearTimeout(accesso.timer);
    chiudiAvvisoInattivita();
    setToken(null);
    azzeraLavoro();
    state.user = null; state.attesaUtente = null; accesso.vista = null;
    state.pillar.data = null; state.documenti = null; state.studio = null; state.clienti = {};
    document.title = 'Preventivatore · Bacciardi Partners';
    go('login');
  }

  /** Riga sullo stato del portale per le pagine di login (senza e-mail: solo "in uso" e quanti in coda). */
  function infoAccesso(v) {
    if (!v || v.unico === false) return null;
    if (!v.occupato && !v.inCoda) return el('p', { class: 'acc-info acc-libero', id: 'accessoInfo', text: 'Portale libero.' });
    var parti = [];
    if (!v.dentro && !(v.coda && v.coda.length)) {
      // pagina di login senza e-mail (D23): una frase sola, i nomi si vedono dopo aver inserito l'e-mail dello Studio
      var n = v.inCoda || 0;
      return el('div', { class: 'acc-info', id: 'accessoInfo' }, [el('p', { text:
        (v.occupato ? 'Portale in uso da un collega. ' : 'Il posto si sta liberando per il primo in coda. ') +
        (n ? (n === 1 ? '1 collega in coda' : n + ' colleghi in coda') : 'Nessuno in coda') +
        ': inserisci la tua e-mail per vedere ' + (n ? 'i nomi.' : 'il nome.') })]);
    }
    if (v.dentro) {
      parti.push(el('p', {}, ['In uso da ', el('b', { text: [v.dentro.nome, v.dentro.cognome].filter(Boolean).join(' ') || v.dentro.email }),
        ' (' + v.dentro.email + ') dalle ' + oraIt(v.dentro.da) + '.']));
    } else parti.push(el('p', { text: v.occupato ? 'Portale in uso da un collega.' : 'Il posto si sta liberando per il primo in coda.' }));
    if (v.coda && v.coda.length) {
      parti.push(el('p', { text: 'In coda:' }), el('ol', { class: 'acc-coda' }, v.coda.map(function (c) {
        return el('li', { class: v.posizione && v.coda[v.posizione - 1] === c ? 'tu' : null }, [
          [c.nome, c.cognome].filter(Boolean).join(' ') || c.email, ' · ' + c.email + (c.chiamato ? ' · è il suo turno' : '')]);
      })));
    } else if (v.inCoda) parti.push(el('p', { text: v.inCoda + (v.inCoda === 1 ? ' collega in coda.' : ' colleghi in coda.') }));
    else parti.push(el('p', { class: 'hint', text: 'Nessuno in coda.' }));
    return el('div', { class: 'acc-info', id: 'accessoInfo' }, parti);
  }
  function oraIt(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }); }

  function viewAttesa() {
    var v = accesso.vista || {}, u = state.attesaUtente || {};
    var msg = el('p', { class: 'msg', role: 'alert' });
    var parti = [el('h1', { text: v.posto === 'chiamato' ? 'È il tuo turno' : 'Portale in uso' })];
    if (v.posto === 'chiamato') {
      var entra = el('button', { type: 'button', class: 'primary grande', id: 'btnEntraOra', text: 'Entra ora' });
      entra.addEventListener('click', function () { busy(entra, msg, function () {
        return api('accesso.entra', {}).then(function (r) { if (r.ok) aggiornaAccesso(r.data); else msg.textContent = errText(r.error); });
      }); });
      parti.push(el('p', { class: 'acc-turno', id: 'accessoTurno', text: 'Il portale è libero: entra entro ' +
        Math.max(1, Math.ceil((v.turnoTra || 0) / 60000)) + ' minuti, poi il posto passa al prossimo in coda.' }), entra);
    } else if (v.posto === 'coda') {
      parti.push(el('p', { class: 'acc-pos', id: 'accessoPosizione' }, ['Sei in coda: ', el('b', { text: 'posizione ' + v.posizione }), '.']),
        el('p', { class: 'hint', text: 'La pagina si aggiorna da sola ogni 30 secondi. Quando tocca a te lo vedi qui e ricevi una mail; hai 5 minuti per entrare.' }));
    } else {
      var rimetti = el('button', { type: 'button', class: 'primary', id: 'btnInCoda', text: 'Mettiti in coda' });
      rimetti.addEventListener('click', function () { busy(rimetti, msg, function () {
        return api('accesso.entra', {}).then(function (r) { if (r.ok) aggiornaAccesso(r.data); else msg.textContent = errText(r.error); });
      }); });
      parti.push(el('p', { class: 'avviso', id: 'accessoFuori', text: 'Non sei in coda (turno scaduto o uscita per inattività).' }), rimetti);
    }
    parti.push(infoAccesso(v));
    var az = [];
    if (v.posto === 'coda' || v.posto === 'chiamato') az.push(el('button', { type: 'button', class: 'link', id: 'btnEsciCoda', text: 'Esci dalla coda',
      on: { click: function () { api('accesso.esciCoda', {}).then(function () { return api('auth.logout'); }).then(esciDalPortale); } } }));
    else az.push(el('button', { type: 'button', class: 'link', text: 'Esci', on: { click: function () { api('auth.logout').then(esciDalPortale); } } }));
    if (u.profilo === 'admin' && v.dentro) {
      var forza = el('button', { type: 'button', class: 'link-danger', id: 'btnForza', text: 'Fai uscire ' + (v.dentro.nome || v.dentro.email) });
      forza.addEventListener('click', function () {
        if (!window.confirm('Far uscire ' + v.dentro.email + '? Perderà le modifiche non salvate. Il posto passa al primo in coda.')) return;
        busy(forza, msg, function () { return api('accesso.forza', {}).then(function (r) { if (r.ok) aggiornaAccesso(r.data); else msg.textContent = errText(r.error); }); });
      });
      az.push(forza);
    }
    parti.push(el('div', { class: 'inline-actions' }, az), msg);
    return el('section', { class: 'card narrow attesa', id: 'paginaAttesa' }, parti);
  }

  /** Esegue fn bloccando il bottone (niente doppi invii) e mostrando l'errore nel box. */
  function busy(btn, msgBox, fn) {
    if (btn.disabled) return;
    btn.disabled = true;
    msgBox.textContent = '';
    fn().then(function () { btn.disabled = false; }, function () { btn.disabled = false; });
  }

  function go(view) { state.view = view; render(); }

  /** Apre un preventivo del registro nella pagina unica (implementazione completa con la pagina unica). */
  function apriPreventivo(id, giaConfermato) {
    var cur = loadDraft();
    // modifiche non salvate del preventivo aperto → popup; quello di prima si rilascia in background
    var conf = giaConfermato || cur.id === id ? Promise.resolve(true) : confermaUscita('apri un altro preventivo');
    return conf.then(function (ok) {
      if (!ok) return { ok: true, annullato: true };
      if (cur.id && cur.id !== id && modificabileDraft(cur)) api('preventivo.rilascia', { id: cur.id }, { velo: false });
      return api('preventivo.apri', { id: id });
    }).then(function (r) {
      if (!r.ok || r.annullato) return r;
      var c = r.data.contenuto || {};
      var d = { id: r.data.id, versione: r.data.versione, meta: metaDa(r.data), step: 4 };
      ['pillar', 'ambiti', 'cliente', 'referente', 'oggetto', 'oggettoInterno', 'servizi', 'scontoTotale', 'note', 'pagamento']
        .forEach(function (k) { if (c[k] !== undefined) d[k] = c[k]; });
      sync.ultimo = JSON.stringify(contenutoDi(d)); sync.errore = ''; state.verifica = null; state.documenti = null;
      saveDraft(d);
      if (r.data.cliente) state.clienti[r.data.cliente.id] = r.data.cliente;
      state.catalogo.data = null; state.cliente.dettaglio = null;
      if (r.data.servizi) { state.catalogo.pillar = r.data.servizi.pillar; state.catalogo.data = r.data.servizi; }
      go('home');
      return r;
    });
  }

  function metaDa(v) {
    return { numero: v.numero, rev: v.rev, stato: v.stato, modificabile: v.modificabile, bloccatoDa: v.bloccatoDa,
      daRiemettere: v.daRiemettere, emessoIl: v.emessoIl, autore: v.autore, documenti: v.documenti };
  }

  // ------------------------------------------------------------------ viste
  function viewLogin() {
    var msg = el('p', { class: 'msg', role: 'alert' });
    var input = el('input', { type: 'email', id: 'email', autocomplete: 'username', required: 'required',
      placeholder: 'nome.cognome@…', value: state.email });
    var btn = el('button', { type: 'submit', class: 'primary', text: 'Invia codice' });
    var form = el('form', { class: 'card narrow', novalidate: 'novalidate', on: { submit: function (e) {
      e.preventDefault();
      state.email = input.value.trim();
      busy(btn, msg, function () {
        return api('auth.requestOtp', { email: state.email }).then(function (r) {
          if (!r.ok) { msg.textContent = errText(r.error); return; }
          // con l'e-mail dello Studio: chi è dentro e la coda (D23), mostrati nella pagina del codice
          return api('accesso.pubblico', { email: state.email }).then(function (a) { state.accessoLogin = a.ok ? a.data : null; go('otp'); });
        });
      });
    } } }, [
      el('h1', { text: 'Accesso' }),
      el('p', { class: 'hint', text: 'Inserisci la tua e-mail dello Studio: riceverai un codice di accesso.' }),
      el('label', { for: 'email', text: 'E-mail' }), input, btn, msg
    ]);
    var stato = el('div', { id: 'accessoLogin' });
    api('accesso.pubblico', {}).then(function (a) { if (a.ok) { var n = infoAccesso(a.data); if (n) stato.replaceChildren(n); } });
    form.appendChild(stato);
    return form;
  }

  function viewOtp() {
    var msg = el('p', { class: 'msg', role: 'alert' });
    var input = el('input', { type: 'text', id: 'otp', inputmode: 'numeric', autocomplete: 'one-time-code',
      maxlength: '6', pattern: '[0-9]{6}', required: 'required', placeholder: '000000' });
    var btn = el('button', { type: 'submit', class: 'primary', text: 'Accedi' });
    // codice sbagliato, scaduto o perso: se ne chiede un altro per la stessa e-mail (max 3 ogni 15 minuti)
    var nuovo = el('button', { type: 'button', class: 'link', id: 'btnNuovoCodice', text: 'Richiedi un nuovo codice' });
    nuovo.addEventListener('click', function () {
      busy(nuovo, msg, function () {
        return api('auth.requestOtp', { email: state.email }).then(function (r) {
          if (!r.ok) { msg.textContent = errText(r.error); return; }
          input.value = '';
          input.focus();
          msg.textContent = 'Nuovo codice inviato a ' + state.email + ': il codice precedente non vale più.';
        });
      });
    });
    return el('form', { class: 'card narrow', novalidate: 'novalidate', on: { submit: function (e) {
      e.preventDefault();
      busy(btn, msg, function () {
        return api('auth.verifyOtp', { email: state.email, code: input.value.trim() }).then(function (r) {
          if (!r.ok) { msg.textContent = errText(r.error); return; }
          setToken(r.data.token);
          azzeraLavoro();                       // D26: si entra sempre su un preventivo nuovo
          accesso.vista = r.data.accesso || null;
          if (accesso.vista && accesso.vista.unico !== false && accesso.vista.posto !== 'dentro') {
            state.attesaUtente = r.data.user;
            go('attesa');
            avviaBattito();
            return;
          }
          state.user = r.data.user;
          return bootstrap();
        });
      });
    } } }, [
      el('h1', { text: 'Codice di accesso' }),
      el('p', { class: 'hint', text: 'Se l\'indirizzo ' + state.email + ' è abilitato, ti abbiamo inviato un codice di 6 cifre.' }),
      el('label', { for: 'otp', text: 'Codice' }), input, btn, msg,
      nuovo,
      state.accessoLogin && state.accessoLogin.occupato ? el('p', { class: 'hint', text: 'Il portale è in uso: dopo il codice entri in lista d\'attesa.' }) : null,
      infoAccesso(state.accessoLogin)
    ]);
  }

  function viewHome() {
    state.onSalvato = null;
    var draft = loadDraft();
    state.step = Math.min(Math.max(Number(draft.step) || 0, 0), STEPS.length - 1);
    var chiuso = !modificabileDraft(draft);        // sola lettura: si vede solo la pagina del preventivo
    if (chiuso) state.step = STEPS.length - 1;
    var senzaPillar = !chiuso && !draft.pillar;    // finché non c'è il pillar gli altri passi sono bloccati
    if (senzaPillar) state.step = 0;
    var s = STEPS[state.step];
    var nav = el('ol', { class: 'stepper' }, STEPS.map(function (st, i) {
      return el('li', { class: i === state.step ? 'current' : (i < state.step ? 'done' : '') }, [
        el('button', { type: 'button', 'aria-current': i === state.step ? 'step' : null, text: (i + 1) + '. ' + st.label,
          disabled: (chiuso && i !== state.step) || (senzaPillar && i > 0) ? 'disabled' : null,
          title: senzaPillar && i > 0 ? 'Scegli prima il pillar' : null, on: { click: function () { setStep(i); } } })
      ]);
    }));
    var m = draft.meta || {};
    var titolo = draft.id ? (m.numero ? 'Preventivo ' + m.numero + (Number(m.rev) > 1 ? ' Rev ' + m.rev : '') : 'Bozza ' + draft.id) : 'Nuovo preventivo';
    var testa = el('div', { class: 'wiz-testa' }, [
      el('div', { class: 'wiz-tit' }, [frecciaPillar(draft.pillar && draft.pillar.nome, 'wiz-freccia'),
        el('span', { class: 'wiz-num', id: 'wizNumero', text: titolo }),
        draft.id ? badgeStato(m.stato || 'Bozza') : el('span', {}),
        m.daRiemettere ? el('span', { class: 'badge b-warn b-riem', text: 'modifiche da emettere' }) : el('span', {}),
        m.bloccatoDa ? el('span', { class: 'badge b-warn', text: 'in modifica da ' + m.bloccatoDa }) : el('span', {})]),
      el('div', { class: 'wiz-az' }, [el('span', { class: 'sync' + (sync.errore ? ' err' : ''), id: 'syncStato', role: 'status', text: sync.stato }),
        !chiuso && draft.pillar ? el('button', { type: 'button', id: 'btnSalva', class: 'primary', text: 'Salva', disabled: daSalvare(draft) ? null : 'disabled',
          on: { click: function (e) { var b = e.currentTarget; b.disabled = true; salvaOra().then(function () { render(); }); } } }) : el('span', {}),
        draft.pillar || draft.id ? el('button', { type: 'button', id: 'btnNuovo', text: 'Nuovo preventivo', on: { click: function () { nuovoPreventivo(); } } }) : el('span', {})])
    ]);
    var parts = [testa, nav];
    if (sync.errore) parts.push(el('p', { class: 'avviso', id: 'syncErrore' }, [sync.errore + ' ',
      draft.id ? el('button', { type: 'button', class: 'link', text: 'Ricarica il preventivo', on: { click: function () { apriPreventivo(draft.id); } } }) : '']));
    var prev = el('button', { type: 'button', text: '← Indietro', disabled: state.step === 0 || chiuso ? 'disabled' : null,
      on: { click: function () { setStep(state.step - 1); } } });
    var next = el('button', { type: 'button', class: 'primary', text: 'Avanti →',
      disabled: state.step === STEPS.length - 1 || senzaPillar ? 'disabled' : null,
      title: senzaPillar ? 'Scegli prima il pillar' : null, on: { click: function () { setStep(state.step + 1); } } });
    parts.push(el('div', { class: 'card step', 'data-step': s.id }, [el('h1', { text: s.label })].concat(
      STEP_VIEWS[s.id] ? STEP_VIEWS[s.id](draft) : [el('p', { class: 'placeholder', text: 'Passo in costruzione.' })])));
    if (state.step < STEPS.length - 1) parts.push(el('div', { class: 'actions' }, [prev, next]));
    return el('section', { class: 'wizard' }, parts);
  }

  var STATO_CLASSE = { 'Bozza': 'b-bozza', 'Da approvare': 'b-attesa', 'Approvato': 'b-ok', 'Rifiutato': 'b-ko' };
  function badgeStato(st) { return el('span', { class: 'badge ' + (STATO_CLASSE[st] || 'b-bozza'), text: st }); }

  // ------------------------------------------------------------------ passo Pillar
  // Pillar del catalogo PUBBLICATO (attivi e con servizi). Nella bozza: nome del pillar + versione del catalogo.
  function stepPillar() {
    var box = el('div', { class: 'pillar-box', id: 'pillarBox' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    if (state.pillar.data) fill(state.pillar.data);
    else api('catalogo.pillar').then(function (r) {
      if (!r.ok) { box.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(r.error) })); return; }
      state.pillar.data = r.data;
      fill(r.data);
    });

    function fill(d) {
      if (!d.versione || !d.pillar.length) {
        box.replaceChildren(el('p', { class: 'msg', role: 'alert', id: 'pillarAvviso', text: !d.versione
          ? 'Il catalogo dei servizi non è ancora stato pubblicato: contatta l\'amministratore.'
          : 'Nessun pillar disponibile nel catalogo pubblicato: contatta l\'amministratore.' }));
        return;
      }
      var draft = loadDraft();
      var cur = draft.pillar && draft.pillar.nome;
      var found = d.pillar.some(function (p) { return p.nome === cur; });
      if (found && draft.pillar.versione !== d.versione) { draft.pillar.versione = d.versione; saveDraft(draft); }
      var parts = [el('p', { class: 'hint', text: 'Scegli il pillar del preventivo. I pillar trasversali raccolgono servizi di più dipartimenti.' })];
      if (cur && !found) {
        parts.push(el('p', { class: 'msg', role: 'alert', id: 'pillarAvviso',
          text: 'Il pillar scelto in precedenza ("' + cur + '") non è più disponibile: scegline un altro.' }));
      }
      parts.push(el('div', { class: 'pillars', id: 'pillarLista' }, d.pillar.map(function (p) {
        return el('button', { type: 'button', class: 'pillar-card', 'aria-pressed': p.nome === cur ? 'true' : 'false',
          'data-pillar': p.nome, 'data-tema': temaPillar(p.nome) || null, on: { click: function () { scegli(p); } } }, [
          frecciaPillar(p.nome, 'p-freccia'),
          el('span', { class: 'p-nome', text: p.nome }),
          el('span', { class: 'p-desc', text: p.descrizione || '' }),
          el('span', { class: 'p-meta', text: p.nServizi + (p.nServizi === 1 ? ' servizio' : ' servizi') +
            (p.tipo === 'Trasversale' ? ' · trasversale' : '') })
        ]);
      })));
      box.replaceChildren.apply(box, parts);
    }

    function scegli(p) {
      var d = loadDraft();
      var prev = d.pillar && d.pillar.nome;
      d.pillar = { nome: p.nome, versione: state.pillar.data.versione };
      if (prev && prev !== p.nome) { delete d.ambiti; delete d.servizi; }   // dipendono dal pillar
      saveDraft(d);
      serviziPillar(p.nome);    // in anticipo: ambiti e servizi pronti quando si arriva ai passi successivi
      render();
    }
    return [box];
  }

  // ------------------------------------------------------------------ catalogo del pillar (passi Ambito e Servizi)
  // Una sola chiamata per pillar e versione: ambiti + servizi con attività. Tenuta in memoria, mai nella bozza.
  function serviziPillar(pillar) {
    var c = state.catalogo;
    if (c.data && c.pillar === pillar) return Promise.resolve({ ok: true, data: c.data });
    return api('catalogo.servizi', { pillar: pillar }).then(function (r) {
      if (r.ok) { c.pillar = pillar; c.data = r.data; }
      return r;
    });
  }

  /** Messaggio + bottone che porta al passo da completare prima. */
  function prerequisito(testo, stepIdx, etichetta) {
    return [el('p', { class: 'avviso', id: 'stepAvviso', text: testo }),
      el('div', { class: 'inline-actions' }, [el('button', { type: 'button', class: 'primary', text: etichetta,
        on: { click: function () { setStep(stepIdx); } } })])];
  }

  /** Carica il catalogo del pillar della bozza e chiama fill(data) dentro box; gestisce errori e versione cambiata. */
  function conCatalogo(draft, box, fill) {
    serviziPillar(draft.pillar.nome).then(function (r) {
      if (!r.ok) {
        box.replaceChildren.apply(box, r.error === 'PILLAR_NON_DISPONIBILE'
          ? prerequisito('Il pillar scelto non è più disponibile nel catalogo: scegline un altro.', 0, 'Vai a Pillar')
          : [el('p', { class: 'msg', role: 'alert', text: errText(r.error) })]);
        return;
      }
      fill(r.data);
    });
  }

  // ------------------------------------------------------------------ passo Ambito
  // Scelta multipla: gli ambiti filtrano i servizi del passo successivo. Gli ambiti sono raggruppati per practice
  // (catalogo.servizi → gruppi) e identificati da practice + nome: "Pareri e quesiti" di Tax e di Global Mobility sono
  // due ambiti diversi. Nella bozza: d.ambiti = [chiavi] con chiave "Practice › Ambito" (solo "Ambito" se il servizio
  // non ha practice o il catalogo pubblicato è di prima delle practice).
  var SEP_PRACTICE = ' › ';
  function chiaveAmbito(practice, ambito) { return practice ? practice + SEP_PRACTICE + ambito : ambito; }
  function chiaveServizio(s) { return chiaveAmbito(s.practice || '', s.ambito); }
  /** Gruppi della risposta catalogo.servizi; un server fino alla 1.3 manda solo l'elenco piatto. */
  function gruppiAmbiti(data) { return data.gruppi && data.gruppi.length ? data.gruppi : [{ practice: '', pillar: '', ambiti: data.ambiti }]; }
  /**
   * Ambiti della bozza ancora presenti nel catalogo, nell'ordine del catalogo. Un nome senza practice (bozze di prima
   * delle practice) vale per tutti gli ambiti con quel nome. Solo in memoria: la bozza cambia al primo clic.
   */
  function ambitiScelti(lista, gruppi) {
    var ordine = [], perNome = {}, scelti = {};
    gruppi.forEach(function (g) {
      g.ambiti.forEach(function (a) {
        var k = chiaveAmbito(g.practice, a.nome);
        ordine.push(k);
        (perNome[a.nome] = perNome[a.nome] || []).push(k);
      });
    });
    (lista || []).forEach(function (x) {
      if (ordine.indexOf(x) >= 0) scelti[x] = true;
      else (perNome[x] || []).forEach(function (k) { scelti[k] = true; });
    });
    return ordine.filter(function (k) { return scelti[k]; });
  }

  function stepAmbito(draft) {
    if (!draft.pillar || !draft.pillar.nome) return prerequisito('Scegli prima il pillar del preventivo.', 0, 'Vai a Pillar');
    var box = el('div', { class: 'pillar-box', id: 'ambitoBox' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    conCatalogo(draft, box, function (data) {
      var gruppi = gruppiAmbiti(data);
      var sel = ambitiScelti(loadDraft().ambiti, gruppi);
      var conPractice = gruppi.some(function (g) { return g.practice; });
      var schede = function (g) {
        return el('div', { class: 'ambiti' }, g.ambiti.map(function (a) {
          var k = chiaveAmbito(g.practice, a.nome);
          return el('button', { type: 'button', class: 'ambito-card', 'aria-pressed': sel.indexOf(k) >= 0 ? 'true' : 'false',
            'data-ambito': k, on: { click: function () { toggle(k, a.nome); } } }, [
            el('span', { class: 'p-nome', text: a.nome }),
            el('span', { class: 'p-meta', text: a.nServizi + (a.nServizi === 1 ? ' servizio' : ' servizi') })
          ]);
        }));
      };
      box.replaceChildren(
        el('p', { class: 'hint', text: 'Pillar ' + data.pillar + '. Scegli uno o più ambiti: nel passo successivo vedrai i servizi corrispondenti.' }),
        el('div', { class: 'ambiti-gruppi', id: 'ambitoLista' }, conPractice ? gruppi.map(function (g) {
          return el('section', { class: 'practice-gruppo', 'data-practice': g.practice }, [
            el('h2', { class: 'practice-titolo' }, [g.practice || 'Altri servizi',
              g.pillar && g.pillar !== data.pillar ? el('span', { class: 'practice-da', text: g.pillar }) : null]),
            schede(g)]);
        }) : [schede(gruppi[0])]),
        el('p', { class: 'status', id: 'ambitoStato', text: sel.length ? sel.length + (sel.length === 1 ? ' ambito scelto.' : ' ambiti scelti.') : '' })
      );

      function toggle(k, nome) {
        var d = loadDraft();
        var cur = ambitiScelti(d.ambiti, gruppi);
        var i = cur.indexOf(k);
        if (i >= 0) {
          var persi = Object.keys(d.servizi || {}).filter(function (id) {
            return data.servizi.some(function (s) { return s.id === id && chiaveServizio(s) === k; });
          });
          if (persi.length && !window.confirm('Togliendo l\'ambito "' + nome + '" si tolgono anche ' + persi.length +
            (persi.length === 1 ? ' servizio già scelto' : ' servizi già scelti') + '. Continuare?')) return;
          persi.forEach(function (id) { delete d.servizi[id]; });
          cur.splice(i, 1);
        } else cur.push(k);
        d.ambiti = ambitiScelti(cur, gruppi);
        saveDraft(d);
        render();
      }
    });
    return [box];
  }

  // ------------------------------------------------------------------ passo Servizi
  // Nella bozza: d.servizi = { ID: {modalita, importo, figure: [{profilo, tariffa, oreMin, oreMax}], oreAuto, dettaglioFigure,
  //   opz: {ID_ATTIVITA: quantità}} } (prima della 1.7: tariffa, oreMin, oreMax sul servizio).
  // Importi inseriti a mano (decisione D). Le ore dal catalogo precompilano il T&M finché l'utente non le modifica.
  // I calcoli qui sono solo di anteprima: alla conferma (passo 7) il server ricontrolla e ricalcola tutto.
  var EUR = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
  var NUM = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2, useGrouping: 'always' });

  function numOrNull(v) {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    var n = Number(String(v).replace(',', '.'));
    return isFinite(n) && n >= 0 ? n : NaN;
  }

  /** Ore stimate dal catalogo: attività "Sempre" + opzionali spuntate (ore × quantità / quantità standard). */
  function oreServizio(s, cfg) {
    var min = 0, max = 0, mancanti = 0;
    s.attivita.forEach(function (a) {
      var f;
      if (a.quando === 'Sempre') f = 1;
      else if (cfg.opz && Object.prototype.hasOwnProperty.call(cfg.opz, a.id)) {
        var q = numOrNull(cfg.opz[a.id]);
        f = (q === null || isNaN(q) ? 1 : q) / (a.qta || 1);
      } else return;
      if (a.oreMin === null || a.oreMax === null) { mancanti++; return; }
      min += a.oreMin * f; max += a.oreMax * f;
    });
    return { min: Math.round(min * 100) / 100, max: Math.round(max * 100) / 100, mancanti: mancanti };
  }

  /** Importo del servizio: {min, max} in euro, oppure {errore} / {vuoto}. */
  function importoServizio(cfg) {
    if (cfg.modalita === 'Corpo') {
      var x = numOrNull(cfg.importo);
      if (x === null) return { vuoto: true };
      return isNaN(x) ? { errore: 'Importo non valido' } : { min: x, max: x };
    }
    var fig = figureDi(cfg), min = 0, max = 0, vuoto = false;
    if (!fig.length) return { vuoto: true };
    for (var i = 0; i < fig.length; i++) {
      var r = importoFigura(fig[i]);
      if (r.errore) return { errore: (fig[i].profilo || 'Figura ' + (i + 1)) + ': ' + r.errore.toLowerCase() };
      if (r.vuoto) { vuoto = true; continue; }
      min += r.min; max += r.max;
    }
    if (vuoto) return { vuoto: true };
    return { min: Math.round(min * 100) / 100, max: Math.round(max * 100) / 100 };
  }

  /** Figure T&M del servizio (1.7.0): [{profilo, tariffa, oreMin, oreMax}]. Prima della 1.7 tariffa e ore stavano sul servizio. */
  function figureDi(cfg) {
    if (Array.isArray(cfg.figure)) return cfg.figure;
    return [{ profilo: '', tariffa: cfg.tariffa || '', oreMin: cfg.oreMin || '', oreMax: cfg.oreMax || '' }];
  }
  function migraFigure(cfg) {
    if (!cfg || Array.isArray(cfg.figure)) return;
    cfg.figure = figureDi(cfg);
    delete cfg.tariffa; delete cfg.oreMin; delete cfg.oreMax;
  }
  function importoFigura(f) {
    var t = numOrNull(f.tariffa), a = numOrNull(f.oreMin), b = numOrNull(f.oreMax);
    if (isNaN(t) || isNaN(a) || isNaN(b)) return { errore: 'Valori non validi' };
    if (t === null || a === null || b === null) return { vuoto: true };
    if (b < a) return { errore: 'Ore massime inferiori alle minime' };
    return { min: t * a, max: t * b };
  }
  function oreFigure(cfg) {
    var a = 0, b = 0;
    figureDi(cfg).forEach(function (f) { var x = numOrNull(f.oreMin), y = numOrNull(f.oreMax); a += x > 0 ? x : 0; b += y > 0 ? y : 0; });
    return { min: Math.round(a * 100) / 100, max: Math.round(b * 100) / 100 };
  }
  function profiliTm() {
    var l = state.studio && state.studio.profiliTm;
    return l && l.length ? l : ['Socio', 'Partner', 'Coll. Senior', 'Senior Advisor', 'Advisor', 'Coll. Junior', 'Financial Analyst', 'Paralegal'];
  }

  function fmtRange(min, max) { return min === max ? EUR.format(min) : EUR.format(min) + ' – ' + EUR.format(max); }

  // ------------------------------------------------------------------ editor di un servizio (passo Servizi e pagina unica)
  /**
   * Interfaccia dei servizi del pillar. opts.modo = 'scelta' (passo Servizi: spunta + configurazione) o 'fisarmonica'
   * (pagina unica: solo i servizi scelti, chiusi = riga di riepilogo, aperti = configurazione completa).
   * onChange() è chiamata a ogni modifica (riepilogo). Ritorna {card(s), refresh(id)}.
   */
  function serviziUI(data, root, opts) {
    var byId = {};
    data.servizi.forEach(function (s) { byId[s.id] = s; });
    var aperti = state.aperti || (state.aperti = {});
    function cfgOf(id) { return (loadDraft().servizi || {})[id] || null; }
    function update(id, fn) {
      var d = loadDraft();
      d.servizi = d.servizi || {};
      migraFigure(d.servizi[id]);
      fn(d.servizi[id], d);
      saveDraft(d);
    }
    function refresh(id) {
      var old = root.querySelector('.srv[data-id="' + CSS.escape(id) + '"]');
      if (old) old.replaceWith(card(byId[id]));
      opts.onChange();
    }
    // ore dal catalogo: solo con una figura e finché non si modificano a mano
    function syncOre(s, c) {
      migraFigure(c);
      if (c.oreAuto === false || c.figure.length !== 1) return;
      var o = oreServizio(s, c);
      c.figure[0].oreMin = o.min || o.max ? String(o.min) : '';
      c.figure[0].oreMax = o.min || o.max ? String(o.max) : '';
    }
    function meta(s) { return [s.dip + (s.dipNome ? ' – ' + s.dipNome : ''), s.head ? 'head ' + s.head : '', s.entita].filter(Boolean).join(' · '); }

    function card(s) {
      var c = cfgOf(s.id);
      if (opts.modo === 'fisarmonica') {
        var r = rigaServizio(c);
        var sum = el('summary', { class: 'srv-sum' }, [
          el('span', { class: 'srv-tit' }, [el('span', { class: 'srv-nome', text: s.nome }), el('span', { class: 'srv-meta', text: meta(s) })]),
          el('span', { class: 'srv-mod', text: c.modalita === 'Corpo' ? 'A corpo' : 'Time & Material' }),
          el('span', { class: 'srv-imp' + (r.vuoto || r.errore ? ' vuoto' : ''), 'data-imp': s.id,
            text: r.errore ? '⚠ ' + r.errore : r.vuoto ? 'importo da inserire' : fmtRange(r.min, r.max) })]);
        var det = el('details', { class: 'srv scelto', 'data-id': s.id, open: aperti[s.id] ? 'open' : null }, [sum]);
        det.addEventListener('toggle', function () { aperti[s.id] = det.open; });
        det.appendChild(corpo(s, c));
        return det;
      }
      var chk = el('input', { type: 'checkbox', id: 'chk-' + s.id, checked: c ? 'checked' : null,
        on: { change: function () {
          update(s.id, function (_, d) {
            if (chk.checked) {
              var n = { modalita: s.modalita[0], importo: '', figure: [{ profilo: '', tariffa: '', oreMin: '', oreMax: '' }], oreAuto: true,
                opz: {}, sconto: '', mostraDescrizione: false, dettaglioFigure: false };
              syncOre(s, n);
              d.servizi[s.id] = n;
            } else delete d.servizi[s.id];
          });
          refresh(s.id);
        } } });
      var head = el('label', { class: 'srv-head', for: 'chk-' + s.id }, [chk, el('span', { class: 'srv-tit' }, [
        el('span', { class: 'srv-nome', text: s.nome }), el('span', { class: 'srv-meta', text: meta(s) }),
        s.descrizione ? el('span', { class: 'srv-desc', text: s.descrizione }) : el('span', {})
      ])]);
      var node = el('div', { class: 'srv' + (c ? ' scelto' : ''), 'data-id': s.id }, [head]);
      if (c) node.appendChild(corpo(s, c));
      return node;
    }

    function corpo(s, c) {
      var body = el('div', { class: 'srv-body' });
      if (s.modalita.length > 1) {
        body.appendChild(el('div', { class: 'blocco' }, [el('span', { class: 'etichetta', text: 'Modalità' }),
          el('div', { class: 'modalita', role: 'radiogroup' }, s.modalita.map(function (m) {
            var rb = el('input', { type: 'radio', name: 'mod-' + s.id, value: m, checked: c.modalita === m ? 'checked' : null,
              on: { change: function () { update(s.id, function (x) { x.modalita = m; }); refresh(s.id); } } });
            return el('label', { class: c.modalita === m ? 'on' : '' }, [rb, m === 'Corpo' ? 'A corpo' : 'Time & Material']);
          }))]));
      }
      var sempre = s.attivita.filter(function (a) { return a.quando === 'Sempre'; });
      var opz = s.attivita.filter(function (a) { return a.quando !== 'Sempre'; });
      var oreTxt = function (a) { return a.oreMin === null || a.oreMax === null ? 'ore da definire'
        : (a.oreMin === a.oreMax ? NUM.format(a.oreMin) : NUM.format(a.oreMin) + '–' + NUM.format(a.oreMax)) + ' h'; };
      var incl = el('ul', { class: 'att' }, sempre.map(function (a) {
        return el('li', {}, [el('span', { class: 'a-txt', text: a.testo }), el('span', { class: 'a-ore', text: oreTxt(a) })]);
      }));
      body.appendChild(opts.modo === 'fisarmonica'
        ? el('details', { class: 'dettagli' }, [el('summary', { text: 'Attività incluse (' + sempre.length + ')' }), incl])
        : el('div', { class: 'blocco' }, [el('span', { class: 'etichetta', text: 'Attività incluse (' + sempre.length + ')' }), incl]));
      if (opz.length) {
        body.appendChild(el('div', { class: 'blocco' }, [el('span', { class: 'etichetta', text: 'Attività opzionali' }),
          el('ul', { class: 'att' }, opz.map(function (a) {
            var on = Object.prototype.hasOwnProperty.call(c.opz || {}, a.id);
            var cb = el('input', { type: 'checkbox', id: 'opz-' + a.id, checked: on ? 'checked' : null, on: { change: function () {
              update(s.id, function (x) {
                x.opz = x.opz || {};
                if (cb.checked) x.opz[a.id] = String(a.qta || 1); else delete x.opz[a.id];
                syncOre(s, x);
              });
              refresh(s.id);
            } } });
            var qta = on ? el('input', { type: 'number', class: 'a-qta', min: '0', step: '1', 'aria-label': 'Quantità ' + a.testo,
              value: c.opz[a.id], on: { change: function () {
                update(s.id, function (x) { x.opz[a.id] = qta.value; syncOre(s, x); });
                refresh(s.id);
              } } }) : null;
            var cond = [a.quando, a.condizione].filter(Boolean).join(': ');
            return el('li', {}, [
              el('label', { class: 'a-txt', for: 'opz-' + a.id }, [cb, el('span', {}, [a.testo, el('span', { class: 'a-cond', text: cond })])]),
              el('span', { class: 'a-ore' }, [qta ? qta : '', qta && a.unita ? ' ' + a.unita.toLowerCase() + ' · ' : '', oreTxt(a)])
            ]);
          }))]));
      }
      var budget = el('p', { class: 'budget', 'data-budget': s.id });
      var field = function (key, label, step, cls, extra) {
        var inp = el('input', { type: 'number', min: '0', max: extra && extra.max, step: step, inputmode: 'decimal', id: key + '-' + s.id,
          value: c[key] || '', on: { input: function () {
            update(s.id, function (x) { x[key] = inp.value; if (key === 'oreMin' || key === 'oreMax') x.oreAuto = false; });
            if (key === 'oreMin' || key === 'oreMax') showOre(false);
            showBudget();
            opts.onChange();
          } } });
        return el('div', { class: 'campo' + (cls ? ' ' + cls : '') }, [el('label', { for: key + '-' + s.id, text: label }), inp]);
      };
      var o = oreServizio(s, c);
      var imp = el('div', { class: 'blocco' }, [el('span', { class: 'etichetta', text: 'Importo' })]);
      var nota = null, ripristina = null, stima = '';
      if (c.modalita === 'Corpo') {
        imp.appendChild(el('div', { class: 'campi' }, [field('importo', 'Importo a corpo (€)', '0.01'),
          field('sconto', 'Sconto %', '0.5', 'corto', { max: '100' })]));
      } else {
        imp.appendChild(figureUI());
        imp.appendChild(el('div', { class: 'campi' }, [field('sconto', 'Sconto %', '0.5', 'corto', { max: '100' })]));
        stima = 'Stima dal catalogo: ' + (o.min || o.max ? NUM.format(o.min) + '–' + NUM.format(o.max) + ' h' : 'non disponibile') +
          (o.mancanti ? ' (' + o.mancanti + ' attività senza ore)' : '');
        nota = el('p', { class: 'nota', 'data-nota': s.id });
        ripristina = el('button', { type: 'button', class: 'link', text: 'Ripristina le ore dal catalogo', on: { click: function () {
          update(s.id, function (x) { x.oreAuto = true; syncOre(s, x); });
          refresh(s.id);
        } } });
        imp.appendChild(nota);
        imp.appendChild(el('div', {}, [ripristina]));
        var cbf = el('input', { type: 'checkbox', id: 'dfig-' + s.id, checked: c.dettaglioFigure ? 'checked' : null, on: { change: function () {
          update(s.id, function (x) { x.dettaglioFigure = cbf.checked; });
        } } });
        imp.appendChild(el('label', { class: 'check', for: 'dfig-' + s.id }, [cbf,
          ' Mostra nel PDF il dettaglio per figura (altrimenti solo il totale del servizio)']));
        showOre(c.oreAuto !== false);
      }
      imp.appendChild(budget);
      body.appendChild(imp);
      // descrizione per il PDF (decisione V14)
      var descr = c.descrizione !== undefined && c.descrizione !== null ? c.descrizione : (s.descrizione || '');
      var ta = el('textarea', { id: 'desc-' + s.id, rows: '3', maxlength: '1500', 'aria-label': 'Descrizione del servizio nel PDF',
        on: { input: function () { update(s.id, function (x) { x.descrizione = ta.value; }); } } });
      ta.value = descr;
      ta.hidden = !c.mostraDescrizione;
      var cbd = el('input', { type: 'checkbox', id: 'mdesc-' + s.id, checked: c.mostraDescrizione ? 'checked' : null, on: { change: function () {
        update(s.id, function (x) { x.mostraDescrizione = cbd.checked; if (cbd.checked && (x.descrizione === undefined || x.descrizione === null)) x.descrizione = s.descrizione || ''; });
        ta.hidden = !cbd.checked;
      } } });
      body.appendChild(el('div', { class: 'blocco' }, [
        el('label', { class: 'check', for: 'mdesc-' + s.id }, [cbd, ' Mostra la descrizione del servizio nel PDF']), ta]));
      var lista = function (t) { return el('ul', {}, t.split(/;\s*/).filter(Boolean).map(function (x) { return el('li', { text: x }); })); };
      if (s.incluso || s.escluso) {
        body.appendChild(el('details', { class: 'dettagli' }, [el('summary', { text: 'Cosa è incluso ed escluso (catalogo)' })]
          .concat(s.incluso ? [el('strong', { text: 'Incluso' }), lista(s.incluso)] : [])
          .concat(s.escluso ? [el('strong', { text: 'Escluso' }), lista(s.escluso)] : [])));
      }
      showBudget();
      return body;

      function showOre(auto) {
        if (!nota) return;
        var cur = cfgOf(s.id) || c, n = figureDi(cur).length, a = oreFigure(cur);
        nota.textContent = stima + ' · assegnate ' + (a.min === a.max ? NUM.format(a.min) : NUM.format(a.min) + '–' + NUM.format(a.max)) + ' h' +
          (n === 1 && !auto ? ' · ore modificate a mano' : '');
        ripristina.hidden = auto || n !== 1;
      }

      /** Righe delle figure T&M: profilo, tariffa, ore min/max, importo; aggiungi/togli. */
      function figureUI() {
        var fig = figureDi(c), profili = profiliTm();
        var usati = fig.map(function (f) { return f.profilo; });
        var box = el('div', { class: 'figure', id: 'figure-' + s.id });
        fig.forEach(function (f, k) {
          var suf = s.id + (k ? '-' + k : '');
          var opzioni = [el('option', { value: '', text: 'Scegli il profilo…' })].concat(
            profili.concat(f.profilo && profili.indexOf(f.profilo) < 0 ? [f.profilo] : []).map(function (p) {
              return el('option', { value: p, text: p, selected: p === f.profilo ? 'selected' : null,
                disabled: p !== f.profilo && usati.indexOf(p) >= 0 ? 'disabled' : null });
            }));
          var sel = el('select', { id: 'profilo-' + suf, 'aria-label': 'Profilo figura ' + (k + 1), on: { change: function () {
            update(s.id, function (x) { x.figure[k].profilo = sel.value; });
            refresh(s.id);
          } } }, opzioni);
          var impF = el('span', { class: 'fig-imp', 'data-fig': k });
          var showF = function () {
            var cur = cfgOf(s.id) || c, r = importoFigura(figureDi(cur)[k] || {});
            impF.textContent = r.errore ? '⚠ ' + r.errore : r.vuoto ? '' : fmtRange(r.min, r.max);
          };
          var num = function (key, label, step, cls) {
            var inp = el('input', { type: 'number', min: '0', step: step, inputmode: 'decimal', id: key + '-' + suf,
              value: f[key] || '', on: { input: function () {
                update(s.id, function (x) { x.figure[k][key] = inp.value; if (key !== 'tariffa') x.oreAuto = false; });
                if (key !== 'tariffa') showOre(false);
                showF(); showBudget(); opts.onChange();
              } } });
            return el('div', { class: 'campo' + (cls ? ' ' + cls : '') }, [el('label', { for: key + '-' + suf, text: label }), inp]);
          };
          var togli = fig.length > 1 ? el('button', { type: 'button', class: 'link-danger fig-togli', title: 'Togli la figura',
            'aria-label': 'Togli la figura ' + (f.profilo || k + 1), text: 'Togli', on: { click: function () {
              update(s.id, function (x) { x.figure.splice(k, 1); x.oreAuto = false; });
              refresh(s.id);
            } } }) : null;
          showF();
          box.appendChild(el('div', { class: 'campi fig-riga' }, [
            el('div', { class: 'campo' }, [el('label', { for: 'profilo-' + suf, text: 'Profilo' }), sel]),
            num('tariffa', 'Tariffa (€/h)', '0.01'), num('oreMin', 'Ore min', '0.5', 'corto'), num('oreMax', 'Ore max', '0.5', 'corto'),
            impF, togli]));
        });
        if (fig.length < Math.min(10, profili.length)) {
          box.appendChild(el('button', { type: 'button', class: 'link', id: 'addFig-' + s.id, text: '+ Aggiungi figura', on: { click: function () {
            update(s.id, function (x) { x.figure.push({ profilo: '', tariffa: '', oreMin: '', oreMax: '' }); x.oreAuto = false; });
            refresh(s.id);
          } } }));
        }
        return box;
      }
      function showBudget() {
        var cur = cfgOf(s.id) || c, r = rigaServizio(cur);
        budget.className = 'budget' + (r.vuoto ? ' vuoto' : '');
        budget.textContent = r.errore ? '⚠ ' + r.errore : r.vuoto ? 'Importo da inserire'
          : (cur.modalita === 'Corpo' ? 'Totale servizio: ' : 'Budget stimato: ') + fmtRange(r.min, r.max) +
            (r.sconto ? ' (sconto ' + NUM.format(r.sconto) + '%)' : '');
        var head = root.querySelector('[data-imp="' + CSS.escape(s.id) + '"]');
        if (head) { head.textContent = r.errore ? '⚠ ' + r.errore : r.vuoto ? 'importo da inserire' : fmtRange(r.min, r.max); }
      }
    }
    return { card: card, refresh: refresh, byId: byId };
  }

  /** Importo netto di una riga (anteprima: il server ricalcola): lordo − sconto %. */
  function rigaServizio(cfg) {
    var r = importoServizio(cfg);
    if (r.vuoto || r.errore) return r;
    var sc = numOrNull(cfg.sconto);
    if (isNaN(sc) || sc > 100) return { errore: 'Sconto non valido' };
    sc = sc || 0;
    return { min: Math.round(r.min * (1 - sc / 100) * 100) / 100, max: Math.round(r.max * (1 - sc / 100) * 100) / 100, sconto: sc };
  }

  /** Totali per entità e complessivi come sul server (decisione V11). al = {cpa, iva, cpaEntita}. */
  function calcolaTotali(d, byId, al) {
    var perEnt = {}, ordine = [], daCompletare = 0;
    var r2 = function (n) { return Math.round(n * 100) / 100; };
    Object.keys(d.servizi || {}).forEach(function (id) {
      var s = byId[id];
      if (!s) return;
      var r = rigaServizio(d.servizi[id]);
      if (!perEnt[s.entita]) { perEnt[s.entita] = { subMin: 0, subMax: 0, n: 0 }; ordine.push(s.entita); }
      perEnt[s.entita].n++;
      if (r.vuoto || r.errore) { daCompletare++; return; }
      perEnt[s.entita].subMin += r.min; perEnt[s.entita].subMax += r.max;
    });
    var st = numOrNull(d.scontoTotale);
    st = isNaN(st) || st > 100 ? 0 : (st || 0);
    var tot = { subMin: 0, subMax: 0, impMin: 0, impMax: 0, cpaMin: 0, cpaMax: 0, ivaMin: 0, ivaMax: 0, totMin: 0, totMax: 0 };
    var docs = ordine.map(function (en) {
      var e = perEnt[en], x = { entita: en, n: e.n };
      x.subMin = r2(e.subMin); x.subMax = r2(e.subMax);
      x.impMin = r2(x.subMin * (1 - st / 100)); x.impMax = r2(x.subMax * (1 - st / 100));
      x.cpa = (al.cpaEntita || []).indexOf(en) >= 0 ? al.cpa : 0;
      x.cpaMin = r2(x.impMin * x.cpa / 100); x.cpaMax = r2(x.impMax * x.cpa / 100);
      x.ivaMin = r2((x.impMin + x.cpaMin) * al.iva / 100); x.ivaMax = r2((x.impMax + x.cpaMax) * al.iva / 100);
      x.totMin = r2(x.impMin + x.cpaMin + x.ivaMin); x.totMax = r2(x.impMax + x.cpaMax + x.ivaMax);
      Object.keys(tot).forEach(function (k) { tot[k] = r2(tot[k] + x[k]); });
      return x;
    });
    return { docs: docs, tot: tot, scontoTotale: st, daCompletare: daCompletare };
  }

  // ------------------------------------------------------------------ passo Servizi (scelta)
  function stepServizi(draft) {
    if (!draft.pillar || !draft.pillar.nome) return prerequisito('Scegli prima il pillar del preventivo.', 0, 'Vai a Pillar');
    if (!draft.ambiti || !draft.ambiti.length) return prerequisito('Scegli prima almeno un ambito.', 2, 'Vai ad Ambito');
    var box = el('div', { class: 'pillar-box', id: 'serviziBox' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    var riep = el('div', { class: 'riepilogo', id: 'riepilogo', 'aria-live': 'polite' });
    conCatalogo(draft, box, function (data) {
      var d0 = loadDraft(), byId = {};
      data.servizi.forEach(function (s) { byId[s.id] = s; });
      var tolti = Object.keys(d0.servizi || {}).filter(function (id) { return !byId[id]; });
      if (tolti.length) { tolti.forEach(function (id) { delete d0.servizi[id]; }); saveDraft(d0); }
      var amb = ambitiScelti(d0.ambiti, gruppiAmbiti(data));
      var ui = serviziUI(data, box, { modo: 'scelta', onChange: riepilogo });
      var parts = [el('p', { class: 'hint', text: 'Spunta i servizi da includere e inserisci gli importi. Potrai rifinire tutto nella pagina Preventivo.' })];
      if (tolti.length) parts.push(el('p', { class: 'avviso', text: 'Il catalogo è stato aggiornato: ' + tolti.length +
        (tolti.length === 1 ? ' servizio scelto non è più disponibile ed è stato tolto.' : ' servizi scelti non sono più disponibili e sono stati tolti.') }));
      amb.forEach(function (a) {
        parts.push(el('div', { class: 'amb-gruppo', 'data-ambito': a }, [el('h2', { class: 'amb-titolo', text: a })].concat(
          data.servizi.filter(function (s) { return chiaveServizio(s) === a; }).map(ui.card))));
      });
      parts.push(riep);
      box.replaceChildren.apply(box, parts);
      riepilogo();

      function riepilogo() {
        var d = loadDraft(), t = calcolaTotali(d, byId, state.aliquote || { cpa: 4, iva: 22, cpaEntita: ['SLB'] });
        var voce = function (lab, val) { return el('div', { class: 'r-voce' }, [el('span', { class: 'r-lab', text: lab }), el('span', { class: 'r-val', text: val })]); };
        var n = Object.keys(d.servizi || {}).filter(function (id) { return byId[id]; }).length;
        var items = [voce('Servizi', String(n)), voce('Imponibile', fmtRange(t.tot.impMin, t.tot.impMax)), voce('Totale con CPA e IVA', fmtRange(t.tot.totMin, t.tot.totMax))];
        items[1].classList.add('det');
        var note = [];
        if (t.daCompletare) note.push(t.daCompletare + (t.daCompletare === 1 ? ' servizio senza importo valido' : ' servizi senza importo valido'));
        if (t.docs.length > 1) note.push('Servizi di ' + t.docs.map(function (x) { return x.entita; }).join(' e ') + ': all\'emissione si generano preventivi collegati');
        note.push('Anteprima: il calcolo definitivo lo fa il server');
        items.push(el('span', { class: 'r-nota', text: note.join(' · ') }));
        riep.replaceChildren.apply(riep, items);
      }
    });
    return [box];
  }

  // ------------------------------------------------------------------ editor delle note
  var NOTE_MAX = 1000;
  var NOTE_TAGS = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', UL: 'ul', LI: 'li', BR: 'br', P: 'p', DIV: 'p' };

  function escText(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  /** HTML ripulito da un nodo (solo i tag ammessi, senza attributi). */
  function cleanNote(node) {
    var out = '';
    node.childNodes.forEach(function (c) {
      if (c.nodeType === 3) { out += escText(c.nodeValue); return; }
      if (c.nodeType !== 1 || c.nodeName === 'SCRIPT' || c.nodeName === 'STYLE') return;
      var t = NOTE_TAGS[c.nodeName];
      if (t === 'br') { out += '<br>'; return; }
      out += t ? '<' + t + '>' + cleanNote(c) + '</' + t + '>' : cleanNote(c);
    });
    return out;
  }

  function noteDaBozza(html) {
    var doc = new DOMParser().parseFromString('<body>' + (html || '') + '</body>', 'text/html');
    return cleanNote(doc.body);
  }

  function editorNote(draft, sola) {
    var ed = el('div', { class: 'note-editor', id: 'noteEditor', contenteditable: sola ? 'false' : 'true', role: 'textbox', 'aria-multiline': 'true',
      'aria-label': 'Note del preventivo', spellcheck: 'true' });
    ed.innerHTML = noteDaBozza(draft.note);
    var cnt = el('p', { class: 'status', id: 'noteContatore', role: 'status' });
    function cmd(c, label, title) {
      return el('button', { type: 'button', class: 'tb', title: title, 'aria-label': title, text: label,
        on: { mousedown: function (e) { e.preventDefault(); }, click: function () { ed.focus(); document.execCommand(c, false, null); salva(); } } });
    }
    function conta() {
      var n = ed.textContent.length;
      cnt.textContent = n + ' / ' + NOTE_MAX + ' caratteri' + (n > NOTE_MAX ? ' – troppo lungo: accorcia il testo' : '');
      cnt.className = 'status' + (n > NOTE_MAX ? ' over' : '');
    }
    function salva() {
      conta();
      var d = loadDraft();
      d.note = ed.textContent.replace(/[\s ]/g, '') ? cleanNote(ed) : '';
      saveDraft(d);
    }
    ed.addEventListener('input', salva);
    ed.addEventListener('paste', function (e) {   // incolla solo testo: niente stili da Word o dal web
      e.preventDefault();
      document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
    });
    setTimeout(conta, 0);
    return el('div', { class: 'blocco-note' }, [
      sola ? el('span', {}) : el('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Formattazione' }, [
        cmd('bold', 'G', 'Grassetto'), cmd('italic', 'C', 'Corsivo'), cmd('underline', 'S', 'Sottolineato'),
        cmd('insertUnorderedList', '• Elenco', 'Elenco puntato')]),
      ed, cnt]);
  }

  // ------------------------------------------------------------------ pagina unica del preventivo (decisioni V7–V15)
  var PASSI = { pillar: 0, cliente: 1, ambito: 2, servizi: 3, preventivo: 4, studio: 4, note: 4 };
  var CAMPI_CLIENTE = [['denominazione', 'Ragione sociale / nome'], ['indirizzo', 'Indirizzo'], ['cap', 'CAP'], ['citta', 'Comune'],
    ['provincia', 'Provincia'], ['paese', 'Paese'], ['piva', 'Partita IVA'], ['cf', 'Codice fiscale'], ['email', 'E-mail'], ['telefono', 'Telefono']];

  function stepPreventivo(draft) {
    if (!draft.pillar || !draft.pillar.nome) return prerequisito('Scegli prima il pillar del preventivo.', 0, 'Vai a Pillar');
    var sola = !modificabileDraft(draft);
    var box = el('div', { class: 'pagina', id: 'paginaBox' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    var idc = draft.cliente && draft.cliente.id;
    // dati già in memoria (bootstrap, apertura, passi precedenti) → nessuna attesa; altrimenti una chiamata
    var pStudio = state.studio ? Promise.resolve({ ok: true, data: state.studio })
      : api('studio.dati').then(function (r) { if (r.ok) state.studio = r.data; return r; });
    var pCli = !idc ? Promise.resolve({ ok: true, data: null }) : state.clienti[idc] ? Promise.resolve({ ok: true, data: state.clienti[idc] })
      : api('clienti.get', { id: idc }).then(function (r) { if (r.ok) state.clienti[idc] = r.data; return r; });
    Promise.all([serviziPillar(draft.pillar.nome), pStudio, pCli])
      .then(function (rs) {
        var bad = rs.filter(function (r) { return !r.ok; })[0];
        if (bad && bad.error !== 'NOT_FOUND') { box.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(bad.error) })); return; }
        if (rs[0].ok === false) { box.replaceChildren.apply(box, prerequisito('Il pillar scelto non è più disponibile.', 0, 'Vai a Pillar')); return; }
        costruisci(rs[0].data, rs[1].data, rs[2].ok ? rs[2].data : null);
      });
    return [box];

    function costruisci(data, studio, cli) {
      state.aliquote = studio.aliquote;
      var d = loadDraft(), m = d.meta || {};
      var fs = el('fieldset', { class: 'pagina-campi', disabled: sola ? 'disabled' : null });
      var riep = el('div', { class: 'card riep-card', id: 'riepilogo' });
      var esito = el('div', { id: 'esito' });
      var docs = el('div', { id: 'documenti' });
      var aggiornaTotali = function () { totali(); };
      var ui = serviziUI(data, box, { modo: 'fisarmonica', onChange: aggiornaTotali });
      var byId = ui.byId;
      var upd = function (fn) { var x = loadDraft(); fn(x); saveDraft(x); };
      var input = function (id, label, val, onInput, attrs) {
        var a = Object.assign({ id: id, value: val || '', on: { input: function () { onInput(inp.value); } } }, attrs || {});
        var inp = el('input', a);
        return el('div', { class: 'campo' }, [el('label', { for: id, text: label }), inp]);
      };

      // --- cliente (dati correggibili sul preventivo, V10)
      var cardCli = el('div', { class: 'card sez', id: 'sezCliente' }, [el('div', { class: 'sez-tit' }, [el('h2', { text: 'Cliente' }),
        sola ? el('span', {}) : el('button', { type: 'button', class: 'link', text: 'Cambia cliente', on: { click: function () { setStep(1); } } })])]);
      if (!cli) {
        cardCli.appendChild(el('p', { class: 'avviso', text: idc ? 'Il cliente scelto non è più in anagrafica.' : 'Nessun cliente scelto.' }));
        if (!sola) cardCli.appendChild(el('button', { type: 'button', class: 'primary', text: 'Scegli il cliente', on: { click: function () { setStep(1); } } }));
      } else {
        var base = { denominazione: cli.denominazione, indirizzo: cli.indirizzo, cap: cli.cap, citta: cli.citta, provincia: cli.provincia,
          paese: cli.paese, piva: cli.piva, cf: cli.cf, email: cli.email, telefono: cli.telefono };
        var ov = (d.cliente && d.cliente.dati) || {};
        var griglia = el('div', { class: 'griglia-cli' }, CAMPI_CLIENTE.map(function (f) {
          var val = Object.prototype.hasOwnProperty.call(ov, f[0]) ? ov[f[0]] : base[f[0]];
          return input('cli-' + f[0], f[1], val, function (v) {
            upd(function (x) {
              x.cliente = x.cliente || { id: idc };
              x.cliente.dati = x.cliente.dati || {};
              if (v === (base[f[0]] || '')) delete x.cliente.dati[f[0]]; else x.cliente.dati[f[0]] = v;
            });
          }, { maxlength: '200', class: f[0] === 'denominazione' ? 'lungo' : null });
        }));
        cardCli.appendChild(griglia);
        cardCli.appendChild(el('p', { class: 'nota', text: 'Le correzioni valgono solo per questo preventivo: l\'anagrafica clienti non cambia.' }));
        if (cli.referenti.length) {
          var sel = el('select', { id: 'clienteReferente', on: { change: function () { upd(function (x) { x.referente = sel.value; }); } } },
            [el('option', { value: '', text: '— nessun referente —' })].concat(cli.referenti.map(function (r) {
              return el('option', { value: r.id, text: [r.cognome, r.nome].filter(Boolean).join(' ') + (r.email ? ' · ' + r.email : '') });
            })));
          sel.value = d.referente || '';
          cardCli.appendChild(el('div', { class: 'campo' }, [el('label', { for: 'clienteReferente', text: 'Alla cortese attenzione di' }), sel]));
        }
      }

      // --- dati documento
      var ogDefault = 'Proposta di servizi professionali – ' + d.pillar.nome;
      var cardDoc = el('div', { class: 'card sez', id: 'sezDocumento' }, [el('div', { class: 'sez-tit' }, [el('h2', { text: 'Dati documento' })]),
        el('dl', { class: 'dati' }, [
          el('dt', { text: 'Numero' }), el('dd', { text: m.numero ? m.numero + (Number(m.rev) > 1 ? ' Rev ' + m.rev : '') : 'assegnato all\'emissione' }),
          el('dt', { text: 'Data emissione' }), el('dd', { text: m.emessoIl ? m.emessoIl.split('-').reverse().join('/') : '—' }),
          el('dt', { text: 'Stato' }), el('dd', {}, [badgeStato(m.stato || 'Bozza')]),
          el('dt', { text: 'Pillar' }), el('dd', {}, [d.pillar.nome + ' ', sola ? '' : el('button', { type: 'button', class: 'link', text: 'cambia', on: { click: function () { setStep(0); } } })])]),
        input('oggetto', 'Oggetto (nel PDF)', d.oggetto, function (v) { upd(function (x) { x.oggetto = v; }); }, { maxlength: '200', placeholder: ogDefault }),
        input('oggettoInterno', 'Oggetto interno (non nel PDF)', d.oggettoInterno, function (v) { upd(function (x) { x.oggettoInterno = v; }); },
          { maxlength: '200', placeholder: 'Facoltativo, per ritrovarlo nell\'elenco' })]);

      // --- Studio: carta intestata, firma, pagamento (V12)
      var ents = [];
      Object.keys(d.servizi || {}).forEach(function (id) { var s = byId[id]; if (s && ents.indexOf(s.entita) < 0) ents.push(s.entita); });
      var cardStudio = el('div', { class: 'card sez', id: 'sezStudio' }, [el('div', { class: 'sez-tit' }, [el('h2', { text: 'Studio' })])]);
      if (!ents.length) cardStudio.appendChild(el('p', { class: 'hint', text: 'Scegli i servizi: l\'entità che emette dipende dai servizi.' }));
      if (ents.length > 1) cardStudio.appendChild(el('p', { class: 'avviso', text: 'Servizi di ' + ents.join(' e ') + ': all\'emissione si generano ' + ents.length + ' preventivi collegati.' }));
      ents.forEach(function (en) {
        var e = studio.entita.filter(function (x) { return x.ENTITA === en; })[0] || { ENTITA: en, mancanti: ['tutti i dati'] };
        var pg = (d.pagamento && d.pagamento[en]) || {};
        var bloc = el('div', { class: 'ent-card', 'data-entita': en }, [el('strong', { text: e.RAGIONE_SOCIALE || en }),
          el('span', { class: 'nota', text: [e.SEDE_LEGALE, e.PIVA ? 'P.IVA ' + e.PIVA : ''].filter(Boolean).join(' · ') })]);
        if (e.mancanti && e.mancanti.length) bloc.appendChild(el('p', { class: 'avviso', text: 'Dati incompleti (' + e.mancanti.join(', ') + '): l\'emissione è bloccata finché l\'amministratore non li completa.' }));
        var setPag = function (k) { return function (v) { upd(function (x) { x.pagamento = x.pagamento || {}; x.pagamento[en] = x.pagamento[en] || {}; x.pagamento[en][k] = v; }); }; };
        bloc.appendChild(input('pag-' + en.replace(/\W/g, ''), 'Modalità di pagamento', pg.testo !== undefined ? pg.testo : e.PAGAMENTO, setPag('testo'), { maxlength: '300' }));
        bloc.appendChild(input('iban-' + en.replace(/\W/g, ''), 'IBAN', pg.iban !== undefined ? pg.iban : e.IBAN, setPag('iban'), { maxlength: '40' }));
        cardStudio.appendChild(bloc);
      });
      var cap = studio.capofila || {};
      cardStudio.appendChild(el('p', { class: 'nota', text: 'Firma per lo Studio: ' + (cap.head || 'head non indicato') + (cap.dipNome ? ' (' + cap.dipNome + ')' : '') }));

      // --- servizi a fisarmonica
      var sel2 = Object.keys(d.servizi || {});
      var tolti = sel2.filter(function (id) { return !byId[id]; });
      var lista = data.servizi.filter(function (s) { return sel2.indexOf(s.id) >= 0; });
      var sezSrv = el('div', { class: 'card sez', id: 'sezServizi' }, [el('div', { class: 'sez-tit' }, [el('h2', { text: 'Servizi (' + lista.length + ')' }),
        sola ? el('span', {}) : el('button', { type: 'button', class: 'link', text: 'Aggiungi o togli servizi', on: { click: function () { setStep(3); } } })])]);
      if (tolti.length) sezSrv.appendChild(el('p', { class: 'avviso', text: 'Servizi non più nel catalogo pubblicato: ' + tolti.join(', ') + '. Toglili dal passo Servizi.' }));
      if (!lista.length) sezSrv.appendChild(el('p', { class: 'hint', text: 'Nessun servizio scelto.' }));
      lista.forEach(function (s) { sezSrv.appendChild(ui.card(s)); });

      // --- note
      var sezNote = el('div', { class: 'card sez', id: 'sezNote' }, [el('div', { class: 'sez-tit' }, [el('h2', { text: 'Note' })]),
        el('p', { class: 'hint', text: 'Compaiono nel PDF: validità dell\'offerta, tempi, condizioni particolari.' }), editorNote(d, sola)]);

      // campi disabilitati in sola lettura; il riepilogo con le azioni (Duplica, stato…) resta fuori dal fieldset
      fs.appendChild(el('div', { class: 'tre-col' }, [cardCli, cardDoc, cardStudio]));
      var fs2 = el('fieldset', { class: 'pagina-campi', disabled: sola ? 'disabled' : null }, [sezSrv, sezNote]);
      box.replaceChildren(fs, el('div', { class: 'due-col' }, [el('div', { class: 'col-princ' }, [fs2]), el('div', { class: 'col-lat' }, [riep])]),
        esito, docs, storicoSez());
      totali();
      if (m.numero) mostraArchiviati();
      // dopo ogni salvataggio: azioni aggiornate (es. "Emetti Rev N" appena il preventivo emesso viene modificato)
      state.onSalvato = function () {
        var mm = loadDraft().meta || {};
        if (mm.daRiemettere && !document.querySelector('.wiz-tit .b-riem')) {
          var tit = document.querySelector('.wiz-tit');
          if (tit) tit.appendChild(el('span', { class: 'badge b-warn b-riem', text: 'modifiche da emettere' }));
        }
        totali();
      };

      // --- riepilogo con azioni
      function totali() {
        var x = loadDraft(), t = calcolaTotali(x, byId, studio.aliquote || { cpa: 4, iva: 22, cpaEntita: ['SLB'] });
        var riga = function (lab, val, cls) { return el('div', { class: 'r-riga' + (cls ? ' ' + cls : '') }, [el('span', { text: lab }), el('span', { class: 'imp', text: val })]); };
        var sc = el('input', { type: 'number', id: 'scontoTotale', min: '0', max: '100', step: '0.5', value: x.scontoTotale || '', disabled: sola ? 'disabled' : null,
          on: { input: function () { upd(function (y) { y.scontoTotale = sc.value; }); totali(); } } });
        var corpo = [el('h2', { text: 'Riepilogo' }),
          riga('Totale servizi', fmtRange(t.tot.subMin, t.tot.subMax)),
          el('div', { class: 'r-riga' }, [el('label', { for: 'scontoTotale', text: 'Sconto sul totale %' }), sc]),
          riga('Imponibile', fmtRange(t.tot.impMin, t.tot.impMax))];
        t.docs.forEach(function (dd) {
          if (dd.cpa) corpo.push(riga('CPA ' + NUM.format(dd.cpa) + '%' + (t.docs.length > 1 ? ' (' + dd.entita + ')' : ''), fmtRange(dd.cpaMin, dd.cpaMax)));
        });
        corpo.push(riga('IVA ' + NUM.format((studio.aliquote || {}).iva || 22) + '%', fmtRange(t.tot.ivaMin, t.tot.ivaMax)));
        corpo.push(riga('Totale', fmtRange(t.tot.totMin, t.tot.totMax), 'grande'));
        if (t.daCompletare) corpo.push(el('p', { class: 'avviso', text: t.daCompletare + (t.daCompletare === 1 ? ' servizio senza importo valido.' : ' servizi senza importo valido.') }));
        corpo.push(el('p', { class: 'nota', text: 'Anteprima dei totali: all\'emissione il server ricontrolla e ricalcola.' }));
        corpo.push(azioni());
        riep.replaceChildren.apply(riep, corpo);
      }

      function azioni() {
        var m = loadDraft().meta || {};
        var msg = el('p', { class: 'msg', role: 'alert', id: 'azioniMsg' });
        var bt = [];
        var mk = function (txt, id, cls, fn) { var b = el('button', { type: 'button', id: id, class: cls || '', text: txt }); b.addEventListener('click', function () { busy(b, msg, fn); }); return b; };
        if (!sola) {
          bt.push(mk('Anteprima PDF', 'btnAnteprima', '', anteprima));
          if (!m.numero || m.daRiemettere) bt.push(mk(m.numero ? 'Emetti Rev ' + (Number(m.rev) + 1) : 'Emetti preventivo', 'btnEmetti', 'primary', emetti));
        }
        if (m.stato === 'Da approvare' && !m.bloccatoDa) {
          bt.push(mk('Approvato dal cliente', 'btnApprovato', 'ok-btn', function () { return cambiaStato('Approvato'); }));
          bt.push(mk('Rifiutato', 'btnRifiutato', 'ko-btn', function () { return cambiaStato('Rifiutato'); }));
        }
        if (d.id) bt.push(mk('Duplica', 'btnDuplica', '', function () {
          return confermaUscita('passi alla copia').then(function (ok) {
            if (!ok) return;
            return api('preventivo.duplica', { id: d.id }).then(function (r) {
              if (!r.ok) { msg.textContent = errText(r.error); return; }
              return apriPreventivo(r.data.id, true);
            });
          });
        }));
        if (d.id && !m.bloccatoDa && (m.stato !== 'Approvato' || (state.user && state.user.profilo === 'admin'))) bt.push(mk('Elimina', 'btnElimina', 'link-danger', function () {
          if (!window.confirm('Sei sicuro di voler eliminare questo preventivo? Non sarà più visibile nell\'elenco.')) return Promise.resolve();
          return api('preventivo.elimina', { id: d.id }).then(function (r) {
            if (!r.ok) { msg.textContent = errText(r.error); return; }
            azzeraLavoro();
            go('lista');
          });
        }));
        return el('div', { class: 'azioni-prev' }, [el('div', { class: 'az-btn' }, bt), msg]);
      }

      function mostraEsito(v, titolo) {
        if (v.errori && v.errori.length) {
          esito.replaceChildren(el('div', { class: 'card' }, [el('p', { class: 'avviso', id: 'verificaEsito', text: titolo }),
            el('ul', { class: 'errori', id: 'verificaErrori' }, v.errori.map(function (e) {
              return el('li', {}, [el('span', { text: e.msg }), ' ',
                PASSI[e.passo] !== undefined && PASSI[e.passo] !== 4 ? el('button', { type: 'button', class: 'link', text: 'Vai al passo', on: { click: function () { setStep(PASSI[e.passo]); } } }) : ''
              ]);
            }))]));
          esito.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return false;
        }
        esito.replaceChildren();
        return true;
      }

      function anteprima() {
        return salvaOra().then(function (ok) {
          if (!ok) return;
          return api('preventivo.anteprima', { id: loadDraft().id }).then(function (r) {
            if (!r.ok) { esito.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(r.error) })); return; }
            if (!mostraEsito(r.data, 'Prima di emettere correggi questi punti:')) return;
            docs.replaceChildren.apply(docs, r.data.documenti.map(function (x) { return documentoView(x, false); }));
            docs.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        });
      }

      function emetti() {
        var ver = loadDraft().meta || {};
        if (!window.confirm(ver.numero ? 'Emettere la revisione ' + (Number(ver.rev) + 1) + ' del preventivo ' + ver.numero + '?'
          : 'Emettere il preventivo? Verrà assegnato il numero e archiviato il PDF.')) return Promise.resolve();
        return salvaOra().then(function (ok) {
          if (!ok) return;
          var x = loadDraft();
          return api('preventivo.emetti', { id: x.id, versione: x.versione }).then(function (r) {
            if (!r.ok) { esito.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(r.error) })); return; }
            if (!r.data.emesso) { mostraEsito(r.data, 'Il preventivo non è stato emesso: correggi questi punti.'); return; }
            var y = loadDraft();
            y.meta = metaDa(r.data);
            saveDraft(y);
            state.documenti = r.data.documenti;
            render();
          });
        });
      }

      function cambiaStato(nuovo) {
        var motivo = '';
        if (!window.confirm('Segnare il preventivo come "' + nuovo + '"? Dopo non sarà più modificabile.')) return Promise.resolve();
        if (nuovo === 'Rifiutato') motivo = window.prompt('Motivo del rifiuto (facoltativo):', '') || '';
        var x = loadDraft();
        var pr = x.id && modificabileDraft(x) ? salvaOra() : Promise.resolve();
        return pr.then(function () { return api('preventivo.stato', { id: x.id, stato: nuovo, motivo: motivo }); }).then(function (r) {
          if (!r.ok) { esito.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(r.error) })); return; }
          var y = loadDraft(); y.meta = metaDa(r.data); saveDraft(y);
          render();
        });
      }

      function mostraArchiviati() {
        var pr = state.documenti && state.documenti.length ? Promise.resolve({ ok: true, data: { documenti: state.documenti } })
          : api('preventivo.documenti', { id: d.id });
        pr.then(function (r) {
          if (!r.ok) return;
          state.documenti = r.data.documenti;
          docs.replaceChildren.apply(docs, [el('h2', { class: 'sez-h', text: 'Documenti emessi' })].concat(r.data.documenti.map(function (x) { return documentoView(x, true); })));
        });
      }

      function storicoSez() {
        var body = el('div', { class: 'storico-body' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
        var det = el('details', { class: 'card storico', id: 'storico' }, [el('summary', { text: 'Storico delle modifiche' }), body]);
        det.addEventListener('toggle', function () {
          if (!det.open || !d.id) { if (!d.id) body.replaceChildren(el('p', { class: 'hint', text: 'Il preventivo non è ancora salvato.' })); return; }
          api('preventivo.storico', { id: d.id }).then(function (r) {
            if (!r.ok) { body.replaceChildren(el('p', { class: 'msg', text: errText(r.error) })); return; }
            var rows = r.data.righe.slice().reverse();
            body.replaceChildren(el('div', { class: 'tab-wrap' }, [el('table', { class: 'tab-storico' }, [
              el('thead', {}, [el('tr', {}, ['Quando', 'Chi', 'Azione', 'Campo', 'Prima', 'Dopo'].map(function (h) { return el('th', { text: h }); }))]),
              el('tbody', {}, rows.map(function (x) {
                return el('tr', {}, [x.ts, x.utente, x.azione + (x.rev ? ' (Rev ' + x.rev + ')' : ''), x.campo, x.prima, x.dopo].map(function (v) { return el('td', { text: v || '' }); }));
              }))])]));
          });
        });
        return det;
      }
    }
  }

  /** Riquadro di un documento: anteprima A4 (iframe) + azioni. */
  function documentoView(doc, definitivo) {
    var frame = el('iframe', { class: 'doc-frame', title: 'Anteprima ' + (doc.numero || doc.entita), srcdoc: doc.html });
    var stampa = el('button', { type: 'button', class: definitivo ? 'primary' : '', text: definitivo ? 'Salva PDF / Stampa' : 'Anteprima di stampa',
      on: { click: function () { frame.contentWindow.focus(); frame.contentWindow.print(); } } });
    var az = [stampa];
    if (definitivo && doc.pdf) {
      var msg = el('span', { class: 'status' });
      var dl = el('button', { type: 'button', text: 'Copia d\'archivio (Drive)', on: { click: function () {
        busy(dl, msg, function () {
          return api('preventivo.pdf', { id: loadDraft().id, numero: doc.numero }).then(function (r) {
            if (!r.ok) { msg.textContent = errText(r.error); return; }
            var bin = atob(r.data.base64), a = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
            var url = URL.createObjectURL(new Blob([a], { type: 'application/pdf' }));
            var link = el('a', { href: url, download: r.data.nome });
            document.body.appendChild(link); link.click(); link.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
          });
        });
      } } });
      az.push(dl, msg);
    }
    return el('div', { class: 'doc', 'data-numero': doc.numero || '' }, [
      el('div', { class: 'doc-head' }, [el('h2', { text: (doc.numero ? doc.numero + ' · ' : 'Anteprima · ') + doc.entita }),
        el('div', { class: 'inline-actions' }, az)]),
      frame]);
  }

  // ------------------------------------------------------------------ passo Cliente
  // Nella bozza (sessionStorage) restano solo gli ID scelti, mai i dati del cliente.
  function stepCliente(draft) {
    if (state.cliente.form && window.PRV_CLIENTI) return [formCliente(state.cliente.form)];
    return draft.cliente && draft.cliente.id ? clienteScelto(draft) : clienteRicerca();
  }

  /** Practice delle aree scelte (chiavi "Practice › Ambito"): proposte come Aree di interesse (D8). */
  function practiceBozza() {
    var out = [];
    (loadDraft().ambiti || []).forEach(function (k) {
      var p = String(k).indexOf(SEP_PRACTICE) > 0 ? String(k).split(SEP_PRACTICE)[0] : '';
      if (p && out.indexOf(p) < 0) out.push(p);
    });
    return out;
  }

  /** Form "Nuovo cliente" / "Completa anagrafica" (public/clienti.js); a fine salvataggio il cliente è quello scelto. */
  function formCliente(f) {
    var box = el('div', { class: 'form-cliente', id: 'formCliente' });
    window.PRV_CLIENTI.form(box, {
      modo: f.modo, cliente: f.cliente || null, referenteId: loadDraft().referente || '', practice: practiceBozza(),
      onFatto: function (res) {
        var d = loadDraft();
        if (!d.cliente || d.cliente.id !== res.id) { d.cliente = { id: res.id }; d.referente = ''; }
        if (res.referente) d.referente = res.referente;
        saveDraft(d);
        state.cliente.form = null;
        state.cliente.dettaglio = null;
        delete state.clienti[res.id];
        render();
      },
      onAnnulla: function () { state.cliente.form = null; render(); }
    });
    return box;
  }

  function clienteRicerca() {
    var cs = state.cliente;
    var status = el('p', { class: 'status', id: 'clienteStatus', role: 'status' });
    var list = el('ul', { class: 'results', id: 'clienteRisultati' });
    var input = el('input', { type: 'search', id: 'clienteQ', autocomplete: 'off', spellcheck: 'false', maxlength: '80',
      placeholder: 'es. Rossi, Alfa Srl, 01234567897, nome@azienda.it', value: cs.q,
      on: { input: function () { cs.q = input.value; schedule(); } } });

    function schedule() {
      clearTimeout(cs.timer);
      var q = cs.q.trim();
      if (q.replace(/[^0-9a-zA-ZÀ-ÿ]/g, '').length < 2) { list.replaceChildren(); status.textContent = ''; return; }
      status.textContent = 'Ricerca in corso…';
      cs.timer = setTimeout(function () { run(q); }, SEARCH_DELAY_MS);
    }

    function run(q) {
      var seq = ++cs.seq;
      api('clienti.search', { q: q }).then(function (r) {
        if (seq !== cs.seq) return;   // risposta superata da una ricerca più recente
        if (!r.ok) { list.replaceChildren(); status.textContent = errText(r.error); return; }
        var d = r.data;
        status.textContent = d.totale === 0 ? 'Nessun cliente trovato.' : d.totale > d.risultati.length
          ? 'Mostrati i primi ' + d.risultati.length + ' di ' + d.totale + ': aggiungi un termine per restringere.'
          : d.totale + (d.totale === 1 ? ' cliente trovato.' : ' clienti trovati.');
        list.replaceChildren.apply(list, d.risultati.map(function (c) {
          var meta = [c.citta, c.doc ? (c.tipo === 'persona' && c.doc.length === 16 ? 'CF ' : 'P.IVA ') + c.doc : '',
            c.tipo === 'persona' ? 'persona fisica' : '', c.cliente ? 'cliente con pratiche' : '',
            c.via ? 'referente: ' + c.via : ''].filter(Boolean).join(' · ');
          return el('li', {}, [el('button', { type: 'button', class: 'result', on: { click: function () { scegli(c.id); } } }, [
            el('span', { class: 'r-nome', text: c.nome || '(senza nome)' }), el('span', { class: 'r-meta', text: meta })
          ])]);
        }));
      });
    }

    function scegli(id) {
      var d = loadDraft();
      d.cliente = { id: id };
      d.referente = '';
      saveDraft(d);
      state.cliente.dettaglio = null;
      render();
    }

    if (cs.q.trim()) setTimeout(schedule, 0);
    return [
      el('label', { for: 'clienteQ', text: 'Cerca cliente' }), input,
      el('p', { class: 'hint', text: 'Nome, cognome, ragione sociale, P.IVA, codice fiscale o e-mail (anche di un referente).' }),
      status, list,
      el('div', { class: 'inline-actions' }, [el('span', { class: 'hint', text: 'Cliente non presente?' }),
        el('button', { type: 'button', id: 'btnNuovoCliente', text: 'Crea nuovo cliente', on: { click: function () {
          state.cliente.form = { modo: 'nuovo' }; render();
        } } })])
    ];
  }

  function clienteScelto(draft) {
    var box = el('div', { class: 'cliente-scelto', id: 'clienteScelto' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    var cambia = el('button', { type: 'button', id: 'btnCambiaCliente', text: 'Cambia cliente', on: { click: function () {
      var d = loadDraft();
      delete d.cliente;
      delete d.referente;
      saveDraft(d);
      state.cliente.dettaglio = null;
      render();
    } } });
    var cached = state.cliente.dettaglio;
    if (cached && cached.id === draft.cliente.id) fill(cached);
    else api('clienti.get', { id: draft.cliente.id }).then(function (r) {
      if (!r.ok) { box.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(r.error) })); return; }
      state.cliente.dettaglio = r.data;
      state.clienti[r.data.id] = r.data;
      fill(r.data);
    });

    function fill(c) {
      var rows = [
        ['Tipo', c.tipo === 'persona' ? 'Persona fisica' : 'Azienda'],
        ['Stato', c.cliente_elibra === 'Sì' ? 'Cliente con pratiche (eLibra)' : c.cliente_elibra === 'No'
          ? 'In anagrafica eLibra, senza pratiche' : 'Contatto HubSpot (non in eLibra)'],
        ['P.IVA', c.piva], ['Codice fiscale', c.cf],
        ['Indirizzo', [c.indirizzo, [c.cap, c.citta].filter(Boolean).join(' '), c.provincia, c.paese].filter(Boolean).join(', ')],
        ['E-mail', c.email], ['Telefono', c.telefono]
      ].filter(function (x) { return x[1]; });
      var dl = el('dl', { class: 'dati' }, [].concat.apply([], rows.map(function (x) {
        return [el('dt', { text: x[0] }), el('dd', { text: x[1] })];
      })));
      var parts = [el('h2', { text: c.denominazione || '(senza nome)' }), dl];
      // anagrafica incompleta per HubSpot (D11): avviso non bloccante + "Completa anagrafica"
      if (c.mancanti) {
        var refCur = loadDraft().referente || '';
        var manca = c.mancanti.cliente.concat(refCur && c.mancanti.referenti[refCur] ? c.mancanti.referenti[refCur].map(function (x) {
          return x + ' del contatto'; }) : []);
        var btnComp = el('button', { type: 'button', id: 'btnCompletaAnagrafica', text: 'Completa anagrafica', on: { click: function () {
          state.cliente.form = { modo: 'completa', cliente: c }; render();
        } } });
        parts.push(manca.length ? el('div', { class: 'avviso', id: 'avvisoAnagrafica' }, [
          el('p', { text: 'Anagrafica incompleta per HubSpot: mancano ' + manca.join(', ') + '.' }), btnComp])
          : el('div', { class: 'inline-actions' }, [btnComp]));
      }
      if (c.referenti.length) {
        var sel = el('select', { id: 'clienteReferente', on: { change: function () {
          var d = loadDraft(); d.referente = sel.value; saveDraft(d); fill(c);
        } } }, [el('option', { value: '', text: '— nessun referente —' })].concat(c.referenti.map(function (r) {
          return el('option', { value: r.id, text: [r.cognome, r.nome].filter(Boolean).join(' ') + (r.email ? ' · ' + r.email : '') });
        })));
        var cur = loadDraft().referente || '';
        if (c.referenti.some(function (r) { return r.id === cur; })) sel.value = cur;
        parts.push(el('label', { for: 'clienteReferente', text: 'Alla cortese attenzione di' }), sel);
      } else {
        parts.push(el('p', { class: 'hint', text: 'Nessun referente registrato per questo cliente.' }));
      }
      box.replaceChildren.apply(box, parts);
    }
    return [box, el('div', { class: 'inline-actions' }, [cambia])];
  }

  var STEP_VIEWS = { pillar: stepPillar, cliente: stepCliente, ambito: stepAmbito, servizi: stepServizi, preventivo: stepPreventivo };

  function setStep(i) {
    state.cliente.form = null;
    var d = loadDraft();
    d.step = i;
    saveDraft(d);
    render();
  }

  function render() {
    var box = document.getElementById('userBox');
    box.hidden = !state.user;
    document.getElementById('userName').textContent = state.user ? (state.user.nome + ' ' + state.user.cognome).trim() : '';
    var menu = document.getElementById('menuBox');
    menu.hidden = !state.user;
    document.getElementById('navCestino').hidden = !(state.user && state.user.profilo === 'admin');
    document.getElementById('navHubspot').hidden = !(state.user && state.user.profilo === 'admin');
    menu.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === state.view); });
    // tema del pillar solo dentro il preventivo; elenco, cestino e login in tema neutro
    applicaTema(state.user && state.view === 'home' ? (loadDraft().pillar || {}).nome : '');
    if (state.user && state.view === 'hubspot' && state.user.profilo === 'admin' && window.PRV_CLIENTI) {
      app.replaceChildren();
      window.PRV_CLIENTI.export(app);
      return;
    }
    if (state.user && (state.view === 'lista' || state.view === 'cestino') && window.PRV_LISTA) {
      app.replaceChildren();
      window.PRV_LISTA.render(app, { cestino: state.view === 'cestino', user: state.user });
      return;
    }
    app.replaceChildren(state.view === 'otp' ? viewOtp() : state.view === 'attesa' && token() ? viewAttesa()
      : state.view === 'home' && state.user ? viewHome() : viewLogin());
    var f = app.querySelector('input');
    if (f) f.focus();
  }

  function bootstrap() {
    return api('app.bootstrap').then(function (r) {
      if (!r.ok) return;
      state.user = r.data.user;
      state.attesaUtente = null;
      document.title = 'Preventivatore · Bacciardi Partners';
      accesso.vista = r.data.accesso || accesso.vista;
      state.server = r.data;
      if (r.data.pillar) state.pillar.data = r.data.pillar;      // niente chiamata al passo Pillar
      if (r.data.studio) state.studio = r.data.studio;           // niente chiamata nella pagina unica
      document.getElementById('versionInfo').textContent = 'web ' + WEB_VERSION + ' · server ' + r.data.version +
        (r.data.versioneCatalogo ? ' · catalogo ' + r.data.versioneCatalogo : '');
      go('home');
      aggiornaStatoSalva();
      avviaBattito();
    });
  }

  document.getElementById('menuBox').addEventListener('click', function (e) {
    var v = e.target && e.target.getAttribute && e.target.getAttribute('data-view');
    if (v && state.user) go(v);
  });

  /** Interfaccia per lista.js (tabella Preventivi): apertura di un preventivo nella pagina unica. */
  window.PRV = {
    api: api,
    apri: function (id) { return apriPreventivo(id); },
    frecciaPillar: frecciaPillar,
    vaiA: function (view) { go(view); }
  };

  document.getElementById('btnLogout').addEventListener('click', function () {
    confermaUscita('esci').then(function (ok) {
      if (!ok) return;
      var d = loadDraft();
      (d.id && modificabileDraft(d) ? api('preventivo.rilascia', { id: d.id }) : Promise.resolve())
        .then(function () { return api('auth.logout'); }).then(esciDalPortale);
    });
  });
  document.getElementById('vWeb').textContent = WEB_VERSION;

  // ricarica della scheda: con la sessione si rientra (se il posto è ancora nostro) o si torna in attesa
  if (token()) bootstrap().then(function () { if (!state.user && state.view !== 'attesa') render(); }); else render();
})();
