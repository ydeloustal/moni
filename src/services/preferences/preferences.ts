/**
 * Simple preferences (not budget data): AsyncStorage on device, localStorage on the web.
 * Values are validated when read: a corrupted preference falls back to its default.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemePreference = 'system' | 'light' | 'dark';
export type HistoryRange = 6 | 12;
/** Accent colour of the menus and primary buttons. */
export const ACCENT_NAMES = ['indigo', 'teal', 'coral', 'lime', 'green', 'orange', 'ink'] as const;
/** Accents removed in 1.4.0, mapped to their closest replacement so saved choices survive. */
const LEGACY_ACCENTS: Record<string, AccentPreference> = {
  blue: 'indigo',
  violet: 'indigo',
  pink: 'coral',
};
export type AccentPreference = (typeof ACCENT_NAMES)[number];

export interface Preferences {
  theme: ThemePreference;
  accent: AccentPreference;
  historyRange: HistoryRange;
}

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  accent: 'indigo',
  historyRange: 6,
};

const KEY = 'moni.preferences.v1';

export function parsePreferences(raw: string | null): Preferences {
  if (!raw) return { ...DEFAULT_PREFERENCES };
  try {
    const p = JSON.parse(raw) as Partial<Record<keyof Preferences, unknown>>;
    return {
      theme:
        p.theme === 'light' || p.theme === 'dark' || p.theme === 'system'
          ? p.theme
          : DEFAULT_PREFERENCES.theme,
      accent: ACCENT_NAMES.includes(p.accent as AccentPreference)
        ? (p.accent as AccentPreference)
        : (LEGACY_ACCENTS[String(p.accent)] ?? DEFAULT_PREFERENCES.accent),
      historyRange: p.historyRange === 12 ? 12 : 6,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export async function loadPreferences(): Promise<Preferences> {
  try {
    return parsePreferences(await AsyncStorage.getItem(KEY));
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export async function savePreferences(preferences: Preferences): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(preferences));
}

export async function clearPreferences(): Promise<void> {
  await AsyncStorage.removeItem(KEY);
}
