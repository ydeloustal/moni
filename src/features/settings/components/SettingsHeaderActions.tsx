import { View } from 'react-native';
import { goHome, HeaderAction } from '@/components';
import { useLockConfig } from '@/features/lock/hooks/useLockConfig';
import { lockNow } from '@/features/lock/services/lockService';
import { space } from '@/theme';

/** Settings header: lock now (when a PIN is set) and a direct way back to the dashboard. */
export function SettingsHeaderActions() {
  const config = useLockConfig();
  return (
    <View style={{ flexDirection: 'row', gap: space.xs }}>
      {config?.pin ? (
        <HeaderAction icon="lock" label="Verrouiller" onPress={lockNow} testID="header-lock-now" />
      ) : null}
      <HeaderAction icon="home" label="Accueil" onPress={goHome} testID="header-home" />
    </View>
  );
}
