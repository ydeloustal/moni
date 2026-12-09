import { View } from 'react-native';
import { Icon, type IconName } from './Icon';

/**
 * Rounded square with a tinted background and an icon in the same colour (categories, menu
 * rows). Decorative: the row next to it carries the text.
 */
export function Pastille({
  icon,
  color,
  size = 36,
}: {
  icon: IconName;
  /** "#rrggbb". */
  color: string;
  size?: number;
}) {
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size / 3),
        backgroundColor: `${color}26`,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icon} size={Math.round(size * 0.48)} color={color} strokeWidth={2.2} />
    </View>
  );
}
