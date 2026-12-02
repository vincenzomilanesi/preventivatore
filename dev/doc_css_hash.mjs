/**
 * Hash CSP dello stile del documento di preventivo (DOC_CSS in apps-script/Config.gs): l'anteprima nel portale è un
 * iframe srcdoc con <style> inline, ammesso dalla CSP solo tramite questo hash (public/_headers, style-src).
 * Uso: node dev/doc_css_hash.mjs   → stampa 'sha256-…'. Va rigenerato a ogni modifica di DOC_CSS.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function docCssHash() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'apps-script/Config.gs'), 'utf8'), ctx);
  return "'sha256-" + crypto.createHash('sha256').update(ctx.DOC_CSS, 'utf8').digest('base64') + "'";
}
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(docCssHash());
