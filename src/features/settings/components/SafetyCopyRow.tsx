/**
 * Réglages → Mes données: the budgets kept each time the user chose to replace the budget of this device by
 * a Moni account's (or to start from an empty one). Each can be put back or deleted. Nothing shows when
 * there is none. Reloaded every time the screen comes back into view.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { AppText, Banner, Button, Divider, ListRow, Pastille, Row, useConfirm } from '@/components';
import { isLinkedToAccount, restoreSafetyCopy } from '@/features/account/services/safetyCopies';
import { useToday } from '@/hooks/useToday';
import {
  deleteSafetyCopy,
  listSafetyCopies,
  type SafetyCopy,
} from '@/services/storage/persistence';
import { repository } from '@/services/store/instance';
import { useTheme } from '@/theme';
import { dayLongLabel, todayOf } from '@/utils/dates';

const dateOf = (copy: SafetyCopy) => dayLongLabel(todayOf(new Date(copy.createdAt)));
const originOf = (copy: SafetyCopy) =>
  copy.owner ? 'Budget lié à un compte Moni' : 'Budget créé sans compte';

export function SafetyCopyRow() {
  const today = useToday();
  const confirm = useConfirm();
  const { colors: c } = useTheme();
  const [copies, setCopies] = useState<SafetyCopy[]>([]);
  const [linked, setLinked] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    let alive = true;
    void Promise.all([listSafetyCopies(repository, today), isLinkedToAccount().catch(() => false)])
      .then(([list, isLinked]) => {
        if (!alive) return;
        setCopies(list);
        setLinked(isLinked);
      })
      .catch(() => alive && setCopies([]));
    return () => {
      alive = false;
    };
  }, [today]);
  useFocusEffect(load);

  async function restore(copy: SafetyCopy) {
    const date = dateOf(copy);
    const ok = await confirm(
      linked
        ? {
            title: 'Ajouter cette copie à ton budget ?',
            message: `Ajoute le contenu de la copie du ${date} à ton budget, sur tous tes appareils. Rien n’est supprimé de ton compte ; quand une même donnée diffère, la version de ton compte est gardée.`,
            confirmLabel: 'Ajouter à mon budget',
          }
        : {
            title: 'Restaurer ce budget ?',
            message: `Le budget enregistré le ${date} remplace celui de cet appareil. Fais une sauvegarde avant si tu veux garder le budget actuel.`,
            confirmLabel: 'Restaurer',
            destructive: true,
          },
    );
    if (!ok) return;
    setError(null);
    setDone(null);
    try {
      const result = await restoreSafetyCopy(copy.state);
      setDone(result === 'added' ? 'Copie ajoutée à ton budget.' : 'Budget restauré.');
    } catch {
      setError('La restauration a échoué. Réessaie.');
    }
  }

  async function remove(copy: SafetyCopy) {
    const ok = await confirm({
      title: 'Supprimer la copie ?',
      message: `Le budget enregistré le ${dateOf(copy)} ne pourra plus être restauré.`,
      confirmLabel: 'Supprimer',
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    setDone(null);
    try {
      await deleteSafetyCopy(repository, copy.id);
      setDone('Copie supprimée.');
    } catch {
      setError('La suppression a échoué. Réessaie.');
    }
    load();
  }

  const banners = (
    <>
      {done ? <Banner tone="good" title={done} /> : null}
      {error ? <Banner tone="bad" title={error} /> : null}
    </>
  );
  if (copies.length === 0) return done || error ? banners : null;

  return (
    <>
      <Divider />
      <AppText variant="caption" tone="muted">
        Budgets gardés sur cet appareil avant d’être remplacés par celui de ton compte Moni.
      </AppText>
      {copies.map(copy => (
        <View key={copy.id}>
          <ListRow
            left={<Pastille icon="download" color={c.accent} />}
            title={`Copie du ${dateOf(copy)}`}
            subtitle={originOf(copy)}
          />
          <Row style={{ justifyContent: 'flex-end' }}>
            <Button
              kind="ghost"
              label="Supprimer"
              onPress={() => void remove(copy)}
              testID={`safety-delete-${copy.id}`}
            />
            <Button
              kind="secondary"
              label={linked ? 'Ajouter à mon budget' : 'Restaurer'}
              onPress={() => void restore(copy)}
              testID={`safety-restore-${copy.id}`}
            />
          </Row>
        </View>
      ))}
      {banners}
    </>
  );
}
