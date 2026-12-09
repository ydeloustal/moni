/**
 * Web OCR: Tesseract.js (French LSTM model) for images, pdf.js to turn PDF pages into images.
 *
 * Everything runs in the browser. The engine files are copied into /ocr/ by
 * scripts/copy-ocr-assets.mjs and served by the site itself (never by a CDN); the service worker
 * caches them on first use, so scanning then works offline. The page itself still fetches nothing:
 * the files are loaded by the OCR and PDF workers (their own scripts, same origin).
 */
import { createWorker, PSM, type Worker } from 'tesseract.js';
import {
  MAX_PDF_PAGES,
  type OcrLine,
  type OcrOptions,
  type OcrProgress,
  type OcrResult,
  type OcrSource,
} from './MoniOcr.types';
import { readingQuality } from './quality';

const BASE = '/ocr/';
/**
 * Longest side given to Tesseract. Tried on real crumpled receipts: 2000 reads as well as 2400 or
 * 3000 (more pixels mostly mean more paper texture read as text) and is faster.
 */
const MAX_SIDE = 2000;
/** Small images (screenshots, thumbnails) are enlarged up to this: Tesseract needs tall glyphs. */
const MIN_SIDE = 1600;
/**
 * Below this reading quality, the photo is probably sideways: other orientations are tried. Measured
 * on a real crumpled receipt: 0.48 upright, 0.26 upside down, 0.04 sideways.
 */
const POOR_QUALITY = 0.3;
const GOOD_QUALITY = 0.4;

/** A second reading with another layout can recover what the first one missed. */
export const hasSecondLayout = true;

export const isOcrAvailable =
  typeof window !== 'undefined' &&
  typeof Worker !== 'undefined' &&
  typeof WebAssembly !== 'undefined';

let progressListener: OcrProgress | undefined;
let workerPromise: Promise<Worker> | null = null;

function getWorker(): Promise<Worker> {
  workerPromise ??= createWorker('fra', 1 /* OEM.LSTM_ONLY */, {
    workerPath: `${BASE}worker.min.js`,
    corePath: BASE,
    langPath: BASE,
    // Load the worker from its URL (same origin) instead of a blob: copy, and keep no IndexedDB copy
    // of the model: the service worker cache already keeps it for offline use.
    workerBlobURL: false,
    cacheMethod: 'none',
    gzip: true,
    logger: m => {
      if (m.status === 'recognizing text') progressListener?.('reading', m.progress);
      else progressListener?.('loading', m.progress);
    },
  }).catch(error => {
    workerPromise = null;
    throw error;
  });
  return workerPromise;
}

async function sourceBlob(source: OcrSource): Promise<Blob> {
  if (source.file) return source.file;
  throw new Error('Fichier illisible');
}

/**
 * Draws the image on a canvas turned by `quarterTurns` × 90° clockwise, scaled so that its longest
 * side is between MIN_SIDE (at most ×2) and MAX_SIDE. No other clean-up: Tesseract's own
 * binarisation did better on real photos than lighting correction or contrast stretching.
 */
function toCanvas(bitmap: ImageBitmap, quarterTurns: number): HTMLCanvasElement {
  const longest = Math.max(bitmap.width, bitmap.height);
  const scale = Math.min(MAX_SIDE / longest, Math.max(1, Math.min(2, MIN_SIDE / longest)));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const sideways = quarterTurns % 2 === 1;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? h : w;
  canvas.height = sideways ? w : h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas indisponible');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((quarterTurns * Math.PI) / 2);
  ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
  return canvas;
}

interface TesseractLine {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * `columns`: one column of text (receipts), so that a label and its amount stay on one line;
 * otherwise automatic layout (invoices, multi-column PDF pages).
 */
async function readCanvas(
  canvas: HTMLCanvasElement,
  offsetY: number,
  columns: 'single' | 'auto',
): Promise<OcrLine[]> {
  const worker = await getWorker();
  await worker.setParameters({
    tessedit_pageseg_mode: columns === 'single' ? PSM.SINGLE_COLUMN : PSM.AUTO,
    preserve_interword_spaces: '1',
  });
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
  const lines: TesseractLine[] = (data.blocks ?? []).flatMap(block =>
    block.paragraphs.flatMap(paragraph => paragraph.lines),
  );
  return lines
    .map(line => ({
      text: line.text.trim(),
      box: [
        line.bbox.x0,
        line.bbox.y0 + offsetY,
        line.bbox.x1 - line.bbox.x0,
        line.bbox.y1 - line.bbox.y0,
      ] as OcrLine['box'],
      confidence: line.confidence / 100,
    }))
    .filter(line => line.text !== '');
}

export async function recognizeImage(
  source: OcrSource,
  onProgress?: OcrProgress,
  options: OcrOptions = {},
): Promise<OcrResult> {
  progressListener = onProgress;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(await sourceBlob(source), { imageOrientation: 'from-image' });
    const started = performance.now();
    const layout = options.layout ?? 'single';
    let best:
      | { lines: OcrLine[]; width: number; height: number; quality: number; turns: number }
      | undefined;
    // Upright first; a photo taken sideways (no EXIF rotation) reads poorly: try the other turns.
    const turnsToTry = options.quarterTurns !== undefined ? [options.quarterTurns] : [0, 1, 3, 2];
    for (const turns of turnsToTry) {
      const canvas = toCanvas(bitmap, turns);
      const lines = await readCanvas(canvas, 0, layout);
      const quality = readingQuality(lines);
      if (!best || quality > best.quality) {
        best = { lines, width: canvas.width, height: canvas.height, quality, turns };
      }
      if (best.quality >= (turns === 0 ? POOR_QUALITY : GOOD_QUALITY)) break;
    }
    return {
      lines: best!.lines,
      width: best!.width,
      height: best!.height,
      engineMs: performance.now() - started,
      quarterTurns: best!.turns,
    };
  } finally {
    bitmap?.close();
    progressListener = undefined;
  }
}

// --- PDF -------------------------------------------------------------------------------------------

/** The subset of pdf.js used here (loaded at run time, see loadPdfjs). */
interface PdfjsLib {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(params: Record<string, unknown>): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{
        getViewport(p: { scale: number }): { width: number; height: number };
        render(p: Record<string, unknown>): { promise: Promise<void> };
        cleanup(): void;
      }>;
    }>;
    destroy(): Promise<void>;
  };
}

declare global {
  // Set by /ocr/pdf-loader.js.
  var __moniPdfjs: PdfjsLib | undefined;
}

let pdfjsPromise: Promise<PdfjsLib> | null = null;

/**
 * pdf.js is an ES module that the app bundler cannot package: a same-origin module script
 * (/ocr/pdf-loader.js) imports it and exposes it on globalThis.
 */
function loadPdfjs(): Promise<PdfjsLib> {
  pdfjsPromise ??= new Promise<PdfjsLib>((resolve, reject) => {
    if (globalThis.__moniPdfjs) return resolve(globalThis.__moniPdfjs);
    const script = document.createElement('script');
    script.type = 'module';
    script.src = `${BASE}pdf-loader.js`;
    script.onerror = () => reject(new Error('Lecteur PDF indisponible'));
    window.addEventListener(
      'moni-pdfjs-ready',
      () =>
        globalThis.__moniPdfjs ? resolve(globalThis.__moniPdfjs) : reject(new Error('pdf.js')),
      { once: true },
    );
    document.head.appendChild(script);
  }).then(lib => {
    lib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.min.js`;
    return lib;
  });
  pdfjsPromise.catch(() => (pdfjsPromise = null));
  return pdfjsPromise;
}

export async function recognizePdf(
  source: OcrSource,
  onProgress?: OcrProgress,
): Promise<OcrResult> {
  progressListener = onProgress;
  try {
    const pdfjs = await loadPdfjs();
    const data = new Uint8Array(await (await sourceBlob(source)).arrayBuffer());
    const task = pdfjs.getDocument({
      data,
      isEvalSupported: false,
      useSystemFonts: true,
      standardFontDataUrl: `${BASE}standard_fonts/`,
      wasmUrl: `${BASE}pdf-wasm/`,
    });
    const doc = await task.promise;
    const started = performance.now();
    const lines: OcrLine[] = [];
    let width = 0;
    let height = 0;
    try {
      for (let n = 1; n <= Math.min(doc.numPages, MAX_PDF_PAGES); n++) {
        const page = await doc.getPage(n);
        const natural = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(2, MAX_SIDE / Math.max(natural.width, natural.height)),
        });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport, background: '#ffffff' }).promise;
        page.cleanup();
        lines.push(...(await readCanvas(canvas, height, 'auto')));
        width = Math.max(width, canvas.width);
        height += canvas.height;
      }
    } finally {
      await task.destroy();
    }
    return { lines, width, height, engineMs: performance.now() - started };
  } finally {
    progressListener = undefined;
  }
}
