/**
 * Clienti dal portale e export per HubSpot (SPEC v1.5 tranche B, decisioni D1–D15 e B1–B6).
 *
 * - Tendine: foglio Liste_HubSpot, copia del foglio "Opzioni scelta" del template di import (colonne identiche).
 * - Cliente nuovo (clienti.crea): azienda = Cliente + contatto = Referente; persona fisica = Cliente con i dati del
 *   contatto. Obbligatori come il form HubSpot, più P.IVA per le aziende e CF per le persone (D4, D6).
 * - Completa anagrafica (clienti.completa): si scrivono solo i campi vuoti (D11); il record passa "da aggiornare"
 *   (o resta "da esportare" se HubSpot non lo conosce ancora) e CAMPI_AGGIORNATI ricorda cosa è cambiato.
 * - Export (hubspot.export, admin): un lotto con i record in attesa, file .xlsx con le colonne del template + 2 colonne
 *   Record ID (B1, B4); i record passano "esportato" con data e lotto. I lotti si riscaricano senza cambiare stati (D13).
 * Le funzioni *Pure_ non toccano fogli né servizi (testate in dev/test_hubspot.mjs).
 */

var HS_STATO_NUOVO = 'da esportare';
var HS_STATO_UPDATE = 'da aggiornare';
var HS_STATO_FATTO = 'esportato';
var HS_LISTE_CACHE = 'liste_hs_v1';
var HS_FASE_DEFAULT = 'Opportunità';

/** Colonne del file di export: le 44 del template "[Bacciardi] Template per import HubSpot" + 2 Record ID (B1). */
var HS_COLONNE = [
  // contatto
  ['Titolo', 'c', 'TITOLO'], ['Nome', 'c', 'NOME'], ['Cognome', 'c', 'COGNOME'], ['E-mail', 'c', 'EMAIL'],
  ['Numero di telefono', 'c', 'TELEFONO'], ['Numero di cellulare', 'c', 'CELLULARE'], ['PEC', 'c', 'PEC'],
  ['Codice fiscale', 'c', 'CF'], ['Lingua', 'c', 'LINGUA'], ['Professione', 'c', 'PROFESSIONE'], ['Qualifica', 'c', 'QUALIFICA'],
  ['Settore', 'c', 'SETTORE'], ['Area di interesse', 'c', 'AREE_INTERESSE'], ['Fase del ciclo di vita', 'c', 'FASE'],
  ['Tipo contatto (non potenziale cliente)', 'c', 'TIPO_CONTATTO'], ['Origine', 'c', 'ORIGINE_CONTATTO'],
  ['Segnalatore', 'c', 'SEGNALATORE'], ['Segnalatore esterno', 'c', 'SEGNALATORE_ESTERNO'], ['Evento', 'c', 'EVENTO'],
  ['Network', 'c', 'NETWORK'], ['Consenso comunicazioni di marketing', 'c', ''], ['Consenso al tracciamento e-mail', 'c', ''],
  ['Città', 'c', 'CITTA'], ['Indirizzo', 'c', 'INDIRIZZO'], ['Codice Postale', 'c', 'CAP'], ['Provincia', 'c', 'PROVINCIA'],
  ['Regione', 'c', 'REGIONE'], ['Nazione', 'c', 'PAESE'],
  // azienda
  ['Nome azienda', 'a', 'RAGIONE_SOCIALE'], ['E-mail', 'a', 'EMAIL'], ['Numero di telefono', 'a', 'TELEFONO'],
  ['Nome dominio azienda', 'a', 'DOMINIO'], ['Partita IVA', 'a', 'PIVA'], ['SDI', 'a', 'SDI'], ['PEC', 'a', 'PEC'],
  ['Settore', 'a', 'SETTORE'], ['Fase del ciclo di vita', 'a', 'FASE'], ['Tipo azienda (non potenziale cliente)', 'a', 'TIPO_CONTATTO'],
  ['Città', 'a', 'CITTA'], ['Indirizzo', 'a', 'INDIRIZZO'], ['Codice postale', 'a', 'CAP'], ['Provincia', 'a', 'PROVINCIA'],
  ['Regione', 'a', 'REGIONE'], ['Nazione', 'a', 'PAESE'],
  // identificazione per gli aggiornamenti
  ['Record ID (contatto)', 'c', 'ID_HUBSPOT'], ['Record ID (azienda)', 'a', 'ID_HUBSPOT']
];

/**
 * Campi del form. lista = colonna di Liste_HubSpot (B2: il Settore del contatto usa l'elenco delle Professioni, come il
 * template). max = lunghezza massima. tipo: testo | email | tel | cap | multi | consenso | dominio | sdi.
 */
var HS_CAMPI = {
  TITOLO: { label: 'Titolo', lista: 'Titolo' }, NOME: { label: 'Nome', max: 80 }, COGNOME: { label: 'Cognome', max: 80 },
  EMAIL: { label: 'E-mail', tipo: 'email' }, TELEFONO: { label: 'Telefono', tipo: 'tel' },
  CELLULARE: { label: 'Cellulare', tipo: 'tel' }, PEC: { label: 'PEC', tipo: 'email' }, CF: { label: 'Codice fiscale' },
  LINGUA: { label: 'Lingua', lista: 'Lingua' }, PROFESSIONE: { label: 'Professione', lista: 'Professione' },
  QUALIFICA: { label: 'Qualifica', max: 100 }, AREE_INTERESSE: { label: 'Area di interesse', lista: 'Aree di interesse', tipo: 'multi' },
  FASE: { label: 'Fase del ciclo di vita', lista: 'Fase del ciclo di vita' },
  TIPO_CONTATTO: { label: 'Tipo contatto (non potenziale cliente)', lista: 'Tipo contatto (non potenziale cliente)' },
  ORIGINE_CONTATTO: { label: 'Origine', lista: 'Origine' }, SEGNALATORE: { label: 'Segnalatore', lista: 'Segnalatore' },
  SEGNALATORE_ESTERNO: { label: 'Segnalatore esterno', max: 100 }, EVENTO: { label: 'Evento', max: 100 },
  NETWORK: { label: 'Network', lista: 'Network' }, CONSENSO_TRATTAMENTO: { label: 'Consenso al trattamento dei dati', tipo: 'consenso' },
  RAGIONE_SOCIALE: { label: 'Nome azienda', max: 200 }, PIVA: { label: 'Partita IVA' }, DOMINIO: { label: 'Dominio', tipo: 'dominio' },
  SDI: { label: 'Codice SDI', tipo: 'sdi' }, INDIRIZZO: { label: 'Indirizzo', max: 150 }, CAP: { label: 'CAP', tipo: 'cap' },
  CITTA: { label: 'Città', max: 80 }, PROVINCIA: { label: 'Provincia', lista: 'Province' }, PAESE: { label: 'Nazione', lista: 'Nazioni' },
  SETTORE: { label: 'Settore', lista: 'Settore' }
};

/** Campi per blocco del form. Il Settore del contatto (B2) usa la lista Professione. */
var HS_BLOCCHI = {
  contatto: ['TITOLO', 'NOME', 'COGNOME', 'EMAIL', 'TELEFONO', 'CELLULARE', 'PEC', 'CF', 'LINGUA', 'PROFESSIONE', 'QUALIFICA',
    'SETTORE', 'AREE_INTERESSE', 'FASE', 'TIPO_CONTATTO', 'ORIGINE_CONTATTO', 'SEGNALATORE', 'SEGNALATORE_ESTERNO', 'EVENTO',
    'NETWORK', 'CONSENSO_TRATTAMENTO'],
  azienda: ['RAGIONE_SOCIALE', 'PIVA', 'EMAIL', 'TELEFONO', 'DOMINIO', 'SDI', 'PEC', 'SETTORE', 'FASE', 'TIPO_CONTATTO'],
  indirizzo: ['INDIRIZZO', 'CAP', 'CITTA', 'PROVINCIA', 'PAESE']
};
/** Obbligatori (D6 = come il form HubSpot; D4 = P.IVA azienda, CF persona). */
var HS_OBBLIGATORI = {
  contatto: ['TITOLO', 'NOME', 'COGNOME', 'EMAIL', 'LINGUA', 'PROFESSIONE', 'AREE_INTERESSE', 'ORIGINE_CONTATTO', 'CONSENSO_TRATTAMENTO'],
  azienda: ['RAGIONE_SOCIALE', 'PIVA'],
  indirizzo: ['CITTA', 'PAESE']
};

/** Province: sigla → [nome come nel template HubSpot, regione]. CI e VS (soppresse) → Sud Sardegna. */
var HS_PROVINCE = {
  AG: ['Agrigento', 'Sicilia'], AL: ['Alessandria', 'Piemonte'], AN: ['Ancona', 'Marche'], AO: ['Aosta', "Valle d'Aosta"],
  AQ: ["L'Aquila", 'Abruzzo'], AR: ['Arezzo', 'Toscana'], AP: ['Ascoli Piceno', 'Marche'], AT: ['Asti', 'Piemonte'],
  AV: ['Avellino', 'Campania'], BA: ['Bari', 'Puglia'], BT: ['Barletta-Andria-Trani', 'Puglia'], BL: ['Belluno', 'Veneto'],
  BN: ['Benevento', 'Campania'], BG: ['Bergamo', 'Lombardia'], BI: ['Biella', 'Piemonte'], BO: ['Bologna', 'Emilia-Romagna'],
  BZ: ['Bolzano', 'Trentino-Alto Adige'], BS: ['Brescia', 'Lombardia'], BR: ['Brindisi', 'Puglia'], CA: ['Cagliari', 'Sardegna'],
  CL: ['Caltanissetta', 'Sicilia'], CB: ['Campobasso', 'Molise'], CE: ['Caserta', 'Campania'], CT: ['Catania', 'Sicilia'],
  CZ: ['Catanzaro', 'Calabria'], CH: ['Chieti', 'Abruzzo'], CO: ['Como', 'Lombardia'], CS: ['Cosenza', 'Calabria'],
  CR: ['Cremona', 'Lombardia'], KR: ['Crotone', 'Calabria'], CN: ['Cuneo', 'Piemonte'], EN: ['Enna', 'Sicilia'],
  FM: ['Fermo', 'Marche'], FE: ['Ferrara', 'Emilia-Romagna'], FI: ['Firenze', 'Toscana'], FG: ['Foggia', 'Puglia'],
  FC: ['Forli-Cesena', 'Emilia-Romagna'], FR: ['Frosinone', 'Lazio'], GE: ['Genova', 'Liguria'],
  GO: ['Gorizia', 'Friuli-Venezia Giulia'], GR: ['Grosseto', 'Toscana'], IM: ['Imperia', 'Liguria'], IS: ['Isernia', 'Molise'],
  SP: ['La Spezia', 'Liguria'], LT: ['Latina', 'Lazio'], LE: ['Lecce', 'Puglia'], LC: ['Lecco', 'Lombardia'],
  LI: ['Livorno', 'Toscana'], LO: ['Lodi', 'Lombardia'], LU: ['Lucca', 'Toscana'], MC: ['Macerata', 'Marche'],
  MN: ['Mantova', 'Lombardia'], MS: ['Massa-Carrara', 'Toscana'], MT: ['Matera', 'Basilicata'], ME: ['Messina', 'Sicilia'],
  MI: ['Milano', 'Lombardia'], MO: ['Modena', 'Emilia-Romagna'], MB: ['Monza-Brianza', 'Lombardia'], NA: ['Napoli', 'Campania'],
  NO: ['Novara', 'Piemonte'], NU: ['Nuoro', 'Sardegna'], OG: ['Ogliastra', 'Sardegna'], OT: ['Olbia-Tempio', 'Sardegna'],
  OR: ['Oristano', 'Sardegna'], PD: ['Padova', 'Veneto'], PA: ['Palermo', 'Sicilia'], PR: ['Parma', 'Emilia-Romagna'],
  PV: ['Pavia', 'Lombardia'], PG: ['Perugia', 'Umbria'], PU: ['Pesaro-Urbino', 'Marche'], PE: ['Pescara', 'Abruzzo'],
  PC: ['Piacenza', 'Emilia-Romagna'], PI: ['Pisa', 'Toscana'], PT: ['Pistoia', 'Toscana'], PN: ['Pordenone', 'Friuli-Venezia Giulia'],
  PZ: ['Potenza', 'Basilicata'], PO: ['Prato', 'Toscana'], RG: ['Ragusa', 'Sicilia'], RA: ['Ravenna', 'Emilia-Romagna'],
  RC: ['Reggio Calabria', 'Calabria'], RE: ['Reggio Emilia', 'Emilia-Romagna'], RI: ['Rieti', 'Lazio'],
  RN: ['Rimini', 'Emilia-Romagna'], RM: ['Roma', 'Lazio'], RO: ['Rovigo', 'Veneto'], SA: ['Salerno', 'Campania'],
  SS: ['Sassari', 'Sardegna'], SV: ['Savona', 'Liguria'], SI: ['Siena', 'Toscana'], SR: ['Siracusa', 'Sicilia'],
  SO: ['Sondrio', 'Lombardia'], SU: ['Sud Sardegna', 'Sardegna'], CI: ['Sud Sardegna', 'Sardegna'], VS: ['Sud Sardegna', 'Sardegna'],
  TA: ['Taranto', 'Puglia'], TE: ['Teramo', 'Abruzzo'], TR: ['Terni', 'Umbria'], TO: ['Torino', 'Piemonte'],
  TP: ['Trapani', 'Sicilia'], TN: ['Trento', 'Trentino-Alto Adige'], TV: ['Treviso', 'Veneto'],
  TS: ['Trieste', 'Friuli-Venezia Giulia'], UD: ['Udine', 'Friuli-Venezia Giulia'], VA: ['Varese', 'Lombardia'],
  VE: ['Venezia', 'Veneto'], VB: ['Verbano-Cusio-Ossola', 'Piemonte'], VC: ['Vercelli', 'Piemonte'], VR: ['Verona', 'Veneto'],
  VV: ['Vibo Valentia', 'Calabria'], VI: ['Vicenza', 'Veneto'], VT: ['Viterbo', 'Lazio']
};

/** Nomi italiani dei paesi più frequenti → nome inglese della lista Nazioni del template. */
var HS_NAZIONI_IT = {
  'italia': 'Italy', 'germania': 'Germany', 'francia': 'France', 'spagna': 'Spain', 'svizzera': 'Switzerland',
  'austria': 'Austria', 'belgio': 'Belgium', 'paesi bassi': 'Netherlands', 'olanda': 'Netherlands', 'lussemburgo': 'Luxembourg',
  'regno unito': 'United Kingdom', 'gran bretagna': 'United Kingdom', 'inghilterra': 'United Kingdom', 'irlanda': 'Ireland',
  'stati uniti': 'United States', 'stati uniti d\'america': 'United States', 'usa': 'United States', 'canada': 'Canada',
  'portogallo': 'Portugal', 'grecia': 'Greece', 'polonia': 'Poland', 'romania': 'Romania', 'slovenia': 'Slovenia',
  'croazia': 'Croatia', 'repubblica ceca': 'Czech Republic', 'cechia': 'Czech Republic', 'slovacchia': 'Slovakia',
  'ungheria': 'Hungary', 'bulgaria': 'Bulgaria', 'danimarca': 'Denmark', 'svezia': 'Sweden', 'norvegia': 'Norway',
  'finlandia': 'Finland', 'malta': 'Malta', 'cipro': 'Cyprus', 'albania': 'Albania', 'serbia': 'Serbia', 'turchia': 'Turkey',
  'russia': 'Russia', 'cina': 'China', 'giappone': 'Japan', 'india': 'India', 'brasile': 'Brazil', 'argentina': 'Argentina',
  'messico': 'Mexico', 'emirati arabi uniti': 'United Arab Emirates', 'arabia saudita': 'Saudi Arabia', 'israele': 'Israel',
  'egitto': 'Egypt', 'marocco': 'Morocco', 'tunisia': 'Tunisia', 'sudafrica': 'South Africa', 'australia': 'Australia',
  'san marino': 'San Marino', 'monaco': 'Monaco', 'principato di monaco': 'Monaco', 'liechtenstein': 'Liechtenstein',
  'citta del vaticano': 'Holy See (Vatican City State)', 'vaticano': 'Holy See (Vatican City State)'
};

// ============================================================================== funzioni pure

function trim_(v) { return v === undefined || v === null ? '' : String(v).trim(); }

/**
 * Tendine dal foglio Liste_HubSpot (righe come readTable_): {Province: [...], ...}. "Aree di interesse" nel template è
 * un'unica cella ";A;B;…;": si separa. I valori restano come nel template (anche con spazi finali, es. "Dott. ").
 */
function listeHubspotPure_(rows) {
  var out = {};
  REGISTRO_SCHEMA.Liste_HubSpot.forEach(function (h) {
    var seen = {}, vals = [];
    rows.forEach(function (r) {
      String(r[h] === undefined || r[h] === null ? '' : r[h]).split(h === 'Aree di interesse' ? ';' : /\n/).forEach(function (v) {
        if (!trim_(v) || seen[trim_(v)]) return;
        seen[trim_(v)] = true;
        vals.push(h === 'Aree di interesse' ? trim_(v) : String(v));
      });
    });
    out[h] = vals;
  });
  return out;
}

/** Valore della lista che coincide (spazi esclusi, maiuscole indifferenti) con v; '' se nessuno. */
function valoreLista_(lista, v) {
  var k = trim_(v).toLowerCase();
  if (!k) return '';
  for (var i = 0; i < (lista || []).length; i++) if (trim_(lista[i]).toLowerCase() === k) return lista[i];
  return '';
}

/** Provincia da sigla o nome → {sigla, nome, regione}; null se non è una provincia italiana. */
function provinciaPure_(v) {
  var s = trim_(v).replace(/[()]/g, '').trim();
  if (!s) return null;
  var up = s.toUpperCase();
  if (HS_PROVINCE[up]) return { sigla: up === 'CI' || up === 'VS' ? 'SU' : up, nome: HS_PROVINCE[up][0], regione: HS_PROVINCE[up][1] };
  var k = normKey_(s);
  var ks = Object.keys(HS_PROVINCE);
  for (var i = 0; i < ks.length; i++) {
    if (normKey_(HS_PROVINCE[ks[i]][0]) === k) return { sigla: ks[i], nome: HS_PROVINCE[ks[i]][0], regione: HS_PROVINCE[ks[i]][1] };
  }
  return null;
}

/** Nazione del template (inglese) per un PAESE del Registro ("Italia", "ITALY", "Germania"…); '' se non riconosciuta. */
function nazionePure_(v, nazioni) {
  var s = trim_(v);
  if (!s) return '';
  var diretta = valoreLista_(nazioni, s);
  if (diretta) return diretta;
  var k = normKey_(s);
  var en = HS_NAZIONI_IT[k] || HS_NAZIONI_IT[s.toLowerCase()];
  return en ? (valoreLista_(nazioni, en) || (nazioni && nazioni.length ? '' : en)) : '';
}

function isItalia_(paese) { return /^(italia|italy|it)$/i.test(trim_(paese)); }

/** Aree di interesse proposte dalle practice del preventivo (D8): nomi confrontati senza maiuscole e simboli. */
function areeDaPracticePure_(practice, aree) {
  var out = [];
  (practice || []).forEach(function (p) {
    var k = normKey_(p);
    (aree || []).forEach(function (a) { if (normKey_(a) === k && out.indexOf(a) < 0) out.push(a); });
  });
  return out;
}

/**
 * Controlla e normalizza un blocco del form. blocco: 'contatto' | 'azienda' | 'indirizzo'. dati: {COLONNA: valore}.
 * opt: {obbligatori: bool, tipo: 'azienda'|'persona', paese, bloccati: {COL: true}}. I campi bloccati (già pieni in
 * anagrafica, D11) non si controllano né si scrivono. Ritorna {rec: {COL: valore}, errori: {COL: messaggio}}.
 */
function validaBloccoPure_(blocco, dati, liste, opt) {
  dati = dati || {};
  opt = opt || {};
  var bloccati = opt.bloccati || {};
  var rec = {}, e = {};
  var campi = HS_BLOCCHI[blocco];
  var estero = opt.paese ? !isItalia_(opt.paese) : false;
  campi.forEach(function (k) {
    if (bloccati[k]) return;
    var def = HS_CAMPI[k];
    var lista = def.lista ? liste[blocco === 'contatto' && k === 'SETTORE' ? 'Professione' : def.lista] : null;
    var raw = dati[k];
    var v;
    if (def.tipo === 'multi') {
      var arr = Array.isArray(raw) ? raw : trim_(raw).split(';');
      var vals = [];
      arr.forEach(function (x) {
        if (!trim_(x)) return;
        var m = valoreLista_(lista, x);
        if (!m) e[k] = 'Valore non previsto: ' + trim_(x).slice(0, 60);
        else if (vals.indexOf(m) < 0) vals.push(m);
      });
      v = vals.join(';');
    } else if (def.tipo === 'consenso') {
      v = raw === true || /^(s[iì]|true|1)$/i.test(trim_(raw)) ? 'Sì' : '';
    } else if (k === 'PROVINCIA') {
      v = '';
      if (trim_(raw)) {
        var pr = provinciaPure_(raw);
        if (!pr) e[k] = 'Provincia non riconosciuta.';
        else v = pr.sigla;
      }
    } else if (lista) {
      v = '';
      if (trim_(raw)) {
        v = trim_(valoreLista_(lista, raw));
        if (!v) e[k] = 'Scegli un valore dell\'elenco.';
      }
    } else {
      v = cleanText_(raw, def.max || 120);
    }
    if (v && !e[k]) {
      if (def.tipo === 'email') {
        v = normalizeEmail_(v);
        if (!isValidEmail_(v)) e[k] = (k === 'PEC' ? 'PEC' : 'E-mail') + ' non valida.';
      } else if (def.tipo === 'tel') {
        if (!/^[+0-9 ()./-]{5,40}$/.test(v)) e[k] = 'Numero non valido (solo cifre, spazi e + ( ) . / -).';
      } else if (def.tipo === 'cap') {
        if (!estero && !/^\d{5}$/.test(v)) e[k] = 'Il CAP italiano ha 5 cifre.';
      } else if (def.tipo === 'dominio') {
        v = v.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
        if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(v)) e[k] = 'Dominio non valido (es. azienda.it).';
      } else if (def.tipo === 'sdi') {
        v = v.toUpperCase();
        if (!/^[A-Z0-9]{7}$/.test(v)) e[k] = 'Il codice SDI ha 7 caratteri.';
      } else if (k === 'PIVA') {
        var p = normPiva_(v);
        if (p) v = p;
        else if (estero && /^[A-Za-z0-9 .-]{4,20}$/.test(v)) v = v.toUpperCase().replace(/[ .-]/g, '');
        else e[k] = estero ? 'Partita IVA / VAT non valida.' : 'P.IVA non valida (11 cifre con cifra di controllo).';
      } else if (k === 'CF') {
        var c = normCf_(v);
        if (c) v = c;
        else if (estero && /^[A-Za-z0-9 .-]{4,20}$/.test(v)) v = v.toUpperCase().replace(/[ .-]/g, '');
        else e[k] = 'Codice fiscale non valido.';
      }
    }
    rec[k] = e[k] ? '' : v;
  });
  if (opt.obbligatori) {
    var obbl = HS_OBBLIGATORI[blocco].slice();
    if (blocco === 'contatto' && opt.tipo === 'persona') obbl.push('CF');
    if (blocco === 'contatto' && rec.ORIGINE_CONTATTO && normKey_(rec.ORIGINE_CONTATTO) === 'segnalatore') obbl.push('SEGNALATORE');
    obbl.forEach(function (k) {
      if (!bloccati[k] && !rec[k] && !e[k]) {
        e[k] = k === 'CONSENSO_TRATTAMENTO' ? 'Il consenso del cliente è obbligatorio.' : 'Campo obbligatorio.';
      }
    });
  }
  return { rec: rec, errori: e };
}

/**
 * Form "Nuovo cliente" completo. p: {tipo, cliente: {…}, referente: {…}}. Per l'azienda: cliente = blocco azienda +
 * indirizzo, referente = blocco contatto. Per la persona: cliente = contatto + indirizzo, nessun referente.
 * Ritorna {errori: {'cliente.COL'|'referente.COL': msg}, cliente: {COL…}, referente: {COL…}|null}.
 */
function validaNuovoClientePure_(p, liste) {
  p = p || {};
  var tipo = p.tipo === 'persona' ? 'persona' : p.tipo === 'azienda' ? 'azienda' : '';
  var err = {};
  if (!tipo) return { errori: { tipo: 'Scegli azienda o persona fisica.' }, cliente: null, referente: null };
  var dc = p.cliente || {};
  var paese = valoreLista_(liste.Nazioni, dc.PAESE) || dc.PAESE;
  var ind = validaBloccoPure_('indirizzo', dc, liste, { obbligatori: true, paese: paese });
  var cli = {}, ref = null;
  var merge = function (pref, v) {
    Object.keys(v.errori).forEach(function (k) { err[pref + k] = v.errori[k]; });
    Object.keys(v.rec).forEach(function (k) { (pref === 'cliente.' ? cli : ref)[k] = v.rec[k]; });
  };
  if (tipo === 'azienda') {
    merge('cliente.', validaBloccoPure_('azienda', dc, liste, { obbligatori: true, paese: paese }));
    merge('cliente.', ind);
    ref = {};
    merge('referente.', validaBloccoPure_('contatto', p.referente, liste, { obbligatori: true, tipo: 'azienda', paese: paese }));
  } else {
    merge('cliente.', validaBloccoPure_('contatto', dc, liste, { obbligatori: true, tipo: 'persona', paese: paese }));
    merge('cliente.', ind);
  }
  if (cli.PAESE && isItalia_(cli.PAESE)) cli.PAESE = 'Italia';   // nel Registro e nel PDF l'Italia resta in italiano
  if (cli.PAESE && cli.PAESE !== 'Italia' && cli.PROVINCIA) cli.PROVINCIA = '';
  if (tipo === 'azienda' && !cli.DOMINIO && cli.EMAIL && !isMailProviderDomain_(cli.EMAIL.split('@')[1])) {
    cli.DOMINIO = cli.EMAIL.split('@')[1];
  }
  cli.TIPO = tipo;
  return { errori: err, cliente: cli, referente: ref };
}

/**
 * Completa anagrafica (D11): dei valori controllati scrive solo quelli dei campi vuoti nella riga. Ritorna
 * {riga, cambiati: [COL]} senza toccare la riga originale.
 */
function completaVuotiPure_(riga, rec) {
  var out = {}, cambiati = [];
  Object.keys(riga).forEach(function (k) { out[k] = riga[k]; });
  Object.keys(rec || {}).forEach(function (k) {
    if (rec[k] && !trim_(out[k])) { out[k] = rec[k]; cambiati.push(k); }
  });
  return { riga: out, cambiati: cambiati };
}

/** Campi già pieni di una riga (bloccati nel form di completamento). */
function campiPieniPure_(riga, campi) {
  var o = {};
  campi.forEach(function (k) { if (trim_(riga[k])) o[k] = true; });
  return o;
}

/** Stato HubSpot dopo un completamento: chi non è ancora in HubSpot resta (o diventa) "da esportare". */
function statoDopoCompletamento_(riga) {
  if (trim_(riga.STATO_HUBSPOT) === HS_STATO_NUOVO || !trim_(riga.ID_HUBSPOT)) return HS_STATO_NUOVO;
  return HS_STATO_UPDATE;
}

/** Unisce l'elenco dei campi aggiornati (separati da ;) senza doppioni. */
function unisciCampi_(prima, nuovi) {
  var l = trim_(prima) ? trim_(prima).split(';') : [];
  (nuovi || []).forEach(function (k) { if (l.indexOf(k) < 0) l.push(k); });
  return l.join(';');
}

/**
 * Campi obbligatori per HubSpot mancanti (per l'avviso "Anagrafica incompleta" nel passo Cliente).
 * Ritorna {cliente: [label], referenti: {ID_REFERENTE: [label]}}.
 */
function mancantiHsPure_(cli, refs) {
  var tipo = cli.TIPO === 'persona' ? 'persona' : 'azienda';
  var lab = function (k) { return HS_CAMPI[k].label; };
  var obbl = tipo === 'persona' ? HS_OBBLIGATORI.contatto.concat(['CF'], HS_OBBLIGATORI.indirizzo)
    : HS_OBBLIGATORI.azienda.concat(HS_OBBLIGATORI.indirizzo);
  var out = { cliente: obbl.filter(function (k) { return !trim_(cli[k]); }).map(lab), referenti: {} };
  (refs || []).forEach(function (r) {
    out.referenti[r.ID_REFERENTE] = HS_OBBLIGATORI.contatto.filter(function (k) { return !trim_(r[k]); }).map(lab);
  });
  return out;
}

function inAttesaHs_(r) { var s = trim_(r.STATO_HUBSPOT); return s === HS_STATO_NUOVO || s === HS_STATO_UPDATE; }

/**
 * Righe del file di export (B1, D13). Una riga per contatto: persona fisica = una riga senza azienda; azienda = una
 * riga per referente in attesa (con i dati azienda), oppure una riga solo azienda se nessun referente è in attesa.
 * Per un record già in HubSpot ("da aggiornare") si esportano il Record ID e i soli CAMPI_AGGIORNATI (più il nome,
 * per riconoscerlo a vista); per un record nuovo tutti i campi.
 * Ritorna {righe: [[46 valori]], clienti: [ID_CLIENTE], referenti: [ID_REFERENTE], nuovi, aggiornamenti, avvisi: [testo]}.
 */
function righeExportHsPure_(clienti, referenti, liste) {
  var refPerCliente = {};
  referenti.forEach(function (r) { if (r.ID_CLIENTE) (refPerCliente[r.ID_CLIENTE] = refPerCliente[r.ID_CLIENTE] || []).push(r); });
  var cliPerId = {};
  clienti.forEach(function (c) { if (c.ID_CLIENTE) cliPerId[c.ID_CLIENTE] = c; });
  var out = { righe: [], clienti: [], referenti: [], nuovi: 0, aggiornamenti: 0, avvisi: [] };
  var conta = function (r) { if (trim_(r.STATO_HUBSPOT) === HS_STATO_UPDATE) out.aggiornamenti++; else out.nuovi++; };
  var avviso = function (r, t) { if (out.avvisi.indexOf(t) < 0) out.avvisi.push(t); };

  // valori di un record per le colonne di un lato ('c' contatto, 'a' azienda), con il filtro dei campi aggiornati
  var valori = function (r, lato, persona) {
    var vals = {};
    if (!r) return vals;
    var update = trim_(r.STATO_HUBSPOT) === HS_STATO_UPDATE;
    var campi = update ? trim_(r.CAMPI_AGGIORNATI).split(';').filter(String) : null;
    var tiene = function (k) {
      if (!update) return true;
      if (k === 'ID_HUBSPOT' || k === 'NOME' || k === 'COGNOME' || k === 'RAGIONE_SOCIALE') return true;
      if (k === 'REGIONE') return campi.indexOf('PROVINCIA') >= 0;
      return campi.indexOf(k) >= 0;
    };
    var nome = clienteLabel_(r);
    HS_COLONNE.forEach(function (c) {
      if (c[1] !== lato || !c[2] || !tiene(c[2])) return;
      var k = c[2], v = trim_(r[k]);
      if (k === 'PROVINCIA' || k === 'REGIONE') {
        var pr = isItalia_(r.PAESE) || !trim_(r.PAESE) ? provinciaPure_(r.PROVINCIA) : null;
        if (trim_(r.PROVINCIA) && !pr && k === 'PROVINCIA' && (isItalia_(r.PAESE) || !trim_(r.PAESE))) {
          avviso(r, 'Provincia non riconosciuta per ' + nome + ': "' + trim_(r.PROVINCIA) + '" (lasciata vuota)');
        }
        v = pr ? (k === 'PROVINCIA' ? valoreLista_(liste.Province, pr.nome) || pr.nome : pr.regione) : '';
      } else if (k === 'PAESE') {
        var n = nazionePure_(v || (lato === 'a' || persona ? '' : ''), liste.Nazioni);
        if (v && !n) avviso(r, 'Nazione non riconosciuta per ' + nome + ': "' + v + '" (lasciata vuota)');
        v = n;
      } else if (k === 'AREE_INTERESSE') {
        v = v ? ';' + v + ';' : '';
      } else if (k === 'TITOLO') {
        v = valoreLista_(liste.Titolo, v) || v;   // il template ha valori con spazio finale ("Dott. ")
      }
      vals[c[0] + '|' + lato] = v;
    });
    return vals;
  };
  var riga = function (contatto, azienda, persona, indirizzoContatto) {
    var vc = valori(contatto, 'c', persona), va = valori(azienda, 'a', persona);
    if (indirizzoContatto && contatto && trim_(contatto.STATO_HUBSPOT) !== HS_STATO_UPDATE) {
      // il referente non ha indirizzo proprio: si usa quello dell'azienda (Nazione obbligatoria in HubSpot)
      var ia = valori(Object.assign({}, indirizzoContatto, { STATO_HUBSPOT: HS_STATO_NUOVO }), 'a', false);
      ['Città', 'Indirizzo', 'Provincia', 'Regione', 'Nazione'].forEach(function (h) { vc[h + '|c'] = ia[h + '|a'] || ''; });
      vc['Codice Postale|c'] = ia['Codice postale|a'] || '';
    }
    out.righe.push(HS_COLONNE.map(function (c) { var x = (c[1] === 'c' ? vc : va)[c[0] + '|' + c[1]]; return x === undefined ? '' : x; }));
  };

  clienti.forEach(function (c) {
    if (!c.ID_CLIENTE) return;
    var persona = c.TIPO === 'persona';
    var refs = persona ? [] : (refPerCliente[c.ID_CLIENTE] || []).filter(inAttesaHs_);
    var cAttesa = inAttesaHs_(c);
    if (!cAttesa && !refs.length) return;
    if (persona) {
      riga(c, null, true);
      out.clienti.push(c.ID_CLIENTE); conta(c);
      return;
    }
    // azienda: se non è in attesa, nelle righe dei referenti va solo come riferimento (nome + Record ID)
    var az = cAttesa ? c : { RAGIONE_SOCIALE: c.RAGIONE_SOCIALE, ID_HUBSPOT: c.ID_HUBSPOT, STATO_HUBSPOT: HS_STATO_UPDATE,
      CAMPI_AGGIORNATI: '', PAESE: c.PAESE };
    if (cAttesa) { out.clienti.push(c.ID_CLIENTE); conta(c); }
    if (!refs.length) { riga(null, az, false); return; }
    refs.forEach(function (r) {
      riga(r, az, false, c);
      out.referenti.push(r.ID_REFERENTE); conta(r);
    });
  });
  // referenti in attesa di un cliente persona o inesistente: segnalati, non esportati
  referenti.forEach(function (r) {
    if (!inAttesaHs_(r)) return;
    var c = cliPerId[r.ID_CLIENTE];
    if (!c || c.TIPO === 'persona') out.avvisi.push('Referente ' + r.ID_REFERENTE + ' senza azienda: non esportato');
  });
  return out;
}

/** Stato dopo l'export: righe esportate → "esportato", data, lotto; CAMPI_AGGIORNATI svuotato. */
function segnaEsportatiPure_(rows, idCol, ids, lotto, ts) {
  var set = {};
  ids.forEach(function (id) { set[id] = true; });
  rows.forEach(function (r) {
    if (!set[r[idCol]]) return;
    r.STATO_HUBSPOT = HS_STATO_FATTO; r.ESPORTATO_IL = ts; r.LOTTO_EXPORT = lotto; r.CAMPI_AGGIORNATI = '';
  });
  return rows;
}

/** D1–D3: clienti senza P.IVA né CF (da togliere) e i loro referenti. */
function clientiSenzaDocPure_(clienti, referenti) {
  var via = {};
  var tolti = clienti.filter(function (c) { return c.ID_CLIENTE && !trim_(c.PIVA) && !trim_(c.CF); });
  tolti.forEach(function (c) { via[c.ID_CLIENTE] = true; });
  return {
    clienti: clienti.filter(function (c) { return !via[c.ID_CLIENTE]; }),
    referenti: referenti.filter(function (r) { return !via[r.ID_CLIENTE]; }),
    clientiTolti: tolti.length,
    referentiTolti: referenti.filter(function (r) { return via[r.ID_CLIENTE]; }).length
  };
}

// ============================================================================== fogli e azioni

/** Tendine dal foglio (cache 10 minuti; si svuota con "Svuota cache" o "Inizializza / verifica struttura"). */
function listeHubspot_() {
  var cache = CacheService.getScriptCache();
  var c = cache.get(HS_LISTE_CACHE);
  if (c) { try { return JSON.parse(c); } catch (e) { /* ricarica */ } }
  var l = listeHubspotPure_(readTable_('Liste_HubSpot'));
  try { cache.put(HS_LISTE_CACHE, JSON.stringify(l), 600); } catch (e) { /* troppo grande: senza cache */ }
  return l;
}

function listeOk_(l) {
  return ['Nazioni', 'Titolo', 'Lingua', 'Professione', 'Aree di interesse', 'Origine'].every(function (h) { return l[h] && l[h].length; });
}

function actClientiListe_() {
  var l = listeHubspot_();
  if (!listeOk_(l)) fail_('LISTE_HUBSPOT_ASSENTI');
  return { liste: l, faseDefault: valoreLista_(l['Fase del ciclo di vita'], HS_FASE_DEFAULT), campi: HS_CAMPI,
    blocchi: HS_BLOCCHI, obbligatori: HS_OBBLIGATORI,
    province: Object.keys(HS_PROVINCE).filter(function (k) { return k !== 'CI' && k !== 'VS'; })
      .map(function (k) { return [k, HS_PROVINCE[k][0]]; }) };
}

/** Riga (numero) e valori del primo record con colonna = valore; null se assente. */
function rigaWhere_(name, colName, value) {
  var sh = sheet_(name);
  var hdr = REGISTRO_SCHEMA[name];
  var last = sh.getLastRow();
  if (last < 2) return null;
  var cell = sh.getRange(2, hdr.indexOf(colName) + 1, last - 1, 1).createTextFinder(String(value))
    .matchEntireCell(true).matchCase(true).findNext();
  if (!cell) return null;
  var v = sh.getRange(cell.getRow(), 1, 1, hdr.length).getValues()[0];
  var o = {};
  hdr.forEach(function (h, i) { o[h] = v[i] === undefined || v[i] === null ? '' : String(v[i]); });
  return { n: cell.getRow(), o: o };
}

function scriviRiga_(name, n, o) {
  var hdr = REGISTRO_SCHEMA[name];
  var vals = [hdr.map(function (h) { var s = o[h] === undefined || o[h] === null ? '' : String(o[h]); return s.charAt(0) === '=' ? "'" + s : s; })];
  sheet_(name).getRange(n, 1, 1, hdr.length).setNumberFormat('@').setValues(vals);
}

function aggiungiRiga_(name, o) {
  var sh = sheet_(name);
  var n = Math.max(sh.getLastRow(), 1) + 1;
  if (sh.getMaxRows() < n) sh.insertRowsAfter(sh.getMaxRows(), n - sh.getMaxRows());
  scriviRiga_(name, n, o);
}

/** Nuovo ID dal contatore; salta gli ID già presenti (contatore indietro, righe inserite a mano). */
function nuovoId_(chiave, prefisso) {
  var foglio = chiave === 'CLI' ? 'Clienti' : 'Referenti', col = chiave === 'CLI' ? 'ID_CLIENTE' : 'ID_REFERENTE';
  var n = counter_(chiave);
  while (rigaWhere_(foglio, col, prefisso + String(n).padStart(6, '0'))) n++;
  setCounter_(chiave, n + 1);
  return prefisso + String(n).padStart(6, '0');
}

function erroriForm_(err) {
  var e = new Error('FORM_NON_VALIDO');
  e.code = 'FORM_NON_VALIDO';
  e.extra = { campi: err };
  throw e;
}

/** Doppioni: stessa P.IVA (azienda) o stesso CF (persona) già in anagrafica. */
function doppioneCliente_(cli) {
  var col = cli.TIPO === 'persona' ? 'CF' : 'PIVA';
  if (!cli[col]) return null;
  var r = rigaWhere_('Clienti', col, cli[col]);
  return r ? { id: r.o.ID_CLIENTE, nome: clienteLabel_(r.o) } : null;
}

function actClientiCrea_(p, user) {
  var liste = listeHubspot_();
  if (!listeOk_(liste)) fail_('LISTE_HUBSPOT_ASSENTI');
  var v = validaNuovoClientePure_(p, liste);
  if (Object.keys(v.errori).length) erroriForm_(v.errori);
  return conLock_(function () {
    var dop = doppioneCliente_(v.cliente);
    if (dop) {
      var e = new Error('CLIENTE_ESISTENTE'); e.code = 'CLIENTE_ESISTENTE'; e.extra = { cliente: dop }; throw e;
    }
    var ts = new Date().toISOString(), chi = user.email;
    var cli = Object.assign({}, v.cliente, {
      ID_CLIENTE: nuovoId_('CLI', 'CLI-'), ORIGINE: 'configuratore', STATO_HUBSPOT: HS_STATO_NUOVO, CREATO_DA: chi,
      CREATO_IL: ts, AGGIORNATO_IL: ts, CLIENTE_ELIBRA: '', ESPORTATO_IL: '', CAMPI_AGGIORNATI: '', LOTTO_EXPORT: ''
    });
    cli.RICERCA = searchText_(cli);
    aggiungiRiga_('Clienti', cli);
    var refId = '';
    if (v.referente) {
      var ref = Object.assign({}, v.referente, {
        ID_REFERENTE: nuovoId_('REF', 'REF-'), ID_CLIENTE: cli.ID_CLIENTE, ORIGINE: 'configuratore', STATO_HUBSPOT: HS_STATO_NUOVO,
        CREATO_DA: chi, CREATO_IL: ts, AGGIORNATO_IL: ts
      });
      ref.RICERCA = searchText_(ref);
      aggiungiRiga_('Referenti', ref);
      refId = ref.ID_REFERENTE;
    }
    invalidateClientiIndex_();
    log_('INFO', 'clienti.crea', chi, cli.ID_CLIENTE + (refId ? ' + ' + refId : ''));
    return { id: cli.ID_CLIENTE, referente: refId };
  });
}

/**
 * Completa anagrafica: p = {id, cliente: {…}, referente: {id?, …}}. Solo campi vuoti (D11). Con referente.id si
 * completa quel referente; senza id e con dati si crea un referente nuovo dell'azienda.
 */
function actClientiCompleta_(p, user) {
  var id = String(p.id || '');
  if (!/^CLI-\d{6}$/.test(id)) fail_('NOT_FOUND');
  var liste = listeHubspot_();
  if (!listeOk_(liste)) fail_('LISTE_HUBSPOT_ASSENTI');
  return conLock_(function () {
    var r = rigaWhere_('Clienti', 'ID_CLIENTE', id);
    if (!r) fail_('NOT_FOUND');
    var c = r.o, persona = c.TIPO === 'persona';
    var err = {}, ts = new Date().toISOString();
    var dc = p.cliente || {};
    var paese = trim_(c.PAESE) || valoreLista_(liste.Nazioni, dc.PAESE) || dc.PAESE;
    var blocchiCli = persona ? ['contatto', 'indirizzo'] : ['azienda', 'indirizzo'];
    var recCli = {};
    blocchiCli.forEach(function (b) {
      var vb = validaBloccoPure_(b, dc, liste, { obbligatori: true, tipo: persona ? 'persona' : 'azienda', paese: paese,
        bloccati: campiPieniPure_(c, HS_BLOCCHI[b]) });
      Object.keys(vb.errori).forEach(function (k) { err['cliente.' + k] = vb.errori[k]; });
      Object.keys(vb.rec).forEach(function (k) { recCli[k] = vb.rec[k]; });
    });
    if (recCli.PAESE && isItalia_(recCli.PAESE)) recCli.PAESE = 'Italia';
    var dr = p.referente || null, refRow = null, recRef = null;
    var refDati = dr && HS_BLOCCHI.contatto.some(function (k) { return k !== 'FASE' && trim_(Array.isArray(dr[k]) ? dr[k].join('') : dr[k]); });
    if (!persona && dr && (dr.id || refDati)) {
      if (dr.id) {
        refRow = rigaWhere_('Referenti', 'ID_REFERENTE', String(dr.id));
        if (!refRow || refRow.o.ID_CLIENTE !== id) fail_('NOT_FOUND');
      }
      var vr = validaBloccoPure_('contatto', dr, liste, { obbligatori: true, tipo: 'azienda', paese: paese,
        bloccati: refRow ? campiPieniPure_(refRow.o, HS_BLOCCHI.contatto) : {} });
      Object.keys(vr.errori).forEach(function (k) { err['referente.' + k] = vr.errori[k]; });
      recRef = vr.rec;
    }
    if (Object.keys(err).length) erroriForm_(err);
    var chi = user.email, cambiati = [];
    var mc = completaVuotiPure_(c, recCli);
    if (mc.cambiati.length) {
      var nc = mc.riga;
      nc.STATO_HUBSPOT = statoDopoCompletamento_(c);
      nc.CAMPI_AGGIORNATI = nc.STATO_HUBSPOT === HS_STATO_UPDATE ? unisciCampi_(c.CAMPI_AGGIORNATI, mc.cambiati) : '';
      nc.AGGIORNATO_IL = ts;
      nc.RICERCA = searchText_(nc);
      scriviRiga_('Clienti', r.n, nc);
      cambiati.push(id + ': ' + mc.cambiati.join(', '));
    }
    var refId = '';
    if (recRef && refRow) {
      var mr = completaVuotiPure_(refRow.o, recRef);
      refId = refRow.o.ID_REFERENTE;
      if (mr.cambiati.length) {
        var nr = mr.riga;
        nr.STATO_HUBSPOT = statoDopoCompletamento_(refRow.o);
        nr.CAMPI_AGGIORNATI = nr.STATO_HUBSPOT === HS_STATO_UPDATE ? unisciCampi_(refRow.o.CAMPI_AGGIORNATI, mr.cambiati) : '';
        nr.AGGIORNATO_IL = ts;
        nr.RICERCA = searchText_(nr);
        scriviRiga_('Referenti', refRow.n, nr);
        cambiati.push(refId + ': ' + mr.cambiati.join(', '));
      }
    } else if (recRef) {
      var nuovo = Object.assign({}, recRef, { ID_REFERENTE: nuovoId_('REF', 'REF-'), ID_CLIENTE: id, ORIGINE: 'configuratore',
        STATO_HUBSPOT: HS_STATO_NUOVO, CREATO_DA: chi, CREATO_IL: ts, AGGIORNATO_IL: ts });
      nuovo.RICERCA = searchText_(nuovo);
      aggiungiRiga_('Referenti', nuovo);
      refId = nuovo.ID_REFERENTE;
      cambiati.push(refId + ': nuovo referente');
    }
    if (cambiati.length) {
      invalidateClientiIndex_();
      log_('INFO', 'clienti.completa', chi, cambiati.join(' · ').slice(0, 300));
    }
    return { id: id, referente: refId, cambiati: cambiati.length };
  });
}

/** Record in attesa di export (anteprima per l'admin). */
function actHubspotStato_() {
  var x = righeExportHsPure_(readTable_('Clienti'), readTable_('Referenti'), listeHubspot_());
  return { righe: x.righe.length, nuovi: x.nuovi, aggiornamenti: x.aggiornamenti, avvisi: x.avvisi.slice(0, 50),
    lotti: lottiHs_() };
}

function lottiHs_() {
  return readTable_('Export_HubSpot').filter(function (l) { return l.LOTTO; }).reverse().slice(0, 50).map(function (l) {
    return { lotto: l.LOTTO, ts: l.TS, utente: l.UTENTE, nuovi: Number(l.NUOVI) || 0, aggiornamenti: Number(l.AGGIORNAMENTI) || 0,
      righe: Number(l.RIGHE) || 0, file: l.FILE_NOME };
  });
}

function cartellaExportHs_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('EXPORT_HS_FOLDER_ID');
  if (id) return DriveApp.getFolderById(id);
  var par = DriveApp.getFileById(SpreadsheetApp.getActive().getId()).getParents();
  var f = par.hasNext() ? par.next().createFolder('export_hubspot') : DriveApp.createFolder('export_hubspot');
  props.setProperty('EXPORT_HS_FOLDER_ID', f.getId());
  return f;
}

/**
 * File .xlsx del lotto (B4): Google Sheet temporaneo con "Foglio1" (intestazioni del template + 2 Record ID) e
 * "Opzioni scelta" (copia di Liste_HubSpot), esportato in xlsx e poi cestinato.
 */
function creaXlsxHs_(nome, righe) {
  var ss = SpreadsheetApp.create(nome);
  try {
    var sh = ss.getSheets()[0];
    sh.setName('Foglio1');
    var dati = [HS_COLONNE.map(function (c) { return c[0]; })].concat(righe);
    sh.getRange(1, 1, dati.length, HS_COLONNE.length).setNumberFormat('@').setValues(dati);
    sh.getRange(1, 1, 1, HS_COLONNE.length).setFontWeight('bold');
    sh.setFrozenRows(1);
    var liste = sheet_('Liste_HubSpot').getDataRange().getValues();
    var op = ss.insertSheet('Opzioni scelta');
    if (liste.length && liste[0].length) op.getRange(1, 1, liste.length, liste[0].length).setValues(liste);
    SpreadsheetApp.flush();
    var resp = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx', {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (resp.getResponseCode() !== 200) throw new Error('export xlsx: HTTP ' + resp.getResponseCode());
    var blob = resp.getBlob().setName(nome + '.xlsx');
    return cartellaExportHs_().createFile(blob);
  } finally {
    try { DriveApp.getFileById(ss.getId()).setTrashed(true); } catch (e) { /* resta nel Drive: innocuo */ }
  }
}

/** Export di un nuovo lotto (admin): file, registro Export_HubSpot, record segnati "esportato". */
function actHubspotExport_(p, user) {
  return conLock_(function () {
    var clienti = readTable_('Clienti'), referenti = readTable_('Referenti');
    var liste = listeHubspot_();
    var x = righeExportHsPure_(clienti, referenti, liste);
    if (!x.righe.length) fail_('NIENTE_DA_ESPORTARE');
    var n = counter_('HS');
    var lotto = 'HS-' + String(n).padStart(4, '0');
    var ts = new Date().toISOString();
    var nome = 'HubSpot_' + lotto + '_' + Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyyMMdd-HHmm');
    var file = creaXlsxHs_(nome, x.righe);
    writeTable_('Clienti', segnaEsportatiPure_(clienti, 'ID_CLIENTE', x.clienti, lotto, ts));
    writeTable_('Referenti', segnaEsportatiPure_(referenti, 'ID_REFERENTE', x.referenti, lotto, ts));
    setCounter_('HS', n + 1);
    sheet_('Export_HubSpot').appendRow([lotto, ts, user.email, String(x.nuovi), String(x.aggiornamenti), String(x.righe.length),
      file.getId(), file.getName(), x.avvisi.join(' | ').slice(0, 2000)]);
    invalidateClientiIndex_();
    log_('INFO', 'hubspot.export', user.email, lotto + ': ' + x.righe.length + ' righe');
    return { lotto: lotto, nome: file.getName(), righe: x.righe.length, nuovi: x.nuovi, aggiornamenti: x.aggiornamenti,
      avvisi: x.avvisi.slice(0, 50), base64: Utilities.base64Encode(file.getBlob().getBytes()) };
  });
}

/** Riscarica il file di un lotto già esportato, senza cambiare stati (D13). */
function actHubspotScarica_(p) {
  var lotto = String(p.lotto || '');
  if (!/^HS-\d{4,}$/.test(lotto)) fail_('NOT_FOUND');
  var l = readTable_('Export_HubSpot').filter(function (r) { return r.LOTTO === lotto; })[0];
  if (!l || !l.FILE_ID) fail_('NOT_FOUND');
  var f = DriveApp.getFileById(l.FILE_ID);
  return { lotto: lotto, nome: f.getName(), base64: Utilities.base64Encode(f.getBlob().getBytes()) };
}

/** Menu: toglie i clienti senza P.IVA né CF e i loro referenti (D1–D3), con copia di sicurezza del Registro. */
function menuPulisciClientiSenzaDoc() {
  var ui = SpreadsheetApp.getUi();
  var x = clientiSenzaDocPure_(readTable_('Clienti'), readTable_('Referenti'));
  if (!x.clientiTolti) { ui.alert('Pulizia clienti', 'Nessun cliente senza P.IVA e codice fiscale.', ui.ButtonSet.OK); return; }
  var ok = ui.alert('Pulizia clienti', 'Verranno tolti ' + x.clientiTolti + ' clienti senza P.IVA né codice fiscale e i loro ' +
    x.referentiTolti + ' referenti.\nPrima si fa una copia di sicurezza del Registro nella stessa cartella. Procedere?',
    ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  var r = pulisciClientiSenzaDoc_('menu del foglio');
  ui.alert('Pulizia clienti', r.join('\n'), ui.ButtonSet.OK);
}

function pulisciClientiSenzaDoc_(chi) {
  return conLock_(function () {
    var ss = SpreadsheetApp.getActive();
    var nome = ss.getName() + '_backup_' + Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyyMMdd-HHmmss');
    var par = DriveApp.getFileById(ss.getId()).getParents();
    DriveApp.getFileById(ss.getId()).makeCopy(nome, par.hasNext() ? par.next() : DriveApp.getRootFolder());
    var x = clientiSenzaDocPure_(readTable_('Clienti'), readTable_('Referenti'));
    writeTable_('Clienti', x.clienti);
    writeTable_('Referenti', x.referenti);
    invalidateClientiIndex_();
    log_('INFO', 'pulizia.clienti', chi, 'tolti ' + x.clientiTolti + ' clienti e ' + x.referentiTolti + ' referenti');
    return ['Copia di sicurezza: ' + nome, 'Clienti tolti: ' + x.clientiTolti, 'Referenti tolti: ' + x.referentiTolti,
      'Clienti rimasti: ' + x.clienti.length];
  });
}
