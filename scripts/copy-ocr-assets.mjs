#!/usr/bin/env node
/**
 * Copies the web OCR engine into public/ocr/ (served at /ocr/, copied into dist/ by `expo export`):
 *  - Tesseract.js worker + its WebAssembly core (LSTM builds only: plain, SIMD, relaxed SIMD;
 *    the worker picks the one the browser supports) + the French model (tessdata best_int, ~0.7 MB);
 *  - pdf.js (legacy build, for older browsers) + its worker, standard fonts and image decoders;
 *  - pdf-loader.js: imports pdf.js as an ES module and exposes it to the app (see MoniOcr.web.ts).
 *
 * Everything comes from node_modules (pinned in package-lock.json): no CDN, nothing downloaded at run time.
 * Run by `npm run web` and `npm run build:web`. Output is git-ignored.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const pkgDir = name => dirname(require.resolve(`${name}/package.json`));
const out = join(process.cwd(), 'public', 'ocr');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const copy = (from, to = '') => {
  if (!existsSync(from)) throw new Error(`OCR asset missing: ${from}`);
  cpSync(from, join(out, to), { recursive: true });
};

// Tesseract.js
const tesseract = pkgDir('tesseract.js');
copy(join(tesseract, 'dist', 'worker.min.js'), 'worker.min.js');
const core = pkgDir('tesseract.js-core');
for (const file of [
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js',
]) {
  copy(join(core, file), file);
}
copy(
  join(pkgDir('@tesseract.js-data/fra'), '4.0.0_best_int', 'fra.traineddata.gz'),
  'fra.traineddata.gz',
);

// pdf.js
const pdfjs = pkgDir('pdfjs-dist');
copy(join(pdfjs, 'legacy', 'build', 'pdf.min.mjs'), 'pdf.min.js');
copy(join(pdfjs, 'legacy', 'build', 'pdf.worker.min.mjs'), 'pdf.worker.min.js');
copy(join(pdfjs, 'standard_fonts'), 'standard_fonts');
mkdirSync(join(out, 'pdf-wasm'));
for (const file of readdirSync(join(pdfjs, 'wasm'))) {
  if (
    /^(jbig2|openjpeg|qcms_bg)\.wasm$|_nowasm_fallback\.js$|^LICENSE_(PDFJS_)?(JBIG2|OPENJPEG|QCMS)$/.test(
      file,
    )
  ) {
    copy(join(pdfjs, 'wasm', file), join('pdf-wasm', file));
  }
}
writeFileSync(
  join(out, 'pdf-loader.js'),
  `import * as pdfjs from './pdf.min.js';
globalThis.__moniPdfjs = pdfjs;
window.dispatchEvent(new Event('moni-pdfjs-ready'));
`,
);

writeFileSync(
  join(out, 'LICENSES.txt'),
  `Moni web OCR engine (served from this site, never from a third party).
- Tesseract.js, tesseract.js-core: Apache-2.0 (https://github.com/naptha/tesseract.js)
- Tesseract French model (tessdata best_int): Apache-2.0 (https://github.com/tesseract-ocr/tessdata_best)
- pdf.js: Apache-2.0 (https://github.com/mozilla/pdf.js), with its image decoders (see their LICENSE files)
`,
);

console.log(`OCR assets copied to ${out}`);
