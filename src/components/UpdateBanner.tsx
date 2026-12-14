import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePwaUpdate } from '@/services/pwa/usePwaUpdate';
import { radius, space, useColors } from '@/theme';
import { AppText } from './AppText';
import { Button } from './Button';

/** Web: discreet « Nouvelle version disponible — Recharger » bar at the top of the window. */
export function UpdateBanner() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { available, reload } = usePwaUpdate();
  const [later, setLater] = useState(false);

  if (!available || later) return null;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + space.sm }]}>
      <View
        accessibilityLiveRegion="polite"
        style={[styles.bar, { backgroundColor: c.surface, borderColor: c.line }]}
        testID="update-banner"
      >
        <AppText variant="label" style={{ flex: 1 }}>
          Nouvelle version disponible
        </AppText>
        <Button small kind="ghost" label="Plus tard" onPress={() => setLater(true)} />
        <Button small kind="primary" label="Recharger" onPress={reload} testID="update-reload" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: space.lg,
  },
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
    width: '100%',
    maxWidth: 560,
    paddingVertical: space.xs,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    boxShadow: '0 6px 20px rgba(15, 18, 23, 0.14)',
  },
});
