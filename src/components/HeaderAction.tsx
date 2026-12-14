import { Pressable, StyleSheet } from 'react-native';
import { useLayout } from '@/hooks/useLayout';
import { radius, space, TOUCH_TARGET, useColors } from '@/theme';
import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';
import { goHome } from './ModalScreen';
import type { InteractionState } from './pressable';

/** Button of a page header (Stack `headerLeft` / `headerRight`): icon, plus its label on large screens. */
export function HeaderAction({
  icon,
  label,
  onPress,
  showLabel,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** Always show the label (default: only on tablets and computers). */
  showLabel?: boolean;
  testID?: string;
}) {
  const c = useColors();
  const { size } = useLayout();
  const withLabel = showLabel ?? size !== 'compact';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      hitSlop={4}
      style={(s: InteractionState) => [
        styles.button,
        {
          backgroundColor: s.hovered || s.pressed ? c.sunken : 'transparent',
          borderColor: s.focused ? c.focus : 'transparent',
        },
      ]}
    >
      <Icon name={icon} size={22} color={c.ink} strokeWidth={2} />
      {withLabel ? (
        <AppText variant="label" numberOfLines={1}>
          {label}
        </AppText>
      ) : null}
    </Pressable>
  );
}

/**
 * Header back button for a page opened directly (web link, reload): there is no previous page, so it leads to
 * the dashboard instead of leaving the user stuck.
 */
export function HeaderHomeBack() {
  return (
    <HeaderAction
      icon="chevronLeft"
      label="Accueil"
      onPress={goHome}
      showLabel
      testID="header-home-back"
    />
  );
}

const styles = StyleSheet.create({
  button: {
    minWidth: TOUCH_TARGET,
    height: TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 2,
  },
});
