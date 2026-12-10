import { Platform } from 'react-native';
import { AppText, Card, Grid, Screen } from '@/components';

const STORAGE =
  Platform.OS === 'web'
    ? 'Dans l’espace de stockage de ce site, sur ton appareil (IndexedDB). Le navigateur peut l’effacer (nettoyage, navigation privée, manque d’espace) : sauvegarde régulièrement.'
    : 'Dans l’espace privé de l’application sur ton appareil (base SQLite), chiffré par le système si ton appareil a un code de verrouillage. Les données peuvent être incluses dans la sauvegarde du téléphone (iCloud / Google) selon tes réglages.';

export function PrivacyScreen() {
  return (
    <Screen>
      <Grid max={2}>
        <Card title="En bref">
          <AppText>
            Moni ne collecte aucune donnée. Il n’y a ni compte, ni serveur de données, ni publicité,
            ni mesure d’audience, ni rapport de plantage.
          </AppText>
        </Card>
        <Card title="Connexions réseau">
          <AppText weight="600">Aucune.</AppText>
          <AppText tone="ink2">
            L’application ne contacte aucun serveur : pas de mise à jour à distance, pas de
            téléchargement de taux, pas de polices ni d’images externes.
            {Platform.OS === 'web'
              ? ' La version web est chargée depuis le serveur de l’éditeur qui, comme tout site, enregistre des journaux de connexion (adresse IP, date, fichier demandé, navigateur), conservés environ 14 jours pour le fonctionnement et la sécurité du site, sans aucune donnée de budget ni statistique de fréquentation. Elle fonctionne ensuite hors ligne.'
              : ' Sur Android, la permission Internet n’est même pas demandée.'}
          </AppText>
        </Card>
        <Card title="Lecture de tickets">
          <AppText tone="ink2">
            La photo, l’image ou le PDF d’un ticket est lu sur ton appareil, sans connexion, puis
            supprimé. Seule l’opération que tu valides est enregistrée.
          </AppText>
        </Card>
        <Card title="Où sont mes données ?">
          <AppText tone="ink2">{STORAGE}</AppText>
        </Card>
        <Card title="Sauvegardes et exports">
          <AppText tone="ink2">
            Les sauvegardes .moni sont chiffrées avec ta phrase de passe. Les exports JSON et CSV ne
            le sont pas : garde-les en lieu sûr. Ces fichiers ne quittent ton appareil que si tu les
            partages toi-même.
          </AppText>
        </Card>
        <Card title="Effacer mes données">
          <AppText tone="ink2">
            Réglages → « Effacer toutes mes données », ou désinstalle l’application. L’éditeur ne
            détient aucune de tes données de budget.
          </AppText>
        </Card>
        <Card title="Repères financiers">
          <AppText tone="ink2">
            Les repères affichés (50/30/20, épargne de précaution…) sont des informations générales,
            jamais un conseil en investissement.
          </AppText>
        </Card>
      </Grid>
    </Screen>
  );
}
