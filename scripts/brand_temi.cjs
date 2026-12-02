/**
 * Varianti del logo e della freccia per i 4 pillar ufficiali (PILLAR_TEMI in apps-script/Config.gs), sul modello di
 * pag. 2 delle presentazioni dei pillar: nel logo solo la freccia del pillar è colorata, le altre sono grigie; la
 * "freccia centrale" è la freccia del pillar a due toni con dietro la stessa freccia più chiara.
 *
 * Scrive:
 *   public/assets/brand/logo-testata[-<tema>].svg testata del portale (fondo blu notte): logo orizzontale, testo chiaro
 *   public/assets/brand/logo-<tema>.svg          fondo chiaro (sorgente del PNG del PDF)
 *   public/assets/brand/freccia-<tema>.svg       freccia centrale (schede pillar, titolo del preventivo, elenco)
 *   apps-script/Brand.gs                         + LOGO_TEMA_PNG_B64 e FRECCIA_PNG_B64 (il convertitore PDF di Apps
 *                                                Script non legge SVG); LOGO_PNG_B64 (logo neutro) resta com'è.
 * Richiede anche python3 con Pillow (riduzione a 64 colori dei PNG).
 * Uso (dalla radice): NODE_PATH=$(npm root -g) node scripts/brand_temi.cjs   – richiede Playwright (Chromium).
 * Rilanciare solo se cambiano PILLAR_TEMI o i loghi sorgente.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const BRAND = path.join(ROOT, 'public/assets/brand');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script/Config.gs'), 'utf8'), ctx);
const TEMI = ctx.PILLAR_TEMI;

// colori delle frecce nel logo sorgente: [tono chiaro (metà alta), tono scuro (metà bassa)] per freccia 1..4
const FRECCE = [['#2765A7', '#00497B'], ['#1D9F4E', '#007B37'], ['#EB3A3A', '#C50000'], ['#FBB040', '#E99908']];
const GRIGIO_CHIARO = ['#DCDCDE', '#CACACD'];     // frecce spente su fondo chiaro (come nelle presentazioni)
const GRIGIO_SCURO = ['#4A5063', '#3B4152'];      // frecce spente sulla testata blu notte

/** Sostituisce i fill delle frecce: accesa solo la n-esima. */
function logoTema(svg, n, grigio) {
  let out = svg;
  FRECCE.forEach((ft, i) => {
    if (i + 1 === n) return;
    ft.forEach((c, j) => { out = out.split(`fill="${c}"`).join(`fill="${grigio[j]}"`); });
  });
  return out;
}

function mix(hex, w) {   // mescola con il bianco (w = quota di bianco)
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return '#' + v.map((x) => Math.round(x + (255 - x) * w).toString(16).padStart(2, '0')).join('').toUpperCase();
}

(async () => {
  const logo = fs.readFileSync(path.join(BRAND, 'logo.svg'), 'utf8');
  // testata: stesso logo orizzontale con il testo chiaro del logo-chiaro.svg del sito (#E4E3E3)
  const testata = logo.split('fill="#232838"').join('fill="#E4E3E3"');
  fs.writeFileSync(path.join(BRAND, 'logo-testata.svg'), testata);
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setContent('<!doctype html><body style="margin:0">' + logo + '</body>');
  // percorsi e riquadro di ogni freccia (metà alta + metà bassa) dal logo orizzontale
  const frecce = await page.evaluate((FRECCE) => FRECCE.map((ft) => {
    const ps = ft.map((c) => document.querySelector(`path[fill="${c}"]`));
    const b = ps.map((p) => p.getBBox());
    const x = Math.min(b[0].x, b[1].x), y = Math.min(b[0].y, b[1].y);
    const w = Math.max(b[0].x + b[0].width, b[1].x + b[1].width) - x, h = Math.max(b[0].y + b[0].height, b[1].y + b[1].height) - y;
    return { d: ps.map((p) => p.getAttribute('d')), x, y, w, h };
  }), FRECCE);

  const png = async (svg, larghezza) => {
    const m = /viewBox="([\d.\s-]+)"/.exec(svg)[1].trim().split(/\s+/).map(Number);
    const h = Math.round(larghezza * m[3] / m[2]);
    await page.setViewportSize({ width: larghezza, height: h });
    await page.setContent('<!doctype html><body style="margin:0;background:transparent">' +
      svg.replace(/<svg([^>]*?) width="[\d.]+" height="[\d.]+"/, `<svg$1 width="${larghezza}" height="${h}"`) + '</body>');
    const raw = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: larghezza, height: h } });
    // 64 colori con trasparenza (Pillow): da ~34 KB a ~5 KB, nessuna differenza visibile a stampa
    return execFileSync('python3', ['-I', '-c', 'import sys,io\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read()))\n' +
      'q=im.quantize(colors=64,method=Image.Quantize.FASTOCTREE)\nb=io.BytesIO();q.save(b,"PNG",optimize=True);sys.stdout.buffer.write(b.getvalue())'],
      { input: raw }).toString('base64');
  };

  const logoB64 = {}, frecciaB64 = {};
  for (const k of Object.keys(TEMI)) {
    const n = TEMI[k].freccia, f = frecce[n - 1], [cTop, cBot] = FRECCE[n - 1];
    const lc = logoTema(logo, n, GRIGIO_CHIARO);
    fs.writeFileSync(path.join(BRAND, `logo-${k}.svg`), lc);
    fs.writeFileSync(path.join(BRAND, `logo-testata-${k}.svg`), logoTema(testata, n, GRIGIO_SCURO));
    // freccia centrale: dietro la stessa freccia più chiara, ridotta all'80% e spostata a sinistra
    const s = 0.8, dx = -0.32 * f.w, cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    const x0 = f.x + dx + (1 - s) * f.w / 2, pad = 0.5;
    const vb = [x0 - pad, f.y - pad, f.x + f.w - x0 + 2 * pad, f.h + 2 * pad].map((v) => +v.toFixed(3));
    const ombra = `<g transform="translate(${(dx + cx * (1 - s)).toFixed(3)} ${(cy * (1 - s)).toFixed(3)}) scale(${s})">` +
      `<path d="${f.d[0]}" fill="${mix(cTop, 0.5)}"/><path d="${f.d[1]}" fill="${mix(cBot, 0.45)}"/></g>`;
    const freccia = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(vb[2] * 2)}" height="${Math.round(vb[3] * 2)}" ` +
      `viewBox="${vb.join(' ')}" fill="none">${ombra}<path d="${f.d[0]}" fill="${cTop}"/><path d="${f.d[1]}" fill="${cBot}"/></svg>\n`;
    fs.writeFileSync(path.join(BRAND, `freccia-${k}.svg`), freccia);
    logoB64[k] = await png(lc, 543);          // 3× il logo (181×39): nitido a 12 mm di altezza nel PDF
    frecciaB64[k] = await png(freccia, 72);
  }
  await browser.close();

  const brandPath = path.join(ROOT, 'apps-script/Brand.gs');
  const orig = fs.readFileSync(brandPath, 'utf8');
  const neutro = /var LOGO_PNG_B64 = '[^']+';/.exec(orig)[0];
  const obj = (o) => '{\n' + Object.keys(o).map((k) => `  '${k}': '${o[k]}'`).join(',\n') + '\n}';
  fs.writeFileSync(brandPath, `/**
 * Logo Bacciardi Partners (versione per fondo chiaro) in PNG base64, per la carta intestata del preventivo:
 * il convertitore HTML→PDF di Apps Script non legge SVG. Generato da public/assets/brand/logo.svg (724×156 px).
 * LOGO_TEMA_PNG_B64 e FRECCIA_PNG_B64: varianti per i pillar ufficiali (PILLAR_TEMI), generate da
 * scripts/brand_temi.cjs. Non modificare a mano.
 */
${neutro}

/** Logo con accesa solo la freccia del pillar (le altre grigie), per tema. */
var LOGO_TEMA_PNG_B64 = ${obj(logoB64)};

/** Freccia del pillar a due toni con ombra chiara, accanto al titolo del preventivo, per tema. */
var FRECCIA_PNG_B64 = ${obj(frecciaB64)};
`);
  const kb = (o) => Object.keys(o).map((k) => k + ' ' + Math.round(o[k].length / 1024) + ' KB').join(', ');
  console.log('loghi:', kb(logoB64));
  console.log('frecce:', kb(frecciaB64));
})();
