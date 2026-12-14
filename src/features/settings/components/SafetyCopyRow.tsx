/**
 * Réglages → Mes données: the budget kept apart when the user chose to replace it by a Moni account's
 * budget (or to start from an empty one). It can be put back, or deleted. Nothing shows when there is none.
 */
import { useCallback, useEffect, useState } from 'react';
import { Banner, Button, Divider, ListRow, Pastille, Row, useConfirm } from '@/components';
import { useToday } from '@/hooks/useToday';
import { deleteSafetyCopy, readSafetyCopy, type SafetyCopy } from '@/services/storage/persistence';
import { budgetStore, repository } from '@/services/store/instance';
import { useTheme } from '@/theme';
import { dayLongLabel, todayOf } from '@/utils/dates';

export function SafetyCopyRow() {
  const today = useToday();
  const confirm = useConfirm();
  const { colors: c } = useTheme();
  const [copy, setCopy] = useState<SafetyCopy | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    readSafetyCopy(repository, today)
      .then(setCopy)
      .catch(() => setCopy(null));
  }, [today]);
  useEffect(load, [load]);

  if (!copy) return done ? <Banner tone="good" title={done} /> : null;
  const date = dayLongLabel(todayOf(new Date(copy.createdAt)));

  async function restore() {
    if (!copy) return;
    const ok = await confirm({
      title: 'Restaurer ce budget ?',
      message: `Le budget enregistré le ${date} remplace celui de cet appareil. Si tu es connecté à ton compte Moni, il est ensuite synchronisé comme une modification ordinaire. Fais une sauvegarde avant si tu veux garder le budget actuel.`,
      confirmLabel: 'Restaurer',
      destructive: true,
    });
    if (!ok) return;
    setFailed(false);
    try {
      await budgetStore.replaceAll(copy.state);
      setDone('Budget restauré.');
    } catch {
      setFailed(true);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: 'Supprimer la copie ?',
      message: `Le budget enregistré le ${date} ne pourra plus être restauré.`,
      confirmLabel: 'Supprimer',
      destructive: true,
    });
    if (!ok) return;
    await deleteSafetyCopy(repository);
    setDone('Copie supprimée.');
    load();
  }

  return (
    <>
      <Divider />
      <ListRow
        left={<Pastille icon="download" color={c.accent} />}
        title="Restaurer le budget d’avant le remplacement"
        subtitle={`Copie du ${date}, gardée sur cet appareil`}
        onPress={() => void restore()}
      />
      <Row style={{ justifyContent: 'flex-end' }}>
        <Button kind="ghost" label="Supprimer la copie" onPress={() => void remove()} />
      </Row>
      {done ? <Banner tone="good" title={done} /> : null}
      {failed ? <Banner tone="bad" title="La restauration a échoué. Réessaie." /> : null}
    </>
  );
}
