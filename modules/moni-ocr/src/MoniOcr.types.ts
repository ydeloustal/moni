/** One recognized line. `box` is [x, y, width, height] in pixels, top-left origin. */
export interface OcrLine {
  text: string;
  box: [number, number, number, number];
  /** 0–1. ML Kit may report 0 when it has no estimate. */
  confidence: number;
}

export interface OcrResult {
  lines: OcrLine[];
  width: number;
  height: number;
  /** Time spent in the OCR engine only. */
  engineMs: number;
  /** Web: quarter turns (clockwise) applied to read the image upright. */
  quarterTurns?: number;
}

/** Web only (the native engines have a single mode). */
export interface OcrOptions {
  /**
   * 'single': one column of text, labels and amounts on one line (receipts, default).
   * 'auto': automatic layout; reads other parts of a hard photo, used as a second look.
   */
  layout?: 'single' | 'auto';
  /** Reuse the orientation found by a previous reading instead of searching it again. */
  quarterTurns?: number;
}

/**
 * A file chosen by the user: a local URI on iOS/Android; on the web, the File object
 * (no fetch needed: the page is not allowed to fetch anything).
 */
export interface OcrSource {
  uri: string;
  file?: Blob;
}

/** Progress of a long job (web only: model loading, then recognition). 0–1. */
export type OcrProgress = (step: 'loading' | 'reading', progress: number) => void;

/** At most this many PDF pages are read (a receipt or an invoice rarely has more). */
export const MAX_PDF_PAGES = 3;
