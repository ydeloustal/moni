import { Platform, type TextStyle } from 'react-native';

/** 4-point spacing scale. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 14, lg: 22, xl: 26, pill: 999 } as const;

/** Minimum touch target (Apple HIG 44 pt, Material 48 dp): 44 everywhere, 48 on Android. */
export const TOUCH_TARGET = Platform.OS === 'android' ? 48 : 44;

/** Responsive breakpoints (logical pixels). */
export const breakpoints = { medium: 600, expanded: 1024, sideNavigation: 1200 } as const;
export const SIDE_NAVIGATION_WIDTH = 220;
export const MAX_CONTENT_WIDTH = 1120;

/**
 * Schibsted Grotesk, bundled with the app (loaded in app/_layout.tsx, nothing is downloaded at
 * runtime). One family per weight: Android cannot pick a weight inside a custom family.
 */
export const FONT_FAMILIES = {
  '400': 'SchibstedGrotesk_400Regular',
  '500': 'SchibstedGrotesk_500Medium',
  '600': 'SchibstedGrotesk_600SemiBold',
  '700': 'SchibstedGrotesk_700Bold',
  '800': 'SchibstedGrotesk_800ExtraBold',
} as const;

const FALLBACK = Platform.select({
  web: ', system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  default: '',
});

/** Font family for a weight ('bold' → 700, 900 → 800, anything unknown → 400). */
export function fontFor(weight?: TextStyle['fontWeight']): string {
  const w = weight === 'bold' ? '700' : String(weight ?? '400');
  const key = (w === '900' ? '800' : w in FONT_FAMILIES ? w : '400') as keyof typeof FONT_FAMILIES;
  return FONT_FAMILIES[key] + FALLBACK;
}

/** Regular text family, for inputs. */
export const fontFamily = fontFor('400');

export type TextVariant =
  'hero' | 'display' | 'h1' | 'title' | 'heading' | 'body' | 'label' | 'caption';

export const typography: Record<TextVariant, TextStyle> = {
  /** Big amounts (current balance). */
  hero: { fontSize: 44, lineHeight: 50, fontWeight: '800', letterSpacing: -1.5 },
  display: { fontSize: 34, lineHeight: 40, fontWeight: '800', letterSpacing: -1.1 },
  /** Screen title, in the page body. */
  h1: { fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.8 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '800', letterSpacing: -0.6 },
  heading: { fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.3 },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  label: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
};
