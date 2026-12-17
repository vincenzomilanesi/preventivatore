/**
 * Configurazione del backend Preventivatore (fase 1: Google Sheet + Apps Script).
 *
 * Lo script è "container-bound" al Google Sheet "Preventivatore_Registro".
 * Proprietà dello script (Impostazioni progetto > Proprietà script), create/verificate dal menu
 * "Preventivatore > Inizializza struttura":
 *   PROXY_SECRET          segreto condiviso con la Pages Function Cloudflare (generato dal setup)
 *   ALLOWED_DOMAINS       domini e-mail ammessi al login, separati da virgola (es. bacciardipartners.it)
 *   DB_CATALOGO_ID        ID del Google Sheet DB_Catalogo (SERVIZI, ATTIVITA, PILLAR, _LISTE)
 *   PREVENTIVI_FOLDER_ID  ID della cartella Drive "Preventivi" (creata dal setup)
 *   IMPORT_FOLDER_ID      ID della cartella Drive "import_hubspot" (creata dal setup)
 *   CATALOGO_FOLDER_ID    ID della cartella Drive "catalogo" con le versioni pubblicate (creata dal setup)
 *   OTP_TTL_MIN           validità codice OTP in minuti (default 10)
 *   SESSION_TTL_MIN       durata sessione in minuti, rinnovata a ogni chiamata (default 240, max 360)
 */
var APP_VERSION = '1.7.0';

/**
 * Valori ammessi nelle tendine del foglio Utenti (create da "Inizializza / verifica struttura").
 * DIP: letto da DB_Catalogo › _LISTE (colonna con intestazione DIP); USERS_DIP_FALLBACK solo se il catalogo
 * non è raggiungibile. RUOLO: regola 6 dell'handoff 18/11. strict=false → valore fuori lista accettato con avviso.
 */
var USERS_VALIDATION = {
  DIP: { strict: false },
  RUOLO: { values: ['Head', 'Of Counsel', 'Senior', 'Junior', 'Trainee'], strict: false },
  PROFILO: { values: ['utente', 'admin'], strict: true },
  ATTIVO: { values: ['Sì', 'No'], strict: true }
};
var USERS_DIP_FALLBACK = ['ICL', 'CL', 'TAX', 'TP', 'GM', 'RE', 'CF', 'LIT', 'LAB', 'SSI', 'CNT', 'OPE'];
var USERS_VALIDATION_ROWS = 500;

/** Schema dei fogli del Registro: deve restare 1:1 con le future liste SharePoint (fase 2). */
var REGISTRO_SCHEMA = {
  Utenti: ['EMAIL', 'NOME', 'COGNOME', 'DIP', 'RUOLO', 'PROFILO', 'ATTIVO'],
  Clienti: ['ID_CLIENTE', 'ID_ELIBRA', 'ID_HUBSPOT', 'ID_HUBSPOT_ALTRI', 'CLIENTE_ELIBRA', 'TIPO', 'RAGIONE_SOCIALE', 'NOME', 'COGNOME', 'PIVA', 'CF',
            'EMAIL', 'TELEFONO', 'INDIRIZZO', 'CAP', 'CITTA', 'PROVINCIA', 'PAESE', 'DOMINIO', 'ORIGINE',
            'STATO_HUBSPOT', 'CREATO_DA', 'CREATO_IL', 'AGGIORNATO_IL', 'ESPORTATO_IL', 'RICERCA',
            // v1.5: campi del template di import HubSpot (SPEC v1.5 §2) e tracciamento dell'export
            'SDI', 'PEC', 'TITOLO', 'CELLULARE', 'LINGUA', 'PROFESSIONE', 'QUALIFICA', 'SETTORE', 'AREE_INTERESSE', 'FASE',
            'TIPO_CONTATTO', 'ORIGINE_CONTATTO', 'SEGNALATORE', 'SEGNALATORE_ESTERNO', 'EVENTO', 'NETWORK',
            'CONSENSO_TRATTAMENTO', 'CAMPI_AGGIORNATI', 'LOTTO_EXPORT'],
  Referenti: ['ID_REFERENTE', 'ID_ELIBRA', 'ID_HUBSPOT', 'ID_CLIENTE', 'NOME', 'COGNOME', 'EMAIL', 'TELEFONO', 'ORIGINE',
              'STATO_HUBSPOT', 'CREATO_DA', 'CREATO_IL', 'AGGIORNATO_IL', 'ESPORTATO_IL', 'RICERCA',
              'CF', 'PEC', 'TITOLO', 'CELLULARE', 'LINGUA', 'PROFESSIONE', 'QUALIFICA', 'SETTORE', 'AREE_INTERESSE', 'FASE',
              'TIPO_CONTATTO', 'ORIGINE_CONTATTO', 'SEGNALATORE', 'SEGNALATORE_ESTERNO', 'EVENTO', 'NETWORK',
              'CONSENSO_TRATTAMENTO', 'CAMPI_AGGIORNATI', 'LOTTO_EXPORT'],
  // tendine del template HubSpot: stesse colonne del foglio "Opzioni scelta" (si incollano da lì)
  Liste_HubSpot: ['Province', 'Regioni', 'Nazioni', 'Professione', 'Titolo', 'Settore', 'Aree di interesse', 'Network',
                  'Consensi', 'Stato cliente', 'Segnalatore', 'Lingua', 'Fase del ciclo di vita',
                  'Tipo contatto (non potenziale cliente)', 'Origine'],
  Export_HubSpot: ['LOTTO', 'TS', 'UTENTE', 'NUOVI', 'AGGIORNAMENTI', 'RIGHE', 'FILE_ID', 'FILE_NOME', 'AVVISI'],
  Report_import: ['TS', 'IMPORT', 'ESITO', 'ID_HUBSPOT', 'NOME', 'DETTAGLIO'],
  Report_catalogo: ['TS', 'ESITO', 'FOGLIO', 'RIGA', 'ID', 'REGOLA', 'MESSAGGIO'],
  Entita: ['ENTITA', 'RAGIONE_SOCIALE', 'SEDE_LEGALE', 'SEDI', 'PIVA', 'CF', 'PEC', 'TELEFONO', 'EMAIL', 'SITO',
           'LOGO_URL', 'PAGAMENTO', 'IBAN'],
  RegistroPreventivi: ['ID', 'NUMERO', 'REV', 'ANNO', 'STATO', 'CREATO_IL', 'EMESSO_IL', 'STATO_IL', 'UTENTE', 'DIP', 'PILLAR',
                       'AMBITI', 'ID_CLIENTE', 'CLIENTE', 'ENTITA', 'OGGETTO', 'OGGETTO_INTERNO', 'IMPONIBILE', 'TOTALE',
                       'VERSIONE_CATALOGO', 'DOCUMENTI', 'DA_RIEMETTERE', 'ELIMINATO', 'ELIMINATO_DA', 'ELIMINATO_IL',
                       'BLOCCO_UTENTE', 'BLOCCO_FINO', 'VERSIONE', 'AGGIORNATO_IL', 'AGGIORNATO_DA'],
  PreventiviContenuti: ['ID', 'VERSIONE', 'JSON'],
  StoricoPreventivi: ['TS', 'ID', 'NUMERO', 'REV', 'UTENTE', 'AZIONE', 'CAMPO', 'PRIMA', 'DOPO'],
  Contatori: ['CHIAVE', 'VALORE'],
  Parametri: ['CHIAVE', 'VALORE', 'DESCRIZIONE'],
  Log: ['TS', 'LIVELLO', 'AZIONE', 'UTENTE', 'DETTAGLIO']
};

/** Figure dei servizi Time & Material (parametro profili_tm; più figure per servizio, ognuna con tariffa e ore). */
var PROFILI_TM_DEFAULT = ['Socio', 'Partner', 'Coll. Senior', 'Senior Advisor', 'Advisor', 'Coll. Junior', 'Financial Analyst', 'Paralegal'];
var FIGURE_TM_MAX = 10;           // figure per servizio

var PARAMETRI_DEFAULT = [
  ['versione_catalogo', '', 'Versione del catalogo pubblicata (scritta da "Verifica e pubblica catalogo")'],
  ['nota_mail_otp', 'Codice di accesso al Preventivatore Bacciardi Partners', 'Oggetto della mail OTP'],
  ['stati_pubblicabili', 'Da validare;Validato', 'Stati dei servizi pubblicati nel portale (separati da ;). ' +
    'Dopo una modifica rilanciare "Verifica e pubblica catalogo"'],
  ['catalogo_file_id', '', 'File Drive della versione pubblicata (scritto da "Verifica e pubblica catalogo")'],
  ['cpa_percentuale', '4', 'Contributo Cassa avvocati (%) sull\'imponibile, solo per le entità in cpa_entita'],
  ['cpa_entita', 'SLB', 'Entità a cui si applica il contributo CPA (separate da ;)'],
  ['iva_percentuale', '22', 'IVA (%) su imponibile + CPA'],
  ['blocco_minuti', '15', 'Durata del blocco di modifica di un preventivo (rinnovato finché la pagina è aperta)'],
  ['permessi_gerarchia', 'No', 'No = tutti vedono e modificano tutti i preventivi. Sì = ognuno i propri, l\'Head (RUOLO=Head) ' +
    'quelli del suo dipartimento, l\'admin tutti. In entrambi i casi Cestino, Ripristina, Sblocca, eliminazione degli ' +
    'Approvati e riapertura restano agli admin. Riga assente = No'],
  ['utente_unico', 'Sì', 'Sì = un solo utente alla volta nel portale, gli altri in lista d\'attesa (pagina di login). ' +
    'No = più utenti insieme. Riga assente = Sì'],
  ['accesso_inattivita_minuti', '30', 'Minuti di inattività dopo i quali chi è dentro libera il posto (5–240)'],
  ['url_portale', 'https://preventivi-bacciardi.pages.dev', 'Indirizzo del portale nella mail "è il tuo turno"'],
  ['profili_tm', PROFILI_TM_DEFAULT.join(';'), 'Figure professionali selezionabili nei servizi Time & Material, ' +
    'ciascuna con la sua tariffa (separate da ;). Riga assente = elenco standard']
];

/**
 * Proposta per il foglio Entita (carta intestata), presa dalle pagine pubbliche del sito il 02/12/2026
 * (note legali, contatti). DA VERIFICARE con lo Studio: il setup la scrive solo se Entita è vuoto.
 * BPCF Srl: nessun dato pubblico → solo il nome; finché mancano sede legale e P.IVA i preventivi BPCF non si confermano.
 */
var ENTITA_PROPOSTA = [
  { ENTITA: 'SLB', RAGIONE_SOCIALE: 'Studio Legale Associato Bacciardi', SEDE_LEGALE: 'Via Lino Liuti 2, 61122 Pesaro (PU)',
    SEDI: 'Pesaro · Milano · Bologna · Cesena', PIVA: '01207830413', CF: '', PEC: '', TELEFONO: '+39 0721 371139',
    EMAIL: 'segreteria@bacciardipartners.it', SITO: 'www.bacciardipartners.it', LOGO_URL: '',
    PAGAMENTO: 'Bonifico bancario', IBAN: '' },
  { ENTITA: 'BPCF Srl', RAGIONE_SOCIALE: 'BPCF S.r.l.', SEDE_LEGALE: '', SEDI: '', PIVA: '', CF: '', PEC: '', TELEFONO: '',
    EMAIL: '', SITO: '', LOGO_URL: '', PAGAMENTO: 'Bonifico bancario', IBAN: '' }
];
/** Campi dell'entità obbligatori per confermare un preventivo. */
var ENTITA_OBBLIGATORI = ['RAGIONE_SOCIALE', 'SEDE_LEGALE', 'PIVA'];
/** Suffisso del numero quando un preventivo si divide per entità (decisione F): 12/2026-SLB / 12/2026-BPCF. */
var ENTITA_SUFFISSO = { 'SLB': 'SLB', 'BPCF Srl': 'BPCF' };

var NOTE_MAX = 1000;              // caratteri visibili (SPEC §3)
var NOTE_TAG = ['b', 'i', 'u', 'ul', 'li', 'br', 'p'];
var IMPORTO_MAX = 10000000;       // controllo di plausibilità degli importi inseriti
var CONTENUTO_MAX = 45000;        // caratteri del JSON di un preventivo (limite cella Sheets: 50.000)
var STATI_PREVENTIVO = ['Bozza', 'Da approvare', 'Approvato', 'Rifiutato'];
/** Testo libero dei campi del preventivo (oggetto, dati cliente, descrizioni, pagamento): lunghezze massime. */
var LIMITI_TESTO = { oggetto: 200, oggettoInterno: 200, descrizione: 1500, cliente: 200, pagamento: 300, iban: 40 };

/** Fogli scritti come testo semplice (formato @): CAP, P.IVA e ID HubSpot non devono diventare numeri. */
var TEXT_SHEETS = ['Clienti', 'Referenti', 'Report_import', 'Report_catalogo', 'Entita', 'Liste_HubSpot', 'Export_HubSpot'];

/**
 * Colonne degli export HubSpot (chiave logica → intestazioni ammesse, italiano e inglese).
 * Gli export vanno fatti con "solo proprietà nella vista" e le colonne elencate in SPEC §5bis.
 */
var HUBSPOT_COLS = {
  aziende: {
    ID: ['ID record', 'Record ID'], NOME: ['Nome azienda', 'Company name'],
    DOMINIO: ['Nome dominio azienda', 'Company Domain Name'], PIVA: ['Partita IVA'],
    INDIRIZZO: ['Indirizzo', 'Street Address'], INDIRIZZO2: ['Indirizzo 2', 'Street Address 2'],
    CAP: ['Codice postale', 'Postal Code'], CITTA: ['Città', 'City'], PROVINCIA: ['Provincia'],
    PAESE: ['Paese/Regione', 'Country/Region'], NAZIONE: ['Nazione'],
    TELEFONO: ['Numero di telefono', 'Phone Number'], MODIFICATO: ['Data ultima modifica', 'Last Modified Date']
  },
  contatti: {
    ID: ['ID record', 'Record ID'], NOME: ['Nome', 'First Name'], COGNOME: ['Cognome', 'Last Name'],
    EMAIL: ['E-mail', 'Email'], TELEFONO: ['Numero di telefono', 'Phone Number'], CF: ['Codice fiscale'],
    AZIENDA_PRIMARIA: ['Associated Company IDs (Primary)'], AZIENDE: ['Associated Company IDs'],
    FASE: ['Fase del ciclo di vita', 'Lifecycle Stage'], MODIFICATO: ['Data ultima modifica', 'Last Modified Date']
  }
};

/** Colonne degli export eLibra (anagrafiche: Persone giuridiche, Persone fisiche), salvati come CSV. */
var ELIBRA_COLS = {
  pg: { ID: ['ID'], NOME: ['Ragione Sociale'], PIVA: ['Partita IVA'], PIVA_UE: ['Partita IVA UE'],
    CF: ['Codice Fiscale'], INDIRIZZO: ['Indirizzo'], CAP: ['CAP'], CITTA: ['Città'], PROVINCIA: ['Provincia'],
    PAESE: ['Paese'], CLIENTE: ['Cliente'] },
  pf: { ID: ['ID'], NOMINATIVO: ['Cognome e Nome'], CF: ['Codice Fiscale'], PIVA: ['Partita IVA'],
    INDIRIZZO: ['Indirizzo'], CAP: ['CAP'], CITTA: ['Città'], PROVINCIA: ['Provincia'], PAESE: ['Paese'],
    PG: ['PG collegata'], CLIENTE: ['Cliente'] }
};

/**
 * Campi scritti da ciascuna fonte (decisione 24/11: eLibra principale). Su una riga che ha già ID_ELIBRA,
 * HubSpot scrive solo i campi "_SU_ELIBRA" (dominio, telefono, e-mail), mai quelli anagrafici/fiscali.
 */
var FIELDS = {
  ELIBRA_AZIENDA: ['RAGIONE_SOCIALE', 'PIVA', 'CF', 'INDIRIZZO', 'CAP', 'CITTA', 'PROVINCIA', 'PAESE', 'CLIENTE_ELIBRA'],
  ELIBRA_PERSONA: ['NOME', 'COGNOME', 'CF', 'PIVA', 'INDIRIZZO', 'CAP', 'CITTA', 'PROVINCIA', 'PAESE', 'CLIENTE_ELIBRA'],
  ELIBRA_REFERENTE: ['ID_CLIENTE', 'NOME', 'COGNOME'],
  HUBSPOT_AZIENDA: ['RAGIONE_SOCIALE', 'PIVA', 'TELEFONO', 'INDIRIZZO', 'CAP', 'CITTA', 'PROVINCIA', 'PAESE', 'DOMINIO'],
  HUBSPOT_AZIENDA_SU_ELIBRA: ['TELEFONO', 'DOMINIO'],
  HUBSPOT_PERSONA: ['NOME', 'COGNOME', 'EMAIL', 'TELEFONO', 'CF'],
  HUBSPOT_PERSONA_SU_ELIBRA: ['EMAIL', 'TELEFONO'],
  HUBSPOT_REFERENTE: ['ID_CLIENTE', 'NOME', 'COGNOME', 'EMAIL', 'TELEFONO'],
  HUBSPOT_REFERENTE_SU_ELIBRA: ['EMAIL', 'TELEFONO']
};

/** Fasi del ciclo di vita "oltre Lead": i contatti senza azienda in queste fasi diventano clienti persona (C4). */
var HUBSPOT_FASI_AVANZATE = ['Lead qualificato per il marketing', 'Lead qualificato per le vendite', 'Opportunità',
  'Cliente', 'Evangelist', 'Marketing Qualified Lead', 'Sales Qualified Lead', 'Opportunity', 'Customer'];

/** Provider di posta/PEC: un'azienda HubSpot con questo dominio e senza P.IVA è stata creata da un'e-mail privata. */
var MAIL_PROVIDER_DOMAINS = ['191.it', 'gmail.com', 'googlemail.com', 'libero.it', 'hotmail.com', 'hotmail.it',
  'yahoo.com', 'yahoo.it', 'outlook.com', 'outlook.it', 'alice.it', 'tiscali.it', 'virgilio.it', 'tin.it', 'live.com',
  'live.it', 'icloud.com', 'me.com', 'fastwebnet.it', 'email.it', 'inwind.it', 'iol.it', 'msn.com', 'aol.com',
  'gmx.com', 'gmx.de', 'teletu.it', 'katamail.com', 'pec.it', 'legalmail.it', 'postecert.it', 'arubapec.it'];

/**
 * Paesi in italiano, uguali per eLibra e HubSpot (chiave: nome in minuscolo come arriva dalle fonti).
 * I nomi non in tabella restano come sono (con iniziali maiuscole se erano tutti maiuscoli).
 */
var PAESE_ALIAS = {
  'italy': 'Italia', 'italia': 'Italia', 'it': 'Italia', 'united states': 'Stati Uniti', 'united states of america': 'Stati Uniti',
  'usa': 'Stati Uniti', 'stati uniti d\'america': 'Stati Uniti', 'united kingdom': 'Regno Unito', 'uk': 'Regno Unito',
  'england': 'Regno Unito', 'scotland': 'Regno Unito', 'wales': 'Regno Unito', 'northern ireland': 'Regno Unito',
  'great britain': 'Regno Unito', 'france': 'Francia', 'germany': 'Germania', 'canada': 'Canada', 'switzerland': 'Svizzera',
  'india': 'India', 'san marino': 'San Marino', 'rsm': 'San Marino', 'rep. san marino': 'San Marino',
  'repubblica di san marino': 'San Marino', 'netherlands': 'Paesi Bassi', 'the netherlands': 'Paesi Bassi',
  'brazil': 'Brasile', 'spain': 'Spagna', 'espana': 'Spagna', 'españa': 'Spagna', 'belgium': 'Belgio',
  'australia': 'Australia', 'japan': 'Giappone', 'mexico': 'Messico', 'sweden': 'Svezia', 'china': 'Cina',
  'cyprus': 'Cipro', 'singapore': 'Singapore', 'united arab emirates': 'Emirati Arabi Uniti', 'south africa': 'Sudafrica',
  'malta': 'Malta', 'portugal': 'Portogallo', 'poland': 'Polonia', 'hong kong': 'Hong Kong', 'nigeria': 'Nigeria',
  'turkey': 'Turchia', 'türkiye': 'Turchia', 'romania': 'Romania', 'luxembourg': 'Lussemburgo', 'israel': 'Israele',
  'finland': 'Finlandia', 'austria': 'Austria', 'hungary': 'Ungheria', 'indonesia': 'Indonesia', 'philippines': 'Filippine',
  'czech republic': 'Repubblica Ceca', 'czechia': 'Repubblica Ceca', 'ireland': 'Irlanda', 'new zealand': 'Nuova Zelanda',
  'bulgaria': 'Bulgaria', 'denmark': 'Danimarca', 'norway': 'Norvegia', 'croatia': 'Croazia',
  'russian federation': 'Russia', 'federazione russa': 'Russia', 'russia': 'Russia', 'saudi arabia': 'Arabia Saudita',
  'malaysia': 'Malesia', 'egypt': 'Egitto', 'kazakhstan': 'Kazakistan', 'argentina': 'Argentina', 'mauritius': 'Mauritius',
  'panama': 'Panama', 'lebanon': 'Libano', 'greece': 'Grecia', 'korea, republic of': 'Corea del Sud', 'south korea': 'Corea del Sud',
  'thailand': 'Thailandia', 'slovenia': 'Slovenia', 'serbia': 'Serbia', 'albania': 'Albania', 'tunisia': 'Tunisia',
  'slovakia': 'Slovacchia', 'monaco': 'Monaco', 'liechtenstein': 'Liechtenstein', 'morocco': 'Marocco', 'qatar': 'Qatar'
};

var DB_CATALOGO_SHEETS = ['SERVIZI', 'ATTIVITA', 'PILLAR', '_LISTE'];
/** Fogli di DB_Catalogo facoltativi: letti se ci sono (PRACTICE lo crea il menu "Allinea practice"). */
var DB_CATALOGO_SHEETS_OPZ = ['PRACTICE'];

/**
 * Colore dei 4 pillar ufficiali (presentazioni dei pillar, pag. 2): ogni pillar è una delle 4 frecce del logo, nello
 * stesso ordine (1 = prima freccia a sinistra). chiaro/scuro = i due toni della freccia nel logo; linea = filetti;
 * testo = colore per testi e numeri su fondo bianco (contrasto AA: per il giallo un ocra scuro).
 * Il collegamento è per NOME del pillar nel catalogo (maiuscole e spazi ignorati): un pillar non in tabella usa il tema
 * neutro (logo a colori pieni, accento bordeaux). Stessa tabella in public/app.js (PILLAR_TEMI): dev/test_temi.mjs
 * controlla che coincidano. Frecce per il PDF: apps-script/Brand.gs, generato da scripts/brand_temi.cjs; nel PDF il
 * logo resta quello standard.
 */
var PILLAR_TEMI = {
  'legal-tax': { nome: 'Legal & Tax', freccia: 1, chiaro: '#2765A7', scuro: '#00497B', linea: '#2765A7', testo: '#00497B' },
  'strategic-advisory': { nome: 'Strategic Advisory', freccia: 2, chiaro: '#1D9F4E', scuro: '#007B37', linea: '#007B37', testo: '#007B37' },
  'private-wealth': { nome: 'Private Wealth', freccia: 3, chiaro: '#EB3A3A', scuro: '#C50000', linea: '#C50000', testo: '#C50000' },
  'tech-law': { nome: 'Tech & Law', freccia: 4, chiaro: '#FBB040', scuro: '#E99908', linea: '#FBB040', testo: '#8A5A00' }
};

/**
 * Allineamento di DB_Catalogo ai 4 pillar ufficiali (menu "Allinea pillar ufficiali", decisioni di Vincenzo del
 * 02/12/2026). PILLAR_UFFICIALI = righe finali del foglio PILLAR (stesso ordine delle frecce di PILLAR_TEMI);
 * PILLAR_DIP = pillar di origine per dipartimento (SERVIZI.PILLAR secondo DIP_OWNER e _LISTE › DIPARTIMENTI › PILLAR);
 * PILLAR_RINOMINATI = nomi superati → ufficiale ('' = tolto), per PILLAR_AGGIUNTIVI; PILLAR_AGGIUNTIVI_SERVIZI =
 * pillar aggiuntivi da assegnare a servizi precisi. Un pillar che non è né ufficiale né superato blocca l'allineamento.
 */
var PILLAR_UFFICIALI = [
  { PILLAR: 'Legal & Tax', DESCRIZIONE: 'Diritto commerciale internazionale e societario, compliance, lavoro, fiscalità, ' +
    'transfer pricing, global mobility, dogane, real estate, contenzioso', TIPO: 'Dipartimentale', ORDINE: 10, ATTIVO: 'Sì' },
  { PILLAR: 'Strategic Advisory', DESCRIZIONE: 'M&A, corporate finance, special situations, organization & people',
    TIPO: 'Dipartimentale', ORDINE: 20, ATTIVO: 'Sì' },
  { PILLAR: 'Private Wealth', DESCRIZIONE: 'Patrimonio, successioni e pianificazione patrimoniale',
    TIPO: 'Dipartimentale', ORDINE: 30, ATTIVO: 'Sì' },
  { PILLAR: 'Tech & Law', DESCRIZIONE: 'AI e digital governance, data governance e cybersecurity, contratti tecnologici',
    TIPO: 'Dipartimentale', ORDINE: 40, ATTIVO: 'Sì' }
];
var PILLAR_DIP = {
  ICL: 'Legal & Tax', CL: 'Legal & Tax', LAB: 'Legal & Tax', TAX: 'Legal & Tax', TP: 'Legal & Tax', GM: 'Legal & Tax',
  LIT: 'Legal & Tax', RE: 'Legal & Tax', CF: 'Strategic Advisory', SSI: 'Strategic Advisory', OPE: 'Strategic Advisory',
  CNT: 'Tech & Law'
};
var PILLAR_RINOMINATI = { 'Legal & Corporate': 'Legal & Tax', 'Tax & Cross-border': 'Legal & Tax',
  'Corporate Finance': 'Strategic Advisory', 'Da definire': '' };
var PILLAR_AGGIUNTIVI_SERVIZI = { 'RE-SUC': ['Private Wealth'], 'RE-LOC': ['Private Wealth'], 'RE-DIC': ['Private Wealth'] };

/**
 * Practice (cluster degli ambiti dentro il pillar, come l'organizzazione dello Studio; decisione di Vincenzo e del
 * cliente del 03/12/2026, nomi dal documento "Descrizione Pillar e Linee di Servizio – Nov 2026"). Nessun Head nel
 * portale. PRACTICE_UFFICIALI = righe del foglio PRACTICE di DB_Catalogo (creato dal menu "Allinea practice");
 * ORDINE vale dentro il pillar. "Controllo di gestione e performance management" non è nel documento: raccoglie i
 * servizi CF di strategia, piano e reporting finché lo Studio non decide (vedi docs/ANALISI_practice_docx.md).
 * PRACTICE_DIP = practice di un servizio secondo il dipartimento (DIP_OWNER); PRACTICE_SERVIZI = eccezioni per ID.
 * Il menu riempie solo SERVIZI.PRACTICE vuote e solo se la practice è dello stesso pillar del servizio: i valori già
 * scritti (anche a mano) non si toccano. Nessuno spostamento di pillar.
 */
var PRACTICE_UFFICIALI = [
  { PRACTICE: 'International Commercial Law', PILLAR: 'Legal & Tax', ORDINE: 10 },
  { PRACTICE: 'Corporate Law', PILLAR: 'Legal & Tax', ORDINE: 20 },
  { PRACTICE: 'Corporate Compliance', PILLAR: 'Legal & Tax', ORDINE: 30 },
  { PRACTICE: 'Labour Law', PILLAR: 'Legal & Tax', ORDINE: 40 },
  { PRACTICE: 'Tax', PILLAR: 'Legal & Tax', ORDINE: 50 },
  { PRACTICE: 'Global Mobility', PILLAR: 'Legal & Tax', ORDINE: 60 },
  { PRACTICE: 'Customs Law', PILLAR: 'Legal & Tax', ORDINE: 70 },
  { PRACTICE: 'Real Estate – Legal & Tax', PILLAR: 'Legal & Tax', ORDINE: 80 },
  { PRACTICE: 'Succession & Estate Planning', PILLAR: 'Legal & Tax', ORDINE: 90 },
  { PRACTICE: 'International Litigation and Arbitration', PILLAR: 'Legal & Tax', ORDINE: 100 },
  { PRACTICE: 'M&A', PILLAR: 'Strategic Advisory', ORDINE: 10 },
  { PRACTICE: 'Special Situations', PILLAR: 'Strategic Advisory', ORDINE: 20 },
  { PRACTICE: 'Organization & People', PILLAR: 'Strategic Advisory', ORDINE: 30 },
  { PRACTICE: 'Real Estate Investment & Development', PILLAR: 'Strategic Advisory', ORDINE: 40 },
  { PRACTICE: 'Controllo di gestione e performance management', PILLAR: 'Strategic Advisory', ORDINE: 50 },
  { PRACTICE: 'Private Wealth & Estate Planning', PILLAR: 'Private Wealth', ORDINE: 10 },
  { PRACTICE: 'Wealth Transition & Capital Deployment', PILLAR: 'Private Wealth', ORDINE: 20 },
  { PRACTICE: 'AI & Digital Governance', PILLAR: 'Tech & Law', ORDINE: 10 },
  { PRACTICE: 'Data Governance & Cybersecurity', PILLAR: 'Tech & Law', ORDINE: 20 },
  { PRACTICE: 'Digital Business & Technology Contracts', PILLAR: 'Tech & Law', ORDINE: 30 }
];
var PRACTICE_DIP = {
  ICL: 'International Commercial Law', CL: 'Corporate Law', TAX: 'Tax', TP: 'Tax', GM: 'Global Mobility',
  RE: 'Real Estate – Legal & Tax', LIT: 'International Litigation and Arbitration', LAB: 'Labour Law',
  CF: 'M&A', SSI: 'Special Situations', OPE: 'Organization & People'
  // CNT: diviso tra Corporate Compliance (Legal & Tax) e le practice di Tech & Law → si assegna servizio per servizio
};
var PRACTICE_SERVIZI = {
  'ICL-CTE': 'International Litigation and Arbitration', 'TAX-DOG': 'Customs Law', 'RE-SUC': 'Succession & Estate Planning',
  'CF-PDE': 'Special Situations', 'CF-BNK': 'Special Situations', 'CF-RIO': 'Special Situations',
  'CF-GEN': 'Organization & People', 'CF-FOR': 'Organization & People',
  'CF-STR': 'Controllo di gestione e performance management', 'CF-BP': 'Controllo di gestione e performance management',
  'CF-RPT': 'Controllo di gestione e performance management', 'CF-BIL': 'Controllo di gestione e performance management'
};

/** Id del tema del pillar (chiave di PILLAR_TEMI) o '' se il pillar non è uno dei 4 ufficiali. */
function temaPillar_(nome) {
  var n = String(nome || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!n) return '';
  for (var k in PILLAR_TEMI) if (PILLAR_TEMI[k].nome.toLowerCase() === n) return k;
  return '';
}

/**
 * Stile del documento di preventivo (A4). Unica fonte per: anteprima e "Salva PDF" nel browser (iframe) e PDF
 * archiviato su Drive (convertitore di Apps Script). Solo classi, niente style="" (la CSP del portale ammette
 * questo blocco tramite hash: se si modifica, rigenerare l'hash con `node dev/doc_css_hash.mjs` e aggiornare
 * public/_headers; il test e2e lo verifica). Manrope si carica solo nel browser; su Drive si usa Arial.
 */
var DOC_CSS = [
  "@font-face{font-family:'Manrope';font-weight:400;src:url(/assets/fonts/manrope-latin-400-normal.woff2) format('woff2')}",
  "@font-face{font-family:'Manrope';font-weight:600;src:url(/assets/fonts/manrope-latin-600-normal.woff2) format('woff2')}",
  "@font-face{font-family:'Manrope';font-weight:700;src:url(/assets/fonts/manrope-latin-700-normal.woff2) format('woff2')}",
  "@page{size:A4;margin:12mm 13mm 14mm 13mm;@bottom-right{content:'pag. ' counter(page) ' / ' counter(pages);font-family:Arial,sans-serif;font-size:7pt;color:#5f6272}}",
  "html{background:#fff}",
  "@media screen{body{padding:10mm 6mm}}",
  "body{margin:0;font-family:'Manrope',Arial,Helvetica,sans-serif;font-size:8.6pt;line-height:1.38;color:#222739}",
  ".foglio{max-width:184mm;margin:0 auto}",
  "table{border-collapse:collapse;width:100%}",
  "td,th{vertical-align:top;text-align:left;padding:0}",
  "b{font-weight:700}",
  ".lab{font-size:6.8pt;color:#5f6272;text-transform:uppercase;letter-spacing:.06em;margin-bottom:.6mm}",
  ".intest td{padding-bottom:4mm;border-bottom:1px solid #d9d9dc}",
  ".intest .logo{width:48mm}",
  ".intest .logo img{height:12mm;width:auto}",
  ".intest .ent{text-align:right;font-size:7.6pt;line-height:1.45;color:#5f6272}",
  ".intest .ent b{color:#222838;font-size:8.4pt}",
  ".numdoc{margin-top:2.5mm;font-size:10.5pt;color:#222838}",
  ".numdoc span{font-weight:700;color:#7d1934}",
  ".bozza{border:1px dashed #a4262c;color:#a4262c;text-align:center;font-weight:700;letter-spacing:.08em;padding:1.5mm;margin-top:3mm}",
  ".cli td{padding:4mm 0;border-bottom:1px solid #d9d9dc;width:50%}",
  ".cli .fisc{line-height:1.6}",
  ".cli .fisc b{color:#222838;font-size:7.6pt}",
  ".ogg{padding:3.5mm 0 3mm}",
  ".ogg b{font-size:10.5pt;color:#222838}",
  ".ogg .coll{font-size:7.6pt;color:#5f6272;margin-top:.8mm}",
  ".righe th{font-size:6.8pt;text-transform:uppercase;letter-spacing:.06em;color:#222838;background:#efefef;padding:1.6mm 2mm;border-top:1px solid #d9d9dc;border-bottom:1px solid #d9d9dc}",
  ".righe td{padding:2mm;border-bottom:1px solid #e6e6e6}",
  ".righe tr{page-break-inside:avoid}",
  ".righe .n{width:6mm;text-align:center;color:#5f6272}",
  ".righe .mod{width:28mm;white-space:nowrap}",
  ".righe .imp{width:38mm;text-align:right;white-space:nowrap}",
  ".righe .sub{font-size:7.6pt;color:#5f6272;margin-top:.6mm}",
  ".righe .figure{width:auto;margin:.4mm 0 .6mm}",
  ".righe .figure td{padding:.2mm 5mm .2mm 0;border:0;font-size:7.6pt;color:#5f6272}",
  ".righe .figure .imp{width:auto;text-align:right}",
  ".note{padding:3mm 0;page-break-inside:avoid}",
  ".note p{margin:0 0 1mm}",
  ".note ul{margin:0 0 1mm;padding-left:4.5mm}",
  ".piedi{margin-top:2mm;border-top:1px solid #d9d9dc;page-break-inside:avoid}",
  ".piedi>tbody>tr>td,.piedi>tr>td{padding-top:3mm}",
  ".piedi .pag{width:52%;padding-right:6mm}",
  ".piedi .avv{font-size:7pt;color:#5f6272;margin-top:2mm}",
  ".piedi .tot{border-left:1px solid #d9d9dc;padding-left:5mm}",
  ".piedi .tot table td{padding:.5mm 0;color:#5f6272}",
  ".piedi .tot .imp{text-align:right;white-space:nowrap;color:#222739}",
  ".piedi .grande{font-size:17pt;font-weight:700;color:#222838;text-align:right;margin-top:2mm;white-space:nowrap}",
  ".piedi .tot .lab{text-align:right}",
  ".firme{margin-top:5mm;page-break-inside:avoid}",
  ".firme td{width:50%;padding-right:8mm}",
  ".firme .linea{border-bottom:1px solid #222739;height:9mm;margin-bottom:1mm}",
  ".firme .refs{font-size:7pt;color:#5f6272;margin-top:1mm}",
  ".piede{margin-top:5mm;border-top:1px solid #d9d9dc;padding-top:1.5mm;font-size:7pt;color:#5f6272;display:table;width:100%}",
  ".piede span{display:table-cell}",
  ".piede span+span{text-align:right}",
  ".numdoc img{height:4.4mm;width:auto;vertical-align:-1mm;margin-right:1.6mm}"
].concat(Object.keys(PILLAR_TEMI).map(function (k) {
  // tema del pillar (classe sul body): filetti nel colore del pillar, come la linea delle presentazioni
  var t = PILLAR_TEMI[k], c = '.t-' + k + ' ';
  return c + '.intest td{border-bottom:2px solid ' + t.linea + '}' + c + '.numdoc span{color:' + t.testo + '}' +
    c + '.righe th{border-top:2px solid ' + t.linea + '}' + c + '.piedi{border-top:2px solid ' + t.linea + '}' +
    c + '.piedi .tot{border-left-color:' + t.linea + '}' + c + '.piede{border-top:2px solid ' + t.linea + '}';
})).join('');

/**
 * Colonne di DB_Catalogo (uguali a scripts/common.py). Le colonne formula si ignorano: il validatore ricalcola.
 * I valori ammessi (STATO, ENTITA, AMBITO, DIP…) si leggono dal foglio _LISTE, non da qui.
 */
var CATALOGO_COLS = {
  SERVIZI: ['ID_SERVIZIO', 'PILLAR', 'PILLAR_AGGIUNTIVI', 'AMBITO', 'SERVIZIO', 'DIP_OWNER', 'DIP_CONTRIBUTORI', 'ENTITA',
    'DESCRIZIONE_PREVENTIVO', 'INCLUSO', 'ESCLUSO', 'VENDIBILITA', 'NATURA', 'MODELLO_PREZZO', 'MODALITA_AMMESSE',
    'UNITA_PREZZO', 'DRIVER', 'ROUND_INCLUSI', 'ESTERNI', 'STATO', 'LIVELLO_COMPLETEZZA', 'PRATICHE_ANNO', 'FONTE', 'NOTE',
    'N_ATTIVITA', 'ORE_MIN_TOT', 'ORE_MAX_TOT', 'CHECK'],
  ATTIVITA: ['ID_ATTIVITA', 'ID_SERVIZIO', 'SEQ', 'COD_LIBRERIA', 'ATTIVITA', 'QUANDO', 'CONDIZIONE_DRIVER', 'QTA_STD', 'UNITA',
    'ORE_MIN', 'ORE_MAX', 'RUOLO', 'GG_MIN', 'GG_MAX', 'MILESTONE_FATT', 'TERZI', 'TEMPLATE', 'OUTPUT', 'TESTO_FONTE_EFFORT',
    'TESTO_FONTE_ELAPSED', 'FONTE', 'NOTE', 'CHECK'],
  PILLAR: ['PILLAR', 'DESCRIZIONE', 'TIPO', 'ORDINE', 'ATTIVO', 'N_SERVIZI'],
  PRACTICE: ['PRACTICE', 'PILLAR', 'ORDINE']
};
/** Colonne facoltative: lette se presenti (SERVIZI.PRACTICE la aggiunge il menu "Allinea practice"). */
var CATALOGO_COLS_OPZ = { SERVIZI: ['PRACTICE'] };
var CATALOGO_FORMULA_COLS = ['N_ATTIVITA', 'ORE_MIN_TOT', 'ORE_MAX_TOT', 'CHECK', 'N_SERVIZI'];
var CATALOGO_STATI_ATTIVI = ['Da validare', 'Validato'];   // R2: servizio attivo senza attività = errore
var CATALOGO_LIVELLO = [0, 1, 2, 3, 4];
var CATALOGO_PILLAR_SEP = ';';
/** Colonne di _LISTE con i valori ammessi (intestazione in riga 1, valori sotto). */
var CATALOGO_LISTE = ['TIPO_PILLAR', 'ENTITA', 'VENDIBILITA', 'NATURA', 'MODELLO_PREZZO', 'MODALITA', 'ESTERNI', 'STATO',
  'QUANDO', 'RUOLO', 'SINO', 'DIP', 'COD_LIBRERIA', 'AMBITO'];
var CATALOGO_REPORT_MAX = 3000;

function cfg_() {
  var p = PropertiesService.getScriptProperties().getProperties();
  return {
    PROXY_SECRET: p.PROXY_SECRET || '',
    ALLOWED_DOMAINS: (p.ALLOWED_DOMAINS || '').split(',').map(function (d) { return d.trim().toLowerCase(); })
      .filter(String),
    DB_CATALOGO_ID: p.DB_CATALOGO_ID || '',
    PREVENTIVI_FOLDER_ID: p.PREVENTIVI_FOLDER_ID || '',
    IMPORT_FOLDER_ID: p.IMPORT_FOLDER_ID || '',
    CATALOGO_FOLDER_ID: p.CATALOGO_FOLDER_ID || '',
    OTP_TTL_MIN: Math.min(Number(p.OTP_TTL_MIN || 10), 30),
    SESSION_TTL_MIN: Math.min(Number(p.SESSION_TTL_MIN || 240), 360)   // CacheService: max 6 ore
  };
}
