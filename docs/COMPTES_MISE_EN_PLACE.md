# Comptes Moni : mise en place

> **Statut (14 décembre 2026)** : le code est prêt et testé contre une stack Supabase **locale**. Le projet
> Supabase de production, Google et Brevo restent à créer (étapes ci-dessous). Le format de synchro (format 1)
> attend sa relecture cryptographique : **bêta fermée, données d'essai seulement**.

## Ce qui existe

| Partie            | Où                                                                  | Rôle                                                                                               |
| ----------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Schéma            | `supabase/migrations/`                                              | Schéma `sync` fermé à l'API (RLS, aucun droit pour `anon` et `authenticated`)                      |
| Auth              | `supabase/config.jsonc`, `templates/`                               | E-mail + mot de passe (dérivé sur l'appareil), Google, TOTP **facultatif**, codes par e-mail       |
| API de synchro    | `supabase/functions/sync/`                                          | JWT `aal2` seulement si l'utilisateur a un TOTP, signature de l'appareil ; codes 2FA ; suppression |
| Règles du serveur | `server/sync-core/`                                                 | Partagées avec le serveur de dev ; copiées dans `_shared` par `npm run supabase:shared`            |
| Réseau de l'app   | `src/services/backend/`                                             | Seul endroit autorisé à faire du réseau (lint + test)                                              |
| Écrans            | `src/features/account/`, `app/moni-account.tsx`, `app/security.tsx` | Réglages → Compte Moni ; Réglages → Sécurité                                                       |

Tout est derrière le drapeau de build `EXPO_PUBLIC_MONI_ACCOUNTS=1`. Sans lui, l'app est identique à avant
(INTERNET bloqué sur Android, rien d'appelé). Le Web reste hors ligne dans tous les cas.

## Tester en local

```bash
npx supabase start
npx supabase functions serve sync
npm run supabase:e2e
```

Après une nouvelle migration, l'appliquer à la stack locale : `npx supabase migration up`.

Le test vérifie : Supabase ne reçoit jamais le mot de passe, session sans TOTP acceptée tant que la 2FA est
désactivée, création avec la clé de secours scellée, ajout d'un appareil par le mot de passe seul, demande
d'appareil (même code sur les deux écrans), isolation entre utilisateurs, révocation (nouvelle clé, appareil
refusé), nouveau code de secours (l'ancien refusé), 2FA activée (`aal1` refusé) puis retirée par un code de
récupération, aucune donnée lisible en base, suppression en cascade. Il dure une vingtaine de secondes (il
attend l'expiration du cache « a un TOTP »). Les e-mails locaux
arrivent dans Mailpit : http://127.0.0.1:54324.

## Mise en production (à faire)

1. **Supabase** : créer le projet en région **Paris (eu-west-3)** : fait le 14/12/2026 (`ztapmzcuhodwjoofkbmn`), schéma, fonction `sync` et configuration déployés. Plan Pro au lancement (sauvegardes). Commandes :
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push
   npx supabase config push
   npx supabase secrets set MONI_SYNC_SERVER_ID=moni-sync
   npx supabase functions deploy sync
   ```
   Vérifier dans le tableau de bord : protection contre les mots de passe divulgués, CAPTCHA à envisager.
2. **Brevo** : compte, domaine d'envoi authentifié (SPF, DKIM, DMARC), clé SMTP. Renseigner
   `BREVO_SMTP_LOGIN`, `BREVO_SMTP_KEY`, `MONI_EMAIL_SENDER` et passer `smtp.enabled` à `true`.
3. **Google Cloud** : écran de consentement, clients OAuth **Web**, **Android** (empreinte SHA-1 de la clé de
   signature EAS) et **iOS**. Dans Supabase → Google : ID client Web en premier, puis Android et iOS, séparés
   par des virgules ; secret du client Web.
4. **Build EAS de bêta** avec les variables :
   `EXPO_PUBLIC_MONI_ACCOUNTS=1`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
   `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_MONI_SYNC_SERVER_ID=moni-sync`, `GOOGLE_IOS_URL_SCHEME`.
   Ces valeurs sont publiques par nature (elles finissent dans l'app) ; aucune clé secrète ne va dans l'app.

## État de la production (14 décembre 2026)

| Élément                                 | État                                                                                                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase `ztapmzcuhodwjoofkbmn` (Paris) | Schéma `sync`, fonction `sync`, configuration Auth et modèles d'e-mail déployés                                                                                        |
| Brevo                                   | Domaine `ydeloustal.fr` authentifié (code, DKIM, DMARC), expéditeur `noreply@ydeloustal.fr` (redirigé vers `contact@`), SMTP branché dans Supabase                     |
| Google Cloud `moni-517714`              | Écran de consentement (mode Test : ajouter les bêta-testeurs), client Web `860627883459-neiv3ek1…`, client Android `fr.moni.app` (SHA-1 du keystore EAS de production) |
| Build                                   | Profil EAS `beta` : comptes activés, signé avec la clé de production                                                                                                   |

**Attention avant tout `supabase config push`** : le fichier local garde le SMTP et Google désactivés pour la
stack locale. Lancer `supabase config diff --remote` d'abord, et pousser avec `smtp.enabled` et
`google.enabled` à `true`, `MONI_EMAIL_SENDER`, `BREVO_SMTP_LOGIN` et `GOOGLE_CLIENT_IDS` renseignés, sinon
la production perd ces réglages. Les secrets (clé SMTP, secret Google) se saisissent dans le tableau de bord.

Pour publier sur le Play Store, ajouter au client Android Google la SHA-1 de la clé de signature
d'application de Google Play (Play Console → Intégrité de l'application).

## Refonte « sécurité » du 14/12/2026 : à déployer (rien n'est déployé)

Testé uniquement contre la stack locale. Pour la production, dans cet ordre :

1. **Migration** `20261214170000_security.sql` (additive : colonne `sync.accounts.recovery_seal`, tables
   `sync.device_requests` et `sync.mfa_recovery_codes`, tâche `pg_cron` de purge) :
   `npx supabase db push` après `npx supabase link`. **Retour arrière** (perd seulement les blocs scellés,
   les demandes ouvertes et les codes 2FA) :
   ```sql
   select cron.unschedule('sync-purge-device-requests');
   drop table if exists sync.mfa_recovery_codes;
   drop table if exists sync.device_requests;
   alter table sync.accounts drop column if exists recovery_seal;
   ```
2. **Fonction** : `node scripts/sync-edge-shared.mjs --check`, puis `npx supabase functions deploy sync`. La
   fonction lit les facteurs par l'API admin (clé `service_role`, déjà fournie par Supabase).
3. **App** : nouveau build bêta. Les comptes existants **ne basculent pas seuls** : voir « Migration des comptes
   de bêta » ci-dessous. Leur TOTP est gardé.
4. **Réglages Auth** (tableau de bord) : la protection contre les mots de passe divulgués n'a plus d'effet
   (Supabase reçoit `authSecret`) ; les règles de force sont vérifiées par l'app. Rien à changer dans
   `config.jsonc` (la 2FA reste activable, elle n'est simplement plus exigée par la fonction).
5. **Mesurer scrypt** (N = 2^15, r = 8, p = 1) sur un Android d'entrée de gamme (build de bêta) : la connexion
   doit rester sous quelques secondes. Sinon, ajuster avant d'ouvrir la bêta (SYNC_PROTOCOLE § 15.1).
6. **Navigation** : la route `/security` existe ; l'intégration la relie aux Réglages (`app/_layout.tsx`).

Analyse des menaces et limites : [SECURITE.md](SECURITE.md).

### Migration des comptes de bêta créés avant la refonte

Ces comptes ont leur mot de passe brut chez Supabase, alors que l'app n'envoie plus que `authSecret`
(« Mn1-… », dérivé du mot de passe sur l'appareil). **Il n'y a aucun repli vers le mot de passe brut** : il
livrerait le mot de passe, donc le bloc scellé, à un serveur hostile (audit QA n°1, C1). Donc :

1. La connexion échoue avec « Adresse ou mot de passe incorrect » et un message qui propose « Mot de passe
   oublié » aux comptes créés avant le 15/12/2026.
2. « Mot de passe oublié » : code à 6 chiffres par e-mail, nouveau mot de passe (il peut être identique à
   l'ancien), envoyé sous forme d'`authSecret`. Avec la 2FA, le code de l'application est demandé avant.
3. Synchro : un appareil déjà lié (qui garde ses clés) re-scelle la clé de secours à la connexion suivante et
   montre un **nouveau code de secours** ; un nouvel appareil rejoint avec le code de secours, ou par une demande
   approuvée sur un appareil lié.

À prévenir par message aux bêta-testeurs avant le build (données fictives seulement : rien n'est perdu).

### Corrections de l'audit QA n°1 (15/12/2026)

- **Route ajoutée** `POST /v0/device-requests/{id}/cancel` (le nouvel appareil abandonne sa demande) et
  écritures conditionnelles des demandes d'appareil : aucune migration SQL (statut `declined` existant).
  Redéployer la fonction (`node scripts/sync-edge-shared.mjs --check`, puis `npx supabase functions deploy sync`).
- **Propriétaire du budget local** : gardé sur l'appareil avec l'état de synchro (base locale) ; effacé avec
  « Effacer toutes mes données ». Voir [SECURITE.md](SECURITE.md) § 2.4.
- Délai de 25 s par requête de synchro ; déconnexion du dernier appareil Google avec avertissement ;
  mot de passe redemandé avant de supprimer un compte e-mail.

### Corrections du contre-audit n°2 (15/12/2026)

1. **Migration** `20261215120000_device_request_approving.sql` (additive : la contrainte `check` du statut des
   demandes d'appareil accepte aussi `approving`). À appliquer **avant** de déployer la fonction
   (`npx supabase db push`, puis `npx supabase functions deploy sync`). Retour arrière (dans le fichier) :
   ```sql
   update sync.device_requests set status = 'pending' where status = 'approving';
   alter table sync.device_requests drop constraint device_requests_status_check;
   alter table sync.device_requests add constraint device_requests_status_check
     check (status in ('pending', 'approved', 'declined'));
   ```
2. **App** : copies de sécurité du budget remplacé (table locale `safety_copies`, plusieurs lignes : id, date,
   propriétaire d'origine, données ; SQLite version 3, IndexedDB version 3 `safetyCopies`, jamais publiées
   avant, donc redéfinies sans v4), restaurable dans Réglages → Mes données ; question
   posée pour tout budget sans propriétaire connu ; délai de 25 s aussi pour Supabase Auth. Restauration par
   ajout sur un appareil lié (rien n'est supprimé du compte).
3. **Migration** `20261215160000_device_request_reserved_at.sql` (additive : colonne `reserved_at`, la
   réservation `approving` tombe après une minute). À appliquer avant la fonction. Retour arrière :
   `alter table sync.device_requests drop column if exists reserved_at;`

## Clés du compte, étapes 1 et 2 (15/12/2026) : à déployer (rien n'est déployé)

Voir [ARCHITECTURE_CLES_COMPTE.md](ARCHITECTURE_CLES_COMPTE.md), SYNC_PROTOCOLE § 17, SECURITE § 2.1 et
§ 2.3 bis. Testé contre la stack locale (`npm run supabase:e2e`, dont une session Google simulée : jeton de la
même session, `amr` = `oauth`, signé HS256 avec le secret JWT **local**).

**Ordre obligatoire : 1. migration, 2. fonction, 3. app.** La fonction lit la nouvelle colonne (elle
échouerait sans la migration) ; l'app appelle les nouvelles routes et envoie `expectedHead` avec le bloc
scellé (refusé par l'ancienne fonction). Ne jamais publier l'app avant la fonction.

1. **Migration** `20261215200000_recovery_share.sql` (additive : colonne `sync.accounts.recovery_share`) :
   `npx supabase db push`. Retour arrière : `alter table sync.accounts drop column if exists recovery_share;`
   (les appareils gardent la clé qu'ils connaissent ; les autres la réapprennent ensuite).
2. **Fonction** : `node scripts/sync-edge-shared.mjs --check`, puis `npx supabase functions deploy sync`.
   Elle lit désormais `amr` : une session Google n'a plus besoin du TOTP. Aucun facteur n'est supprimé (la
   proposition prévoyait de retirer les TOTP des comptes uniquement Google : **non fait**, on ne retire aucune
   protection ; ils restent en base, non exigés).
3. **App** : nouveau build bêta, seulement après la fonction (sinon : partage de la clé de secours ignoré,
   changement de mot de passe en échec sur `recovery-seal`).

**Migration des appareils déjà liés** (automatique, rien à faire par l'utilisateur) :

- compte e-mail : à la prochaine saisie du mot de passe, l'appareil ouvre le bloc scellé et garde la clé de
  secours (même code). Bloc absent ou fait pour un autre mot de passe : une seule rotation, avec le nouveau
  bloc scellé ; le nouveau kit est proposé, sans bloquer ;
- compte Google : à l'ouverture de Réglages → Compte Moni, le premier appareil qui ne peut pas apprendre la clé
  la remplace une fois (nouveau kit proposé) ; les autres l'apprennent du bloc partagé ;
- la synchro en arrière-plan apprend la clé quand elle le peut, sans jamais la remplacer.

**Changements visibles** : plus de QR dans les écrans du compte ; transfert QR (Réglages → Mes données)
seulement sans compte connecté ; « Je n'arrive pas à retrouver mes données » mène à l'autorisation par un
autre appareil ; Réglages → Sécurité → « Voir mon kit de secours » et « Mot de passe oublié » (sans
déconnexion) ; retirer un appareil se confirme (mot de passe facultatif pour un compte e-mail : sans lui, la
connexion par mot de passe d'un nouvel appareil revient à la prochaine saisie) et remplace le code de
secours ; rappel de noter le kit pour les comptes Google. À annoncer aux
bêta-testeurs : leur code de secours papier peut changer une fois (migration) puis à chaque retrait.

## Limites connues

- **Relecture cryptographique** du format 1 obligatoire avant toute donnée réelle (SYNC_PROTOCOLE.md § 14).
- **Récupération par code de secours ou par mot de passe** : pas de délai ni d'alerte aux autres appareils
  (§ 9.3) ; le nouvel appareil apparaît dans la liste des appareils. La 2FA, facultative, limite le risque.
- **Limites de débit** de l'API de synchro : celles de Supabase seulement ; à ajouter avant l'ouverture.
- L'Edge Function se connecte à la base avec le rôle `postgres` : prévoir un rôle dédié limité au schéma `sync`.
- Web : pas de trousseau, clés dans le stockage du navigateur ([SECURITE.md](SECURITE.md) § 3.6).
