import type { OcrLine } from './MoniOcr.types';

/**
 * How well a page was read, 0–1: confidence weighted by the number of letters and digits.
 * Text read sideways or upside down comes out as a few low-confidence fragments.
 */
export function readingQuality(lines: readonly OcrLine[]): number {
  let chars = 0;
  let weighted = 0;
  for (const line of lines) {
    const c = line.text.replace(/[^\p{L}\p{N}]/gu, '').length;
    chars += c;
    weighted += c * line.confidence;
  }
  if (chars < 20) return (chars / 20) * (chars ? weighted / chars : 0);
  return weighted / chars;
}
