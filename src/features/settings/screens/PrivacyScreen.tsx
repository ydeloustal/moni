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
            Sans compte, Moni ne collecte aucune donnée : tout reste sur ton appareil. Il n’y a ni
            publicité, ni mesure d’audience, ni rapport de plantage. Le compte, facultatif, ne sert
            qu’à synchroniser tes budgets, chiffrés de bout en bout.
          </AppText>
        </Card>
        <Card title="Connexions réseau">
          <AppText weight="600">Aucune sans compte.</AppText>
          <AppText tone="ink2">
            L’application ne contacte aucun serveur : pas de mise à jour à distance, pas de
            téléchargement de taux, pas de polices ni d’images externes.
            {Platform.OS === 'web'
              ? ' La version web est chargée depuis le serveur de l’éditeur qui, comme tout site, enregistre des journaux de connexion (adresse IP, date, fichier demandé, navigateur), conservés environ 14 jours pour le fonctionnement et la sécurité du site, sans aucune donnée de budget ni statistique de fréquentation. Elle fonctionne ensuite hors ligne.'
              : ' Sur Android, la permission Internet n’est même pas demandée.'}
          </AppText>
        </Card>
        <Card title="Compte Moni (facultatif)">
          <AppText tone="ink2">
            En cours de développement, pas encore ouvert au public. Sur Android et iOS seulement :
            e-mail et mot de passe, ou « Se connecter avec Google », avec un code d’authentification
            (TOTP) à chaque nouvelle connexion, puis la biométrie de ton appareil.
          </AppText>
          <AppText tone="ink2">
            Données traitées : adresse e-mail, identifiant Google, données de double
            authentification, liste de tes appareils et journaux techniques (30 jours au plus). Tes
            budgets sont chiffrés sur ton appareil : le serveur ne peut pas les lire. Ton mot de
            passe ne déchiffre rien ; ton code de secours ou un appareil déjà relié, si.
          </AppText>
          <AppText tone="ink2">
            Sous-traitants : Supabase (société américaine, hébergement dans l’UE à Francfort ;
            soumise au CLOUD Act, d’où le chiffrement de bout en bout) et Brevo (envoi des e-mails
            du compte). Compte supprimé sur demande ou après 12 mois d’inactivité ; sauvegardes
            effacées sous 30 jours. Droits RGPD (accès, rectification, effacement, opposition,
            portabilité) : contact@ydeloustal.fr.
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
            Réglages → « Effacer toutes mes données », ou désinstalle l’application. Avec un compte,
            supprime-le aussi (Réglages → Compte) pour effacer la copie chiffrée du serveur.
            L’éditeur ne peut lire aucune de tes données de budget.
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
