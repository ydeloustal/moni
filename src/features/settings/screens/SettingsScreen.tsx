import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import {
  AppText,
  Banner,
  Button,
  Card,
  Divider,
  Grid,
  ListRow,
  Row,
  Screen,
  Segmented,
  TextField,
  useConfirm,
  Pastille,
} from '@/components';
import { SyncIndicator } from '@/features/account/components/SyncIndicator';
import { accountsEnabled } from '@/features/account/useAccountAutoSync';
import { useAccountSignedIn } from '@/features/account/useAccountSignedIn';
import { updateSettings } from '@/features/budget/domain/actions';
import { autoLockLabel } from '@/features/lock/domain/pin';
import { useLockConfig } from '@/features/lock/hooks/useLockConfig';
import { commit, useBudget } from '@/hooks/useBudget';
import { useToday } from '@/hooks/useToday';
import {
  clearPreferences,
  DEFAULT_PREFERENCES,
  type ThemePreference,
} from '@/services/preferences/preferences';
import { budgetStore } from '@/services/store/instance';
import { space, useTheme } from '@/theme';
import { dayLongLabel } from '@/utils/dates';
import { centsToInput, formatMoney, parseAmount } from '@/utils/money';
import { AccentPicker } from '../components/AccentPicker';
import { SafetyCopyRow } from '../components/SafetyCopyRow';

export function SettingsScreen() {
  const state = useBudget();
  const today = useToday();
  const confirm = useConfirm();
  const { preferences, setPreferences, colors: c } = useTheme();
  const [buffer, setBuffer] = useState(centsToInput(state.settings.buffer));
  const [bufferError, setBufferError] = useState<string | null>(null);
  const [wiped, setWiped] = useState(false);
  const lock = useLockConfig();
  // The local QR transfer is for the no-account mode only (with an account, the sync moves the budget).
  const signedIn = useAccountSignedIn();

  function saveBuffer() {
    const cents = parseAmount(buffer);
    if (Number.isNaN(cents)) {
      setBufferError('Montant illisible, par exemple 50,00.');
      return;
    }
    setBufferError(null);
    commit(s => updateSettings(s, { buffer: cents }), `Marge de sécurité : ${formatMoney(cents)}`);
  }

  async function wipe() {
    const first = await confirm({
      title: 'Effacer toutes mes données ?',
      message:
        'Opérations, livrets, objectifs, catégories et réglages seront définitivement supprimés de cet appareil. Fais une sauvegarde avant si tu veux pouvoir les retrouver.',
      confirmLabel: 'Continuer',
      destructive: true,
    });
    if (!first) return;
    const second = await confirm({
      title: 'Dernière confirmation',
      message: 'Cette action est irréversible.',
      confirmLabel: 'Tout effacer',
      destructive: true,
    });
    if (!second) return;
    await budgetStore.wipe(today);
    await clearPreferences().catch(() => undefined);
    setPreferences(DEFAULT_PREFERENCES);
    setBuffer(centsToInput(budgetStore.getSnapshot().state?.settings.buffer ?? 0));
    setWiped(true);
  }

  return (
    <Screen>
      {wiped ? (
        <Banner tone="good" title="Toutes les données ont été effacées de cet appareil." />
      ) : null}
      <Grid max={2}>
        <View style={{ gap: space.lg }}>
          <Card title="Sécurité">
            <ListRow
              left={<Pastille icon="lock" color={c.accent} />}
              title="Verrouillage et sécurité"
              subtitle={
                lock === null
                  ? undefined
                  : lock.pin
                    ? `Code activé, verrouillage ${autoLockLabel(lock.delayMs)}`
                    : 'Verrouillage par code désactivé'
              }
              onPress={() => router.push('/security')}
              accessibilityHint="Code de verrouillage, délai, biométrie"
            />
          </Card>
          {accountsEnabled ? (
            <Card title="Compte Moni">
              <ListRow
                left={<Pastille icon="shield" color={c.accent} />}
                title="Compte et synchronisation"
                subtitle="Chiffrée de bout en bout entre tes appareils · bêta"
                onPress={() => router.push('/moni-account')}
              />
              <SyncIndicator detailed />
            </Card>
          ) : null}
          <Card title="Mes données">
            <ListRow
              left={<Pastille icon="download" color={c.accent} />}
              title="Sauvegarder, exporter, importer"
              subtitle={
                state.settings.lastBackupAt
                  ? `Dernière sauvegarde le ${dayLongLabel(state.settings.lastBackupAt)}`
                  : 'Aucune sauvegarde pour l’instant'
              }
              onPress={() => router.push('/backup')}
            />
            {signedIn === false ? (
              <>
                <Divider />
                <ListRow
                  left={<Pastille icon="qr" color={c.accent} />}
                  title="Envoyer vers un autre appareil"
                  subtitle="Par QR code, sans compte ni serveur"
                  onPress={() => router.push('/transfer-send')}
                />
                <Divider />
                <ListRow
                  left={<Pastille icon="scan" color={c.accent} />}
                  title="Recevoir depuis un autre appareil"
                  subtitle="Remplace les données de cet appareil"
                  onPress={() => router.push('/transfer-receive')}
                />
              </>
            ) : null}
            <SafetyCopyRow />
          </Card>
          <Card
            title="Budget"
            subtitle="Le plan d’épargne ne fait jamais descendre ton compte courant sous la marge de sécurité."
          >
            <TextField
              label="Marge de sécurité"
              value={buffer}
              onChangeText={v => {
                setBuffer(v);
                setBufferError(null);
              }}
              onSubmitEditing={saveBuffer}
              keyboardType="decimal-pad"
              suffix="€"
              error={bufferError}
            />
            <Row style={{ justifyContent: 'flex-end' }}>
              <Button label="Enregistrer" onPress={saveBuffer} />
            </Row>
            <Divider />
            <ListRow
              left={<Pastille icon="tag" color={c.accent} />}
              title="Catégories"
              onPress={() => router.push('/categories')}
            />
            <Divider />
            <ListRow
              left={<Pastille icon="music" color={c.accent} />}
              title="Abonnements"
              onPress={() => router.push('/subscriptions')}
            />
          </Card>
        </View>
        <View style={{ gap: space.lg }}>
          <Card title="Apparence">
            <Segmented<ThemePreference>
              label="Thème"
              value={preferences.theme}
              onChange={theme => setPreferences({ theme })}
              options={[
                { value: 'system', label: 'Système' },
                { value: 'light', label: 'Clair' },
                { value: 'dark', label: 'Sombre' },
              ]}
            />
            <AccentPicker
              value={preferences.accent}
              onChange={accent => setPreferences({ accent })}
            />
          </Card>
          <Card title="Informations">
            <ListRow
              left={<Pastille icon="shield" color={c.accent} />}
              title="Confidentialité"
              subtitle={
                accountsEnabled
                  ? 'Aucun traceur, compte facultatif'
                  : 'Aucun traceur, aucune connexion'
              }
              onPress={() => router.push('/privacy')}
            />
            <Divider />
            <ListRow
              left={<Pastille icon="file" color={c.accent} />}
              title="Mentions légales"
              subtitle="Éditeur, conditions d’utilisation, licence"
              onPress={() => router.push('/legal')}
            />
            <Divider />
            <ListRow
              left={<Pastille icon="bank" color={c.accent} />}
              title="Taux des livrets et leurs sources"
              onPress={() => router.push('/rates')}
            />
          </Card>
          <Card
            title="Effacer toutes mes données"
            subtitle="Supprime tout ce que Moni a enregistré sur cet appareil."
          >
            <Row style={{ justifyContent: 'flex-end' }}>
              <Button
                kind="danger"
                icon="trash"
                label="Effacer toutes mes données"
                onPress={() => void wipe()}
                testID="wipe"
              />
            </Row>
          </Card>
        </View>
      </Grid>
      <AppText variant="caption" tone="muted" align="center">
        {`Moni ${Constants.expoConfig?.version ?? ''} · ${Platform.OS === 'web' ? 'Web' : Platform.OS === 'ios' ? 'iOS' : 'Android'} · ${accountsEnabled ? 'Données chiffrées sur cet appareil' : 'Données stockées uniquement sur cet appareil'}`}
      </AppText>
    </Screen>
  );
}
