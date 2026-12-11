# SPEC v1.5.0 – modifiche dopo le prove (11/12/2026)

Fonte: indicazioni di Vincenzo dopo le prove con lo Studio (11/12/2026) e risposte una per una alle domande D1–D32.
Form di riferimento per il cliente nuovo: form HubSpot "Informazioni sul contatto" + "Informazioni sull'azienda".
**In attesa:** file `[Bacciardi] Template per import HubSpot - upd 20261106 (1).xlsx` (prossima chat) = **master**
per i valori delle tendine e per il tracciato dell'export.

## Ordine di rilascio

| Tranche | Contenuto | Dipende da |
|---|---|---|
| 0 (subito) | Menu admin "Azzera preventivi di prova" (punto 7) | nulla |
| A | Utente unico + lista d'attesa (5), velo d'attesa (4), flusso con solo Salva (6), test IVA (3) | nulla |
| B | Pulizia clienti (1), cliente nuovo / completa anagrafica / export HubSpot (2) | template HubSpot |

Sempre: prima il backend (`dist/Code_unico.gs`, Nuova versione del deployment), poi `main`.

## 1. Clienti senza P.IVA né CF

| # | Decisione |
|---|---|
| D1 | **Cancellati** dal foglio Clienti, insieme ai referenti collegati; copia di sicurezza del foglio prima. Gli import futuri (eLibra e HubSpot) li scartano |
| D2 | Vale per **tutte le fonti**, anche i record solo HubSpot (≈90% delle aziende HubSpot non ha P.IVA) |
| D3 | **Nessuna eccezione**: si cancellano anche se usati in un preventivo (il preventivo conserva una copia dei dati cliente nel contenuto) |

Menu admin "Pulisci clienti senza P.IVA/CF": anteprima (conteggi per fonte) → copia → cancellazione → report.

## 2. Cliente nuovo, completamento, export HubSpot

| # | Decisione |
|---|---|
| D4 | Obbligatori fiscali: **P.IVA per le aziende, CF per le persone fisiche** (esteri: identificativo estero accettato senza controllo formato italiano) |
| D5 | Form in due blocchi: **Azienda = Cliente**, **Contatto = Referente** ("alla c.a."). Persona fisica: il contatto è il cliente, il blocco Azienda sparisce |
| D6 | **Tutti i campi del form HubSpot**, obbligatori come HubSpot (Titolo, Nome, Cognome, E-mail, Lingua, Professione, Nazione, Area di interesse, Origine, Consenso trattamento) + D4 |
| D7 | Valori delle tendine dal **template HubSpot** (foglio "Opzioni scelta" → Liste_HubSpot, B6) |
| D8 | Area di interesse **precompilata dalle practice** del preventivo, modificabile |
| D9 | Solo "Consenso al trattamento" (obbligatorio, dicitura "raccolto dal cliente"); marketing e tracciamento **non nel form**, vuoti nell'export. Da far confermare a chi segue la privacy |
| D10 | Tracciato dell'export = **template HubSpot come master** (+ distinzione Nuovo/Aggiornamento e ID HubSpot) |
| D11 | Cliente esistente: "Completa anagrafica" modifica **solo i campi vuoti**; record → `da aggiornare`, nell'export ID + campi aggiunti |
| D12 | Cliente scritto **subito** al "Salva cliente" (indipendente dal salvataggio del preventivo) |
| D13 | Export a **lotti**: solo record `da esportare` / `da aggiornare` → `esportato` + data + n. lotto; registro `Export_HubSpot` (data, utente, n. record, file). Lotto passato **riscaricabile** dal file su Drive senza cambiare stati |
| D14 | Export **dal portale, solo admin**; menu del foglio come riserva |
| D15 | **Nessun export eLibra** (censimento manuale; riconciliazione al prossimo import su P.IVA/CF) |

Decisioni dopo l'analisi del template `[Bacciardi] Template per import HubSpot - upd 20261106 (1).xlsx` (11/12):

| # | Decisione |
|---|---|
| B1 | Il template non ha l'ID HubSpot: in coda alle 44 colonne si aggiungono **"Record ID (contatto)" e "Record ID (azienda)"**, compilate per i record già in HubSpot |
| B2 | Il "Settore" del **contatto** usa l'elenco delle **Professioni**, come nel template (il Settore dell'azienda usa i Settori) |
| B3 | "Fase del ciclo di vita" proposta **Opportunità** (modificabile) per i nuovi; nei completamenti resta vuota (non si retrocede chi è già Cliente) |
| B4 | File di export **.xlsx come il template** (Foglio1 + "Opzioni scelta") |
| B5 | "Segnalatore" (sigle) visibile e **obbligatorio solo con Origine = Segnalatore**; "Segnalatore esterno" testo libero |
| B6 | Tendine nel foglio **Liste_HubSpot** del Registro (copia di "Opzioni scelta"): si aggiornano incollando, senza rilascio |

Realizzazione (v1.6.0, `apps-script/HubSpot.gs`, `public/clienti.js`):
- Una riga dell'export per contatto: persona fisica = riga senza azienda; azienda = una riga per referente in attesa con i dati
  azienda (o una riga solo azienda). Il referente non ha indirizzo: si usa quello dell'azienda (Nazione obbligatoria in HubSpot).
- Aggiornamento (record con ID HubSpot): Record ID + nome + **solo i campi aggiunti** (`CAMPI_AGGIORNATI`); nuovo: tutti i campi.
- Provincia salvata come sigla (PU) ed esportata con il nome del template + Regione calcolata; Italia salvata come "Italia"
  (PDF) ed esportata "Italy"; aree di interesse ";A;B;"; titoli con lo spazio finale del template ("Dott. ").
- "Consenso al trattamento" salvato in `CONSENSO_TRATTAMENTO` (il template non ha la colonna); consensi marketing vuoti (D9).
- Un import HubSpot/eLibra non riporta a "sincronizzato" un record in attesa di export.
- D14: export solo dal portale (pagina "Export HubSpot" per gli admin); la voce di menu del foglio non è stata fatta.
- D1: menu "Pulisci clienti senza P.IVA né CF" (copia del Registro, poi cancellazione); gli import non inseriscono più clienti
  nuovi senza P.IVA né CF (righe nel report).

Base di partenza: ramo `claude/optimistic-pascal-iqqidl` (v0.5: `actClientiCreate_`, `actReferentiCreate_`, duplicati).

## 3. IVA esteri

D16: il codice applica **sempre** l'IVA (22% su imponibile + CPA), qualunque sia il paese. Nessuna modifica: test
che fissa la regola anche per clienti esteri.

## 4. Velo d'attesa

| # | Decisione |
|---|---|
| D17 | Scatta sulle **azioni dell'utente** (login, apri, salva, emetti, stato, duplica, elimina, crea cliente, export) se la risposta supera **1 s**; esclusi ricerca cliente mentre si scrive e chiamate in background |
| D18 | **Logo Bacciardi fermo + barra di avanzamento indeterminata** al centro, blocca tutti i click |
| D19 | Dopo **60 s**: "Il server non risponde" con **Attendi ancora** / Chiudi. (Implementato così al posto di "Riprova": la richiesta è ancora in corso sul server e rifarla potrebbe, ad esempio, emettere due volte) |

## 5. Un utente alla volta + lista d'attesa

Prova con **due PC diversi**: attesa infinita, poi dati dell'altro utente mescolati ("le chiamate non sono
prioritizzate"). Decisione: **finché un utente è dentro l'altro non entra**; lista d'attesa sulla pagina di login.

| # | Decisione |
|---|---|
| D21 | Accesso **esclusivo**: un solo utente con sessione attiva |
| D22 | Il posto si libera con **Esci**, chiusura della scheda o **30 min di inattività** (avviso prima della scadenza con "Resto dentro"); l'admin può forzare l'uscita |
| D22bis | **Coda con ingresso a turno**: posizione visibile, pagina che si aggiorna da sola; quando il posto si libera il primo in coda riceve avviso in pagina **e mail** e ha 5 min per entrare, poi tocca al successivo |
| D23 | Prima di tutto la pagina mostra solo "Portale in uso" e quanti sono in coda; **dopo un'e-mail dello Studio abilitata** nome, cognome, e-mail di chi è dentro (da quando) e della coda |

Da analizzare comunque nel Log/StoricoPreventivi della prova: l'origine del mescolamento dei dati (blocco globale
`conLock_` su tutte le azioni, salvataggio automatico ogni 1,2 s), anche se l'accesso esclusivo lo rende impossibile.

## 6. Flusso del preventivo

| # | Decisione |
|---|---|
| D24/D25 | **Nessuna scrittura sul server finché l'utente non preme Salva** (niente salvataggio automatico, niente bozza alla scelta del pillar). Anteprima ed emissione richiedono il salvataggio |
| | Uscita con modifiche non salvate (nuovo preventivo, apertura di un altro, Esci, chiusura scheda): **popup** chiaro che avvisa che si perde tutto |
| D26 | Al rientro (login, scheda nuova) si arriva **sempre su un preventivo nuovo vuoto**; i salvati si riaprono dalla tabella |

## 7. Pulizia delle prove

| # | Decisione |
|---|---|
| D28 | **Cancellazione fisica** da RegistroPreventivi, PreventiviContenuti, StoricoPreventivi; copia di sicurezza del Registro prima; menu admin con anteprima |
| D29 | Contatori **PRV-2026 e PRE a 0** (primo preventivo vero: 1/2026, PRE-000001) |
| D30 | File su Drive (Preventivi › 2026) **nel cestino** |
| D31 | Anche **clienti/referenti di prova** (ORIGINE=configuratore) e **foglio Log** (copiato nella copia di sicurezza prima di svuotarlo, per l'analisi del punto 5) |
| D32 | **Subito** (tranche 0): le prove del collaudo 1.5.0 andranno ripulite rilanciando lo stesso menu |
