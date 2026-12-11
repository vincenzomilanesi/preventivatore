/* Preventivatore Bacciardi Partners – tabella "Preventivi" e "Cestino" (docs/SPEC_v1_preventivi.md §3).
 * Modulo autonomo: app.js chiama
  window.PRV_LISTA.render(container, {cestino, user}) per le viste 'lista' e 'cestino'.
 * Filtri, ordinamento, paginazione ed export CSV nel browser (i volumi di uno Studio sono piccoli); permessi e dati
 * li decide il server (preventivi.lista restituisce solo le righe visibili all'utente).
 * Niente innerHTML con dati, niente style="" (CSP): solo textContent e classi.
 */
(function () {
  'use strict';

  var TOKEN_KEY = 'prv_token';
  var FILTRI_KEY = 'prv_lista_filtri_v1';
  var PER_PAGINA = 25;
  var STATI = ['Bozza', 'Da approvare', 'Approvato', 'Rifiutato'];
  var ERR = {
    IN_MODIFICA: 'Il preventivo è in modifica da un altro utente.',
    MODIFICHE_NON_EMESSE: 'Ci sono modifiche non emesse: riemetti il preventivo prima di cambiarne lo stato.',
    STATO_NON_AMMESSO: 'Cambio di stato non ammesso per questo preventivo.',
    FORBIDDEN: 'Operazione non consentita.',
    NOT_FOUND: 'Preventivo non trovato: potrebbe essere stato eliminato. Aggiorna l\'elenco.',
    NON_MODIFICABILE: 'Il preventivo non è modificabile.',
    CATALOGO_NON_DISPONIBILE: 'Catalogo dei servizi non disponibile. Contatta l\'amministratore.',
    NETWORK: 'Connessione assente o interrotta.',
    UPSTREAM_UNREACHABLE: 'Server non raggiungibile. Riprova tra poco.',
    SERVER_ERROR: 'Errore interno. Riprova; se persiste contatta l\'amministratore.'
  };
  var EUR = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });

  // ------------------------------------------------------------------ util
  function errText(code) { return ERR[code] || ('Errore: ' + code); }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'on') Object.keys(attrs.on).forEach(function (ev) { n.addEventListener(ev, attrs.on[ev]); });
      else if (attrs[k] !== false && attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
  }

  function token() { try { return sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }

  /** Chiamata al server: quella del portale (velo d'attesa, accesso esclusivo) se disponibile. */
  function api(action, payload) {
    if (window.PRV && window.PRV.api) return window.PRV.api(action, payload);
    return fetch('/api/gas', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: action, payload: payload || {}, token: token() })
    }).then(function (r) { return r.json(); }, function () { return { ok: false, error: 'NETWORK' }; })
      .then(function (res) {
        if (!res || typeof res.ok !== 'boolean') return { ok: false, error: 'SERVER_ERROR' };
        if (!res.ok && res.error === 'SESSION_EXPIRED') { location.reload(); }
        return res;
      }, function () { return { ok: false, error: 'SERVER_ERROR' }; });
  }

  function loadFiltri() { try { return JSON.parse(sessionStorage.getItem(FILTRI_KEY)) || {}; } catch (e) { return {}; } }
  function saveFiltri(f) { try { sessionStorage.setItem(FILTRI_KEY, JSON.stringify(f)); } catch (e) { /* ignorato */ } }

  /** '2026-12-02' (o '2026-12-02 10:30') → '02/12/2026'. */
  function dataBreve(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
  }

  /** '1234.5' o '1000.00-1200.00' → [min, max] numerici (null se vuoto). */
  function importo(s) {
    var t = String(s || '').trim();
    if (!t) return null;
    var p = t.split('-').map(Number);
    if (p.some(function (x) { return !isFinite(x); })) return null;
    return [p[0], p.length > 1 ? p[1] : p[0]];
  }

  function fmtImporto(s) {
    var v = importo(s);
    if (!v) return '';
    return v[0] === v[1] ? EUR.format(v[0]) : EUR.format(v[0]) + ' – ' + EUR.format(v[1]);
  }

  function numeroLabel(r) {
    if (!r.numero) return '—';
    return r.numero + (Number(r.rev) > 1 ? ' Rev ' + r.rev : '');
  }

  function autoreBreve(email) { return String(email || '').split('@')[0]; }

  function ambitiDi(r) { return String(r.ambiti || '').split(';').map(function (x) { return x.trim(); }).filter(Boolean); }

  function uniq(list) {
    return list.filter(function (x, i) { return x && list.indexOf(x) === i; }).sort(function (a, b) { return String(a).localeCompare(String(b), 'it'); });
  }

  // ------------------------------------------------------------------ colonne
  // valore = testo mostrato; ord = chiave di ordinamento; csv = valore esportato
  var COLONNE = [
    { id: 'numero', lab: 'Numero', val: numeroLabel,
      ord: function (r) { return r.numero ? [Number(r.anno) || 0, Number(String(r.numero).split('/')[0]) || 0, Number(r.rev) || 0] : [0, 0, 0]; } },
    { id: 'emessoIl', lab: 'Emissione', val: function (r) { return dataBreve(r.emessoIl); },
      ord: function (r) { return [r.emessoIl || '', r.creatoIl || '']; } },
    { id: 'cliente', lab: 'Cliente', val: function (r) { return r.cliente || ''; } },
    { id: 'oggetto', lab: 'Oggetto', val: function (r) { return r.oggetto || ''; } },
    { id: 'stato', lab: 'Stato', val: function (r) { return r.stato || ''; },
      ord: function (r) { return [STATI.indexOf(r.stato)]; } },
    { id: 'totale', lab: 'Totale', num: true, val: function (r) { return fmtImporto(r.totale); },
      ord: function (r) { var v = importo(r.totale); return [v ? v[0] : -1, v ? v[1] : -1]; } },
    { id: 'pillar', lab: 'Pillar', val: function (r) { return r.pillar || ''; } },
    { id: 'ambiti', lab: 'Ambiti', val: function (r) { return ambitiDi(r).join(', '); } },
    { id: 'entita', lab: 'Entità', val: function (r) { return r.entita || ''; } },
    { id: 'autore', lab: 'Autore', val: function (r) { return autoreBreve(r.autore); } },
    { id: 'aggiornatoIl', lab: 'Aggiornato', val: function (r) { return dataBreve(r.aggiornatoIl); },
      ord: function (r) { return [r.aggiornatoIl || '']; } }
  ];
  var COLONNE_CESTINO = [
    { id: 'eliminatoDa', lab: 'Eliminato da', val: function (r) { return autoreBreve(r.eliminatoDa); } },
    { id: 'eliminatoIl', lab: 'Eliminato il', val: function (r) { return dataBreve(r.eliminatoIl); },
      ord: function (r) { return [r.eliminatoIl || '']; } }
  ];

  function chiave(col, r) {
    if (col.ord) return col.ord(r);
    return [String(col.val(r)).toLowerCase()];
  }

  function confronta(a, b) {
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = a[i], y = b[i];
      if (x === y) continue;
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      if (typeof x === 'number' && typeof y === 'number') return x - y;
      return String(x).localeCompare(String(y), 'it');
    }
    return 0;
  }

  // ------------------------------------------------------------------ filtri
  var FILTRI_VUOTI = { q: '', stato: '', pillar: '', ambito: '', entita: '', anno: '', dal: '', al: '', autore: '', cliente: '' };

  function filtra(righe, f) {
    var q = String(f.q || '').trim().toLowerCase();
    return righe.filter(function (r) {
      if (q) {
        var t = [r.numero, r.id, r.cliente, r.oggetto, r.oggettoInterno].join(' ').toLowerCase();
        if (q.split(/\s+/).some(function (w) { return t.indexOf(w) < 0; })) return false;
      }
      if (f.stato && r.stato !== f.stato) return false;
      if (f.pillar && r.pillar !== f.pillar) return false;
      if (f.ambito && ambitiDi(r).indexOf(f.ambito) < 0) return false;
      if (f.entita && String(r.entita || '').split(' + ').indexOf(f.entita) < 0) return false;
      if (f.anno && String(r.anno || String(r.creatoIl || '').slice(0, 4)) !== f.anno) return false;
      if (f.dal && !(r.emessoIl && String(r.emessoIl).slice(0, 10) >= f.dal)) return false;
      if (f.al && !(r.emessoIl && String(r.emessoIl).slice(0, 10) <= f.al)) return false;
      if (f.autore && r.autore !== f.autore) return false;
      if (f.cliente && r.cliente !== f.cliente) return false;
      return true;
    });
  }

  // ------------------------------------------------------------------ CSV
  function csvCampo(v) {
    var s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;          // niente formule all'apertura in Excel
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function csvNumero(n) { return n === null || n === undefined || n === '' ? '' : String(n).replace('.', ','); }

  function esportaCsv(righe, cestino) {
    var hdr = ['Numero', 'Revisione', 'Stato', 'Data emissione', 'Data creazione', 'Cliente', 'ID cliente', 'Oggetto', 'Oggetto interno',
      'Pillar', 'Ambiti', 'Entità', 'Autore', 'Imponibile min', 'Imponibile max', 'Totale min', 'Totale max', 'Da riemettere',
      'Ultima modifica', 'ID'];
    if (cestino) hdr = hdr.concat(['Eliminato da', 'Eliminato il']);
    var lines = [hdr.map(csvCampo).join(';')];
    righe.forEach(function (r) {
      var imp = importo(r.imponibile) || ['', ''], tot = importo(r.totale) || ['', ''];
      var row = [r.numero || '', r.numero ? r.rev : '', r.stato, dataBreve(r.emessoIl), dataBreve(r.creatoIl), r.cliente, r.idCliente,
        r.oggetto, r.oggettoInterno, r.pillar, ambitiDi(r).join(', '), r.entita, r.autore, csvNumero(imp[0]), csvNumero(imp[1]),
        csvNumero(tot[0]), csvNumero(tot[1]), r.daRiemettere ? 'Sì' : '', r.aggiornatoIl, r.id];
      if (cestino) row = row.concat([r.eliminatoDa, r.eliminatoIl]);
      lines.push(row.map(csvCampo).join(';'));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    var d = new Date();
    var nome = (cestino ? 'cestino_' : 'preventivi_') + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') +
      String(d.getDate()).padStart(2, '0') + '.csv';
    var url = URL.createObjectURL(blob);
    var a = el('a', { href: url, download: nome, class: 'nascosto' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  // ------------------------------------------------------------------ vista
  function render(container, opts) {
    var cestino = !!(opts && opts.cestino);
    var user = (opts && opts.user) || {};
    var st = { righe: null, vede: 'propri', filtri: Object.assign({}, FILTRI_VUOTI, cestino ? {} : loadFiltri()),
      ord: { col: 'emessoIl', dir: -1 }, pagina: 1 };

    var msg = el('p', { class: 'msg', role: 'alert', id: 'listaMsg' });
    var stato = el('p', { class: 'status', id: 'listaConteggio', role: 'status' });
    var vedeTxt = el('p', { class: 'hint', id: 'listaVede' });
    var filtriBox = el('div', { class: 'lista-filtri', id: 'listaFiltri' });
    var tabBox = el('div', { class: 'lista-tab', id: 'listaTabella' }, [el('p', { class: 'hint', text: 'Caricamento…' })]);
    var pagBox = el('div', { class: 'lista-pag', id: 'listaPag' });
    var btnCsv = el('button', { type: 'button', id: 'btnCsv', text: 'Esporta CSV', disabled: 'disabled',
      on: { click: function () { esportaCsv(filtrate(), cestino); } } });
    var azioniHead = [btnCsv];
    if (!cestino) {
      azioniHead.unshift(el('button', { type: 'button', class: 'primary', id: 'btnNuovoLista', text: 'Nuovo preventivo',
        on: { click: function () { if (window.PRV) window.PRV.vaiA('home'); } } }));
    }

    var root = el('section', { class: 'lista' + (cestino ? ' cestino' : ''), 'data-vista': cestino ? 'cestino' : 'lista' }, [
      el('div', { class: 'lista-testa' }, [
        el('div', {}, [el('h1', { text: cestino ? 'Cestino' : 'Preventivi' }), vedeTxt]),
        el('div', { class: 'lista-azioni' }, azioniHead)
      ]),
      el('div', { class: 'card lista-card' }, [filtriBox, el('div', { class: 'lista-info' }, [stato, msg]), tabBox, pagBox])
    ]);
    container.replaceChildren(root);
    carica();

    // l'ultimo elenco caricato si mostra subito; intanto si aggiorna dal server (ogni chiamata costa 2-3 s)
    function carica() {
      var key = cestino ? 'cestino' : 'lista';
      if (ULTIMO[key]) applica(ULTIMO[key]);
      stato.textContent = (ULTIMO[key] ? stato.textContent + ' · ' : '') + 'aggiornamento…';
      api('preventivi.lista', { cestino: cestino }).then(function (r) {
        if (!r.ok) { tabBox.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(r.error) })); return; }
        ULTIMO[key] = r.data;
        applica(r.data);
      });
    }

    function applica(data) {
      (function (r) {
        st.righe = r.data.righe || [];
        st.vede = r.data.vede || 'propri';
        vedeTxt.textContent = cestino ? 'Preventivi eliminati: non visibili agli utenti, ripristinabili dall\'amministratore.'
          : st.vede === 'tutti' ? 'Vedi tutti i preventivi dello Studio.'
            : st.vede === 'dipartimento' ? 'Vedi i preventivi del tuo dipartimento.' : 'Vedi i tuoi preventivi.';
        btnCsv.disabled = false;
        disegnaFiltri();
        disegna();
      })({ data: data });
    }

    function filtrate() {
      var cols = COLONNE.concat(cestino ? COLONNE_CESTINO : []);
      var col = cols.filter(function (c) { return c.id === st.ord.col; })[0] || COLONNE[1];
      var emi = COLONNE[1];
      return filtra(st.righe || [], st.filtri).slice().sort(function (a, b) {
        return st.ord.dir * confronta(chiave(col, a), chiave(col, b)) || -confronta(chiave(emi, a), chiave(emi, b));
      });
    }

    function setFiltro(k, v) {
      st.filtri[k] = v;
      st.pagina = 1;
      if (!cestino) saveFiltri(st.filtri);
      disegna();
    }

    function disegnaFiltri() {
      var righe = st.righe;
      var sel = function (k, label, valori, fmt) {
        var s = el('select', { id: 'f-' + k, on: { change: function () { setFiltro(k, s.value); } } },
          [el('option', { value: '', text: 'Tutti' })].concat(valori.map(function (v) { return el('option', { value: v, text: fmt ? fmt(v) : v }); })));
        if (valori.indexOf(st.filtri[k]) >= 0) s.value = st.filtri[k]; else st.filtri[k] = '';
        return el('div', { class: 'campo' }, [el('label', { for: 'f-' + k, text: label }), s]);
      };
      var data = function (k, label) {
        var i = el('input', { type: 'date', id: 'f-' + k, value: st.filtri[k] || '', on: { change: function () { setFiltro(k, i.value); } } });
        return el('div', { class: 'campo' }, [el('label', { for: 'f-' + k, text: label }), i]);
      };
      var q = el('input', { type: 'search', id: 'f-q', value: st.filtri.q || '', placeholder: 'Numero, cliente, oggetto…', autocomplete: 'off',
        on: { input: function () { setFiltro('q', q.value); } } });
      var anni = uniq(righe.map(function (r) { return String(r.anno || String(r.creatoIl || '').slice(0, 4)); })).reverse();
      var entita = uniq([].concat.apply([], righe.map(function (r) { return String(r.entita || '').split(' + '); })));
      var campi = [
        el('div', { class: 'campo largo' }, [el('label', { for: 'f-q', text: 'Cerca' }), q]),
        sel('stato', 'Stato', STATI.filter(function (s) { return righe.some(function (r) { return r.stato === s; }) || st.filtri.stato === s; })),
        sel('cliente', 'Cliente', uniq(righe.map(function (r) { return r.cliente; }))),
        sel('pillar', 'Pillar', uniq(righe.map(function (r) { return r.pillar; }))),
        sel('ambito', 'Ambito', uniq([].concat.apply([], righe.map(ambitiDi)))),
        sel('entita', 'Entità', entita),
        sel('anno', 'Anno', anni),
        data('dal', 'Emissione dal'),
        data('al', 'Emissione al')
      ];
      if (st.vede !== 'propri') campi.push(sel('autore', 'Autore', uniq(righe.map(function (r) { return r.autore; })), autoreBreve));
      campi.push(el('div', { class: 'campo azzera' }, [el('button', { type: 'button', id: 'btnAzzera', text: 'Azzera filtri', on: { click: function () {
        st.filtri = Object.assign({}, FILTRI_VUOTI);
        st.pagina = 1;
        if (!cestino) saveFiltri(st.filtri);
        disegnaFiltri();
        disegna();
      } } })]));
      filtriBox.replaceChildren.apply(filtriBox, campi);
    }

    function disegna() {
      var righe = filtrate();
      var tot = (st.righe || []).length;
      stato.textContent = righe.length + (righe.length === 1 ? ' preventivo' : ' preventivi') + (righe.length !== tot ? ' (su ' + tot + ')' : '');
      if (!righe.length) {
        tabBox.replaceChildren(el('p', { class: 'vuoto', id: 'listaVuota', text: tot ? 'Nessun preventivo corrisponde ai filtri.'
          : cestino ? 'Il cestino è vuoto.' : 'Non ci sono ancora preventivi. Crea il primo con «Nuovo preventivo».' }));
        pagBox.replaceChildren();
        return;
      }
      var pagine = Math.max(1, Math.ceil(righe.length / PER_PAGINA));
      st.pagina = Math.min(Math.max(st.pagina, 1), pagine);
      var vis = righe.slice((st.pagina - 1) * PER_PAGINA, st.pagina * PER_PAGINA);
      var cols = COLONNE.concat(cestino ? COLONNE_CESTINO : []);
      var thead = el('tr', {}, cols.map(function (c) {
        var on = st.ord.col === c.id;
        return el('th', { scope: 'col', class: c.num ? 'num' : null, 'aria-sort': on ? (st.ord.dir > 0 ? 'ascending' : 'descending') : 'none' }, [
          el('button', { type: 'button', class: 'th-sort', 'data-col': c.id, on: { click: function () {
            st.ord = { col: c.id, dir: on ? -st.ord.dir : (c.id === 'emessoIl' || c.id === 'totale' || c.id === 'aggiornatoIl' ? -1 : 1) };
            disegna();
          } } }, [c.lab, el('span', { class: 'freccia', 'aria-hidden': 'true', text: on ? (st.ord.dir > 0 ? ' ▲' : ' ▼') : '' })])
        ]);
      }).concat([el('th', { scope: 'col', class: 'az', text: 'Azioni' })]));
      var tbody = el('tbody', {}, vis.map(riga));
      tabBox.replaceChildren(el('div', { class: 'tab-scroll' }, [el('table', { class: 'tab-prev', id: 'tabPreventivi' }, [el('thead', {}, [thead]), tbody])]));
      var prev = el('button', { type: 'button', id: 'pagPrev', text: '← Precedente', disabled: st.pagina <= 1 ? 'disabled' : null,
        on: { click: function () { st.pagina--; disegna(); } } });
      var next = el('button', { type: 'button', id: 'pagNext', text: 'Successiva →', disabled: st.pagina >= pagine ? 'disabled' : null,
        on: { click: function () { st.pagina++; disegna(); } } });
      pagBox.replaceChildren(prev, el('span', { class: 'status', id: 'pagInfo', text: 'pagina ' + st.pagina + ' di ' + pagine }), next);
    }

    function riga(r) {
      var cols = COLONNE.concat(cestino ? COLONNE_CESTINO : []);
      var celle = cols.map(function (c) {
        if (c.id === 'numero') {
          return el('td', { class: 'c-num' }, [el('span', { class: 'n', text: numeroLabel(r) }), !r.numero ? el('span', { class: 'piccolo', text: r.id }) : null]);
        }
        if (c.id === 'stato') {
          var cls = { 'Bozza': 'b-bozza', 'Da approvare': 'b-attesa', 'Approvato': 'b-ok', 'Rifiutato': 'b-no' }[r.stato] || 'b-bozza';
          return el('td', { class: 'c-stato' }, [el('span', { class: 'badge ' + cls, text: r.stato || '' }),
            r.daRiemettere ? el('span', { class: 'piccolo avv', text: 'da riemettere' }) : null,
            r.bloccatoDa ? el('span', { class: 'piccolo', text: 'in modifica da ' + autoreBreve(r.bloccatoDa) }) : null]);
        }
        if (c.id === 'pillar') {     // freccia del pillar (tema) accanto al nome
          var fr = window.PRV && window.PRV.frecciaPillar ? window.PRV.frecciaPillar(r.pillar, 'l-freccia') : null;
          return el('td', { 'data-col': c.id }, fr ? [fr, document.createTextNode(c.val(r))] : [c.val(r)]);
        }
        return el('td', { class: c.num ? 'num' : null, 'data-col': c.id, text: c.val(r) });
      });
      celle.push(el('td', { class: 'az' }, [el('div', { class: 'az-box' }, azioni(r))]));
      return el('tr', { 'data-id': r.id, 'data-stato': r.stato, on: { click: function (e) {
        if (e.target.closest('button, a, input, select')) return;
        apri(r.id);
      } } }, celle);
    }

    function azioni(r) {
      var b = function (label, cls, fn, extra) {
        return el('button', Object.assign({ type: 'button', class: 'az-btn ' + (cls || ''), 'data-az': label, text: label,
          on: { click: function (e) { e.stopPropagation(); fn(); } } }, extra || {}));
      };
      var list = [b('Apri', 'apri', function () { apri(r.id); })];
      if (cestino) {
        list.push(b('Ripristina', 'primo', function () { esegui('preventivo.ripristina', { id: r.id }); }));
        return list;
      }
      list.push(b('Duplica', '', function () {
        if (!window.confirm('Duplicare il preventivo in una nuova bozza?')) return;
        api('preventivo.duplica', { id: r.id }).then(function (x) {
          if (!x.ok) { msg.textContent = errText(x.error); return; }
          apri(x.data.id);
        });
      }));
      if (r.stato === 'Da approvare') {
        list.push(b('Approvato', 'ok', function () {
          if (!window.confirm('Segnare il preventivo ' + numeroLabel(r) + ' come APPROVATO dal cliente? Dopo non sarà più modificabile.')) return;
          esegui('preventivo.stato', { id: r.id, stato: 'Approvato' });
        }));
        list.push(b('Rifiutato', 'no', function () {
          if (!window.confirm('Segnare il preventivo ' + numeroLabel(r) + ' come RIFIUTATO dal cliente?')) return;
          var motivo = window.prompt('Motivo del rifiuto (facoltativo):', '');
          if (motivo === null) return;
          esegui('preventivo.stato', { id: r.id, stato: 'Rifiutato', motivo: motivo });
        }));
      }
      if (r.stato !== 'Approvato' || user.profilo === 'admin') {
        list.push(b('Elimina', 'elimina', function () {
          if (!window.confirm('Sei sicuro di voler eliminare questo preventivo? Non sarà più visibile.')) return;
          esegui('preventivo.elimina', { id: r.id });
        }));
      }
      return list;
    }

    function esegui(action, payload) {
      msg.textContent = '';
      api(action, payload).then(function (x) {
        if (!x.ok) { msg.textContent = errText(x.error); return; }
        carica();
      });
    }

    function apri(id) {
      msg.textContent = '';
      if (!window.PRV || !window.PRV.apri) return;
      Promise.resolve(window.PRV.apri(id)).then(function (x) {
        if (x && x.ok === false) msg.textContent = errText(x.error);
      });
    }
  }

  var ULTIMO = {};   // ultimo elenco per vista (lista, cestino), solo in memoria
  window.PRV_LISTA = { render: render };
})();
