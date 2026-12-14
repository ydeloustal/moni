# Comptes Moni : mise en place

> **Statut (14 décembre 2026)** : le code est prêt et testé contre une stack Supabase **locale**. Le projet
> Supabase de production, Google et Brevo restent à créer (étapes ci-dessous). Le format de synchro (format 1)
> attend sa relecture cryptographique : **bêta fermée, données d'essai seulement**.

## Ce qui existe

| Partie            | Où                                              | Rôle                                                                                             |
| ----------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Schéma            | `supabase/migrations/`                          | Schéma `sync` fermé à l'API (RLS, aucun droit pour `anon` et `authenticated`)                    |
| Auth              | `supabase/config.jsonc`, `templates/`           | E-mail + mot de passe (10 car., maj./min./chiffres), Google, TOTP, codes à 6 chiffres par e-mail |
| API de synchro    | `supabase/functions/sync/`                      | Exige un JWT `aal2` (TOTP validé) et la signature de l'appareil ; suppression du compte          |
| Règles du serveur | `server/sync-core/`                             | Partagées avec le serveur de dev ; copiées dans `_shared` par `npm run supabase:shared`          |
| Réseau de l'app   | `src/services/backend/`                         | Seul endroit autorisé à faire du réseau (lint + test)                                            |
| Écrans            | `src/features/account/`, `app/moni-account.tsx` | Réglages → Compte Moni                                                                           |

Tout est derrière le drapeau de build `EXPO_PUBLIC_MONI_ACCOUNTS=1`. Sans lui, l'app est identique à avant
(INTERNET bloqué sur Android, rien d'appelé). Le Web reste hors ligne dans tous les cas.

## Tester en local

```bash
npx supabase start
npx supabase functions serve sync
npm run supabase:e2e
```

Le test vérifie : session sans TOTP refusée, TOTP → `aal2`, création et envoi, isolation entre utilisateurs,
restauration par code de secours, aucune donnée lisible en base, suppression en cascade. Les e-mails locaux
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

## Limites connues

- **Relecture cryptographique** du format 1 obligatoire avant toute donnée réelle (SYNC_PROTOCOLE.md § 14).
- **Récupération par code de secours** : pas encore de délai ni d'alerte aux autres appareils (§ 9.3). La
  double authentification limite le risque en attendant.
- **Limites de débit** de l'API de synchro : celles de Supabase seulement ; à ajouter avant l'ouverture.
- L'Edge Function se connecte à la base avec le rôle `postgres` : prévoir un rôle dédié limité au schéma `sync`.
- Le compte n'existe pas sur le Web (D13, étape 7).
