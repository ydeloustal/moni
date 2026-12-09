import { ACCENT_NAMES } from '@/services/preferences/preferences';
import { ACCENTS, darkPalette, lightPalette, paletteFor } from '../colors';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('accents', () => {
  it.each(ACCENT_NAMES)('%s stays readable (4.5:1) in both modes', name => {
    for (const [scheme, base] of [
      ['light', lightPalette],
      ['dark', darkPalette],
    ] as const) {
      const { fg, bg, solid, onSolid } = ACCENTS[name][scheme];
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(onSolid, solid)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(fg, base.surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('applies the accent without touching the other tokens', () => {
    const p = paletteFor('dark', 'teal');
    expect(p.accent).toBe(ACCENTS.teal.dark.fg);
    expect(p.accentBg).toBe(ACCENTS.teal.dark.bg);
    expect(p.primary).toBe(ACCENTS.teal.dark.solid);
    expect(p.onPrimary).toBe(ACCENTS.teal.dark.onSolid);
    expect(p.bg).toBe(darkPalette.bg);
    // Indigo is the default: the base palettes already carry it.
    expect(paletteFor('light', 'indigo')).toEqual(lightPalette);
    expect(paletteFor('dark', 'indigo')).toEqual(darkPalette);
  });
});

describe('palettes', () => {
  const textPairs = [
    ['ink', 'bg'],
    ['ink', 'surface'],
    ['ink2', 'surface'],
    ['muted', 'bg'],
    ['muted', 'surface'],
    ['muted', 'sunken'],
    ['link', 'surface'],
    ['good', 'goodBg'],
    ['warn', 'warnBg'],
    ['bad', 'badBg'],
    ['info', 'infoBg'],
    ['onPrimary', 'primary'],
    ['onHero', 'hero'],
    ['heroMuted', 'hero'],
    ['heroGood', 'hero'],
    ['heroBad', 'hero'],
  ] as const;

  it.each([
    ['light', lightPalette],
    ['dark', darkPalette],
  ] as const)('%s text pairs meet 4.5:1', (_, p) => {
    for (const [fg, bg] of textPairs) {
      expect(contrast(p[fg], p[bg])).toBeGreaterThanOrEqual(4.5);
    }
  });
});
