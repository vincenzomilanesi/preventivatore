/* Preventivatore Bacciardi Partners – cliente nuovo, completa anagrafica ed export HubSpot (SPEC v1.5 tranche B).
 * Modulo autonomo come lista.js: app.js chiama
 *   window.PRV_CLIENTI.form(container, {modo: 'nuovo'|'completa', cliente, referenteId, practice, onFatto, onAnnulla})
 *   window.PRV_CLIENTI.export(container)            (vista 'hubspot', solo admin)
 * Campi, tendine e obbligatori arrivano dal server (clienti.liste = foglio Liste_HubSpot, copia del template HubSpot):
 * qui solo la presentazione. I controlli veri li rifà il server. Niente innerHTML con dati, niente style="" (CSP).
 */
(function () {
  'use strict';

  var ERR = {
    LISTE_HUBSPOT_ASSENTI: 'Le tendine HubSpot non sono ancora caricate nel Registro: avvisa l\'amministratore.',
    FORM_NON_VALIDO: 'Controlla i campi evidenziati.',
    CLIENTE_ESISTENTE: 'Esiste già un cliente con questa P.IVA / codice fiscale.',
    NIENTE_DA_ESPORTARE: 'Nessun cliente nuovo o aggiornato da esportare.',
    NOT_FOUND: 'Non trovato: aggiorna la pagina.',
    FORBIDDEN: 'Operazione non consentita.',
    NETWORK: 'Connessione assente o interrotta.',
    UPSTREAM_UNREACHABLE: 'Server non raggiungibile. Riprova tra poco.',
    SERVER_ERROR: 'Errore interno. Riprova; se persiste contatta l\'amministratore.'
  };
  var CONSENSO_TESTO = 'Il cliente ha dato il consenso al trattamento dei suoi dati personali (consenso raccolto dal cliente)';
  var cacheListe = null;

  function errText(code) { return ERR[code] || ('Errore: ' + code); }
  function api(action, payload) { return window.PRV.api(action, payload); }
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
  function norm(s) { return String(s || '').trim().toLowerCase(); }
  function isItalia(v) { return /^(italia|italy)$/i.test(String(v || '').trim()); }

  function liste() {
    if (cacheListe) return Promise.resolve({ ok: true, data: cacheListe });
    return api('clienti.liste').then(function (r) { if (r.ok) cacheListe = r.data; return r; });
  }

  // ------------------------------------------------------------------ form cliente
  function form(container, opt) {
    container.replaceChildren(el('p', { class: 'hint', text: 'Caricamento…' }));
    liste().then(function (r) {
      if (!r.ok) {
        container.replaceChildren(el('p', { class: 'msg', role: 'alert', text: errText(r.error) }),
          el('div', { class: 'inline-actions' }, [el('button', { type: 'button', text: 'Torna alla ricerca', on: { click: opt.onAnnulla } })]));
        return;
      }
      disegna(container, r.data, opt);
    });
  }

  function disegna(container, info, opt) {
    var completa = opt.modo === 'completa';
    var cli = opt.cliente || null;
    var tipo = completa ? (cli.tipo === 'persona' ? 'persona' : 'azienda') : 'azienda';
    var campi = {};          // 'cliente.COL' / 'referente.COL' → {get, set, wrap, err, bloccato}
    var refSel = { id: '' };
    var provNome = {};
    info.province.forEach(function (p) { provNome[p[0]] = p[1]; });

    var msg = el('p', { class: 'msg', id: 'formClienteMsg', role: 'alert' });
    var corpo = el('div', { class: 'form-hs-corpo' });

    function listaDi(blocco, k) {
      var d = info.campi[k];
      return d.lista ? info.liste[blocco === 'contatto' && k === 'SETTORE' ? 'Professione' : d.lista] || [] : null;
    }
    function obbligatorio(blocco, k) {
      if ((info.obbligatori[blocco] || []).indexOf(k) >= 0) return true;
      if (blocco === 'contatto' && k === 'CF' && tipo === 'persona') return true;
      return false;
    }

    /** Un campo del form. valore iniziale v; bloccato = già in anagrafica (D11): visibile ma non modificabile. */
    function campo(pref, blocco, k, v, bloccato) {
      var d = info.campi[k], id = 'hs-' + pref + '-' + k, lista = listaDi(blocco, k);
      var label = d.label + (obbligatorio(blocco, k) && !bloccato ? ' *' : '');
      var err = el('span', { class: 'err-msg', id: id + '-err' });
      var input, get, set;
      if (d.tipo === 'multi') {
        var scelti = String(v || '').split(';').filter(Boolean);
        var boxes = lista.map(function (a, i) {
          var cb = el('input', { type: 'checkbox', id: id + '-' + i, value: a, disabled: bloccato ? 'disabled' : null });
          cb.checked = scelti.indexOf(a) >= 0;
          return el('label', { class: 'check', for: id + '-' + i }, [cb, ' ' + a]);
        });
        input = el('fieldset', { class: 'multi', id: id }, [el('legend', { text: label })].concat(boxes));
        get = function () { return boxes.map(function (b) { return b.firstChild; }).filter(function (c) { return c.checked; }).map(function (c) { return c.value; }); };
        set = function (arr) { boxes.forEach(function (b) { b.firstChild.checked = arr.indexOf(b.firstChild.value) >= 0; }); };
        var w = el('div', { class: 'campo largo' + (bloccato ? ' bloccato' : '') }, [input, err]);
        campi[pref + '.' + k] = { get: get, set: set, wrap: w, err: err, bloccato: bloccato, input: input };
        return w;
      }
      if (d.tipo === 'consenso') {
        var cb2 = el('input', { type: 'checkbox', id: id, disabled: bloccato ? 'disabled' : null });
        cb2.checked = v === 'Sì';
        var w2 = el('div', { class: 'campo largo' + (bloccato ? ' bloccato' : '') }, [
          el('label', { class: 'check', for: id }, [cb2, ' ' + CONSENSO_TESTO + (bloccato ? '' : ' *')]), err]);
        campi[pref + '.' + k] = { get: function () { return cb2.checked; }, wrap: w2, err: err, bloccato: bloccato, input: cb2 };
        return w2;
      }
      if (lista) {
        var opts = k === 'PROVINCIA' ? info.province.map(function (p) { return p[1]; }) : lista;
        input = el('select', { id: id, disabled: bloccato ? 'disabled' : null },
          [el('option', { value: '', text: '— scegli —' })].concat(opts.map(function (o) { return el('option', { value: o.trim(), text: o.trim() }); })));
        var iniz = k === 'PROVINCIA' ? (provNome[String(v || '').toUpperCase()] || v) : v;
        if (iniz) {
          var m = opts.filter(function (o) { return norm(o) === norm(iniz); })[0];
          if (m) input.value = m.trim();
          else if (bloccato) input.appendChild(el('option', { value: iniz, text: iniz })), input.value = iniz;
        }
      } else {
        input = el('input', { id: id, value: v || '', disabled: bloccato ? 'disabled' : null, autocomplete: 'off',
          maxlength: String(d.max || 120), type: d.tipo === 'email' ? 'email' : d.tipo === 'tel' ? 'tel' : 'text',
          spellcheck: 'false' });
      }
      input.setAttribute('aria-describedby', id + '-err');
      var w3 = el('div', { class: 'campo' + (bloccato ? ' bloccato' : '') }, [el('label', { for: id, text: label }), input, err]);
      campi[pref + '.' + k] = { get: function () { return input.value; }, set: function (x) { input.value = x; }, wrap: w3, err: err,
        bloccato: bloccato, input: input };
      return w3;
    }

    function blocco(titolo, pref, nomeBlocco, valori, chiavi) {
      var bloccati = completa ? function (k) { return !!String(valori[k] || '').trim(); } : function () { return false; };
      var iniziale = function (k) {
        if (valori[k]) return valori[k];
        if (!completa && k === 'FASE') return info.faseDefault;
        if (!completa && k === 'PAESE') return 'Italy';
        if (k === 'AREE_INTERESSE' && opt.practice && opt.practice.length) {     // D8: proposte dalle practice
          var aree = info.liste['Aree di interesse'] || [];
          return aree.filter(function (a) { return opt.practice.some(function (p) { return norm(p) === norm(a); }); }).join(';');
        }
        return '';
      };
      var celle = (chiavi || info.blocchi[nomeBlocco]).map(function (k) { return campo(pref, nomeBlocco, k, iniziale(k), bloccati(k)); });
      return el('section', { class: 'form-hs-blocco' }, [el('h3', { text: titolo }), el('div', { class: 'form-hs' }, celle)]);
    }

    /** Campi che dipendono da altri: Segnalatore solo con Origine = Segnalatore (B5), Provincia solo per l'Italia. */
    function aggiornaVisibili() {
      ['cliente', 'referente'].forEach(function (pref) {
        var o = campi[pref + '.ORIGINE_CONTATTO'], s = campi[pref + '.SEGNALATORE'];
        if (o && s) {
          var on = norm(o.get()) === 'segnalatore';
          s.wrap.hidden = !on && !s.bloccato;
          s.wrap.querySelector('label').textContent = info.campi.SEGNALATORE.label + (on && !s.bloccato ? ' *' : '');
        }
      });
      var paese = campi['cliente.PAESE'], prov = campi['cliente.PROVINCIA'];
      if (paese && prov) prov.wrap.hidden = !isItalia(paese.get()) && !prov.bloccato;
    }

    function disegnaCorpo() {
      Object.keys(campi).forEach(function (k) { delete campi[k]; });
      var parti = [];
      var hsCli = cli ? cli.hs || {} : {};
      if (tipo === 'azienda') {
        parti.push(blocco('Azienda', 'cliente', 'azienda', hsCli));
        parti.push(blocco('Sede', 'cliente', 'indirizzo', hsCli));
        parti.push(bloccoReferente());
      } else {
        parti.push(blocco('Persona fisica', 'cliente', 'contatto', hsCli));
        parti.push(blocco('Indirizzo', 'cliente', 'indirizzo', hsCli));
      }
      corpo.replaceChildren.apply(corpo, parti);
      Object.keys(campi).forEach(function (k) {
        if (/\.(ORIGINE_CONTATTO|PAESE)$/.test(k)) campi[k].input.addEventListener('change', aggiornaVisibili);
      });
      pulisciErrori();
      aggiornaVisibili();
    }

    /** L'errore di un campo sparisce appena lo si corregge. */
    function pulisciErrori() {
      Object.keys(campi).forEach(function (k) {
        var c = campi[k];
        if (c.ascolta) return;
        c.ascolta = true;
        ['input', 'change'].forEach(function (ev) {
          c.input.addEventListener(ev, function () { c.err.textContent = ''; c.wrap.classList.remove('errore'); });
        });
      });
    }

    // contatto "alla c.a." dell'azienda: nel nuovo cliente è obbligatorio; nel completamento si sceglie quale completare
    var refBox = el('div', {});
    function bloccoReferente() {
      var sez = el('section', { class: 'form-hs-blocco' }, [el('h3', { text: completa ? 'Contatto (alla c.a.)' : 'Contatto (alla c.a.) *' })]);
      if (completa) {
        var sel = el('select', { id: 'hs-referente-scelta' }, [el('option', { value: '', text: '— nessun contatto da completare —' })]
          .concat(cli.referenti.map(function (r) {
            var manca = (cli.mancanti && cli.mancanti.referenti[r.id] || []).length;
            return el('option', { value: r.id, text: [r.cognome, r.nome].filter(Boolean).join(' ') + (manca ? ' · incompleto' : '') });
          }), [el('option', { value: '_nuovo', text: '+ Nuovo contatto' })]));
        sel.value = refSel.id;
        sel.addEventListener('change', function () { refSel.id = sel.value; disegnaRef(); });
        sez.appendChild(el('div', { class: 'campo' }, [el('label', { for: 'hs-referente-scelta', text: 'Contatto da completare' }), sel]));
      }
      sez.appendChild(refBox);
      disegnaRef();
      return sez;
    }
    function disegnaRef() {
      Object.keys(campi).forEach(function (k) { if (k.indexOf('referente.') === 0) delete campi[k]; });
      if (completa && !refSel.id) { refBox.replaceChildren(); return; }
      var r = completa && refSel.id !== '_nuovo' ? cli.referenti.filter(function (x) { return x.id === refSel.id; })[0] : null;
      var vals = r ? Object.assign({}, r.hs, { NOME: r.hs.NOME || r.nome, COGNOME: r.hs.COGNOME || r.cognome }) : {};
      var tmpCompleta = completa;
      if (!r) completa = false;                       // contatto nuovo: niente campi bloccati, fase proposta
      var b = blocco('', 'referente', 'contatto', vals);
      completa = tmpCompleta;
      refBox.replaceChildren(b.querySelector('.form-hs'));
      Object.keys(campi).forEach(function (k) {
        if (k.indexOf('referente.ORIGINE_CONTATTO') === 0) campi[k].input.addEventListener('change', aggiornaVisibili);
      });
      pulisciErrori();
      aggiornaVisibili();
    }

    if (completa && tipo === 'azienda') {
      var cur = opt.referenteId || '';
      var conMancanti = cli.referenti.filter(function (r) { return (cli.mancanti.referenti[r.id] || []).length; })[0];
      refSel.id = cur && cli.referenti.some(function (r) { return r.id === cur; }) ? cur : conMancanti ? conMancanti.id : '';
    }

    var testa = [el('h2', { text: completa ? 'Completa anagrafica · ' + (cli.denominazione || '') : 'Nuovo cliente' })];
    if (completa) {
      testa.push(el('p', { class: 'hint', text: 'Si compilano solo i dati mancanti: quelli già in anagrafica (eLibra/HubSpot) restano come sono. ' +
        'Le aggiunte vanno nel prossimo export per HubSpot.' }));
    } else {
      var radio = function (v, t) {
        var i = el('input', { type: 'radio', name: 'hs-tipo', id: 'hs-tipo-' + v, value: v });
        i.checked = tipo === v;
        i.addEventListener('change', function () { if (i.checked) { tipo = v; disegnaCorpo(); } });
        return el('label', { class: 'check', for: 'hs-tipo-' + v }, [i, ' ' + t]);
      };
      testa.push(el('p', { class: 'hint', text: 'I campi con * sono obbligatori (come nel form di HubSpot). Il cliente entra subito in anagrafica ' +
        'e va nel prossimo export per HubSpot.' }));
      testa.push(el('div', { class: 'tipo-cliente', role: 'radiogroup', 'aria-label': 'Tipo di cliente' },
        [radio('azienda', 'Azienda'), radio('persona', 'Persona fisica')]));
    }

    var salva = el('button', { type: 'button', class: 'primary', id: 'btnSalvaCliente', text: completa ? 'Salva dati' : 'Salva cliente' });
    var annulla = el('button', { type: 'button', id: 'btnAnnullaCliente', text: 'Annulla', on: { click: opt.onAnnulla } });
    var esistente = el('div', { class: 'inline-actions', id: 'clienteEsistente' });

    function valori(pref) {
      var o = {};
      Object.keys(campi).forEach(function (k) {
        if (k.indexOf(pref + '.') !== 0 || campi[k].bloccato || campi[k].wrap.hidden) return;
        o[k.slice(pref.length + 1)] = campi[k].get();
      });
      return o;
    }

    salva.addEventListener('click', function () {
      msg.textContent = '';
      esistente.replaceChildren();
      Object.keys(campi).forEach(function (k) { campi[k].err.textContent = ''; campi[k].wrap.classList.remove('errore'); });
      var payload;
      if (completa) {
        payload = { id: cli.id, cliente: valori('cliente') };
        if (tipo === 'azienda' && refSel.id) payload.referente = Object.assign(valori('referente'), refSel.id !== '_nuovo' ? { id: refSel.id } : {});
      } else {
        payload = { tipo: tipo, cliente: valori('cliente'), referente: tipo === 'azienda' ? valori('referente') : null };
      }
      salva.disabled = true;
      api(completa ? 'clienti.completa' : 'clienti.crea', payload).then(function (r) {
        salva.disabled = false;
        if (r.ok) { opt.onFatto(r.data); return; }
        msg.textContent = errText(r.error);
        if (r.error === 'FORM_NON_VALIDO' && r.extra && r.extra.campi) {
          var primo = null;
          Object.keys(r.extra.campi).forEach(function (k) {
            var c = campi[k];
            if (!c) { msg.textContent += ' ' + r.extra.campi[k]; return; }
            c.err.textContent = r.extra.campi[k];
            c.wrap.classList.add('errore');
            if (!primo) primo = c;
          });
          if (primo) { primo.wrap.hidden = false; primo.input.focus(); }
        }
        if (r.error === 'CLIENTE_ESISTENTE' && r.extra && r.extra.cliente) {
          esistente.replaceChildren(el('span', { text: r.extra.cliente.nome + ' (' + r.extra.cliente.id + ')' }),
            el('button', { type: 'button', id: 'btnUsaEsistente', text: 'Usa questo cliente', on: { click: function () {
              opt.onFatto({ id: r.extra.cliente.id, referente: '' });
            } } }));
        }
      });
    });

    disegnaCorpo();
    container.replaceChildren.apply(container, testa.concat([corpo, msg, esistente, el('div', { class: 'inline-actions form-hs-azioni' }, [salva, annulla])]));
  }

  // ------------------------------------------------------------------ export HubSpot (admin)
  function scarica(base64, nome) {
    var bin = atob(base64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    var a = el('a', { href: url, download: nome });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  function esporta(container) {
    var msg = el('p', { class: 'msg', id: 'hsMsg', role: 'alert' });
    var esito = el('div', { id: 'hsEsito' });
    container.replaceChildren(el('h1', { text: 'Export per HubSpot' }), el('p', { class: 'hint', text: 'Caricamento…' }));
    api('hubspot.stato').then(function (r) {
      if (!r.ok) { container.replaceChildren(el('h1', { text: 'Export per HubSpot' }), el('p', { class: 'msg', role: 'alert', text: errText(r.error) })); return; }
      var d = r.data;
      var btn = el('button', { type: 'button', class: 'primary', id: 'btnEsportaHs', text: 'Esporta nuovo lotto',
        disabled: d.righe ? null : 'disabled' });
      btn.addEventListener('click', function () {
        btn.disabled = true;
        msg.textContent = '';
        api('hubspot.export').then(function (x) {
          if (!x.ok) { btn.disabled = false; msg.textContent = errText(x.error); return; }
          scarica(x.data.base64, x.data.nome);
          esporta(container);
        });
      });
      var righeLotti = d.lotti.map(function (l) {
        var b = el('button', { type: 'button', class: 'link', text: 'Scarica', 'data-lotto': l.lotto });
        b.addEventListener('click', function () {
          api('hubspot.scarica', { lotto: l.lotto }).then(function (x) {
            if (!x.ok) { msg.textContent = errText(x.error); return; }
            scarica(x.data.base64, x.data.nome);
          });
        });
        return el('tr', {}, [el('td', { text: l.lotto }), el('td', { text: String(l.ts || '').slice(0, 16).replace('T', ' ') }),
          el('td', { text: l.utente }), el('td', { class: 'num', text: String(l.nuovi) }), el('td', { class: 'num', text: String(l.aggiornamenti) }),
          el('td', { class: 'num', text: String(l.righe) }), el('td', {}, [b])]);
      });
      var tab = d.lotti.length ? el('table', { class: 'tabella', id: 'hsLotti' }, [
        el('thead', {}, [el('tr', {}, ['Lotto', 'Data', 'Utente', 'Record nuovi', 'Aggiornati', 'Righe', ''].map(function (h) { return el('th', { text: h }); }))]),
        el('tbody', {}, righeLotti)]) : el('p', { class: 'hint', text: 'Nessun lotto esportato finora.' });
      container.replaceChildren.apply(container, [
        el('h1', { text: 'Export per HubSpot' }),
        el('p', { class: 'hint', text: 'Clienti e contatti creati o completati nel portale, nel formato del template di import HubSpot. ' +
          'Ogni lotto contiene solo i record non ancora esportati; i lotti precedenti si possono riscaricare.' }),
        el('p', { id: 'hsInAttesa', text: d.righe ? 'Da esportare: ' + d.righe + (d.righe === 1 ? ' riga' : ' righe') + ' nel file · record (aziende, ' +
          'persone e contatti): ' + d.nuovi + ' nuovi, ' + d.aggiornamenti + ' da aggiornare.' : 'Nessun record da esportare.' }),
        d.avvisi.length ? el('ul', { class: 'avviso' }, d.avvisi.map(function (a) { return el('li', { text: a }); })) : null,
        el('div', { class: 'inline-actions' }, [btn]), msg, esito,
        el('h2', { text: 'Lotti esportati' }), tab].filter(Boolean));
    });
  }

  window.PRV_CLIENTI = { form: form, export: esporta };
})();
