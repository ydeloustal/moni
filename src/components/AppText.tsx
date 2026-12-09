import { StyleSheet, Text, type TextProps, type TextStyle } from 'react-native';
import { fontFor, typography, useColors, type Palette, type TextVariant } from '@/theme';

export type TextTone =
  | 'ink'
  | 'ink2'
  | 'muted'
  | 'good'
  | 'warn'
  | 'bad'
  | 'info'
  | 'link'
  | 'onPrimary'
  | 'onHero'
  | 'heroMuted'
  | 'heroGood'
  | 'heroBad';

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  tone?: TextTone;
  weight?: TextStyle['fontWeight'];
  /** Tabular digits, so that amounts line up (not on the big hero/display sizes). */
  numeric?: boolean;
  align?: TextStyle['textAlign'];
}

const toneColor = (c: Palette, tone: TextTone): string => c[tone];

export function AppText({
  variant = 'body',
  tone = 'ink',
  weight,
  numeric,
  align,
  style,
  ...props
}: AppTextProps) {
  const c = useColors();
  const flat = StyleSheet.flatten([
    typography[variant],
    { color: toneColor(c, tone) },
    weight ? { fontWeight: weight } : null,
    // Tabular digits line amounts up in lists, but Schibsted Grotesk also widens the comma: a
    // single big amount (hero, display) keeps proportional digits.
    numeric && variant !== 'hero' && variant !== 'display'
      ? { fontVariant: ['tabular-nums'] }
      : null,
    align ? { textAlign: align } : null,
    style,
  ]) as TextStyle;
  // The weight is carried by the family (one file per weight), so the style weight goes back to
  // normal: otherwise Android falls back to the system font and the web fakes a bold.
  return (
    <Text
      maxFontSizeMultiplier={2}
      {...props}
      style={[flat, { fontFamily: fontFor(flat.fontWeight), fontWeight: 'normal' }]}
    />
  );
}
