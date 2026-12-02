/* Preventivatore Bacciardi Partners – portale (fase 1, "in bianco").
 * JS vanilla, zero build. Macchina a viste: login → otp → home (stepper con i 7 passi del preventivo).
 * Tutte le chiamate passano da api() → POST /api/gas → Apps Script. I totali mostrati sono solo un'anteprima:
 * alla conferma il server ricontrolla e ricalcola tutto.
 */
(function () {
  'use strict';

  var WEB_VERSION = '0.7.0';
  var TOKEN_KEY = 'prv_token';        // sessionStorage: la sessione muore con la scheda
  var DRAFT_KEY = 'prv_draft_v1';     // localStorage: bozza del preventivo in corso

  // Passi del flusso concordato (SPEC v0.3 §1). Il login è il passo 0, fuori dallo stepper.
  var STEPS = [
    { id: 'pillar', label: 'Pillar' },
    { id: 'cliente', label: 'Cliente' },
    { id: 'ambito', label: 'Ambito' },
    { id: 'servizi', label: 'Servizi' },
    { id: 'note', label: 'Note' },
    { id: 'studio', label: 'Dati Studio' },
    { id: 'verifica', label: 'Verifica ed esporta' }
  ];

  var ERR = {
    BAD_REQUEST: 'Richiesta non valida.',
    FORBIDDEN: 'Operazione non consentita.',
    UNKNOWN_ACTION: 'Funzione non disponibile.',
    SESSION_EXPIRED: 'Sessione scaduta: accedi di nuovo.',
    EMAIL_INVALID: 'Indirizzo e-mail non valido.',
    DOMAIN_NOT_ALLOWED: 'Usa l\'indirizzo e-mail dello Studio.',
    RATE_LIMITED: 'Troppe richieste di codice. Riprova tra 15 minuti.',
    OTP_INVALID: 'Codice non corretto.',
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
    PILLAR_NON_DISPONIBILE: 'Il pillar scelto non è più disponibile: scegline un altro.',
    CATALOGO_NON_DISPONIBILE: 'Catalogo dei servizi non disponibile. Contatta l\'amministratore.'
  };

  var SEARCH_DELAY_MS = 350;

  var state = { view: 'login', email: '', user: null, server: null, step: 0,
    cliente: { q: '', seq: 0, timer: null, dettaglio: null }, pillar: { data: null },
    catalogo: { pillar: null, data: null }, documenti: null };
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
    (children || []).forEach(function (c) { n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }

  function token() { try { return sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
  function setToken(t) { try { t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY); } catch (e) {} }
  function loadDraft() { try { return JSON.parse(localStorage.getItem(DRAFT_KEY)) || {}; } catch (e) { return {}; } }
  function saveDraft(d) { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch (e) {} }

  function api(action, payload) {
    return fetch('/api/gas', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: action, payload: payload || {}, token: token() })
    }).then(function (r) { return r.json(); }, function () { return { ok: false, error: 'NETWORK' }; })
      .then(function (res) {
        if (!res || typeof res.ok !== 'boolean') return { ok: false, error: 'UPSTREAM_ERROR' };
        if (!res.ok && res.error === 'SESSION_EXPIRED') { setToken(null); state.user = null; go('login'); }
        return res;
      }, function () { return { ok: false, error: 'UPSTREAM_ERROR' }; });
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
  function apriPreventivo(id) {
    return api('preventivo.apri', { id: id }).then(function (r) {
      if (!r.ok) return r;
      var c = r.data.contenuto || {};
      var d = { id: r.data.id, versione: r.data.versione, meta: metaDa(r.data), step: 4 };
      ['pillar', 'ambiti', 'cliente', 'referente', 'oggetto', 'oggettoInterno', 'servizi', 'scontoTotale', 'note', 'pagamento']
        .forEach(function (k) { if (c[k] !== undefined) d[k] = c[k]; });
      saveDraft(d, true);
      state.catalogo.data = null;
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
          if (r.ok) go('otp'); else msg.textContent = errText(r.error);
        });
      });
    } } }, [
      el('h1', { text: 'Accesso' }),
      el('p', { class: 'hint', text: 'Inserisci la tua e-mail dello Studio: riceverai un codice di accesso.' }),
      el('label', { for: 'email', text: 'E-mail' }), input, btn, msg
    ]);
    return form;
  }

  function viewOtp() {
    var msg = el('p', { class: 'msg', role: 'alert' });
    var input = el('input', { type: 'text', id: 'otp', inputmode: 'numeric', autocomplete: 'one-time-code',
      maxlength: '6', pattern: '[0-9]{6}', required: 'required', placeholder: '000000' });
    var btn = el('button', { type: 'submit', class: 'primary', text: 'Accedi' });
    return el('form', { class: 'card narrow', novalidate: 'novalidate', on: { submit: function (e) {
      e.preventDefault();
      busy(btn, msg, function () {
        return api('auth.verifyOtp', { email: state.email, code: input.value.trim() }).then(function (r) {
          if (!r.ok) { msg.textContent = errText(r.error); return; }
          setToken(r.data.token);
          state.user = r.data.user;
          return bootstrap();
        });
      });
    } } }, [
      el('h1', { text: 'Codice di accesso' }),
      el('p', { class: 'hint', text: 'Se l\'indirizzo ' + state.email + ' è abilitato, ti abbiamo inviato un codice di 6 cifre.' }),
      el('label', { for: 'otp', text: 'Codice' }), input, btn, msg,
      el('button', { type: 'button', class: 'link', text: 'Usa un\'altra e-mail', on: { click: function () { go('login'); } } })
    ]);
  }

  function viewHome() {
    var draft = loadDraft();
    state.step = Math.min(Math.max(Number(draft.step) || 0, 0), STEPS.length - 1);
    var chiuso = !!draft.confermato;               // preventivo confermato: si vede solo l'ultimo passo
    if (chiuso) state.step = STEPS.length - 1;
    var s = STEPS[state.step];
    var nav = el('ol', { class: 'stepper' }, STEPS.map(function (st, i) {
      return el('li', { class: i === state.step ? 'current' : (i < state.step ? 'done' : '') }, [
        el('button', { type: 'button', 'aria-current': i === state.step ? 'step' : null, text: (i + 1) + '. ' + st.label,
          disabled: chiuso && i !== state.step ? 'disabled' : null, on: { click: function () { setStep(i); } } })
      ]);
    }));
    var prev = el('button', { type: 'button', text: '← Indietro', disabled: state.step === 0 || chiuso ? 'disabled' : null,
      on: { click: function () { setStep(state.step - 1); } } });
    var next = el('button', { type: 'button', class: 'primary', text: 'Avanti →',
      disabled: state.step === STEPS.length - 1 ? 'disabled' : null, on: { click: function () { setStep(state.step + 1); } } });
    return el('section', { class: 'wizard' }, [
      nav,
      el('div', { class: 'card step', 'data-step': s.id }, [el('h1', { text: s.label })].concat(
        STEP_VIEWS[s.id] ? STEP_VIEWS[s.id](draft) : [el('p', { class: 'placeholder', text: 'Passo in costruzione.' })])),
      el('div', { class: 'actions' }, [prev, next])
    ]);
  }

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
          'data-pillar': p.nome, on: { click: function () { scegli(p); } } }, [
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
  // Scelta multipla: gli ambiti filtrano i servizi del passo successivo. Nella bozza: d.ambiti = [nomi].
  function stepAmbito(draft) {
    if (!draft.pillar || !draft.pillar.nome) return prerequisito('Scegli prima il pillar del preventivo.', 0, 'Vai a Pillar');
    var box = el('div', { class: 'pillar-box', id: 'ambitoBox' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    conCatalogo(draft, box, function (data) {
      var sel = (loadDraft().ambiti || []).filter(function (a) { return data.ambiti.some(function (x) { return x.nome === a; }); });
      box.replaceChildren(
        el('p', { class: 'hint', text: 'Pillar ' + data.pillar + '. Scegli uno o più ambiti: nel passo successivo vedrai i servizi corrispondenti.' }),
        el('div', { class: 'ambiti', id: 'ambitoLista' }, data.ambiti.map(function (a) {
          return el('button', { type: 'button', class: 'ambito-card', 'aria-pressed': sel.indexOf(a.nome) >= 0 ? 'true' : 'false',
            'data-ambito': a.nome, on: { click: function () { toggle(a.nome); } } }, [
            el('span', { class: 'p-nome', text: a.nome }),
            el('span', { class: 'p-meta', text: a.nServizi + (a.nServizi === 1 ? ' servizio' : ' servizi') })
          ]);
        })),
        el('p', { class: 'status', id: 'ambitoStato', text: sel.length ? sel.length + (sel.length === 1 ? ' ambito scelto.' : ' ambiti scelti.') : '' })
      );

      function toggle(nome) {
        var d = loadDraft();
        var cur = (d.ambiti || []).slice();
        var i = cur.indexOf(nome);
        if (i >= 0) {
          var persi = Object.keys(d.servizi || {}).filter(function (id) {
            return data.servizi.some(function (s) { return s.id === id && s.ambito === nome; });
          });
          if (persi.length && !window.confirm('Togliendo l\'ambito "' + nome + '" si tolgono anche ' + persi.length +
            (persi.length === 1 ? ' servizio già scelto' : ' servizi già scelti') + '. Continuare?')) return;
          persi.forEach(function (id) { delete d.servizi[id]; });
          cur.splice(i, 1);
        } else cur.push(nome);
        d.ambiti = cur;
        saveDraft(d);
        render();
      }
    });
    return [box];
  }

  // ------------------------------------------------------------------ passo Servizi
  // Nella bozza: d.servizi = { ID: {modalita, importo, tariffa, oreMin, oreMax, oreAuto, opz: {ID_ATTIVITA: quantità}} }.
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
    var t = numOrNull(cfg.tariffa), a = numOrNull(cfg.oreMin), b = numOrNull(cfg.oreMax);
    if (isNaN(t) || isNaN(a) || isNaN(b)) return { errore: 'Valori non validi' };
    if (t === null || a === null || b === null) return { vuoto: true };
    if (b < a) return { errore: 'Ore massime inferiori alle minime' };
    return { min: t * a, max: t * b };
  }

  function fmtRange(min, max) { return min === max ? EUR.format(min) : EUR.format(min) + ' – ' + EUR.format(max); }

  function stepServizi(draft) {
    if (!draft.pillar || !draft.pillar.nome) return prerequisito('Scegli prima il pillar del preventivo.', 0, 'Vai a Pillar');
    if (!draft.ambiti || !draft.ambiti.length) return prerequisito('Scegli prima almeno un ambito.', 2, 'Vai ad Ambito');
    var box = el('div', { class: 'pillar-box', id: 'serviziBox' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    var riep = el('div', { class: 'riepilogo', id: 'riepilogo', 'aria-live': 'polite' });
    conCatalogo(draft, box, function (data) {
      var byId = {};
      data.servizi.forEach(function (s) { byId[s.id] = s; });
      // servizi della bozza spariti dal catalogo (nuova versione pubblicata): si tolgono e si avvisa
      var d0 = loadDraft(), tolti = Object.keys(d0.servizi || {}).filter(function (id) { return !byId[id]; });
      if (tolti.length) { tolti.forEach(function (id) { delete d0.servizi[id]; }); saveDraft(d0); }
      var amb = d0.ambiti.filter(function (a) { return data.ambiti.some(function (x) { return x.nome === a; }); });
      var parts = [el('p', { class: 'hint', text: 'Spunta i servizi da includere. Per ciascuno scegli la modalità, le attività opzionali e inserisci l\'importo.' })];
      if (tolti.length) parts.push(el('p', { class: 'avviso', text: 'Il catalogo è stato aggiornato: ' + tolti.length +
        (tolti.length === 1 ? ' servizio scelto non è più disponibile ed è stato tolto.' : ' servizi scelti non sono più disponibili e sono stati tolti.') }));
      amb.forEach(function (a) {
        parts.push(el('div', { class: 'amb-gruppo' }, [el('h2', { class: 'amb-titolo', text: a })].concat(
          data.servizi.filter(function (s) { return s.ambito === a; }).map(card))));
      });
      parts.push(riep);
      box.replaceChildren.apply(box, parts);
      riepilogo();

      function cfgOf(id) { return (loadDraft().servizi || {})[id] || null; }
      function update(id, fn) {
        var d = loadDraft();
        d.servizi = d.servizi || {};
        fn(d.servizi[id], d);
        saveDraft(d);
      }
      function refresh(id) {
        var old = box.querySelector('.srv[data-id="' + CSS.escape(id) + '"]');
        if (old) old.replaceWith(card(byId[id]));
        riepilogo();
      }
      function syncOre(s, c) {
        if (c.oreAuto === false) return;
        var o = oreServizio(s, c);
        c.oreMin = o.min || o.max ? String(o.min) : '';
        c.oreMax = o.min || o.max ? String(o.max) : '';
      }

      function card(s) {
        var c = cfgOf(s.id);
        var chk = el('input', { type: 'checkbox', id: 'chk-' + s.id, checked: c ? 'checked' : null,
          on: { change: function () {
            update(s.id, function (_, d) {
              if (chk.checked) {
                var n = { modalita: s.modalita[0], importo: '', tariffa: '', oreMin: '', oreMax: '', oreAuto: true, opz: {} };
                syncOre(s, n);
                d.servizi[s.id] = n;
              } else delete d.servizi[s.id];
            });
            refresh(s.id);
          } } });
        var meta = [s.dip + (s.dipNome ? ' – ' + s.dipNome : ''), s.head ? 'head ' + s.head : '', s.entita].filter(Boolean).join(' · ');
        var head = el('label', { class: 'srv-head', for: 'chk-' + s.id }, [chk, el('span', { class: 'srv-tit' }, [
          el('span', { class: 'srv-nome', text: s.nome }), el('span', { class: 'srv-meta', text: meta }),
          s.descrizione ? el('span', { class: 'srv-desc', text: s.descrizione }) : el('span', {})
        ])]);
        var node = el('div', { class: 'srv' + (c ? ' scelto' : ''), 'data-id': s.id }, [head]);
        if (c) node.appendChild(corpo(s, c));
        return node;
      }

      function corpo(s, c) {
        var body = el('div', { class: 'srv-body' });
        // modalità
        if (s.modalita.length > 1) {
          body.appendChild(el('div', { class: 'blocco' }, [el('span', { class: 'etichetta', text: 'Modalità' }),
            el('div', { class: 'modalita', role: 'radiogroup' }, s.modalita.map(function (m) {
              var rb = el('input', { type: 'radio', name: 'mod-' + s.id, value: m, checked: c.modalita === m ? 'checked' : null,
                on: { change: function () { update(s.id, function (x) { x.modalita = m; }); refresh(s.id); } } });
              return el('label', { class: c.modalita === m ? 'on' : '' }, [rb, m === 'Corpo' ? 'A corpo' : 'Time & Material']);
            }))]));
        }
        // attività
        var sempre = s.attivita.filter(function (a) { return a.quando === 'Sempre'; });
        var opz = s.attivita.filter(function (a) { return a.quando !== 'Sempre'; });
        var oreTxt = function (a) { return a.oreMin === null || a.oreMax === null ? 'ore da definire'
          : (a.oreMin === a.oreMax ? NUM.format(a.oreMin) : NUM.format(a.oreMin) + '–' + NUM.format(a.oreMax)) + ' h'; };
        var att = el('div', { class: 'blocco' }, [el('span', { class: 'etichetta', text: 'Attività incluse (' + sempre.length + ')' }),
          el('ul', { class: 'att' }, sempre.map(function (a) {
            return el('li', {}, [el('span', { class: 'a-txt', text: a.testo }), el('span', { class: 'a-ore', text: oreTxt(a) })]);
          }))]);
        body.appendChild(att);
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
        // importo
        var budget = el('p', { class: 'budget', 'data-budget': s.id });
        var field = function (key, label, step, cls) {
          var inp = el('input', { type: 'number', min: '0', step: step, inputmode: 'decimal', id: key + '-' + s.id, value: c[key] || '',
            on: { input: function () {
              update(s.id, function (x) { x[key] = inp.value; if (key === 'oreMin' || key === 'oreMax') x.oreAuto = false; });
              if (key === 'oreMin' || key === 'oreMax') showOre(false);
              showBudget();
              riepilogo();
            } } });
          return el('div', { class: 'campo' + (cls ? ' ' + cls : '') }, [el('label', { for: key + '-' + s.id, text: label }), inp]);
        };
        var o = oreServizio(s, c);
        var imp = el('div', { class: 'blocco' }, [el('span', { class: 'etichetta', text: 'Importo' })]);
        if (c.modalita === 'Corpo') {
          imp.appendChild(el('div', { class: 'campi' }, [field('importo', 'Importo a corpo (€)', '0.01')]));
        } else {
          imp.appendChild(el('div', { class: 'campi' }, [field('tariffa', 'Tariffa (€/h)', '0.01'),
            field('oreMin', 'Ore min', '0.5', 'corto'), field('oreMax', 'Ore max', '0.5', 'corto')]));
          var stima = 'Stima dal catalogo: ' + (o.min || o.max ? NUM.format(o.min) + '–' + NUM.format(o.max) + ' h' : 'non disponibile') +
            (o.mancanti ? ' (' + o.mancanti + ' attività senza ore)' : '');
          var nota = el('p', { class: 'nota' });
          var ripristina = el('button', { type: 'button', class: 'link', text: 'Ripristina le ore dal catalogo', on: { click: function () {
            update(s.id, function (x) { x.oreAuto = true; syncOre(s, x); });
            refresh(s.id);
          } } });
          imp.appendChild(nota);
          imp.appendChild(el('div', {}, [ripristina]));
          showOre(c.oreAuto !== false);
        }

        function showOre(auto) {
          if (c.modalita === 'Corpo') return;
          nota.textContent = stima + (auto ? '' : ' · ore modificate a mano');
          ripristina.hidden = auto;
        }
        imp.appendChild(budget);
        body.appendChild(imp);
        // incluso / escluso
        var lista = function (t) { return el('ul', {}, t.split(/;\s*/).filter(Boolean).map(function (x) { return el('li', { text: x }); })); };
        if (s.incluso || s.escluso) {
          body.appendChild(el('details', { class: 'dettagli' }, [el('summary', { text: 'Cosa è incluso ed escluso' })]
            .concat(s.incluso ? [el('strong', { text: 'Incluso' }), lista(s.incluso)] : [])
            .concat(s.escluso ? [el('strong', { text: 'Escluso' }), lista(s.escluso)] : [])));
        }
        showBudget();
        return body;

        function showBudget() {
          var r = importoServizio(cfgOf(s.id) || c);
          budget.className = 'budget' + (r.vuoto ? ' vuoto' : '');
          budget.textContent = r.errore ? '⚠ ' + r.errore : r.vuoto ? 'Importo da inserire'
            : (c.modalita === 'Corpo' ? 'Totale servizio: ' : 'Budget stimato: ') + fmtRange(r.min, r.max);
        }
      }

      function riepilogo() {
        var sel = loadDraft().servizi || {};
        var ids = Object.keys(sel).filter(function (id) { return byId[id]; });
        var corpo = 0, tmMin = 0, tmMax = 0, daCompletare = 0, ent = {};
        ids.forEach(function (id) {
          var r = importoServizio(sel[id]);
          ent[byId[id].entita] = true;
          if (r.vuoto || r.errore) { daCompletare++; return; }
          if (sel[id].modalita === 'Corpo') corpo += r.min; else { tmMin += r.min; tmMax += r.max; }
        });
        var voce = function (lab, val) { return el('div', { class: 'r-voce' }, [el('span', { class: 'r-lab', text: lab }), el('span', { class: 'r-val', text: val })]); };
        var items = [voce('Servizi', String(ids.length)), voce('A corpo', EUR.format(corpo)), voce('T&M stimato', fmtRange(tmMin, tmMax)),
          voce('Totale', fmtRange(corpo + tmMin, corpo + tmMax))];
        items[1].classList.add('det');
        items[2].classList.add('det');
        var note = [];
        if (daCompletare) note.push(daCompletare + (daCompletare === 1 ? ' servizio senza importo valido' : ' servizi senza importo valido'));
        if (Object.keys(ent).length > 1) note.push('Servizi di ' + Object.keys(ent).join(' e ') + ': alla conferma si generano preventivi collegati, uno per entità');
        note.push('Importi IVA esclusa, anteprima: il calcolo definitivo avviene alla conferma');
        items.push(el('span', { class: 'r-nota', text: note.join(' · ') }));
        riep.replaceChildren.apply(riep, items);
      }
    });
    return [box];
  }

  // ------------------------------------------------------------------ passo Note
  // Editor leggero: grassetto, corsivo, sottolineato, elenco (SPEC §3). Nella bozza: HTML già ripulito (stessi tag
  // ammessi dal server, che lo ripulisce di nuovo). Limite: NOTE_MAX caratteri visibili.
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

  function stepNote(draft) {
    var ed = el('div', { class: 'note-editor', id: 'noteEditor', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true',
      'aria-label': 'Note del preventivo', spellcheck: 'true' });
    ed.innerHTML = noteDaBozza(draft.note);
    var cnt = el('p', { class: 'status', id: 'noteContatore', role: 'status' });
    function cmd(c, label, title) {
      return el('button', { type: 'button', class: 'tb', title: title, 'aria-label': title, text: label,
        on: { mousedown: function (e) { e.preventDefault(); }, click: function () { ed.focus(); document.execCommand(c, false, null); salva(); } } });
    }
    function salva() {
      var n = ed.textContent.length;
      cnt.textContent = n + ' / ' + NOTE_MAX + ' caratteri' + (n > NOTE_MAX ? ' – troppo lungo: accorcia il testo' : '');
      cnt.className = 'status' + (n > NOTE_MAX ? ' over' : '');
      var d = loadDraft();
      var html = cleanNote(ed);
      d.note = ed.textContent.replace(/[\s ]/g, '') ? html : '';
      saveDraft(d);
    }
    ed.addEventListener('input', salva);
    ed.addEventListener('paste', function (e) {   // incolla solo testo: niente stili da Word o dal web
      e.preventDefault();
      document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
    });
    setTimeout(function () { var n = ed.textContent.length; cnt.textContent = n + ' / ' + NOTE_MAX + ' caratteri'; }, 0);
    return [
      el('p', { class: 'hint', text: 'Note facoltative che compaiono nel preventivo (condizioni particolari, tempi, riferimenti). Massimo ' +
        NOTE_MAX + ' caratteri.' }),
      el('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Formattazione' }, [
        cmd('bold', 'G', 'Grassetto'), cmd('italic', 'C', 'Corsivo'), cmd('underline', 'S', 'Sottolineato'),
        cmd('insertUnorderedList', '• Elenco', 'Elenco puntato')]),
      ed, cnt
    ];
  }

  // ------------------------------------------------------------------ passo Dati Studio
  // Carta intestata dell'entità che emette (SERVIZI.ENTITA → foglio Entita), firmatario capofila (decisione H) e
  // head dei dipartimenti dei servizi (decisione A). Solo lettura: i dati li gestisce l'amministratore.
  function stepStudio(draft) {
    var ids = Object.keys(draft.servizi || {});
    if (!draft.pillar || !ids.length) return prerequisito('Scegli prima almeno un servizio.', 3, 'Vai a Servizi');
    var box = el('div', { class: 'pillar-box', id: 'studioBox' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    Promise.all([serviziPillar(draft.pillar.nome), api('studio.dati')]).then(function (rs) {
      var bad = rs.filter(function (r) { return !r.ok; })[0];
      if (bad) { box.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(bad.error) })); return; }
      var sv = rs[0].data.servizi.filter(function (s) { return ids.indexOf(s.id) >= 0; });
      var st = rs[1].data;
      var ents = [];
      sv.forEach(function (s) { if (ents.indexOf(s.entita) < 0) ents.push(s.entita); });
      var parts = [el('p', { class: 'hint', text: 'Dati che compaiono in intestazione e in firma. Li gestisce l\'amministratore (foglio Entita del Registro).' })];
      if (ents.length > 1) parts.push(el('p', { class: 'avviso', text: 'Servizi di ' + ents.join(' e ') +
        ': alla conferma si generano ' + ents.length + ' preventivi collegati, ciascuno con la propria carta intestata.' }));
      ents.forEach(function (en) {
        var e = st.entita.filter(function (x) { return x.ENTITA === en; })[0];
        var rows = e ? [['Ragione sociale', e.RAGIONE_SOCIALE], ['Sede legale', e.SEDE_LEGALE], ['Sedi', e.SEDI],
          ['P.IVA', e.PIVA], ['C.F.', e.CF], ['PEC', e.PEC], ['Telefono', e.TELEFONO], ['E-mail', e.EMAIL], ['Sito', e.SITO]]
          .filter(function (x) { return x[1]; }) : [];
        var card = el('div', { class: 'ent-card', 'data-entita': en }, [el('h2', { text: en + ' – ' + sv.filter(function (s) { return s.entita === en; }).length + ' servizi' }),
          el('dl', { class: 'dati' }, [].concat.apply([], rows.map(function (x) { return [el('dt', { text: x[0] }), el('dd', { text: x[1] })]; })))]);
        var manca = !e ? ['tutti i dati'] : e.mancanti;
        if (manca.length) card.appendChild(el('p', { class: 'avviso', text: 'Dati incompleti (' + manca.join(', ') +
          '): il preventivo non si può confermare finché l\'amministratore non li completa nel foglio Entita.' }));
        parts.push(card);
      });
      var cap = st.capofila;
      parts.push(el('h2', { text: 'Firme' }));
      parts.push(el('dl', { class: 'dati' }, [
        el('dt', { text: 'Firma per lo Studio' }), el('dd', { text: (cap.head || 'head non indicato') + (cap.dipNome ? ' – head ' + cap.dipNome : '') + ' (capofila: dipartimento di chi crea il preventivo)' }),
        el('dt', { text: 'Referenti dei servizi' }), el('dd', {}, uniqBy(sv, 'dip').map(function (s) {
          return el('div', { text: s.head + ' – ' + (s.dipNome || s.dip) });
        }))]));
      box.replaceChildren.apply(box, parts);
    });
    return [box];
  }

  function uniqBy(list, k) { var seen = {}; return list.filter(function (x) { if (seen[x[k]]) return false; seen[x[k]] = true; return true; }); }

  // ------------------------------------------------------------------ passo Verifica ed esporta
  var PASSI = { pillar: 0, cliente: 1, ambito: 2, servizi: 3, note: 4, studio: 5 };

  /** Bozza da inviare: solo i campi del preventivo (niente passo corrente, niente stato di conferma). */
  function bozzaDaInviare(d) {
    return { pillar: d.pillar, cliente: d.cliente, referente: d.referente || '', ambiti: d.ambiti, servizi: d.servizi, note: d.note || '' };
  }

  function nuovoId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var a = new Uint8Array(16); crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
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
          return api('preventivo.pdf', { numero: doc.numero }).then(function (r) {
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

  function stepVerifica(draft) {
    var box = el('div', { class: 'pillar-box', id: 'verificaBox' }, [el('p', { class: 'hint', text: 'Verifica in corso…' })]);
    if (draft.confermato) { confermatoView(draft, box); return [box]; }
    api('preventivo.verifica', { draft: bozzaDaInviare(draft) }).then(function (r) {
      if (!r.ok) { box.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(r.error) })); return; }
      var v = r.data, parts = [];
      if (v.errori.length) {
        parts.push(el('p', { class: 'avviso', id: 'verificaEsito', text: 'Il preventivo non è ancora completo: correggi i punti seguenti.' }));
        parts.push(el('ul', { class: 'errori', id: 'verificaErrori' }, v.errori.map(function (e) {
          return el('li', {}, [el('span', { text: e.msg }), ' ', el('button', { type: 'button', class: 'link', text: 'Vai al passo',
            on: { click: function () { setStep(PASSI[e.passo] || 0); } } })]);
        })));
        box.replaceChildren.apply(box, parts);
        return;
      }
      parts.push(el('p', { class: 'ok', id: 'verificaEsito', text: 'Tutto a posto. Controlla l\'anteprima e conferma: il numero di preventivo si assegna alla conferma.' }));
      if (v.avvisi.length) parts.push(el('ul', { class: 'errori' }, v.avvisi.map(function (a) { return el('li', { text: a }); })));
      parts.push(el('div', { class: 'riepilogo statico' }, [
        el('div', { class: 'r-voce' }, [el('span', { class: 'r-lab', text: 'Documenti' }), el('span', { class: 'r-val', text: String(v.documenti.length) })]),
        el('div', { class: 'r-voce' }, [el('span', { class: 'r-lab', text: 'Totale' }), el('span', { class: 'r-val', text: fmtRange(v.totali.min, v.totali.max) })]),
        el('span', { class: 'r-nota', text: 'Importi ricalcolati dal server, IVA esclusa.' })]));
      var msg = el('p', { class: 'msg', role: 'alert' });
      var conferma = el('button', { type: 'button', class: 'primary', id: 'btnConferma', text: 'Conferma e assegna il numero',
        on: { click: function () {
          if (!window.confirm('Confermi il preventivo? Verrà assegnato il numero e archiviato: dopo non si modifica più.')) return;
          var d = loadDraft();
          d.submissionId = d.submissionId || nuovoId();
          saveDraft(d);
          busy(conferma, msg, function () {
            return api('preventivo.conferma', { draft: bozzaDaInviare(d), submissionId: d.submissionId }).then(function (c) {
              if (!c.ok) { msg.textContent = errText(c.error); return; }
              if (!c.data.confermato) { render(); return; }      // nel frattempo qualcosa è cambiato: si rifà la verifica
              var d2 = loadDraft();
              d2.confermato = { numeri: c.data.documenti.map(function (x) { return x.numero; }) };
              saveDraft(d2);
              state.documenti = c.data.documenti;
              render();
            });
          });
        } } });
      parts.push(el('div', { class: 'inline-actions' }, [conferma]), msg);
      v.documenti.forEach(function (doc) { parts.push(documentoView(doc, false)); });
      box.replaceChildren.apply(box, parts);
    });
    return [box];
  }

  function confermatoView(draft, box) {
    var numeri = draft.confermato.numeri;
    var nuovo = el('button', { type: 'button', id: 'btnNuovo', text: 'Nuovo preventivo', on: { click: function () {
      if (!window.confirm('Iniziare un nuovo preventivo? Quello confermato resta nel registro e su Drive.')) return;
      saveDraft({ step: 0 });
      state.documenti = null; state.cliente.dettaglio = null; state.cliente.q = '';
      render();
    } } });
    var head = [el('p', { class: 'ok', id: 'verificaEsito', text: (numeri.length > 1 ? 'Preventivi confermati: ' : 'Preventivo confermato: ') + numeri.join(', ') +
      '. Salva il PDF da ciascun documento («Salva PDF / Stampa» → destinazione «Salva come PDF»).' }),
      el('div', { class: 'inline-actions' }, [nuovo])];
    var docs = state.documenti && state.documenti.length === numeri.length ? Promise.resolve(state.documenti)
      : Promise.all(numeri.map(function (n) { return api('preventivo.documento', { numero: n }); })).then(function (rs) {
        var bad = rs.filter(function (r) { return !r.ok; })[0];
        if (bad) throw bad.error;
        return rs.map(function (r) { return r.data; });
      });
    box.replaceChildren.apply(box, head.concat([el('p', { class: 'hint', text: 'Caricamento dei documenti…' })]));
    docs.then(function (list) {
      state.documenti = list;
      box.replaceChildren.apply(box, head.concat(list.map(function (d) { return documentoView(d, true); })));
    }, function (code) {
      box.replaceChildren.apply(box, head.concat([el('p', { class: 'msg', role: 'alert', text: errText(code) })]));
    });
  }

  // ------------------------------------------------------------------ passo Cliente
  // Nella bozza (localStorage) restano solo gli ID scelti, mai i dati del cliente.
  function stepCliente(draft) {
    return draft.cliente && draft.cliente.id ? clienteScelto(draft) : clienteRicerca();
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
      el('p', { class: 'hint', text: 'Cliente non presente? L\'inserimento di un cliente nuovo arriva con il prossimo aggiornamento.' })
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
      if (c.referenti.length) {
        var sel = el('select', { id: 'clienteReferente', on: { change: function () {
          var d = loadDraft(); d.referente = sel.value; saveDraft(d);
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

  var STEP_VIEWS = { pillar: stepPillar, cliente: stepCliente, ambito: stepAmbito, servizi: stepServizi, note: stepNote,
    studio: stepStudio, verifica: stepVerifica };

  function setStep(i) {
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
    menu.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === state.view); });
    if (state.user && (state.view === 'lista' || state.view === 'cestino') && window.PRV_LISTA) {
      app.replaceChildren();
      window.PRV_LISTA.render(app, { cestino: state.view === 'cestino', user: state.user });
      return;
    }
    app.replaceChildren(state.view === 'otp' ? viewOtp() : state.view === 'home' && state.user ? viewHome() : viewLogin());
    var f = app.querySelector('input');
    if (f) f.focus();
  }

  function bootstrap() {
    return api('app.bootstrap').then(function (r) {
      if (!r.ok) return;
      state.user = r.data.user;
      state.server = r.data;
      document.getElementById('versionInfo').textContent = 'web ' + WEB_VERSION + ' · server ' + r.data.version +
        (r.data.versioneCatalogo ? ' · catalogo ' + r.data.versioneCatalogo : '');
      go('home');
    });
  }

  document.getElementById('menuBox').addEventListener('click', function (e) {
    var v = e.target && e.target.getAttribute && e.target.getAttribute('data-view');
    if (v && state.user) go(v);
  });

  /** Interfaccia per lista.js (tabella Preventivi): apertura di un preventivo nella pagina unica. */
  window.PRV = {
    apri: function (id) { return apriPreventivo(id); },
    vaiA: function (view) { go(view); }
  };

  document.getElementById('btnLogout').addEventListener('click', function () {
    api('auth.logout').then(function () { setToken(null); state.user = null; state.cliente.dettaglio = null; state.pillar.data = null; state.catalogo.data = null; state.documenti = null; go('login'); });
  });
  document.getElementById('vWeb').textContent = WEB_VERSION;

  if (token()) bootstrap().then(function () { if (!state.user) render(); }); else render();
})();
