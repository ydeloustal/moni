/**
 * Discreet sync status: a small dot and a short label (« À jour », « Synchronisation… », « Hors ligne : en
 * attente », « Problème de synchronisation »). For a header or the Settings; shows nothing without an
 * account (builds without accounts, signed out, device not linked). The meaning is in the words, never in
 * the colour alone.
 */
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { AppText } from '@/components/AppText';
import { accountsEnabled } from '@/services/backend/config';
import { space, useColors } from '@/theme';
import { useAccountSyncState } from '../sync/accountSync';
import { describeSyncState, type SyncState } from '../sync/syncState';

export function SyncIndicator({
  detailed = false,
  style,
}: {
  /** Also shows the explanation sentence under the label (Settings). */
  detailed?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const state = useAccountSyncState();
  if (!accountsEnabled) return null;
  return <SyncIndicatorView state={state} detailed={detailed} style={style} />;
}

/** Same, for a given state (tests, previews). */
export function SyncIndicatorView({
  state,
  detailed = false,
  style,
}: {
  state: SyncState;
  detailed?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const view = describeSyncState(state);
  if (!view) return null;
  const dot = { good: c.good, info: c.info, warn: c.warn, bad: c.bad }[view.tone];
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`Synchronisation : ${view.label}. ${view.detail}`}
      accessibilityLiveRegion="polite"
      style={[styles.row, detailed && styles.top, style]}
    >
      <View style={[styles.dot, detailed && styles.dotTop, { backgroundColor: dot }]} />
      <View style={styles.text}>
        <AppText variant="caption" tone={view.tone === 'bad' ? 'bad' : 'muted'} numberOfLines={1}>
          {view.label}
        </AppText>
        {detailed ? (
          <AppText variant="caption" tone="muted">
            {view.detail}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  top: { alignItems: 'flex-start' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotTop: { marginTop: 5 },
  text: { flexShrink: 1, gap: 2 },
});
