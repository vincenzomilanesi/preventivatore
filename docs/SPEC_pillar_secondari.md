# SPEC (aperta) – Pillar secondari nel preventivo

Stato: **in analisi**, nessuna riga di codice scritta. Richiesta di Vincenzo del 02/12/2026; da rivedere con il cliente
il 03/12 prima di proseguire con le domande.

## Esigenza

Un Head di Legal & Tax deve emettere un preventivo per una due diligence che comprende anche servizi di Strategic
Advisory. Oggi un preventivo ha **un solo pillar**: ambiti e servizi si scelgono solo dentro quel pillar e il server
rifiuta un servizio che non vi appartiene (`componiPreventivo_` in `apps-script/Logic.gs`: "Il servizio … non è più
disponibile nel pillar").

Modello chiesto da Vincenzo: **pillar principale** = quello scelto da chi crea il preventivo (dà colore, titolo,
oggetto) + **pillar secondari** facoltativi da cui aggiungere ambiti e relativi servizi.

## Soluzioni ponte (senza codice, già possibili)

1. Due preventivi separati (uno per pillar).
2. Catalogo: aggiungere il pillar in `SERVIZI.PILLAR_AGGIUNTIVI` dei servizi venduti spesso insieme (es. CF-FDD
   "Financial due diligence e vendor assistance", Strategic Advisory/BPCF, anche in Legal & Tax). Vale per tutti i
   preventivi, dalla pubblicazione successiva.

## Cosa esiste già e si riusa

- **Divisione per entità** (decisione F): servizi SLB + BPCF nello stesso preventivo → due documenti numerati
  `N/AAAA-SLB` e `N/AAAA-BPCF`. Legal & Tax = SLB, Strategic Advisory = BPCF Srl: un preventivo DD legale + Financial
  DD esce quindi in due documenti.
- `PILLAR_AGGIUNTIVI` nel catalogo (un servizio compare in più pillar).
- Ambiti a scelta multipla; servizi filtrati dagli ambiti; storico campo per campo.

## Decisioni

| # | Tema | Stato | Proposta / decisione |
|---|---|---|---|
| S1 | Dove si scelgono i secondari | **ok di Vincenzo (02/12), da confermare col cliente** | Passo **Pillar**: clic = principale (come oggi); sotto "Aggiungi pillar secondari (facoltativo)" con gli altri pillar da spuntare. Passo **Ambito**: ambiti divisi in blocchi per pillar (principale per primo, poi i secondari, ciascuno con la freccia colorata); **dalla 1.4.0 dentro ogni pillar i blocchi per practice** (`gruppi` di `serviziPillar_`), quindi Pillar › Practice › Ambito. Passo **Servizi**: segue gli ambiti. Togliere un secondario chiede conferma e toglie i suoi ambiti/servizi. Alternativa scartata: blocco "Altri pillar" sempre visibile nel passo Ambito (lista troppo lunga) |
| S2 | PDF e oggetto | da chiedere | Colore, freccia e filetti del **principale**; nessuna etichetta di pillar sulle righe dei servizi (al cliente non serve); oggetto predefinito "Proposta di servizi professionali – <principale>" (modificabile come oggi) |
| S3 | Entità diverse | da chiedere (conferma) | Comportamento attuale: un documento e un numero per entità (`-SLB`, `-BPCF`). Da confermare col cliente che va bene anche per i preventivi multi-pillar |
| S4 | Registro e tabella Preventivi | da chiedere | Colonna nuova in fondo `PILLAR_SECONDARI` in `RegistroPreventivi` (nomi separati da `; `, la aggiunge "Inizializza / verifica struttura"); il filtro Pillar trova il preventivo sia per il principale sia per i secondari; nella colonna Pillar freccia del principale + piccole frecce dei secondari; export CSV con colonna in più |
| S5 | Cambio del principale | da chiedere | Se il nuovo principale era un secondario si scambiano; ambiti/servizi restano se ancora ammessi dall'unione dei pillar, altrimenti conferma e si tolgono (come oggi al cambio pillar) |
| S6 | Permessi con gerarchia attiva (`permessi_gerarchia` = Sì) | da chiedere | Invariati: contano autore e suo dipartimento (oggi la gerarchia è spenta, tutti vedono tutto) |
| S7 | Duplica / revisioni | da chiedere | I secondari si copiano come il resto del contenuto |
| S8 | Servizio presente in due pillar (via PILLAR_AGGIUNTIVI) | da chiedere | Compare una volta sola, sotto il pillar principale se ne fa parte, altrimenti sotto il primo secondario |

## Impatto tecnico (dove mettere le mani)

| Area | File / funzione |
|---|---|
| Contenuto del preventivo: campo nuovo `pillarSecondari` ([nomi]) | `public/app.js` `CAMPI_CONTENUTO` (≈ r. 109 e 269); `apps-script/Preventivo.gs` `pulisciContenuto_` |
| Validazione: servizi ammessi = principale ∪ secondari; secondari solo tra i pillar pubblicati, diversi dal principale | `apps-script/Logic.gs` `componiPreventivo_` (≈ r. 1175), `serviziPillar_`, `pillarPubblici_` |
| Nomi dei servizi per lo storico | `apps-script/Preventivo.gs` `nomiServizi_` (oggi un solo pillar) |
| Apertura bozza con catalogo incluso | `apps-script/Preventivo.gs` ≈ r. 209–211 (`out.servizi` di un solo pillar) |
| Catalogo dei passi Ambito/Servizi: oggi una chiamata `catalogo.servizi` per pillar e una sola cache in memoria | `public/app.js` `serviziPillar` (≈ r. 426): cache per pillar o azione nuova con più pillar |
| Passi Pillar / Ambito / Servizi / pagina unica (riga "Pillar … cambia") | `public/app.js` `stepPillar` (≈ r. 374), `stepAmbito` (≈ r. 457), `stepServizi` (≈ r. 763), `stepPreventivo` (≈ r. 933–939) |
| Registro: colonna `PILLAR_SECONDARI` | `apps-script/Config.gs` `REGISTRO_SCHEMA.RegistroPreventivi`; `sintesiRegistro_`; elenco (`Preventivo.gs` ≈ r. 405) |
| Tabella Preventivi: filtro, colonna, CSV | `public/lista.js` (≈ r. 111, 152, 182, 291, 353) |
| Test | `dev/test_preventivo.mjs`, `dev/test_e2e.cjs`, `dev/test_e2e_temi.cjs` (+ nuovo e2e multi-pillar) |

Azioni lato server nuove/cambiate → ordine: backend caricato da Vincenzo, poi merge su `main`. Il CSS del PDF
(`DOC_CSS`) non dovrebbe cambiare; se cambia, hash CSP.
