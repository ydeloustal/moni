/**
 * Values found on a scanned receipt, under the field they fill: one tap puts a value in the field.
 * Shows the receipt line the chosen value comes from, so the user can check it at a glance.
 */
import { View } from 'react-native';
import { AppText, Button } from '@/components';
import { space } from '@/theme';
import type { Found } from '../domain/draft';

export function FoundChoices<T>({
  title,
  items,
  isSelected,
  format,
  onPick,
  testID,
}: {
  /** Shown above the choices; omitted when there is only one value to confirm. */
  title?: string;
  items: readonly Found<T>[];
  isSelected: (value: T) => boolean;
  format: (value: T) => string;
  onPick: (value: T) => void;
  testID?: string;
}) {
  if (!items.length) return null;
  const selected = items.find(f => isSelected(f.value));
  const showChoices = items.length > 1 || !selected;
  return (
    <View style={{ gap: space.sm }} testID={testID}>
      {showChoices && title ? (
        <AppText variant="caption" tone="ink2">
          {title}
        </AppText>
      ) : null}
      {showChoices ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {items.map((f, i) => (
            <Button
              key={`${String(f.value)}-${i}`}
              small
              kind={isSelected(f.value) ? 'primary' : 'secondary'}
              label={`${format(f.value)} · ${f.label}`}
              accessibilityHint={f.source ? `Lu sur la ligne : ${f.source}` : undefined}
              onPress={() => onPick(f.value)}
              testID={testID ? `${testID}-${i}` : undefined}
            />
          ))}
        </View>
      ) : null}
      {selected?.source ? (
        <AppText variant="caption" tone="muted">
          {`${selected.label}, lu sur « ${selected.source} »`}
        </AppText>
      ) : null}
    </View>
  );
}
