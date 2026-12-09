import type { AccentPreference } from '@/services/preferences/preferences';

/**
 * Colour tokens. Text/background pairs meet WCAG AA (4.5:1) in both modes;
 * `inc`/`exp`/`save` are chart colours used with a text label, never alone.
 */
export interface Palette {
  bg: string;
  surface: string;
  sunken: string;
  chip: string;
  line: string;
  lineStrong: string;
  ink: string;
  ink2: string;
  muted: string;
  link: string;
  primary: string;
  onPrimary: string;
  inc: string;
  exp: string;
  save: string;
  good: string;
  goodBg: string;
  goodLine: string;
  warn: string;
  warnBg: string;
  warnLine: string;
  bad: string;
  badBg: string;
  badLine: string;
  info: string;
  infoBg: string;
  infoLine: string;
  focus: string;
  scrim: string;
  /** Active navigation item: text/icon colour and its background (from the accent preference). */
  accent: string;
  accentBg: string;
  /** Solid accent fill (active indicator, swatches). */
  accentSolid: string;
  /** Large summary card ("Solde actuel"): dark in both modes. */
  hero: string;
  heroLine: string;
  onHero: string;
  heroMuted: string;
  heroTile: string;
  heroGood: string;
  heroBad: string;
}

/**
 * Accent colours. `fg` (text/icons) meets 4.5:1 on its `bg` and on `surface`, in both modes,
 * so the 12 px tab labels stay readable. `solid` is the filled version used by primary buttons;
 * `onSolid` is the text drawn on it (4.5:1 or more).
 */
interface AccentShade {
  fg: string;
  bg: string;
  solid: string;
  onSolid: string;
}

export const ACCENTS: Record<
  AccentPreference,
  { label: string; light: AccentShade; dark: AccentShade }
> = {
  indigo: {
    label: 'Indigo',
    light: { fg: '#4a2fd6', bg: '#ebe7fd', solid: '#5b3ff0', onSolid: '#ffffff' },
    dark: { fg: '#b8a8ff', bg: '#2a2350', solid: '#9a85ff', onSolid: '#141416' },
  },
  teal: {
    label: 'Pétrole',
    light: { fg: '#0b6266', bg: '#dcf1f1', solid: '#0f7c80', onSolid: '#ffffff' },
    dark: { fg: '#6ed8d8', bg: '#133436', solid: '#3cc4c4', onSolid: '#141416' },
  },
  coral: {
    label: 'Corail',
    light: { fg: '#b81b44', bg: '#fde4ea', solid: '#d42a55', onSolid: '#ffffff' },
    dark: { fg: '#ff9bb0', bg: '#3a1a24', solid: '#ff6f8f', onSolid: '#141416' },
  },
  lime: {
    label: 'Lime',
    light: { fg: '#4d6b00', bg: '#eef8cf', solid: '#c4f03c', onSolid: '#141416' },
    dark: { fg: '#d4ff4f', bg: '#2a3310', solid: '#d4ff4f', onSolid: '#141416' },
  },
  green: {
    label: 'Menthe',
    light: { fg: '#11683a', bg: '#dcf3e9', solid: '#15805a', onSolid: '#ffffff' },
    dark: { fg: '#7ee8bd', bg: '#133026', solid: '#4fdca4', onSolid: '#141416' },
  },
  orange: {
    label: 'Orange',
    light: { fg: '#9c4510', bg: '#fde9dc', solid: '#c2410c', onSolid: '#ffffff' },
    dark: { fg: '#ffa266', bg: '#3a2416', solid: '#ff8a3d', onSolid: '#141416' },
  },
  ink: {
    label: 'Neutre',
    light: { fg: '#141416', bg: '#e9e9ed', solid: '#141416', onSolid: '#ffffff' },
    dark: { fg: '#f3f3f5', bg: '#2d2e34', solid: '#f3f3f5', onSolid: '#141416' },
  },
};

/** Base palette for a colour scheme, with the chosen accent applied (menus and primary buttons). */
export function paletteFor(scheme: 'light' | 'dark', accent: AccentPreference): Palette {
  const base = scheme === 'dark' ? darkPalette : lightPalette;
  const a = ACCENTS[accent][scheme];
  return {
    ...base,
    accent: a.fg,
    accentBg: a.bg,
    accentSolid: a.solid,
    primary: a.solid,
    onPrimary: a.onSolid,
  };
}

export const lightPalette: Palette = {
  bg: '#f1f1f3',
  surface: '#ffffff',
  sunken: '#f5f5f7',
  chip: '#e9e9ed',
  line: '#e6e6ea',
  lineStrong: '#d0d0d7',
  ink: '#141416',
  ink2: '#3d3d45',
  muted: '#62626b',
  link: '#4a2fd6',
  primary: '#5b3ff0',
  onPrimary: '#ffffff',
  inc: '#5b3ff0',
  exp: '#ea580c',
  save: '#10b981',
  good: '#15803d',
  goodBg: '#ecfdf5',
  goodLine: '#a7f3d0',
  warn: '#92400e',
  warnBg: '#fffbeb',
  warnLine: '#fde68a',
  bad: '#b91c1c',
  badBg: '#fef2f2',
  badLine: '#fecaca',
  info: '#4a2fd6',
  infoBg: '#f2f0fe',
  infoLine: '#d9d2fc',
  focus: '#5b3ff0',
  scrim: 'rgba(20, 20, 22, 0.5)',
  accent: '#4a2fd6',
  accentBg: '#ebe7fd',
  accentSolid: '#5b3ff0',
  hero: '#151517',
  heroLine: '#151517',
  onHero: '#ffffff',
  heroMuted: '#b4b5bd',
  heroTile: 'rgba(255, 255, 255, 0.075)',
  heroGood: '#6fd49a',
  heroBad: '#ff8f84',
};

export const darkPalette: Palette = {
  bg: '#18191c',
  surface: '#222327',
  sunken: '#2a2b30',
  chip: '#2d2e34',
  line: '#34353b',
  lineStrong: '#4a4b52',
  ink: '#f3f3f5',
  ink2: '#c4c4cb',
  muted: '#a3a4ad',
  link: '#b8a8ff',
  primary: '#9a85ff',
  onPrimary: '#141416',
  inc: '#9a85ff',
  exp: '#fb923c',
  save: '#34d399',
  good: '#6fd49a',
  goodBg: '#14291d',
  goodLine: '#1f4a31',
  warn: '#fbbf24',
  warnBg: '#2a2210',
  warnLine: '#5c4415',
  bad: '#ff8f84',
  badBg: '#2e1513',
  badLine: '#5b2420',
  info: '#b8a8ff',
  infoBg: '#231f3d',
  infoLine: '#3a3266',
  focus: '#b8a8ff',
  scrim: 'rgba(0, 0, 0, 0.6)',
  accent: '#b8a8ff',
  accentBg: '#2a2350',
  accentSolid: '#9a85ff',
  hero: '#2d2e34',
  heroLine: '#3a3b42',
  onHero: '#ffffff',
  heroMuted: '#c4c4cb',
  heroTile: 'rgba(255, 255, 255, 0.065)',
  heroGood: '#6fd49a',
  heroBad: '#ff8f84',
};
