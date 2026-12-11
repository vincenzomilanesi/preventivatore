/**
 * Menu admin "Azzera preventivi di prova" (docs/SPEC_v1_5.md §7, decisioni D28–D32).
 * Cancella fisicamente tutti i preventivi (RegistroPreventivi, PreventiviContenuti, StoricoPreventivi), sposta nel
 * cestino di Drive i file in Preventivi › AAAA, toglie clienti e referenti creati dal portale (ORIGINE=configuratore),
 * svuota il foglio Log e riporta a 0 i contatori PRV-AAAA e PRE (primo preventivo: 1/AAAA, PRE-000001).
 * Prima di scrivere: copia di sicurezza dell'intero Registro (Log compreso) nella cartella del Registro.
 * Rilanciabile (es. dopo un collaudo). Non tocca Utenti, Parametri, Entita, clienti importati, catalogo.
 */
var PROVE_FOGLI_PREVENTIVI = ['RegistroPreventivi', 'PreventiviContenuti', 'StoricoPreventivi'];
var PROVE_CONFERMA = 'AZZERA';

/** Cosa verrebbe tolto (sola lettura). */
function pianoAzzeraProve_() {
  var p = { fogli: {}, clienti: 0, referenti: 0, log: 0, file: 0, contatori: [] };
  PROVE_FOGLI_PREVENTIVI.forEach(function (n) { p.fogli[n] = Math.max(sheet_(n).getLastRow() - 1, 0); });
  p.clienti = readTable_('Clienti').filter(provaDaPortale_).length;
  p.referenti = readTable_('Referenti').filter(provaDaPortale_).length;
  p.log = Math.max(sheet_('Log').getLastRow() - 1, 0);
  p.contatori = readTable_('Contatori').filter(contatoreDaAzzerare_).map(function (r) { return r.CHIAVE + ' = ' + (r.VALORE || 0); });
  fileProveDrive_().forEach(function () { p.file++; });
  return p;
}

function provaDaPortale_(r) { return String(r.ORIGINE || '').trim().toLowerCase() === 'configuratore'; }
function contatoreDaAzzerare_(r) { return /^PRV-\d{4}$/.test(r.CHIAVE) || r.CHIAVE === 'PRE'; }

/** File dei preventivi su Drive: Preventivi › AAAA › * (solo le sottocartelle anno). */
function fileProveDrive_() {
  var id = cfg_().PREVENTIVI_FOLDER_ID, out = [];
  if (!id) return out;
  var anni = DriveApp.getFolderById(id).getFolders();
  while (anni.hasNext()) {
    var f = anni.next();
    if (!/^\d{4}$/.test(f.getName())) continue;
    var it = f.getFiles();
    while (it.hasNext()) out.push(it.next());
  }
  return out;
}

function menuAzzeraProve() {
  var ui = SpreadsheetApp.getUi();
  var p = pianoAzzeraProve_();
  var righe = ['Verranno CANCELLATI definitivamente:'].concat(PROVE_FOGLI_PREVENTIVI.map(function (n) {
    return '• ' + n + ': ' + p.fogli[n] + ' righe';
  }), ['• file dei preventivi su Drive (nel cestino, recuperabili 30 giorni): ' + p.file,
    '• clienti creati dal portale: ' + p.clienti + ', referenti: ' + p.referenti,
    '• foglio Log: ' + p.log + ' righe',
    '• contatori riportati a 0: ' + (p.contatori.join(', ') || 'nessuno'),
    '', 'Prima faccio una copia di sicurezza dell\'intero Registro (Log compreso) nella sua cartella.',
    'Utenti, Parametri, Entita, clienti importati e catalogo non vengono toccati.', '',
    'Per confermare scrivi ' + PROVE_CONFERMA + ':']);
  var r = ui.prompt('Azzera preventivi di prova', righe.join('\n'), ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  if (String(r.getResponseText() || '').trim() !== PROVE_CONFERMA) return ui.alert('Nessuna modifica: testo di conferma diverso da ' + PROVE_CONFERMA + '.');
  var esito;
  try { esito = azzeraProve_(Session.getActiveUser().getEmail()); } catch (e) {
    return ui.alert('Pulizia NON eseguita', String(e && e.message || e), ui.ButtonSet.OK);
  }
  ui.alert('Pulizia eseguita', 'Copia di sicurezza: ' + esito.backup + '\n\n' + esito.riepilogo.join('\n') +
    '\n\nIl prossimo preventivo emesso sarà 1/' + new Date().getFullYear() + '.', ui.ButtonSet.OK);
}

/** Esegue la pulizia (con il blocco dei preventivi: nessuna azione del portale in parallelo). Ritorna {backup, riepilogo}. */
function azzeraProve_(chi) {
  return conLock_(function () {
    var ss = SpreadsheetApp.getActive();
    var nome = ss.getName() + '_backup_' + Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyyMMdd-HHmmss');
    var reg = DriveApp.getFileById(ss.getId()), par = reg.getParents();
    if (!par.hasNext()) throw new Error('Cartella del Registro non trovata: copia di sicurezza non fatta, nessuna modifica.');
    reg.makeCopy(nome, par.next());
    var riepilogo = [];
    PROVE_FOGLI_PREVENTIVI.forEach(function (n) {
      var k = Math.max(sheet_(n).getLastRow() - 1, 0);
      writeTable_(n, []);
      riepilogo.push(n + ': ' + k + ' righe cancellate');
    });
    var nf = 0;
    fileProveDrive_().forEach(function (f) { f.setTrashed(true); nf++; });
    riepilogo.push('File su Drive nel cestino: ' + nf);
    var cli = readTable_('Clienti'), ref = readTable_('Referenti');
    var cliTenuti = cli.filter(function (r) { return !provaDaPortale_(r); });
    var refTenuti = ref.filter(function (r) { return !provaDaPortale_(r); });
    if (cliTenuti.length !== cli.length) writeTable_('Clienti', cliTenuti);
    if (refTenuti.length !== ref.length) writeTable_('Referenti', refTenuti);
    if (cliTenuti.length !== cli.length || refTenuti.length !== ref.length) invalidateClientiIndex_();
    riepilogo.push('Clienti dal portale: ' + (cli.length - cliTenuti.length) + ', referenti: ' + (ref.length - refTenuti.length));
    var cnt = readTable_('Contatori'), azzerati = [];
    cnt.forEach(function (r) { if (contatoreDaAzzerare_(r)) { r.VALORE = '0'; azzerati.push(r.CHIAVE); } });
    if (azzerati.length) writeTable_('Contatori', cnt);
    riepilogo.push('Contatori a 0: ' + (azzerati.join(', ') || 'nessuno'));
    var nlog = Math.max(sheet_('Log').getLastRow() - 1, 0);
    writeTable_('Log', []);
    riepilogo.push('Log: ' + nlog + ' righe cancellate (sono nella copia di sicurezza)');
    svuotaCacheFogli_();
    // prima riga del Log nuovo: traccia della pulizia (dopo lo svuotamento)
    sheet_('Log').appendRow([new Date(), 'INFO', 'admin.azzeraProve', safeCell_(chi || ''), safeCell_('copia ' + nome + ' · ' + riepilogo.join(' | '))]);
    return { backup: nome, riepilogo: riepilogo };
  });
}
