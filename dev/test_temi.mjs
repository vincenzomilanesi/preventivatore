/**
 * Colori per pillar: coerenza tra backend (PILLAR_TEMI in apps-script/Config.gs) e portale (PILLAR_TEMI in
 * public/app.js, [data-tema] in style.css, file in assets/brand), loghi PNG del PDF (Brand.gs), documento con tema e neutro.
 * Uso (dalla radice): node dev/test_temi.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let fails = 0;
const t = (n, c, extra) => { console.log(`${c ? '✔' : '✖'} ${n}${extra ? '  ' + extra : ''}`); if (!c) fails++; };

const ctx = {};
vm.createContext(ctx);
['Config', 'Logic', 'Brand'].forEach((f) => vm.runInContext(rd(`apps-script/${f}.gs`), ctx));
const TEMI = ctx.PILLAR_TEMI;
const ids = Object.keys(TEMI);

// portale: stessa tabella id → nome
const app = rd('public/app.js');
const m = /var PILLAR_TEMI = (\{[\s\S]*?\});/.exec(app);
const web = m ? vm.runInNewContext('(' + m[1] + ')') : {};
t('4 temi nel backend', ids.length === 4 && ids.join(',') === 'legal-tax,strategic-advisory,private-wealth,tech-law');
t('portale e backend: stessi temi e nomi', JSON.stringify(web) === JSON.stringify(Object.fromEntries(ids.map((k) => [k, TEMI[k].nome]))),
  JSON.stringify(web));
t('frecce del logo 1..4 nell\'ordine dei pillar', ids.map((k) => TEMI[k].freccia).join('') === '1234');

// nome → tema
t('temaPillar_: maiuscole e spazi ignorati', ctx.temaPillar_('  tech &   LAW ') === 'tech-law' && ctx.temaPillar_('Private Wealth') === 'private-wealth');
t('temaPillar_: pillar non ufficiale → neutro', ctx.temaPillar_('Legal & Corporate') === '' && ctx.temaPillar_('') === '' && ctx.temaPillar_(null) === '');

// CSS e file
const css = rd('public/style.css');
ids.forEach((k) => {
  t(`style.css: [data-tema="${k}"]`, css.includes(`[data-tema="${k}"]`));
  t(`asset ${k}: freccia e logo della testata`, ['freccia-', 'logo-testata-'].every((p) => fs.existsSync(path.join(ROOT, `public/assets/brand/${p}${k}.svg`))));
  t(`DOC_CSS: regole .t-${k}`, ctx.DOC_CSS.includes(`.t-${k} .intest td{border-bottom:2px solid ${TEMI[k].linea}}`));
  const png = (b) => Buffer.from(b || '', 'base64').subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  t(`Brand.gs: PNG freccia ${k}`, png(ctx.FRECCIA_PNG_B64[k]));
});
t('Brand.gs: logo neutro invariato (PNG)', Buffer.from(ctx.LOGO_PNG_B64, 'base64').subarray(1, 4).toString() === 'PNG');

// documento: con tema e neutro
const doc = (pillar) => ({
  pillar, oggi: '2026-12-02', cliente: { denominazione: 'Alfa Srl' }, oggetto: 'Prova', note: null, capofila: {},
  documenti: [{ entitaDati: { ENTITA: 'SLB', RAGIONE_SOCIALE: 'Studio' }, servizi: [], referenti: [], pagamento: {},
    totali: { imponibileMin: 0, imponibileMax: 0, ivaMin: 0, ivaMax: 0, totaleMin: 0, totaleMax: 0, iva: 22, cpa: 0 } }]
});
const hT = ctx.htmlPreventivo_(doc('Strategic Advisory'), { i: 0, bozza: true });
t('PDF con tema: classe e freccia del pillar, logo standard', hT.includes('<body class="t-strategic-advisory">') &&
  hT.includes(ctx.LOGO_PNG_B64) && hT.includes(ctx.FRECCIA_PNG_B64['strategic-advisory']));
t('Brand.gs: niente loghi per pillar nel PDF', typeof ctx.LOGO_TEMA_PNG_B64 === 'undefined');
const hN = ctx.htmlPreventivo_(doc('Legal & Corporate'), { i: 0, bozza: true });
t('PDF neutro: logo a colori pieni, nessuna freccia né classe', hN.includes('<body><div class="foglio">') &&
  hN.includes(ctx.LOGO_PNG_B64) && !hN.includes('class="numdoc"><img'));
t('PDF: nessuno style="" (CSP)', !/style="/.test(hT) && !/style="/.test(hN));

console.log(fails ? `\n${fails} TEST FALLITI` : '\nTUTTI I TEST TEMI PASSATI');
process.exit(fails ? 1 : 0);
