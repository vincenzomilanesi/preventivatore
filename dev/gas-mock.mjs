/**
 * Simulatore dei servizi Google per collaudare in locale i file apps-script/*.gs SENZA modificarli.
 * Carica i .gs in un contesto vm con stub di PropertiesService, CacheService, SpreadsheetApp, MailApp,
 * Utilities, ContentService, LockService. Solo per sviluppo/test: non va mai deployato.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';

export function createGas({ root, props = {}, sheets = {}, catalogo = null, files = [], pdfFails = false }) {
  // catalogo: {SERVIZI, ATTIVITA, PILLAR, _LISTE} come array di righe (getValues) – vedi dev/catalogo_fixture.py
  const mails = [];
  const validations = []; // {sheet, row, col, rows, cols, rule}
  const store = new Map(); // cache: key -> {v, exp}
  const driveFiles = new Map(); // file Drive creati: id -> {name, content, mime, folder}
  const fileObj = (id) => {
    const f = driveFiles.get(id);
    return { getId: () => id, getName: () => f.name, getUrl: () => `https://drive.google.com/file/d/${id}/view`,
      setTrashed: (v) => { f.trashed = !!v; },
      getBlob: () => ({ getDataAsString: () => f.content, getBytes: () => [...Buffer.from(f.content, 'utf8')] }) };
  };
  const iter = (l) => ({ hasNext: () => l.length > 0, next: () => l.shift() });
  const folderObj = (pathName) => ({
    getId: () => 'folder:' + pathName,
    getName: () => pathName.split('/').pop(),
    getFolders: () => iter([...new Set([...driveFiles.values()].map((f) => f.folder).filter(Boolean).concat([...folders]))]
      .filter((p) => p.startsWith(pathName + '/') && !p.slice(pathName.length + 1).includes('/')).map((p) => folderObj(p))),
    getFiles: () => iter([...driveFiles.entries()].filter(([, f]) => f.folder === pathName && !f.trashed).map(([id]) => fileObj(id))),
    getFoldersByName: (n) => iter([...new Set([...driveFiles.values()].map((f) => f.folder))].filter((p) => p === pathName + '/' + n)
      .concat(folders.has(pathName + '/' + n) ? [pathName + '/' + n] : []).slice(0, 1).map((p) => folderObj(p))),
    createFolder: (n) => { folders.add(pathName + '/' + n); return folderObj(pathName + '/' + n); },
    getFilesByName: (n) => iter([...driveFiles.entries()].filter(([, f]) => f.folder === pathName && f.name === n && !f.trashed).map(([id]) => fileObj(id))),
    createFile: (a, content, mime) => {
      const id = 'file-' + (driveFiles.size + 1);
      if (typeof a === 'string') driveFiles.set(id, { name: a, content: String(content), mime, folder: pathName });
      else driveFiles.set(id, { name: a.getName(), content: a.getDataAsString(), mime: a.mime, folder: pathName });
      return fileObj(id);
    },
  });
  const folders = new Set();
  const created = new Map();
  const now = () => Date.now();
  const sheetObj = (name, book = sheets) => {
    const data = book[name];
    return {
      getDataRange: () => ({ getValues: () => data.map((r) => r.slice()) }),
      appendRow: (r) => data.push(r.map((v) => (v instanceof Date ? v.toISOString() : v))),
      getName: () => name,
      getLastRow: () => data.length,
      getMaxRows: () => Math.max(data.length, 1000),
      getMaxColumns: () => Math.max(26, ...data.map((r) => r.length)),
      insertRowsAfter() {}, insertColumnsAfter() {}, setFrozenRows() {},
      getRange: (row, col, rows = 1, cols = 1) => {
        const rng = {
          setDataValidation: (rule) => { validations.push({ sheet: name, row, col, rows, cols, rule }); },
          getSheet: () => sheetObj(name, book),
          setNumberFormat: (f) => { formats.push({ sheet: name, row, rows, f }); return rng; },
          setFontWeight: () => rng,
          // TextFinder minimo: solo matchEntireCell/matchCase come li usa rowsWhere_ (Clienti.gs)
          createTextFinder: (text) => {
            let whole = false, mc = false;
            const tf = {
              matchEntireCell: (v) => { whole = v; return tf; },
              matchCase: (v) => { mc = v; return tf; },
              findNext: () => tf.findAll()[0] || null,
              findAll: () => {
                const norm = (x) => (mc ? String(x ?? '') : String(x ?? '').toLowerCase());
                const q = norm(text), out = [];
                for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
                  const v = norm((data[row - 1 + i] || [])[col - 1 + j]);
                  if (whole ? v === q : v.indexOf(q) >= 0) out.push({ getRow: () => row + i, getColumn: () => col + j });
                }
                return out;
              },
            };
            return tf;
          },
          getValues: () => Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (data[row - 1 + i] || [])[col - 1 + j] ?? '')),
          clearContent: () => { for (let i = 0; i < rows; i++) { const r = data[row - 1 + i]; if (r) for (let j = 0; j < cols; j++) r[col - 1 + j] = ''; } return rng; },
          setValues: (v) => {
            if (v.length !== rows || v.some((r) => r.length !== cols)) throw new Error('setValues: dimensioni errate');
            // come Sheets: l'apostrofo iniziale forza il testo e non viene restituito da getValues
            v.forEach((r, i) => { const t = data[row - 1 + i] || (data[row - 1 + i] = []); r.forEach((x, j) => {
              if (typeof x === 'string' && x.charAt(0) === "'") { escapes.push({ sheet: name, value: x.slice(1) }); x = x.slice(1); }
              t[col - 1 + j] = x;
            }); });
            // le righe completamente vuote in fondo spariscono (come getDataRange dopo clearContent)
            while (data.length > 1 && data[data.length - 1].every((x) => x === '' || x === null || x === undefined)) data.pop();
            return rng;
          },
        };
        return rng;
      },
    };
  };
  const formats = [];
  const triggers = [];
  const escapes = [];
  const copies = [];   // copie di DB_Catalogo (makeCopy): {name, data}
  const alerts = [];
  const answers = [];
  const dvBuilder = () => {
    const r = {};
    const b = {
      requireValueInList: (values, dropdown) => { r.values = values.slice(); r.dropdown = dropdown; return b; },
      setAllowInvalid: (v) => { r.allowInvalid = v; return b; },
      setHelpText: (t) => { r.help = t; return b; },
      build: () => ({ ...r }),
    };
    return b;
  };
  const ctx = {
    console,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperties: () => ({ ...props }),
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = v; },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => { const e = store.get(k); if (!e || e.exp < now()) { store.delete(k); return null; } return e.v; },
        put: (k, v, sec) => {
          if (sec > 21600) throw new Error('TTL > 6h');
          if (Buffer.byteLength(String(v), 'utf8') > 100 * 1024) throw new Error('valore > 100 KB');
          store.set(k, { v: String(v), exp: now() + sec * 1000 });
        },
        getAll(keys) { const o = {}; keys.forEach((k) => { const v = this.get(k); if (v !== null) o[k] = v; }); return o; },
        putAll(obj, sec) { Object.keys(obj).forEach((k) => this.put(k, obj[k], sec)); },
        remove: (k) => store.delete(k),
      }),
    },
    DriveApp: {
      getFolderById: (id) => {
        if (id && String(id).startsWith('folder:')) return folderObj(String(id).slice(7));
        if (id && id === props.PREVENTIVI_FOLDER_ID) return folderObj('Preventivi');
        if (id && id === props.CATALOGO_FOLDER_ID) {
          return { createFile: (name, content, mime) => {
            const fid = 'file-' + (driveFiles.size + 1);
            driveFiles.set(fid, { name, content: String(content), mime });
            return { getId: () => fid, getName: () => name };
          } };
        }
        if (id !== props.IMPORT_FOLDER_ID) throw new Error('folder not found');
        return { getFiles: () => { const l = files.slice(); return { hasNext: () => l.length > 0, next: () => l.shift() }; } };
      },
      getFileById: (id) => {
        if (id === 'registro') {
          return { getParents: () => iter([folderObj('PREVENTIVATORE')]),
            makeCopy: (name, folder) => { if (!folder) throw new Error('makeCopy senza cartella');
              copies.push({ name, data: JSON.parse(JSON.stringify(sheets)) }); return { getName: () => name }; } };
        }
        if (catalogo && id === props.DB_CATALOGO_ID) {
          return { makeCopy: (name, folder) => { if (!folder) throw new Error('makeCopy senza cartella');
            copies.push({ name, data: JSON.parse(JSON.stringify(catalogo)) }); return { getName: () => name }; } };
        }
        if (created.has(id)) return { setTrashed: (v) => { created.get(id).trashed = !!v; } };
        const f = driveFiles.get(id);
        if (!f) throw new Error('file not found');
        return fileObj(id);
      },
    },
    SpreadsheetApp: {
      getActive: () => ({ getId: () => 'registro', getName: () => 'Preventivatore_Registro',
        getSheetByName: (n) => (sheets[n] ? sheetObj(n) : null) }),
      newDataValidation: dvBuilder,
      openById: (id) => {
        if (!catalogo || id !== props.DB_CATALOGO_ID) throw new Error('not found');
        return { getSheetByName: (n) => (catalogo[n] ? sheetObj(n, catalogo) : null),
          insertSheet: (n) => { if (catalogo[n]) throw new Error('foglio già esistente: ' + n); catalogo[n] = []; return sheetObj(n, catalogo); } };
      },
      flush() {},
      // file Google Sheets creati dallo script (export HubSpot): {name, book: {foglio: righe}, order: [fogli]}
      create: (name) => {
        const id = 'ss-' + (created.size + 1);
        const rec = { name, book: { Sheet1: [] }, order: ['Sheet1'], trashed: false };
        created.set(id, rec);
        const sh = (n) => Object.assign(sheetObj(n, rec.book), {
          setName: (nn) => { rec.book[nn] = rec.book[n]; delete rec.book[n]; rec.order[rec.order.indexOf(n)] = nn; n = nn; } });
        return { getId: () => id, getSheets: () => rec.order.map((n) => sh(n)),
          insertSheet: (n) => { rec.book[n] = []; rec.order.push(n); return sh(n); } };
      },
      // finestre del menu: registrate in `alerts`; le risposte YES_NO si prendono da `answers` (default YES)
      getUi: () => ({
        ButtonSet: { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' }, Button: { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' },
        // prompt: risposta testuale da `answers` (stringa = OK con quel testo; null = Annulla)
        prompt: (title, msg) => { alerts.push({ title, msg, buttons: 'PROMPT' }); const a = answers.shift();
          return { getSelectedButton: () => (a === null ? 'CANCEL' : 'OK'), getResponseText: () => (a == null ? '' : String(a)) }; },
        alert: (title, msg, buttons) => { alerts.push({ title, msg, buttons }); return buttons === 'YES_NO' ? (answers.shift() || 'YES') : 'OK'; },
      }),
    },
    // export xlsx simulato: il "file" è il JSON dei fogli del Google Sheet temporaneo
    UrlFetchApp: { fetch: (url, opt) => {
      const m = /\/d\/([^/]+)\/export\?format=xlsx/.exec(url);
      const rec = m && created.get(m[1]);
      if (!rec || !/^Bearer /.test(((opt || {}).headers || {}).Authorization || '')) return { getResponseCode: () => 404 };
      return { getResponseCode: () => 200, getBlob: () => ctx.Utilities.newBlob(JSON.stringify(rec.book), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'x') };
    } },
    ScriptApp: { getOAuthToken: () => 'tok', getProjectTriggers: () => triggers.slice(),
      newTrigger: (fn) => { const t = { fn }; const b = { timeBased: () => b, everyMinutes: (n) => { t.min = n; return b; },
        create: () => { triggers.push({ getHandlerFunction: () => fn, min: t.min }); return t; } }; return b; } },
    Session: { getActiveUser: () => ({ getEmail: () => 'admin@test.invalid' }) },
    MailApp: { sendEmail: (m) => mails.push(m), getRemainingDailyQuota: () => 100 },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      // conversione HTML→PDF simulata: un finto PDF che contiene il numero (getAs) – basta per i test del flusso
      newBlob: (data, mime, name) => {
        const b = { mime, name, data: String(data), getName: () => b.name, getDataAsString: () => b.data,
          setName: (n) => { b.name = n; return b; },
          getAs: (m) => { if (pdfFails) throw new Error('conversione non riuscita');
            const t = /<title>([^<]*)</.exec(b.data); const o = ctx.Utilities.newBlob('%PDF-1.4 mock ' + (t ? t[1] : ''), m, b.name); return o; } };
        return b;
      },
      base64Encode: (bytes) => Buffer.from(bytes.map((x) => (x + 256) % 256)).toString('base64'),
      // solo i formati usati dal backend; ora UTC (il fuso non conta nei test)
      formatDate: (d, tz, fmt) => { const i = d.toISOString(); const m = { yyyy: i.slice(0, 4), MM: i.slice(5, 7), dd: i.slice(8, 10),
        HH: i.slice(11, 13), mm: i.slice(14, 16), ss: i.slice(17, 19) }; return fmt.replace(/yyyy|MM|dd|HH|mm|ss/g, (k) => m[k]); },
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, s) => [...crypto.createHash(alg).update(s, 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (s) => ({ setMimeType() { return this; }, getContent: () => s }),
    },
  };
  vm.createContext(ctx);
  const dir = path.join(root, 'apps-script');
  for (const f of ['Config.gs', 'Logic.gs', 'Code.gs', 'Auth.gs', 'Accesso.gs', 'Setup.gs', 'Import.gs', 'Clienti.gs', 'Catalogo.gs', 'Preventivo.gs', 'Pulizia.gs', 'HubSpot.gs', 'Brand.gs']) {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  }
  return {
    ctx,
    mails,
    validations,
    formats,
    escapes,
    sheetObj,
    cache: store,
    driveFiles,
    folders,
    copies,
    alerts,
    answers,
    triggers,
    created,
    catalogo,
    doPost: (obj) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(obj) } }).getContent()),
    lastOtp: (email) => {
      const m = [...mails].reverse().find((x) => x.to === email);
      return m ? (m.body.match(/\b(\d{6})\b/) || [])[1] : null;
    },
  };
}

let SCHEMA = null;
/** Schema dei fogli letto da apps-script/Config.gs (una sola fonte di verità). */
function schema() {
  if (!SCHEMA) {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'apps-script', 'Config.gs'), 'utf8'), ctx);
    SCHEMA = ctx.REGISTRO_SCHEMA;
  }
  return SCHEMA;
}

export function seedSheets() {
  return {
    Utenti: [
      ['EMAIL', 'NOME', 'COGNOME', 'DIP', 'RUOLO', 'PROFILO', 'ATTIVO'],
      ['mario.rossi@test.invalid', 'Mario', 'Rossi', 'CL', 'Head', 'admin', 'Sì'],
      ['ex.utente@test.invalid', 'Ex', 'Utente', 'TP', 'Senior', 'utente', 'No'],
    ],
    Parametri: [['CHIAVE', 'VALORE', 'DESCRIZIONE'], ['versione_catalogo', '20261118-164303', ''],
      ['nota_mail_otp', 'Codice di accesso al Preventivatore Bacciardi Partners', ''],
      // i test storici lavorano con più utenti insieme; l'accesso esclusivo ha i suoi test (dev/test_accesso.mjs)
      ['utente_unico', 'No', '']],
    Log: [['TS', 'LIVELLO', 'AZIONE', 'UTENTE', 'DETTAGLIO']],
    Clienti: [schema().Clienti.slice()],
    Referenti: [schema().Referenti.slice()],
    Report_import: [['TS', 'IMPORT', 'ESITO', 'ID_HUBSPOT', 'NOME', 'DETTAGLIO']],
    Report_catalogo: [schema().Report_catalogo.slice()],
    Entita: [schema().Entita.slice()],
    RegistroPreventivi: [schema().RegistroPreventivi.slice()],
    PreventiviContenuti: [schema().PreventiviContenuti.slice()],
    StoricoPreventivi: [schema().StoricoPreventivi.slice()],
    Contatori: [['CHIAVE', 'VALORE'], ['PRV-2026', 0]],
    Liste_HubSpot: listeHubspotFixture(),
    Export_HubSpot: [schema().Export_HubSpot.slice()],
  };
}

/**
 * Tendine HubSpot inventate (stessa struttura del foglio "Opzioni scelta" del template): province e nazioni vere ma
 * ridotte, il resto di fantasia. "Aree di interesse" in una cella ";A;B;" come nel template; "Dott. " con lo spazio.
 */
export function listeHubspotFixture() {
  const col = {
    Province: ['Ancona', 'Milano', 'Pesaro-Urbino', 'Roma', 'Sud Sardegna'],
    Regioni: ['Lazio', 'Lombardia', 'Marche', 'Sardegna'],
    Nazioni: ['France', 'Germany', 'Italy', 'San Marino', 'Switzerland'],
    Professione: ['Avvocato', 'Imprenditore / Vertice aziendale', 'Privato', 'Responsabile HR / Personale'],
    Titolo: ['Avv.', 'Dott. ', 'Dott.ssa', 'Sig.', 'Sig.ra'],
    Settore: ['Automotive', 'Meccanica, macchinari e impianti industriali', 'Real Estate'],
    'Aree di interesse': [';Corporate Law;Labour Law;Tax;M&A;Succession & Estate Planning;'],
    Network: ['Rete Prova'],
    Consensi: ['Sì', 'No'],
    'Stato cliente': ['Cliente attuale', 'Cliente potenziale'],
    Segnalatore: ['XA', 'XB'],
    Lingua: ['Italiano', 'Inglese'],
    'Fase del ciclo di vita': ['Lead', 'Opportunità', 'Cliente'],
    'Tipo contatto (non potenziale cliente)': ['Network', 'Altro'],
    Origine: ['Digital Marketing', 'Contatto diretto / telefonata', 'Segnalatore', 'Altro'],
  };
  const hdr = schema().Liste_HubSpot;
  const n = Math.max(...hdr.map((h) => col[h].length));
  return [hdr.slice()].concat(Array.from({ length: n }, (_, i) => hdr.map((h) => col[h][i] ?? '')));
}

/** Clienti e referenti inventati (dominio test.invalid) per il server di sviluppo e i test. */
export function seedClienti(g) {
  const L = g.ctx;
  const now = '2026-11-24 10:00';
  const base = { ORIGINE: 'hubspot', STATO_HUBSPOT: 'sincronizzato', CREATO_DA: 'seed', CREATO_IL: now, AGGIORNATO_IL: now };
  const clienti = [
    { ID_CLIENTE: 'CLI-000001', ID_ELIBRA: '501', CLIENTE_ELIBRA: 'Sì', ID_HUBSPOT: '1001', TIPO: 'azienda', RAGIONE_SOCIALE: 'Alfa Meccanica Srl', PIVA: '01234567897',
      INDIRIZZO: 'Via Roma 1', CAP: '61121', CITTA: 'Pesaro', PROVINCIA: 'Pesaro-Urbino', PAESE: 'Italy', DOMINIO: 'alfa.test.invalid', TELEFONO: '+39 0721 000000' },
    { ID_CLIENTE: 'CLI-000002', ID_HUBSPOT: '1002', TIPO: 'azienda', RAGIONE_SOCIALE: 'Alfa', CITTA: 'Fano', PAESE: 'Italy', DOMINIO: 'alfa2.test.invalid' },
    { ID_CLIENTE: 'CLI-000003', ID_HUBSPOT: '1003', TIPO: 'azienda', RAGIONE_SOCIALE: 'Beta Società Agricola', PIVA: '12345678903', CITTA: 'Urbino', PAESE: 'Italy', DOMINIO: 'beta.test.invalid' },
    { ID_CLIENTE: 'CLI-000004', ID_HUBSPOT: '2003', TIPO: 'persona', NOME: 'Carla', COGNOME: 'Neri', CF: 'RSSMRA80A01H501U', EMAIL: 'carla@privato.test.invalid', CITTA: 'Roma' },
    { ID_CLIENTE: 'CLI-000005', ID_HUBSPOT: '1005', TIPO: 'azienda', RAGIONE_SOCIALE: 'Gamma Alfabeto SpA', CITTA: 'Ancona', PAESE: 'Italy' },
  ].map((o) => ({ ...base, ...o }));
  clienti.forEach((o) => { o.RICERCA = L.searchText_(o); });
  const referenti = [
    { ID_REFERENTE: 'REF-000001', ID_HUBSPOT: '3001', ID_CLIENTE: 'CLI-000001', NOME: 'Anna', COGNOME: 'Bianchi', EMAIL: 'anna.bianchi@alfa.test.invalid', TELEFONO: '' },
    { ID_REFERENTE: 'REF-000002', ID_HUBSPOT: '3002', ID_CLIENTE: 'CLI-000001', NOME: 'Bruno', COGNOME: 'Verdi', EMAIL: 'bruno.verdi@alfa.test.invalid', TELEFONO: '+39 333 0000000' },
    { ID_REFERENTE: 'REF-000003', ID_HUBSPOT: '3003', ID_CLIENTE: 'CLI-000003', NOME: 'Dario', COGNOME: 'Rossini', EMAIL: 'dario@beta.test.invalid', TELEFONO: '' },
  ].map((o) => ({ ...base, ...o }));
  referenti.forEach((o) => { o.RICERCA = L.searchText_(o); });
  L.writeTable_('Clienti', clienti);
  L.writeTable_('Referenti', referenti);
}
