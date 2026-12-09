import { cleanForOcr, readingQuality } from '../preprocess';

/** A 240×240 RGBA image: paper whose brightness falls from 230 (left) to 90 (right, in shadow), with ink strokes 60 below the paper. */
function shadowedPage(dark = false) {
  const size = 240;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const ink = (x: number, y: number) => y % 24 < 4 && x % 12 < 8;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const paper = 230 - (140 * x) / size;
      let v = ink(x, y) ? paper - 60 : paper;
      if (dark) v = 255 - v;
      const p = (y * size + x) * 4;
      rgba.set([v, v, v, 255], p);
    }
  }
  return { rgba, size, ink };
}

describe('cleanForOcr', () => {
  it('evens out a shadow: all ink ends up darker than all paper', () => {
    const { rgba, size, ink } = shadowedPage();
    // Before: ink on the bright side (170) is lighter than paper in the shadow (≈ 92), so no
    // single threshold can separate them.
    const inkValues: number[] = [];
    const paperValues: number[] = [];
    cleanForOcr(rgba, size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        (ink(x, y) ? inkValues : paperValues).push(rgba[(y * size + x) * 4]!);
      }
    }
    const darkestPaper = paperValues.sort((a, b) => a - b)[Math.floor(paperValues.length * 0.01)]!;
    const lightestInk = inkValues.sort((a, b) => b - a)[Math.floor(inkValues.length * 0.01)]!;
    expect(darkestPaper).toBeGreaterThan(200);
    expect(lightestInk).toBeLessThan(darkestPaper - 40);
  });

  it('inverts light text on a dark background', () => {
    const { rgba, size } = shadowedPage(true);
    cleanForOcr(rgba, size, size);
    const at = (x: number, y: number) => rgba[(y * size + x) * 4]!;
    expect(at(10, 12)).toBeGreaterThan(200);
    expect(at(2, 1)).toBeLessThan(at(10, 12) - 60);
  });
});

describe('readingQuality', () => {
  const line = (text: string, confidence: number) => ({
    text,
    confidence,
    box: [0, 0, 1, 1] as [number, number, number, number],
  });

  it('weights confidence by the amount of text', () => {
    expect(readingQuality([line('CARREFOUR MARKET TOTAL 23,40', 0.9)])).toBeCloseTo(0.9);
    expect(readingQuality([line('~ ;', 0.9), line('a', 0.2)])).toBeLessThan(0.1);
    expect(readingQuality([])).toBe(0);
  });
});
