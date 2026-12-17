# PREVENTIVATORE – Configuratore preventivi Bacciardi Partners

Repo di progetto (Blue Star Advice). Contesto completo: `docs/HANDOFF_Configuratore_Preventivi_Bacciardi.md`.
Flusso utente concordato e punti aperti: `docs/SPEC_flusso_configuratore.md`.

Messa in opera dell'infrastruttura: `docs/INFRA.md`. **Ultimo handoff: `docs/HANDOFF_2026-12-17.md`** (v1.7.0: T&M con più figure professionali e dettaglio per figura nel PDF, frase del login, "Richiedi un nuovo codice"); prima `docs/HANDOFF_2026-12-11.md` (v1.5.0: utente unico con lista d'attesa, solo Salva, velo d'attesa, azzera prove); prima `docs/HANDOFF_2026-12-03.md` (v1.4.0, Practice: foglio `PRACTICE`, menu "Allinea practice", passo Ambito a blocchi per practice; aperti: pillar secondari, `docs/SPEC_pillar_secondari.md`); prima `docs/HANDOFF_2026-12-02c.md` (v1.3.0, "Allinea pillar ufficiali"), `docs/HANDOFF_2026-12-02b.md` (colori per pillar, permessi aperti) e `docs/HANDOFF_2026-12-02.md`.

## Stato al 03/12/2026 (v1.4.0)

| Area | Stato |
|---|---|
| Catalogo, login, clienti (eLibra + HubSpot) | online |
| v1: bozze sul server, pagina unica, PDF, numerazione N/AAAA con Rev, stati, blocco, storico, tabella Preventivi con filtri e CSV, Cestino | **online (1.0.2)** |
| v1.1: colori per pillar (Legal & Tax azzurro, Strategic Advisory verde, Private Wealth rosso, Tech & Law giallo) in portale e PDF | **online** (02/12); catalogo allineato ai 4 pillar ufficiali con la 1.3.0 → i preventivi nuovi sono colorati |
| v1.3: menu "Allinea pillar ufficiali" (DB_Catalogo ai 4 pillar: mappa dipartimenti, Private Wealth su RE-SUC/LOC/DIC, copia di sicurezza) | **online** (1.3.0, 02/12; catalogo `20261202-213137`) |
| v1.4: livello **Practice** (19 practice del documento dello Studio + "Controllo di gestione e performance management"): foglio `PRACTICE`, colonna `SERVIZI.PRACTICE`, menu "Allinea practice", passo Ambito a blocchi Practice › Ambito | **online** (1.4.0, 03/12; catalogo `20261203-172830`) |
| v1.2: tutti vedono e modificano tutti i preventivi; gerarchia riattivabile con il parametro `permessi_gerarchia` = Sì | **online** (1.2.0, 02/12) |
| Pillar secondari nel preventivo (principale + secondari con i loro ambiti/servizi) | **in analisi** (`docs/SPEC_pillar_secondari.md`) |
| v1.5: utente unico con lista d'attesa, solo Salva (niente salvataggio automatico), velo d'attesa, menu "Azzera preventivi di prova" | in produzione (11/12) |
| Clienti: pulizia senza P.IVA/CF, cliente nuovo, completa anagrafica, export HubSpot (tranche B di `docs/SPEC_v1_5.md`) | **v1.6.0 pronta** sul ramo `claude/awesome-clarke-s4w1bm` (`docs/HANDOFF_2026-12-11.md` §00bis) |
| v1.7: T&M con più figure (profilo, tariffa, ore) e dettaglio per figura nel PDF; login: frase "Portale in uso", "Richiedi un nuovo codice" | **pronta** sul ramo (`docs/HANDOFF_2026-12-17.md`) |
| Export Excel | da fare (`docs/HANDOFF_2026-12-02.md` §7) |

Analisi della v1: `docs/SPEC_v1_preventivi.md`. **Prossima versione: `docs/SPEC_v1_5.md`** (decisioni D1–D32 dell'11/12:
utente unico con lista d'attesa, solo Salva, velo d'attesa, pulizia prove e clienti, cliente nuovo ed export HubSpot).

## Struttura

```
public/           portale statico (HTML + JS vanilla, zero build) – pubblicato da Cloudflare Pages
functions/api/    gas.js: Pages Function proxy verso Apps Script
apps-script/      backend Apps Script (Config, Logic pura, Code=router, Auth=OTP, Setup=menu, Import, Clienti, Catalogo) + manifest
dev/              simulatore servizi Google, server locale, test backend ed e2e (non pubblicato)
input/            fonti (NON modificare, escluse da git): schede compilate, da finalizzare, riferimento v4
db/DB_Catalogo.xlsx   DB unico: SERVIZI, ATTIVITA, PILLAR, _LISTE (nascosto) – diventa il Google Sheet "DB_Catalogo"
output/           log_normalizzazione.xlsx, report_validazione.md, export/<versione>/*.json
scripts/          common.py (domini), normalize.py, build_db.py, validate.py, export.py, check_formulas.py, bundle_gas.sh,
                  brand_temi.cjs (loghi e frecce per pillar: SVG del portale e PNG del PDF in apps-script/Brand.gs)
tests/            test_integrita.py (test negativi R1–R4), test_pillar.py (pillar trasversali)
docs/             handoff, specifica flusso
```

## Come si rigenera

```bash
python3 -I scripts/normalize.py .
```
```bash
python3 -I scripts/build_db.py .
```
```bash
python3 -I scripts/check_formulas.py db/DB_Catalogo.xlsx
```
```bash
python3 -I scripts/validate.py db/DB_Catalogo.xlsx output/report_validazione.md
```
```bash
python3 -I scripts/export.py db/DB_Catalogo.xlsx output/export
```
```bash
python3 -I tests/test_integrita.py .
```
```bash
python3 -I tests/test_pillar.py .
```

Requisiti: Python 3.10+, openpyxl, LibreOffice (solo per `check_formulas.py`).

**Attenzione:** `normalize.py` + `build_db.py` ricreano il DB dalle schede. Una volta che il DB viene
mantenuto a mano (Google Sheet), si usano solo `validate.py` / `export.py` sul file scaricato:
rigenerare sovrascriverebbe le modifiche.

## DB_Catalogo – regole

- **SERVIZI**: una riga = un servizio vendibile (varianti appiattite). Chiave `ID_SERVIZIO` (`DIP-XXX[-Vnn]`), mai riusata.
- **ATTIVITA**: una riga = un'attività di un servizio. `ID_SERVIZIO` è un menu che legge solo gli ID di SERVIZI.
- Colonne grigie = formule (`N_ATTIVITA`, `ORE_MIN_TOT`, `ORE_MAX_TOT`, `CHECK`): non scriverci.
- `CHECK`: ⛔ errore bloccante · ⚠ dato da completare · ✔ ok.
- Un servizio non si cancella: `STATO = Disattivo`.
- **PILLAR** (foglio visibile, gestito dall'admin): pillar dipartimentali + pillar **trasversali** per i preventivi
  multi-dipartimento. Ogni servizio ha un pillar di origine (`SERVIZI.PILLAR`, menu dal foglio PILLAR) e può
  comparire in altri pillar tramite `SERVIZI.PILLAR_AGGIUNTIVI` (nomi separati da `;`, controllati dal validatore).
- **PRACTICE** (foglio facoltativo, dalla 1.4.0; creato dal menu "Allinea practice"): `PRACTICE`, `PILLAR`, `ORDINE`.
  `SERVIZI.PRACTICE` (menu dal foglio) raggruppa gli ambiti nel portale; la practice deve essere del pillar di origine
  del servizio (errore), vuota = avviso. Senza foglio né colonna il catalogo funziona come prima (ambiti piatti).
  Nel preventivo l'ambito è salvato come `Practice › Ambito`.
- `MODALITA_AMMESSE` (Corpo / T&M / Entrambe): cosa può scegliere l'utente nel preventivo. Oggi tutto “Entrambe”.
- Formule solo COUNTIF(S)/SUMIFS/IF/ISNUMBER, convalide su intervalli, nessuna macro: funziona in Excel e Google Sheets.
  Il file non ha valori in cache: Excel/Sheets ricalcolano all'apertura.

| Regola | Foglio | Validatore |
|---|---|---|
| R1 attività → servizio esistente | menu a elenco + CHECK ⛔ | errore |
| R2 servizio attivo (Da validare/Validato) con ≥1 attività | CHECK ⛔ | errore (Bozza senza attività = avviso) |
| R3 chiavi univoche e coerenti | evidenza rossa + CHECK ⛔ | errore |
| R4 numeri nei range, ORE_MAX ≥ ORE_MIN | convalida numerica/personalizzata | errore |
| R5 valori nei domini (incl. pillar esistenti) | menu a elenco | errore |

## Numeri della normalizzazione

80 servizi (68 Da validare, 11 Bozza, 1 Disattivo) · 434 attività · 0 righe escluse · quadratura fonte = DB + escluse ✔ su tutte le 12 schede.
Validatore: 0 errori, 174 avvisi (dati da completare dai professionisti). Dettaglio in `output/`.

Valori economici e di tempo **non sono stati dedotti**: dove la scheda è vuota il campo resta vuoto
e compare tra gli avvisi, da proporre poi al professionista per conferma.
