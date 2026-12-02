# Preventivatore v1.0 – registro preventivi, stati, pagina unica, PDF (analisi 02/12/2026)

Fonte: chat con Vincenzo del 02/12 (schermate FattureInCloud "data entry" e PDF "Preventivo-2_2026-Bici-Design-Srl",
in Drive › PREVENTIVATORE). Evoluzione di SPEC_flusso_configuratore.md §5sexies (v0.7.0, mai messa in opera).

## 1. Decisioni

| # | Tema | Decisione |
|---|---|---|
| V1 | Numerazione | **N/AAAA**, contatore unico dello Studio per anno (es. `12/2026`). Preventivo con servizi SLB e BPCF → due documenti `12/2026-SLB` e `12/2026-BPCF` |
| V2 | Revisioni | Riemissione di un preventivo "Da approvare" modificato → **stesso numero, Rev 2, Rev 3…**; le revisioni precedenti (JSON, HTML, PDF) restano su Drive |
| V3 | Stati | **Bozza** (non numerata) → **Da approvare** (emesso, numerato) → **Approvato** (il cliente ha accettato) / **Rifiutato**. Approvato e Rifiutato: solo consultazione |
| V4 | Duplica | Da qualunque stato → nuova Bozza con gli stessi contenuti (nuovo numero all'emissione) |
| V5 | Eliminato | Non è uno stato visibile: flag. Conferma "Sei sicuro…?". Nascosto agli utenti; **Cestino** solo admin con Ripristina. Un Approvato lo elimina solo l'admin |
| V6 | Permessi | **Gerarchia**: il professionista vede e gestisce i propri; l'Head (RUOLO=Head) quelli del suo dipartimento; l'admin tutto (Cestino compreso). **Dalla v1.2.0 (02/12) spenta per ora**: parametro `permessi_gerarchia` = No (o assente) → tutti vedono e modificano tutti i preventivi; Sì → gerarchia. Cestino, Ripristina, Sblocca, eliminazione degli Approvati e riapertura restano agli admin in entrambi i casi |
| V7 | Modifica esclusiva | **Blocco** del preventivo all'apertura in modifica (15 min, rinnovato finché la pagina è aperta, rilasciato all'uscita); gli altri lo vedono in sola lettura "in modifica da X". L'admin può sbloccare. In più ogni salvataggio controlla la versione (nessuna sovrascrittura silenziosa) |
| V8 | Log | Foglio **StoricoPreventivi**: ogni creazione, salvataggio, emissione, cambio stato, eliminazione/ripristino, duplica, sblocco, con **campo per campo prima → dopo** (cliente e suoi dati, oggetto, ambiti, servizi aggiunti/tolti, modalità, importi, tariffe, ore, sconti, attività opzionali, descrizioni, note, pagamento) |
| V9 | Bozze | Salvate **sul server** (stato Bozza), riapribili da qualunque PC; il browser tiene solo la copia di lavoro |
| V10 | Dati cliente | Copiati sul preventivo e **correggibili solo lì** (anagrafica invariata); la correzione va nel log |
| V11 | Totali | Per riga: a corpo (importo) o T&M (tariffa × ore min–max) − **sconto di riga %** → netto. **Sconto sul totale %**. **CPA 4% solo SLB**, **IVA 22%** su (imponibile + CPA) → totale. Percentuali in Parametri |
| V12 | Pagamento | Testo e IBAN per entità nel foglio **Entita** (colonne nuove PAGAMENTO, IBAN), modificabili sul singolo preventivo |
| V13 | PDF | Layout compatto sul modello di riferimento, carta intestata, **una pagina dove possibile**: intestazione, numero/data/rev, cliente e destinatario, oggetto, tabella servizi (riga con descrizione facoltativa), note, pagamento, riepilogo imponibile/CPA/IVA/totale, firme, piè di pagina con numero e pagina |
| V14 | Servizi nella pagina unica | Righe **a fisarmonica**: chiusa = nome, modalità, importo; aperta = modalità, importi, sconto, opzionali, **descrizione per il PDF (si/no, testo modificabile)** |
| V15 | Oggetto | "Oggetto" visibile (nel PDF) e "oggetto interno" (solo registro), come nel riferimento |
| V16 | Cliente nuovo | Integrazione dal ramo `claude/optimistic-pascal-iqqidl` se c'è tempo, altrimenti rilascio successivo |

## 2. Flusso e navigazione

Menu in testata: **Nuovo preventivo** · **Preventivi** (tabella) · **Cestino** (solo admin).

Nuovo preventivo: passi guidati Pillar → Cliente → Ambito → Servizi → **Preventivo** (pagina unica). La pagina unica
sostituisce i vecchi passi Note, Dati Studio, Verifica: tutto è modificabile lì (cambia cliente, dati del cliente,
oggetto, servizi a fisarmonica, aggiungi/togli servizi dello stesso pillar, sconti, note, pagamento), con riepilogo
totali sempre visibile e i pulsanti **Salva bozza** · **Anteprima PDF** · **Emetti** (o **Emetti Rev N**).
Riaprendo un preventivo dalla tabella si atterra sulla pagina unica.

## 3. Tabella Preventivi

Colonne: Numero (con Rev), Data emissione, Cliente, Oggetto, Pillar, Ambiti, Entità, Autore, Stato, Totale, Ultima modifica.
Filtri in testa: ricerca libera (numero, cliente, oggetto), Stato, Pillar, Ambito, Entità, Anno, Emissione dal/al,
Autore (Head e admin). Ordinamento per colonna, paginazione, **Esporta CSV** (righe filtrate, separatore `;`, UTF-8 con BOM).
Azioni di riga secondo stato e permessi: Apri/Modifica, Duplica, Approvato, Rifiutato, Elimina; Cestino: Ripristina.

## 4. Dati (fogli del Registro)

- `RegistroPreventivi` (nuovo schema, una riga per preventivo): ID, NUMERO, REV, ANNO, STATO, CREATO_IL, EMESSO_IL,
  STATO_IL, UTENTE, DIP, PILLAR, AMBITI, ID_CLIENTE, CLIENTE, ENTITA, OGGETTO, OGGETTO_INTERNO, IMPONIBILE, TOTALE,
  VERSIONE_CATALOGO, DOCUMENTI (numeri;link PDF), ELIMINATO, ELIMINATO_DA, ELIMINATO_IL, BLOCCO_UTENTE, BLOCCO_FINO,
  VERSIONE, AGGIORNATO_IL, AGGIORNATO_DA.
- `PreventiviContenuti`: ID, VERSIONE, JSON (contenuto modificabile del preventivo).
- `StoricoPreventivi`: TS, ID, NUMERO, REV, UTENTE, AZIONE, CAMPO, PRIMA, DOPO.
- `Entita`: + PAGAMENTO, IBAN. `Parametri`: + cpa_percentuale (4), cpa_entita (SLB), iva_percentuale (22).
- Drive › Preventivi › AAAA: per ogni emissione `N_AAAA[-ENT]_RevR.json/.html/.pdf`.

## 5. Sicurezza e qualità

Tutto ricontrollato e ricalcolato sul server (il browser non è fidato); permessi verificati a ogni azione; blocco +
versione contro le modifiche concorrenti; LockService su numerazione e salvataggi; log completo; nessun dato
cancellato fisicamente. Test automatici backend (simulatore) ed e2e (browser) su ogni funzione prima di pubblicare.

## 6. Stato (02/12/2026 sera) – v1.0.0 sviluppata e collaudata nel simulatore

| Area | File | Test |
|---|---|---|
| Registro, stati, revisioni, blocco, log, permessi, cestino, duplica, totali | `apps-script/Preventivo.gs`, `Logic.gs` | `dev/test_preventivo.mjs` (registro, totali, permessi, blocco, revisioni, entità miste) |
| PDF compatto (una pagina, numero di pagina) | `htmlPreventivo_`, `DOC_CSS` | anteprima e PDF nei test e2e |
| Pagina unica, salvataggio automatico, blocco, sola lettura | `public/app.js` | `dev/test_e2e.cjs` |
| Tabella Preventivi, filtri, CSV, Cestino | `public/lista.js`, `lista.css` | `dev/test_e2e_lista.cjs` (server di sviluppo pulito) |

Messa in opera: HANDOFF_2026-11-24.md §0quater. La v0.7.0 non è mai stata messa in opera: il RegistroPreventivi in
produzione è vuoto e il setup ne aggiorna le intestazioni al nuovo schema.

Scelte tecniche da sapere:
- La tabella filtra, ordina ed esporta nel browser (volumi di uno Studio: centinaia di righe l'anno).
- Il blocco dura `blocco_minuti` (15) ed è rinnovato ogni 2 minuti; chiudendo la pagina si rilascia. Se un PC si
  spegne di colpo il blocco scade da solo; l'admin può sbloccare subito.
- La bozza nasce alla scelta del pillar (stato Bozza, nessun numero). Il numero si consuma solo all'emissione.
- Le date dell'elenco sono AAAA-MM-GG nel foglio e gg/mm/aaaa nel portale.

## 7. Prestazioni (v1.0.1)

Misura in produzione (02/12): ogni chiamata ad Apps Script costa **2,2–2,9 s** anche senza letture (ping); i file
statici 0,2 s. È il limite della fase 1: in fase 2 (Worker Cloudflare + SharePoint) sparisce. Interventi:
- `app.bootstrap` restituisce anche pillar e dati Studio; `preventivo.apri` anche cliente e servizi del pillar;
- nel portale cache in memoria (studio, clienti, catalogo del pillar, ultimo elenco) e servizi caricati in anticipo
  alla scelta del pillar; salvataggi e rilascio del blocco in background;
- sul server Parametri ed Entita letti una volta per richiesta e tenuti in CacheService 10 min (svuotata da
  modifiche al foglio, onEdit, menu "Svuota cache").
Chiamate bloccanti per passaggio: pagina unica 0 (prima 3), elenco → Apri 1 (prima 3–4), elenco mostrato subito
dall'ultimo caricamento e aggiornato in background.
