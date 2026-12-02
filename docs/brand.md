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
- I colori del marchio (spicchi del logo: `#00497B #2765A7 #007B37 #1D9F4E #C50000 #EB3A3A #E99908 #FBB040`) restano
  solo nel logo: non usati come colori di interfaccia.
- Stile del sito: angoli quasi vivi, molto bianco, titoli Manrope regular grandi, accento bordeaux usato con parsimonia.
  Nel portale: raggio 4 px, bordo sinistro bordeaux per gli elementi selezionati.
- Carta intestata (ragione sociale, sedi, P.IVA di SLB e BPCF Srl): da prendere da contatti/note legali e **verificare
  con lo Studio** prima dell'uso (passo "Dati Studio", foglio `Entita`). Non ancora fatto.
