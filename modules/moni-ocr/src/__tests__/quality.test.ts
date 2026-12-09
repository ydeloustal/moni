import { readingQuality } from '../quality';

const line = (text: string, confidence: number) => ({
  text,
  confidence,
  box: [0, 0, 1, 1] as [number, number, number, number],
});

describe('readingQuality', () => {
  it('weights confidence by the amount of text', () => {
    expect(readingQuality([line('CARREFOUR MARKET TOTAL 23,40', 0.9)])).toBeCloseTo(0.9);
    expect(readingQuality([line('~ ;', 0.9), line('a', 0.2)])).toBeLessThan(0.1);
    expect(readingQuality([])).toBe(0);
  });
});
