import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { useColors } from '@/theme';

const INDIGO = '#5b3ff0';
const LIME = '#c4f03c';
const WAVE_IN = 'M222 417c95-90 195-90 290 0s195 90 290 0';
const WAVE_OUT = 'M222 607c95-90 195-90 290 0s195 90 290 0';

/**
 * Moni logo "Flux": two waves, money coming in (indigo) and going out (lime), on a dark tile.
 * Same drawing as assets/brand/moni-icon.svg (1024 × 1024 viewBox).
 */
export function Logo({ size = 40 }: { size?: number }) {
  const c = useColors();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox="0 0 1024 1024">
        <Rect width={1024} height={1024} rx={256} fill={c.hero} />
        <Path d={WAVE_IN} stroke={INDIGO} strokeWidth={96} strokeLinecap="round" fill="none" />
        <Path d={WAVE_OUT} stroke={LIME} strokeWidth={96} strokeLinecap="round" fill="none" />
      </Svg>
    </View>
  );
}
