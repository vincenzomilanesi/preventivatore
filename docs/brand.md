# Identità grafica – Bacciardi Partners (02/12/2026)

Fonte: sito pubblico https://www.bacciardipartners.it/ (home, CSS del tema e file del logo), solo pagine pubbliche.
Nel portale si usano solo logo, colori e font (handoff 18/11 §7.5): nessun testo o immagine fotografica del sito.

| Elemento | Valore | Dove nel sito | Uso nel portale |
|---|---|---|---|
| Accento | `#7d1934` (bordeaux; varianti `#811636`) | `--nectar-accent-color` | bottoni principali, selezioni, passo corrente |
| Scuro | `#222838` (blu notte; testo `#222739`) | `--nectar-extra-color-1`, `--nectar-font-color` | testata, riepilogo, titoli |
| Grigio chiaro | `#efefef` | `--nectar-extra-color-2` | sfondi neutri |
| Azzurro | `#bce7ff` | `--nectar-extra-color-3` | non usato (riserva) |
| Font | **Manrope** 400/600/700 (titoli, menu, grassetti); Open Sans nel corpo testo del tema | CSS del tema | Manrope ovunque, **self-hosted** in `public/assets/fonts/` (licenza SIL OFL 1.1, `OFL-Manrope.txt`): nessuna chiamata a Google Fonts |
| Logo | `assets/brand/logo.svg` (testo scuro, per fondi chiari) · `assets/brand/logo-chiaro.svg` (testo chiaro, per fondi scuri) | header e footer del sito | testata: versione chiara su `#222838`; carta intestata/PDF: versione scura |
| Favicon | `assets/brand/favicon-32x32.png`, `-180x180`, `-192x192` | `<link rel=icon>` del sito | favicon del portale |

Note
- ~~I colori del marchio restano solo nel logo~~ → **superato dalla v1.1.0** (sezione sotto): ogni pillar ha il colore
  della sua freccia del logo.
- Stile del sito: angoli quasi vivi, molto bianco, titoli Manrope regular grandi, accento bordeaux usato con parsimonia.
  Nel portale: raggio 4 px, bordo sinistro bordeaux per gli elementi selezionati.
- Carta intestata (ragione sociale, sedi, P.IVA di SLB e BPCF Srl): da prendere da contatti/note legali e **verificare
  con lo Studio** prima dell'uso (passo "Dati Studio", foglio `Entita`). Non ancora fatto.

## Colori per pillar (v1.1.0, 02/12/2026)

Fonte: presentazioni dei pillar (PDF "Presentazione-Pillar-…", pag. 2): logo "BP" in alto con **una sola freccia
colorata** (le altre grigie), grande freccia centrale a due toni con dietro la stessa freccia più chiara, linea in basso.
Le 4 frecce del logo sono i 4 pillar, da sinistra:

| Freccia | Pillar | Tono chiaro / scuro | Pulsanti (portale) | Testi su bianco | Filetti |
|---|---|---|---|---|---|
| 1 | Legal & Tax | `#2765A7` / `#00497B` | `#00497B` testo bianco | `#00497B` | `#2765A7` |
| 2 | Strategic Advisory | `#1D9F4E` / `#007B37` | `#007B37` testo bianco | `#007B37` | `#007B37` (PDF), `#1D9F4E` (portale) |
| 3 | Private Wealth | `#EB3A3A` / `#C50000` | `#C50000` testo bianco | `#C50000` | `#C50000` (PDF), `#EB3A3A` (portale) |
| 4 | Tech & Law | `#FBB040` / `#E99908` | `#E99908` **testo blu notte** | `#8A5A00` (ocra: il giallo su bianco non si legge) | `#FBB040` |

- Unica tabella: `PILLAR_TEMI` in `apps-script/Config.gs`, ripetuta in `public/app.js` (controllo: `dev/test_temi.mjs`).
  Il collegamento è per **nome del pillar** nel catalogo (maiuscole/spazi ignorati); un pillar diverso → tema neutro
  (bordeaux, logo a colori pieni).
- Portale: tema su `<html data-tema>` solo dentro il preventivo (dal pillar scelto in poi); elenco, cestino e login
  neutri. Schede del passo Pillar ciascuna nel suo colore con la freccia; logo della testata con la freccia del pillar
  accesa (`logo-testata-<tema>.svg`, logo orizzontale; sul telefono solo le frecce); linea sotto la testata, sopra il
  riepilogo e a piè di pagina; freccia accanto al titolo del preventivo e nella colonna Pillar dell'elenco.
- PDF: **logo standard** a colori pieni (scelta di Vincenzo), freccia piccola del pillar accanto a "PREVENTIVO",
  filetti nel colore del pillar (`.t-<tema>` in `DOC_CSS`). PNG della freccia generati da `scripts/brand_temi.cjs` in
  `apps-script/Brand.gs` (il convertitore di Apps Script non legge SVG).
