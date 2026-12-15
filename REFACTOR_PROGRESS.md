# Refonte « simplification » de Moni : suivi d'avancement

Branche : `refonte/simplification`, partie de `origin/main` (`8160959`, v1.6.1), le 14/12/2026.
Ce fichier permet de reprendre le travail sans refaire l'audit. Il est mis à jour à chaque étape.

## État des phases

| Phase                                                       | État                                                                    |
| ----------------------------------------------------------- | ----------------------------------------------------------------------- |
| 0. Préparation (branche, sauvegarde du travail non commité) | Fait : commit `7f7b119` (PIN plus rapide, trouvé non commité)           |
| 1. Audit                                                    | Fait (ci-dessous)                                                       |
| 2. Architecture cible                                       | Fait (ci-dessous)                                                       |
| 3. Planification et répartition                             | Fait (ci-dessous)                                                       |
| 4. Développement                                            | Fait : agents A (UX/PIN), B1 (comptes/sécurité), B2 (moteur de synchro) |
| 5. Intégration                                              | Fait (`57ade1b`, `7a0acf5`, `77ce3f2`) : 522 tests, tsc, lint OK        |
| 6. Contrôle qualité (agent `moni-qa-reviewer`)              | Fait : 5 passages, verdict final VALIDÉ (`docs/QA_AUDIT.md`)            |
| 7. Finalisation (docs, bilan)                               | À faire                                                                 |

## 1. Audit

### À conserver

- **Mode sans compte** : données locales (SQLite / IndexedDB via `BudgetRepository`), sauvegardes chiffrées `.moni`,
  transfert direct par QR (`src/features/transfer`), sans serveur. Sain, à garder tel quel.
- **Chiffrement de bout en bout de la synchro (format 1)** : `src/features/sync/domain/crypto` (HPKE, AES-256-GCM,
  journal signé des appareils, époques, enveloppes de clé, code de secours). Primitives éprouvées (@noble), vecteurs
  de test. Le serveur ne voit que des objets chiffrés et vérifie les signatures (`server/sync-core`).
- **Fusion à trois voies** (`src/features/sync/domain/merge.ts`) : par entité, pas un simple « le dernier gagne ».
- **Backend Supabase** (Paris) : schéma `sync` fermé à l'API (RLS, aucun droit `anon`/`authenticated`),
  Edge Function `sync`, transactions avec verrou sur la tête.
- **Isolation du réseau** : `src/services/backend` seul point réseau, lint + test de frontières.

### Problèmes identifiés

| #   | Problème                                                                                                                                                       | Gravité             | Décision                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------- |
| P1  | 2FA (TOTP) **obligatoire** : l'Edge Function refuse tout jeton non `aal2`                                                                                      | UX élevée           | Rendre facultative (§2.2)                                                                   |
| P2  | Ajout d'un appareil = QR depuis un autre appareil **ou** code de secours : complexe                                                                            | UX élevée           | Connexion = appareil ajouté (§2.3)                                                          |
| P3  | Pas de liste des appareils ni de **révocation** ; pas de rotation de clé côté client                                                                           | Sécurité élevée     | Implémenter (§2.4)                                                                          |
| P4  | Bouton « Synchroniser maintenant » ; pas de récupération périodique des modifications des autres appareils, pas de reprise sur erreur, pas d'indicateur d'état | UX/fiabilité élevée | Moteur de synchro automatique (§2.5)                                                        |
| P5  | Web : le PIN est redemandé **à chaque actualisation** (état de déverrouillage en mémoire seulement) ; PIN imposé au premier lancement                          | UX élevée           | Verrouillage facultatif + persistance par onglet (§2.6)                                     |
| P6  | Web : page Réglages (et autres pages) ouverte directement = **pas de bouton retour** vers le tableau de bord                                                   | UX élevée           | Retour systématique (§2.7)                                                                  |
| P7  | Déconnexion : les clés de l'appareil restent liées à l'ancien compte ; reconnexion avec un autre compte = état incohérent                                      | Fiabilité moyenne   | Lier l'état de synchro à l'utilisateur, l'oublier si l'utilisateur change                   |
| P8  | Récupération par code de secours sans délai ni alerte (SYNC_PROTOCOLE § 9.3)                                                                                   | Sécurité moyenne    | Alerte dans la liste des appareils (nouvel appareil visible) ; délai documenté comme limite |
| P9  | Edge Function connectée avec le rôle `postgres`                                                                                                                | Sécurité moyenne    | Documenté (action manuelle : rôle dédié)                                                    |
| P10 | Le service worker garde l'ancienne version jusqu'à fermeture de tous les onglets                                                                               | UX moyenne          | Proposer « Nouvelle version disponible » (agent A)                                          |

### Risques pour les données existantes

- Les comptes de bêta existants (TOTP imposé, données fictives) doivent continuer à fonctionner : migration douce,
  aucune suppression. Les budgets locaux ne sont jamais effacés par la refonte.
- Toute migration SQL doit être additive (colonnes/tables nouvelles), donc réversible par un simple `drop`.

## 2. Architecture cible

### 2.1 Principe

Deux modes indépendants sur une base commune (`BudgetRepository`, budget local toujours source de vérité sur
l'appareil) :

- **Mode A (sans compte)** : inchangé, plus le transfert QR conservé et accessible même connecté.
- **Mode B (avec compte)** : connexion classique ; la synchro chiffrée s'active et tourne seule.

### 2.2 2FA facultative

- Nouveaux comptes : pas de TOTP. Paramètres → Sécurité : activer / désactiver.
- Serveur : exige `aal2` **seulement si l'utilisateur a un facteur TOTP vérifié** (lu via l'API admin, petit cache).
- **Codes de récupération 2FA** : 10 codes générés à l'activation, stockés hachés (SHA-256, codes à haute entropie)
  dans une table additive ; un code utilisé retire le facteur TOTP (perte du téléphone) et prévient l'utilisateur.
- Migration : les comptes existants gardent leur TOTP (on ne retire jamais une protection en place) ; l'écran
  Sécurité leur indique qu'ils peuvent la désactiver.

### 2.3 Ajout automatique d'un appareil (comptes e-mail + mot de passe)

Modèle « clé de compte scellée par le mot de passe » (même famille que Bitwarden / 1Password, sans cryptographie
maison) :

- Du mot de passe, l'appareil dérive avec **scrypt** (sel = e-mail normalisé + constante Moni) deux secrets
  indépendants par HKDF : `authSecret` (envoyé à Supabase **à la place du mot de passe**, que le serveur ne voit
  donc jamais) et `wrapKey` (ne quitte jamais l'appareil).
- La **clé de secours** du compte (`RK`, 32 octets, celle du code de secours) est chiffrée par `wrapKey`
  (AES-256-GCM, données associées = identifiant du compte) et ce bloc opaque est stocké sur le serveur.
- Nouvel appareil : connexion → récupération du bloc → `RK` déchiffrée en mémoire → le parcours de récupération déjà
  testé (`RECOVERY_ADD_DEVICE` signé par la clé de secours) ajoute l'appareil → synchro. Aucun QR, aucun code.
- Changement de mot de passe (connecté) : le bloc est re-scellé avec le nouveau mot de passe.
- Mot de passe oublié : le bloc devient illisible (le serveur ne peut rien déchiffrer) → l'appareil déjà connecté
  le re-scelle, ou le code de secours sert une fois.
- Comptes Google (pas de mot de passe) : nouvel appareil = approbation depuis un appareil déjà connecté (demande
  relayée par le serveur, **code de vérification à 6 chiffres identique sur les deux écrans**) ou code de secours.
- Migration des comptes existants : à la connexion, essai avec `authSecret`, sinon avec l'ancien mot de passe puis
  bascule vers `authSecret` ; si l'appareil est déjà lié, rotation de la clé de secours et scellement.

### 2.4 Appareils : liste, déconnexion, révocation

- Paramètres → Sécurité → Appareils : liste issue du journal signé (date d'ajout, « cet appareil », mode d'ajout).
- Révocation : `REVOKE_DEVICE` + `ROTATE_EPOCH` (nouvelle clé de données remise aux seuls appareils restants et
  à la clé de secours). L'appareil révoqué perd ses sessions immédiatement et ne peut plus lire les versions
  futures. Limite documentée : ce qu'il a déjà téléchargé reste sur lui.
- Déconnexion : session Supabase fermée, état de synchro de l'appareil oublié ; le budget local reste (mode A).

### 2.5 Synchronisation automatique

- Déclencheurs : démarrage, retour au premier plan, quelques secondes après une modification, relevé périodique
  (≈ 60 s au premier plan), retour du réseau ; une seule synchro à la fois, file d'attente.
- Erreurs réseau : reprise avec attente exponentielle plafonnée ; les modifications restent locales en attendant.
- Conflits : fusion à trois voies par entité (déjà en place) ; stratégie par type documentée ; aucun écrasement
  aveugle.
- Indicateur discret : « à jour », « en attente (hors ligne) », « problème » ; plus de bouton obligatoire.

### 2.6 Verrouillage (PIN)

- Facultatif : plus imposé au premier lancement ; activable dans Paramètres → Sécurité. Les PIN existants restent.
- Verrouillage automatique configurable (immédiat, 1, 5, 15 min, 1 h) et bouton « Verrouiller maintenant ».
- Web : l'état « déverrouillé » est gardé dans `sessionStorage` (propre à l'onglet, effacé à sa fermeture) avec son
  échéance : une actualisation ne redemande plus le code. Limite honnête : sur le Web, les données locales ne sont
  pas chiffrées au repos ; le code protège l'accès à l'interface, pas contre qui lit le profil du navigateur.

### 2.7 Navigation

- Toute page secondaire a un retour ; si l'historique est vide (lien direct, actualisation), le retour mène au
  tableau de bord. Accès direct à l'accueil depuis les Réglages. Paramètres regroupés (Sécurité, Compte, Données,
  Informations).

## 3. Répartition (agents)

| Agent                        | Périmètre (fichiers)                                                                                                                                           | Interdit                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| A — UX/PIN/navigation        | `app/_layout.tsx`, `app/(tabs)/**`, `src/features/lock/**`, `src/features/settings/**`, `src/components/**`, `scripts/build-pwa.mjs`, `src/services/pwa/**`    | comptes, synchro, serveur |
| B — Comptes/sécurité/synchro | `src/features/account/**`, `src/features/sync/**`, `src/services/backend/**`, `server/**`, `supabase/**`, `app/moni-account.tsx`, `app/security.tsx` (nouveau) | fichiers de A             |
| QA — `moni-qa-reviewer`      | lecture seule, tests                                                                                                                                           | toute modification        |

Contrats entre A et B :

- `LockSettings` reste exporté par `@/features/lock/components/LockSettings`, sans prop obligatoire (B l'affiche dans
  la page Sécurité).
- B crée la route `app/security.tsx` ; A l'ajoute aux pages de `_layout.tsx` (titre « Sécurité ») et y mène depuis
  les Réglages.
- `useAccountAutoSync(ready: boolean)` garde sa signature ; B exporte `SyncIndicator`
  (`@/features/account/components/SyncIndicator`), placé à l'intégration.

## 4. Journal

- 14/12/2026 : branche créée, commit `7f7b119`, audit et architecture rédigés, agents A, B1 (auth/appareils) et
  B2 (moteur de synchro) lancés en parallèle (worktrees).
- Agent B2 terminé et intégré (`d71eabc`) : moteur `src/features/account/sync/*` (déclencheurs, file unique, backoff
  5 s→5 min, états), `SyncIndicator`, `docs/SYNC_CONFLITS.md`, correctif de fusion (catégorie de remplacement).
  428 tests OK. Points remontés : course dans `syncNow` (lecture puis `replaceAll` après le réseau) → transmis à B1 ;
  à brancher à l'intégration : `requestAccountSync()`/`restartAccountSync()` dans les écrans, placer `SyncIndicator`,
  vérifier qu'un `replaceAll` issu de la synchro ne relance pas une synchro inutile.
- Agent A terminé et intégré (`7ccd3b9`) : PIN facultatif (code existant conservé), délai 0/1/5/15/60 min (défaut
  5 min), « Verrouiller maintenant », session Web en `sessionStorage` (`{v, until}` seulement, ≤ 1 h), ancre `(tabs)`
  - « Accueil » quand l'historique est vide, Réglages réorganisés (Sécurité, Compte, Mes données avec QR, Budget…),
    bandeau « Nouvelle version disponible » (sw.js sans skipWaiting automatique). Après fusion : tsc, lint OK,
    454 tests OK. `app/security.tsx` est provisoire (remplacé par celui de B1). À reprendre à l'intégration :
    `TransferReceiveScreen` (`router.replace('/')` → `goHome()`), `CategoryScreen` (retour vers `/categories`),
    `CAHIER_DES_CHARGES.md` (« verrouillage après une minute »), « Effacer toutes mes données » garde le code.
- Agent B1 terminé et intégré (`57ade1b`, conflit `app/security.tsx` résolu en faveur de la vraie page) :
  2FA facultative (aal2 exigé seulement avec un facteur TOTP vérifié, cache 10 s), 10 codes de récupération 2FA
  (80 bits, SHA-256), scrypt N=2^15 r=8 p=1 → `authSecret` (« Mn1- » + base64url) et `wrapKey`, clé de secours
  scellée AES-256-GCM (objet type 5), demandes d'appareil pour comptes Google (engagement/révélation + code à
  6 chiffres), révocation = revoke + rotate dans un envoi, déconnexion = auto-retrait, état de synchro lié à
  l'utilisateur, correctif de course dans `syncNow`, `docs/SECURITE.md`. Migration additive
  `20261214170000_security.sql` (retour arrière documenté), appliquée seulement en local. e2e local : 25 vérifs OK.
- Intégration : indicateur dans Réglages → Compte, `goHome()` après réception QR, retour catégories,
  synchros d'après-action passées par le moteur (`requestAccountSync`), redémarrage du moteur après liaison.
- Audit QA n°1 (`docs/QA_AUDIT.md`) : NON VALIDÉ. Critique C1 (repli vers le mot de passe brut), Élevés E1
  (budget d'un autre utilisateur versé dans un compte) et E2 (actions bloquées derrière le moteur, pas de délai
  réseau), + M1–M3, F1–F8.
- Corrections (`eb33ae9`…`5e82a78`) : repli supprimé (comptes de bêta → « Mot de passe oublié »), propriétaire du
  budget local + choix explicite (fusionner / remplacer avec copie / annuler), délai 25 s par requête,
  `syncAfterChange` non bloquant, jonction par code de secours pendant une rotation, avertissement dernier
  appareil Google, PIN existant garde 60 s, synchro non relancée par son propre `replaceAll`, écritures sérialisées
  et fermées après `forget`, demandes d'appareil en compare-and-set + annulation serveur, `refreshSession` vérifié,
  mot de passe redemandé avant suppression, mise à jour PWA ≤ 1/jour, scrypt séquentiel. 556 tests, e2e local OK.
- Contre-audit n°2 : N1 (copie de « Remplacer » non restaurable) bloquant → corrigé avec N2–N6 (`f2f6ac8`…`18dd5e4`).
- Audit final n°3 : VALIDÉ ; M-a, M-b, F-a–F-e corrigés quand même (`dedae00`…`0403e7d`), vérification VALIDÉE.
  État final : 72 suites / 571 tests, tsc, lint, prettier, sync-edge-shared, e2e Supabase local OK.

## 5. Bilan

### Livré

Authentification classique (2FA facultative + codes de récupération), ajout d'appareil par simple connexion
(clé de secours scellée par le mot de passe, Supabase ne voit plus le mot de passe), demandes d'appareil avec code
à 6 chiffres pour les comptes Google, liste et révocation des appareils (rotation de clé), synchro automatique
(file unique, backoff, délais de 25 s, indicateur), choix explicite du budget au premier lien + copies de sécurité
restaurables, PIN facultatif sans redemande à l'actualisation, navigation sans impasse, mise à jour PWA proposée.
Mode sans compte et transfert QR inchangés. Docs : `docs/SECURITE.md` (menaces), `SYNC_PROTOCOLE.md`,
`SYNC_CONFLITS.md`, `COMPTES_MISE_EN_PLACE.md`, `QA_AUDIT.md`.

### Limites restantes

Relecture cryptographique du format 1 toujours requise avant données réelles ; scrypt (N=2^15) sous le minimum
OWASP, à mesurer sur un Android d'entrée de gamme ; pas de délai ni d'alerte push lors d'une récupération ; pas de
limite de débit sur la fonction `sync` ; la fonction utilise le rôle `postgres` ; Web : pas de trousseau, données
locales non chiffrées au repos ; demandes d'appareil visibles seulement quand Moni est ouvert ; les deux points
faibles de la dernière vérification QA.

### Déploiement (manuel, rien n'a été fait en production)

1. `npx supabase db push` : migrations `20261214170000_security`, `20261215120000_device_request_approving`,
   `20261215160000_device_request_reserved_at` (additives, retour arrière dans chaque fichier).
2. `npx supabase functions deploy sync` (après les migrations).
3. Nouveau build (tag de release) ; les données locales passent en v3 (ajout d'une table seulement).
4. Prévenir les bêta-testeurs : une fois « Mot de passe oublié » pour les comptes créés avant le 15/12/2026.
