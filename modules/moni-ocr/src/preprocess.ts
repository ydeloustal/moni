/**
 * Image clean-up before OCR on the web (Tesseract binarises with one global threshold, which fails
 * on receipt photos: shadows, uneven light, greyish thermal paper). Pure pixel maths, no DOM.
 *
 * 1. Grey levels.
 * 2. Light-on-dark pictures (dark-mode screenshots) are inverted.
 * 3. Lighting is flattened: each pixel is divided by the local paper brightness, estimated per
 *    block as a bright percentile, smoothed over the neighbouring blocks and interpolated.
 * 4. Contrast is stretched so that ink is close to black and paper is white.
 */
import type { OcrLine } from './MoniOcr.types';

const BLOCK = 24;

/** Cleans an RGBA buffer in place (the result is grey, stored in R, G and B). */
export function cleanForOcr(rgba: Uint8ClampedArray, width: number, height: number): void {
  const n = width * height;
  const gray = new Uint8Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const g = (rgba[p]! * 299 + rgba[p + 1]! * 587 + rgba[p + 2]! * 114) / 1000;
    gray[i] = g;
    sum += g;
  }
  if (sum / n < 110) for (let i = 0; i < n; i++) gray[i] = 255 - gray[i]!;

  // Paper brightness per block: 80th percentile of the block (ink rarely covers 20% of it).
  const bw = Math.ceil(width / BLOCK);
  const bh = Math.ceil(height / BLOCK);
  const level = new Float32Array(bw * bh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      hist.fill(0);
      const x1 = Math.min(width, (bx + 1) * BLOCK);
      const y1 = Math.min(height, (by + 1) * BLOCK);
      let count = 0;
      for (let y = by * BLOCK; y < y1; y++) {
        for (let x = bx * BLOCK; x < x1; x++) {
          hist[gray[y * width + x]!]!++;
          count++;
        }
      }
      let seen = 0;
      let v = 255;
      for (; v > 0; v--) {
        seen += hist[v]!;
        if (seen >= count * 0.2) break;
      }
      level[by * bw + bx] = v;
    }
  }
  // Smooth: each block takes the median of its 3×3 neighbourhood (a block mostly covered by a big
  // digit is outvoted by the paper around it; a lighting gradient is kept).
  const paper = new Float32Array(bw * bh);
  const around: number[] = [];
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      around.length = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = bx + dx;
          const y = by + dy;
          if (x >= 0 && y >= 0 && x < bw && y < bh) around.push(level[y * bw + x]!);
        }
      }
      around.sort((a, b) => a - b);
      // Lower median: erring dark only whitens the paper a little more.
      paper[by * bw + bx] = Math.max(around[(around.length - 1) >> 1]!, 32);
    }
  }

  // Divide by the interpolated paper level, then stretch the contrast.
  const out = new Float32Array(n);
  const hist2 = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(Math.max((y + 0.5) / BLOCK - 0.5, 0), bh - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(y0 + 1, bh - 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(Math.max((x + 0.5) / BLOCK - 0.5, 0), bw - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(x0 + 1, bw - 1);
      const tx = fx - x0;
      const top = paper[y0 * bw + x0]! * (1 - tx) + paper[y0 * bw + x1]! * tx;
      const bottom = paper[y1 * bw + x0]! * (1 - tx) + paper[y1 * bw + x1]! * tx;
      const bg = top * (1 - ty) + bottom * ty;
      const v = Math.min(255, (gray[y * width + x]! * 255) / bg);
      out[y * width + x] = v;
      hist2[v | 0]!++;
    }
  }
  // Ink level: 2nd percentile (black stays black even if there is little text).
  let seen = 0;
  let low = 0;
  for (; low < 255; low++) {
    seen += hist2[low]!;
    if (seen >= n * 0.02) break;
  }
  low = Math.min(low, 160);
  const span = Math.max(255 - low, 1);
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Math.min(255, ((out[i]! - low) * 255) / span));
    const p = i * 4;
    rgba[p] = v;
    rgba[p + 1] = v;
    rgba[p + 2] = v;
    rgba[p + 3] = 255;
  }
}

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
