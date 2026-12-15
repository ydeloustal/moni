import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { AppText, Banner, closeModal, LoadingState, ModalScreen } from '@/components';
import { space } from '@/theme';
import { PinPad } from '../components/PinPad';
import { PinSetup } from '../components/LockScreen';
import { checkPin, hasPin, removePin } from '../services/lockService';

/** `/pin?mode=…`: turn the lock on (create), change the PIN (default) or turn the lock off (disable). */
export type PinMode = 'create' | 'change' | 'disable';

const TITLES: Record<PinMode, string> = {
  create: 'Activer le verrouillage',
  change: 'Changer le code',
  disable: 'Désactiver le verrouillage',
};

/** PIN window: the current PIN is always required before changing or removing it. */
export function ChangePinScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const asked: PinMode =
    params.mode === 'create' || params.mode === 'disable' ? params.mode : 'change';
  const [pinSet, setPinSet] = useState<boolean | null>(null);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => closeModal('/security');

  useEffect(() => {
    void hasPin().then(setPinSet);
  }, []);

  // "Create" with a PIN already set is a change; "change" or "disable" without a PIN is a creation.
  const mode: PinMode =
    pinSet === null ? asked : pinSet ? (asked === 'create' ? 'change' : asked) : 'create';

  async function submit(pin: string) {
    setBusy(true);
    const result = mode === 'disable' ? await removePin(pin) : await checkPin(pin);
    setBusy(false);
    if (result.ok) {
      if (mode === 'disable') close();
      else setVerified(true);
      return;
    }
    setError(result.waitMs > 0 ? 'Trop d’essais : réessaie plus tard.' : 'Code incorrect.');
  }

  if (pinSet === null) {
    return (
      <ModalScreen title={TITLES[asked]} onClose={close}>
        <LoadingState />
      </ModalScreen>
    );
  }
  if (mode === 'create' || verified) {
    return (
      <ModalScreen title={mode === 'create' ? TITLES.create : 'Nouveau code'} onClose={close}>
        <PinSetup
          title={mode === 'create' ? 'Crée ton code' : 'Choisis un nouveau code'}
          onDone={close}
        />
      </ModalScreen>
    );
  }
  return (
    <ModalScreen title={TITLES[mode]} onClose={close}>
      <View style={{ gap: space.xl, alignItems: 'center' }}>
        <AppText tone="ink2" align="center">
          {mode === 'disable'
            ? 'Saisis ton code actuel. Moni s’ouvrira ensuite sans code sur cet appareil.'
            : 'Saisis ton code actuel.'}
        </AppText>
        <PinPad busy={busy} onComplete={pin => void submit(pin)} onInput={() => setError(null)} />
        {error ? <Banner tone="bad" title={error} /> : null}
      </View>
    </ModalScreen>
  );
}
