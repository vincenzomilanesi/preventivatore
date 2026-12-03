/**
 * PDF della guida utente (A4 orizzontale, una pagina per scena) da docs/guida/Guida_Preventivatore.html.
 * Uso: node dev/guida_pdf.cjs  → docs/guida/Guida_Preventivatore.pdf
 */
const { chromium } = require('playwright');
const path = require('path');
const DIR = path.resolve(__dirname, '..', 'docs', 'guida');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  await p.goto('file://' + path.join(DIR, 'Guida_Preventivatore.html') + '?statico');
  await p.waitForSelector('html[data-stampa-pronta="1"]');
  await p.emulateMedia({ media: 'print' });
  await p.pdf({ path: path.join(DIR, 'Guida_Preventivatore.pdf'), printBackground: true, preferCSSPageSize: true });
  await b.close();
  console.log('docs/guida/Guida_Preventivatore.pdf');
})();
