# Moni Sync : conception de la synchronisation entre appareils

_Rédigé le 10 décembre 2026, sur la base de `develop` (`67848bc`, contenu identique à la version 1.5.0 publiée)._
_Statut : **proposition**. Rien n'est déployé, aucun service n'est créé, aucun paiement n'existe._

Légende : **[F]** fait vérifié (dans le dépôt, sur le serveur ou dans une source citée), **[H]** hypothèse ou
estimation, **[R]** recommandation. Ce document n'est pas un avis juridique : les points juridiques sont des pistes à
faire valider (§ 9).

Ce document prolonge l'analyse non versionnée `docs/ANALYSE_MONETISATION.md` (9 décembre 2026) : il en reprend
l'option « Moni Sync » (synchro chiffrée de bout en bout), la vérifie contre le code actuel et la précise jusqu'au
niveau nécessaire pour commencer à coder.

> **Mise à jour du 10 décembre 2026** : les comptes, abonnements et droits d'accès sur iOS, Android et le Web sont
> étudiés en détail, sources officielles à l'appui, dans [COMPTES_ABONNEMENTS.md](COMPTES_ABONNEMENTS.md). Ce
> document fait foi sur ces sujets et remplace les § 3.5 et 4.6 ci-dessous là où ils divergent. Son § 7.6
> analyse le risque des clés sur le Web. Deux points du § 4.2 ont été changés le même jour (décisions D11 et
> D12) : les versions sont chiffrées en AES-256-GCM, et chaque appareil a sa propre clé de connexion. Le protocole
> détaillé (nonces, version du format, clés, appareils) est dans [SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md), qui fait
> foi sur les § 4.2 et 4.3 ci-dessous.

## 0. Résumé

1. **[F]** Moni est aujourd'hui 100 % locale : un seul état immuable (`BudgetState`), stocké en SQLite (iOS,
   Android) ou IndexedDB (Web), sans compte ni réseau. Le transfert entre appareils se fait par QR codes chiffrés et
   **remplace** toutes les données du récepteur.
2. **[R]** Moni Sync doit rester **facultatif** : sans activation, l'application ne fait aucune requête, comme
   aujourd'hui. Toutes les fonctions actuelles restent gratuites et hors ligne.
3. **[R]** Chiffrement **de bout en bout** : le serveur ne stocke que des instantanés chiffrés, numérotés, et ne peut
   ni lire ni fusionner les données. La fusion se fait **sur l'appareil**, à trois voies.
4. **[R]** Compte **sans e-mail obligatoire** : l'identité est une clé aléatoire de 256 bits créée sur le premier
   appareil. Le prix à payer : un **code de secours** à conserver. Sans lui et sans aucun appareil, les données du
   serveur sont irrécupérables, par conception (§ 4.2).
5. **[F]** Le VPS actuel (1 vCPU, 1 Go de RAM dont environ 250 Mo libres, partagé avec d'autres sites et
   d'autres administrateurs) **ne convient pas** à un service payant manipulant des données financières.
   **[R]** Prévoir un hébergement dédié dans l'UE.
6. **[F]** Paiement : sur iOS et Android, un abonnement débloqué dans l'application passe en principe par l'achat
   intégré du store, avec des exceptions qui dépendent du pays (§ 3.5). **[R]** Lancer d'abord une bêta gratuite,
   puis l'abonnement via les achats intégrés, une fois le statut juridique, les CGV et la déclaration de
   cryptologie réglés.
7. **Étape 1 réalisée dans cette branche** : un moteur de fusion à trois voies **pur et testé**
   (`src/features/sync/domain/merge.ts`). Il ne fait aucun appel réseau, ne change ni le stockage ni l'interface.

## 1. État des lieux

### 1.1 Stockage local [F]

| Élément                | Détail                                                                                                                                                | Où                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Interface unique       | `BudgetRepository` : `open`, `read`, `write(ChangeSet)`, instantanés de secours, `clearAll`                                                           | `src/services/storage/types.ts`                                              |
| iOS / Android          | SQLite `moni.db` (expo-sqlite, WAL), migrations versionnées par `PRAGMA user_version` (version 1)                                                     | `repository.native.ts`, `sqlite/migrations.ts`, `sqlite/sqliteRepository.ts` |
| Web                    | IndexedDB via Dexie, schéma version 1                                                                                                                 | `indexedDbRepository.ts`                                                     |
| Écritures              | `diffStates(previous, next)` calcule ajouts, modifications et suppressions élément par élément ; une transaction par écriture                         | `src/services/storage/diff.ts`                                               |
| Reprise après incident | 3 instantanés JSON « dernière version saine » ; une donnée illisible n'est jamais effacée automatiquement                                             | `persistence.ts`                                                             |
| Cycle de vie           | `budgetStore.commit(fn)` avec une fonction pure, sauvegarde groupée toutes les 300 ms, forcée au passage en arrière-plan ; `replaceAll` pour l'import | `src/services/store/budgetStore.ts`                                          |

### 1.2 Modèle de données [F]

`BudgetState` (`src/types/domain.ts`, `SCHEMA_VERSION = 1`) :

- **Collections avec identifiant** : `categories`, `rules` (récurrences), `txs` (opérations ponctuelles), `savings`
  (livrets, avec des `movements` imbriqués qui ont aussi un identifiant), `goals`. L'ordre des tableaux est
  conservé (colonne `position`).
- **Coches par clé d'occurrence** : `marks` (occurrences incluses dans le solde saisi) et `paid` (occurrences passées
  depuis), clés `idRègle|AAAA-MM` ou `t:idOpération` (`keys.ts`).
- **Réglages** : solde, date du solde, marge de sécurité, taux de comparaison, date de la dernière sauvegarde.
- Identifiants : 16 caractères tirés de 9 octets aléatoires (`src/utils/id.ts`), sauf les catégories par défaut qui
  ont des identifiants fixes (`logement`, `alimentation`…).
- Montants en centimes entiers ; dates au format `AAAA-MM-JJ`.

Ce qui **manque** pour synchroniser : aucun horodatage par élément, aucune trace des suppressions (suppression
physique), aucun identifiant d'appareil, aucun état de référence « dernier état synchronisé ».

Couplages qui comptent pour la fusion :

- `setBalance` remplace le solde et sa date, **réécrit `marks` et vide `paid`** (`budget/domain/actions.ts`).
- La mise à jour du solde d'un livret **absorbe les mouvements antérieurs** à la nouvelle date
  (`savings/domain/actions.ts`).
- Supprimer une catégorie **réaffecte** ses règles et opérations ; supprimer une règle ou une opération retire ses
  clés de `marks` et `paid`.

### 1.3 Import, export et transfert [F]

- Sauvegarde `.moni` : Argon2id (t = 2, m = 19 456 Kio) + XChaCha20-Poly1305, en-tête authentifié
  (`backup/domain/crypto.ts`). Exports JSON et CSV en clair. Toute donnée importée passe par `sanitizeState`
  (validation, limites, réparation des références).
- Transfert par QR : état compressé (deflate) puis chiffré avec un code à usage unique de 10 caractères (50 bits),
  découpé en trames de 600 caractères (`transfer/domain/payload.ts`, `frames.ts`). La réception **remplace** toutes
  les données de l'appareil.

### 1.4 Plateformes [F]

- **Android** : builds EAS ; la permission `INTERNET` est **bloquée** dans les builds de production
  (`app.config.ts:38`).
- **iOS** : supporté par le code, aucun build automatisé dans la CI.
- **Web (PWA)** : https://moni.ydeloustal.fr ; `connect-src 'none'` dans la CSP (`scripts/build-pwa.mjs:104`).
- **ESLint** interdit `fetch`, `XMLHttpRequest`, `WebSocket` et `EventSource` (`eslint.config.js:35`).
- Verrouillage : code à 6 chiffres, secrets dans Keychain/Keystore (`expo-secure-store`), `localStorage` sur le
  Web.

### 1.5 Infrastructure disponible [F]

- Un VPS loué chez PulseHeberg (Nice) : Debian 12, **1 vCPU, 1 Go de RAM (environ 250 Mo disponibles), 15 Go de
  disque utilisés à 68 %**, nginx, MariaDB 10.11, PHP 8.6, Node 24. Il est **partagé** avec d'autres sites et
  d'autres personnes y ont des droits d'administration. Les sauvegardes HostKeep sont locales,
  gardées 7 jours, sans copie hors du serveur.
- CI GitHub Actions : `checks` et `build-web` sur les PR, publication sur étiquette, retour arrière manuel.
- Aucun code serveur dans le dépôt.

### 1.6 État du dépôt au moment de l'analyse [F]

- `main` : aucun commit depuis la 1.5.0 ; `develop` a le même contenu (un commit de fusion en plus).
- PR #28 (documentation légale et confidentialité) : **fusionnée dans `main`** le 10 décembre 2026, mais pas encore
  dans `develop`. Cette branche part donc de la politique de confidentialité **avant** sa mise à jour.

## 2. Changements nécessaires

| Zone                   | Changement                                                                                                                                                                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domaine (pur)          | Fusion à trois voies (**fait**) ; enveloppe chiffrée versionnée ; hiérarchie de clés ; code de secours ; vérification de la chaîne de versions.                                                                                                    |
| Stockage               | Migration SQLite v2 et Dexie v2 : table de l'**état de référence** (dernier état synchronisé), métadonnées de synchro (version, empreinte, identifiant d'appareil). Procédure de migration testée dans les deux sens (ancienne app, nouvelle app). |
| Store                  | `budgetStore` : déclencher la synchro après `flush()` et au retour au premier plan ; nouvelle opération « fusionner » à côté de `replaceAll`, avec annulation possible.                                                                            |
| Réseau                 | Un seul module autorisé à appeler le réseau (`src/services/sync/`), règle ESLint adaptée ; `INTERNET` autorisée sur Android (permission globale, pour tous les utilisateurs) ; CSP Web limitée au domaine de l'API si la synchro Web est retenue.  |
| Interface              | Activer la synchro, afficher et confirmer le code de secours, appairer un appareil (QR), liste et retrait des appareils, état de la synchro, conflits, suppression du compte, abonnement.                                                          |
| Backend                | API minimale (§ 4.5), base de métadonnées, stockage des instantanés chiffrés, limitation de débit, validation des achats.                                                                                                                          |
| Hébergement            | Serveur ou PaaS dédié dans l'UE, sous-domaine d'API, TLS, pare-feu, mises à jour, supervision.                                                                                                                                                     |
| Bases de données       | PostgreSQL (ou SQLite répliqué) : comptes, appareils, versions, droits d'abonnement. Les instantanés sont des blobs chiffrés.                                                                                                                      |
| Sauvegardes            | Sauvegardes chiffrées hors site, restaurations testées ; durée de conservation alignée sur la suppression de compte.                                                                                                                               |
| Déploiements           | CI du backend (tests, image), déploiement contrôlé, migrations de base versionnées ; builds iOS dans la CI ; bêta TestFlight et test fermé Google Play.                                                                                            |
| Documentation et légal | Politique de confidentialité, mentions légales, `NETWORK_AUDIT.md`, README, écran Confidentialité (« Aucune connexion » devient « aucune connexion tant que la synchro n'est pas activée »), CGU et CGV, fiches des stores.                        |

## 3. Comparaison des choix

### 3.1 Compte par e-mail ou identifiant sans e-mail

| Critère                   | E-mail + mot de passe (ou lien magique)                                       | Clé aléatoire sans e-mail **[R]**                    |
| ------------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------- |
| Données personnelles      | E-mail, souvent nominatif                                                     | Aucune, hors métadonnées techniques                  |
| Récupération              | Par e-mail, mais **ne rend pas la clé de chiffrement** si la synchro est E2EE | Code de secours ou appareil déjà appairé             |
| Risque de prise de compte | Hameçonnage, réutilisation de mot de passe                                    | Vol du code de secours ou d'un appareil déverrouillé |
| Infrastructure            | Envoi d'e-mails (prestataire, SPF/DKIM), réinitialisations                    | Aucune                                               |
| Expérience                | Familière                                                                     | Inhabituelle : il faut expliquer le code de secours  |

Avec un chiffrement de bout en bout, l'e-mail ne permet **pas** de récupérer les données : il faut de toute façon
une clé ou un code. **[R]** Compte par clé, e-mail **facultatif** plus tard pour les alertes de sécurité et les
reçus. Si le paiement Web passe par un « marchand de référence » (§ 3.5), celui-ci collecte l'e-mail de son côté.

### 3.2 Chiffrement de bout en bout ou côté serveur

| Critère                       | Côté serveur (chiffrement au repos)                          | De bout en bout **[R]**                                         |
| ----------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------- |
| Qui peut lire les données     | L'exploitant, un administrateur, un attaquant sur le serveur | Seuls les appareils de l'utilisateur                            |
| Fusion                        | Sur le serveur, simple                                       | Sur l'appareil (fait dans cette branche)                        |
| Récupération sans code        | Possible                                                     | Impossible par conception                                       |
| Fonctions serveur (stats, IA) | Possibles                                                    | Impossibles, et c'est voulu                                     |
| Cohérence avec Moni           | Contredit « tes données restent à toi »                      | Conforme                                                        |
| Conséquence d'une fuite       | Données financières et notes exposées                        | Métadonnées seulement (tailles, dates, IP, statut d'abonnement) |

**[R]** De bout en bout, avec un code de secours. Le Web pose une limite propre (§ 4.6).

### 3.3 Fusion, conflits et suppressions

| Approche                                                                         | Avantages                                                                                         | Limites                                                                                    |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| « Le dernier qui écrit gagne » sur l'état entier                                 | Trivial                                                                                           | **Perd** les modifications de l'autre appareil : inacceptable pour des données financières |
| **Fusion à trois voies d'instantanés** (base = dernier état synchronisé) **[R]** | Aucun changement de schéma ; fusion champ par champ ; compatible E2EE ; testable en fonction pure | Conflits réels tranchés par une règle déterministe ; il faut garder la base sur l'appareil |
| Journal d'opérations                                                             | Fusion fine, historique                                                                           | Refonte du store ; chaque action devient une opération versionnée                          |
| CRDT (bibliothèque type Automerge ou Yjs)                                        | Convergence garantie, temps réel                                                                  | Dépendance structurante, refonte du stockage, taille des données, migration lourde         |

La fusion se fait seulement sur la dernière version du serveur : le serveur refuse une écriture qui ne part pas
de sa version actuelle (contrôle de concurrence optimiste). L'appareil en retard télécharge, fusionne, puis
réessaie. Il n'y a donc jamais deux fusions concurrentes à réconcilier, ce qui garantit la convergence sans CRDT.

Règles retenues (implémentées et testées, § 4.4) : fusion champ par champ ; suppression contre modification →
**on garde la version modifiée** (rien ne disparaît en silence) ; suppression contre absence de changement →
suppression ; conflits réels → règle déterministe et **liste des conflits** rendue à l'interface.

### 3.4 Authentification et hébergement

| Option d'authentification                                          | Pour                                                                        | Contre                                                                                                          |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Clé de compte + signature d'un défi** (maison, minimale) **[R]** | Aucune donnée personnelle ; aucun secret réutilisable stocké sur le serveur | Code à écrire et à faire relire ; dépendance `@noble/curves` (même auteur que les bibliothèques déjà utilisées) |
| Passkeys (WebAuthn)                                                | Très bonne expérience, résistant à l'hameçonnage                            | Ne fournit pas la clé de chiffrement (l'extension PRF n'est pas disponible partout) ; module natif              |
| Fournisseur (Firebase Auth, Supabase Auth, Auth0…)                 | Rapide à intégrer                                                           | E-mail obligatoire en pratique, sous-traitant supplémentaire, souvent hors UE, dépendance                       |
| Serveur d'identité auto-hébergé (Keycloak, Ory)                    | Standard                                                                    | Lourd pour le besoin, exploitation importante                                                                   |

| Option d'hébergement                                     | Coût mensuel **[H]** | Pour                                          | Contre                                                         |
| -------------------------------------------------------- | -------------------- | --------------------------------------------- | -------------------------------------------------------------- |
| VPS actuel                                               | 0 €                  | Déjà là                                       | **À écarter** (§ 1.5) : partagé, sous-dimensionné, tiers admin |
| **Petit serveur dédié dans l'UE** (2 vCPU, 4 Go) **[R]** | 5 à 20 €             | Maîtrise, coût faible                         | Tout l'exploitation est pour toi                               |
| PaaS français ou européen avec base managée              | 15 à 50 €            | Sauvegardes et mises à jour de la base gérées | Dépendance, coût                                               |
| BaaS (Supabase, Firebase)                                | 0 à 25 €             | Très rapide                                   | Couple l'authentification et les données au fournisseur        |

**[R]** API en TypeScript (types et vecteurs de test partagés avec l'application), PostgreSQL, conteneur unique,
sur un serveur dédié ou un PaaS dans l'UE, avec un contrat de sous-traitance (article 28 du RGPD).

### 3.5 Modèle de paiement selon les plateformes

| Plateforme | Règle du store (à vérifier au moment de la publication)                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS        | **[F]** Les fonctions débloquées dans l'app passent par l'achat intégré (règle 3.1.1). Une app multiplateforme peut honorer un abonnement acheté ailleurs **si** il est aussi proposé en achat intégré (3.1.3(b)). Sur la vitrine américaine, des liens vers un paiement externe sont permis depuis mai 2025. Ailleurs, l'interdiction de rediriger vers un paiement externe reste la règle, avec des droits spécifiques par région (UE notamment) à étudier. |
| Android    | **[F]** Google Play Billing par défaut. Depuis le 30 juin 2026 (États-Unis, EEE, Royaume-Uni), frais de service de 10 % sur les abonnements pour le premier million de dollars, plus 5 % de frais de facturation si l'on utilise la facturation Google ; facturation alternative et liens externes possibles dans ces régions via des programmes dédiés. Les sources divergent sur les taux exacts dans l'EEE.                                                |
| Web        | Libre : Stripe (TVA, factures et litiges à ta charge) ou un **marchand de référence** (Paddle, Stripe Managed Payments…) qui vend en son nom, collecte la TVA européenne et émet les factures, contre une commission plus élevée.                                                                                                                                                                                                                             |

| Modèle                             | Pour                                                             | Contre                                                         |
| ---------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------- |
| **Abonnement à Moni Sync** **[R]** | Le prix couvre un coût réel et récurrent (serveur, exploitation) | Achats intégrés, validation serveur, suivi des renouvellements |
| Achat unique de la synchro         | Simple pour l'utilisateur                                        | Coût d'exploitation sans fin pour un revenu unique             |
| Dons                               | Aucune contrainte de store forte                                 | Revenu faible et incertain ; ne finance pas un service         |

**[R]** Lier le droit d'accès à l'identifiant de compte aléatoire (champ `appAccountToken` côté Apple,
`obfuscatedAccountId` côté Google), le vérifier sur le serveur, et ne jamais conditionner les fonctions locales.

## 4. Architecture recommandée

### 4.1 Vue d'ensemble

```
Appareil A                          Serveur (UE)                        Appareil B
──────────                          ────────────                        ──────────
BudgetState (SQLite)                comptes : id aléatoire, clé          BudgetState
état de référence (base)            publique de signature, appareils     état de référence
clés (Keychain / Keystore)          versions : n°, empreinte, blob       clés
      │                             chiffré (opaque), taille, date            │
      │  1. GET /version  ───────────────►                                    │
      │  2. si en retard : télécharger, déchiffrer, vérifier la chaîne,       │
      │     fusionner (base, local, distant)                                  │
      │  3. PUT /version (n° attendu) ───►  409 si quelqu'un est passé avant  │
      │                                     → recommencer en 1                │
```

### 4.2 Clés : création, stockage, sauvegarde, récupération, rotation

- **Création** : au premier appareil, une **clé racine** de 256 bits tirée du générateur aléatoire du système
  (`expo-crypto`) et un **identifiant de compte** aléatoire de 128 bits, sans lien avec la clé.
- **Dérivation** (HKDF-SHA-256, déjà disponible dans `@noble/hashes`) : une clé de chiffrement des instantanés
  (XChaCha20-Poly1305, comme aujourd'hui) et une graine de signature Ed25519 pour l'authentification. Le serveur
  ne connaît que la **clé publique** : une fuite de sa base ne donne aucun secret réutilisable. **Remplacé** (décisions D11 et D12) : voir [SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md), avec AES-256-GCM,
  une clé de données par époque et une clé de connexion propre à chaque appareil.
- **Stockage sur l'appareil** : Keychain (iOS) et Keystore (Android) via `expo-secure-store`, accessibles seulement
  appareil déverrouillé et **exclus des sauvegardes système**. Sur le Web : voir § 4.6.
- **Sauvegarde par l'utilisateur** : un **code de secours** (la clé racine encodée en base 32 avec somme de
  contrôle, environ 55 caractères en groupes) affiché une fois à l'activation, à imprimer ou à ranger dans un
  gestionnaire de mots de passe. L'activation n'est terminée qu'après la saisie de deux groupes du code.
- **Récupération** :
  - nouvel appareil, un ancien est disponible → **appairage par un seul QR** (clé chiffrée avec un code à usage
    unique, logique déjà présente dans `transfer/`) ;
  - aucun appareil disponible → saisie du code de secours ;
  - ni appareil ni code → les données du serveur sont **irrécupérables**. Les sauvegardes `.moni` restent un
    filet de sécurité indépendant, à rappeler à l'activation.
- **Option écartée en version 1** : un « coffre » sur le serveur contenant la clé chiffrée par une phrase de
  passe. Une fuite du serveur permettrait d'attaquer les phrases de passe hors ligne ; à réexaminer avec des
  paramètres Argon2 nettement plus forts que ceux des sauvegardes actuelles.
- **Retrait d'un appareil perdu ou volé (version 1)** : nouvelle clé racine, nouveau chiffrement de l'état,
  révocation des jetons de l'appareil retiré, nouvel appairage des autres appareils. Simple et sûr, mais pénible à
  plus de trois appareils.
- **Version 2** : une paire de clés X25519 par appareil et une clé de données enveloppée pour chaque appareil, ce
  qui rend la rotation transparente et ouvre le partage de budget.

### 4.3 Format des versions

Chaque version poussée est un instantané `BudgetState` compressé puis chiffré. Les données associées
authentifiées contiennent l'identifiant de compte, le numéro de version, l'empreinte de la version parente, la
version du schéma et l'identifiant de l'appareil auteur. L'appareil refuse une version dont le numéro recule ou
dont la chaîne ne descend pas de la dernière version qu'il connaît : un serveur compromis ne peut ni rejouer une
ancienne version ni en inventer une. Le serveur garde les **N dernières versions** (par exemple 10) pour
permettre un retour arrière après une mauvaise fusion.

### 4.4 Fusion sur l'appareil (étape 1, réalisée)

`mergeStates(base, local, remote, { prefer })` dans `src/features/sync/domain/merge.ts` : fonction pure, sans
horloge, sans aléa, sans stockage.

| Données                                                     | Règle                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Éléments des collections                                    | Fusion **champ par champ** à trois voies. Les deux côtés changent le même champ différemment : la valeur du côté `prefer` est gardée et un conflit `edit-edit` est signalé.                                                                                                                         |
| Suppression d'un côté                                       | Si l'autre côté n'a pas touché l'élément : supprimé. S'il l'a modifié : **gardé** (version modifiée), conflit `edit-delete`.                                                                                                                                                                        |
| Ajouts                                                      | Gardés des deux côtés (identifiants aléatoires distincts).                                                                                                                                                                                                                                          |
| Ordre                                                       | L'ordre du côté qui l'a changé ; si les deux l'ont changé, celui de `prefer`. Les éléments ajoutés de l'autre côté sont insérés après leur prédécesseur.                                                                                                                                            |
| Solde du compte (`balance`, `balanceDate`, `marks`, `paid`) | Traités comme un **bloc** : si un seul côté a saisi un nouveau solde, son bloc est gardé entier (les coches faites de l'autre côté sur l'ancien solde sont abandonnées, conflit `balance`). Si les deux l'ont fait, le solde à la date la plus récente gagne. Sinon, fusion clé par clé des coches. |
| Livrets (`balance`, `balanceDate`, `movements`)             | Même logique de bloc. Les mouvements ajoutés de l'autre côté après la nouvelle date sont conservés ; ceux qui tombent avant (donc censés être absorbés dans le solde saisi) sont abandonnés et signalés (`savings-balance`).                                                                        |
| `lastBackupAt`                                              | La date la plus récente.                                                                                                                                                                                                                                                                            |
| Références                                                  | Une opération ou règle qui pointe vers une catégorie supprimée passe sans catégorie (conflit `reference`) ; les coches d'une règle ou opération supprimée sont retirées.                                                                                                                            |
| Versions de schéma différentes                              | Refus (erreur) : il faut d'abord mettre l'application à jour.                                                                                                                                                                                                                                       |
| Pas de base (premier appairage)                             | Union des deux états, conflits signalés pour chaque divergence.                                                                                                                                                                                                                                     |

Propriétés vérifiées par les tests (`src/features/sync/domain/__tests__/merge.test.ts`, 27 tests) : 20 cas
écrits à la main, puis 500 scénarios aléatoires construits avec les vraies actions du domaine (ajouts,
modifications, suppressions, nouveaux soldes, livrets, catégories, objectifs), sur lesquels :

- un changement d'un seul côté est repris exactement, et le même changement des deux côtés ne crée pas de
  conflit ;
- le résultat est déterministe, ne modifie jamais les entrées et passe la validation `sanitizeState` sans être
  modifié par elle ;
- aucun ajout n'est perdu, et seul ce qu'un côté a supprimé sans que l'autre le modifie disparaît ;
- inverser les deux appareils (et la préférence) donne le même état ;
- les 5 types de conflit apparaissent au moins une fois, ce qui montre que les scénarios les exercent.

Ce que ces tests ne couvrent pas : l'ergonomie des conflits (aucun écran), les données réelles d'utilisateurs,
et tout ce qui touche au réseau, aux clés et au stockage (étapes 2 à 4).

### 4.5 Serveur

- `POST /comptes` (identifiant, clé publique), `POST /session` (défi signé, jeton court), `GET /version`,
  `GET /versions/{n}`, `PUT /versions` (numéro attendu, sinon 409), `GET/DELETE /appareils`, `DELETE /compte`
  (suppression immédiate des blobs, purge des sauvegardes à échéance fixe), `POST /abonnement/verifier`.
- Taille maximale d'une version (par exemple 5 Mo), limitation de débit par compte et par IP, **aucune
  journalisation du contenu des requêtes**, adresses IP conservées le moins longtemps possible.
- Le serveur ne déchiffre rien : il ne peut pas valider le contenu. Toute validation se fait sur l'appareil
  (`sanitizeState` après déchiffrement).

### 4.6 Web

**[F]** Sur le Web, les secrets sont dans `localStorage` (`secureStorage.web.ts`) et le code est servi par le
serveur à chaque chargement : un serveur compromis pourrait servir un code qui lit les données et la clé. Le
chiffrement de bout en bout y est donc **plus faible** que sur mobile. **[R]** Pas de synchro Web au lancement ;
ensuite, un « appareil compagnon » relié depuis un mobile, sur une adresse séparée, avec les limites détaillées
dans [COMPTES_ABONNEMENTS.md](COMPTES_ABONNEMENTS.md) § 7.6.

## 5. Modèle de menaces

Biens à protéger : données de budget et notes, clés, métadonnées de compte, droits d'abonnement, disponibilité
des données.

| Menace                                                          | Mesure                                                                                               | Risque résiduel                                                   |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Fuite ou intrusion sur le serveur, administrateur curieux       | E2EE ; clé publique seulement ; aucun contenu journalisé                                             | Métadonnées : fréquence d'usage, tailles, IP, statut d'abonnement |
| Serveur qui rejoue une ancienne version ou fourche l'historique | Version et empreinte parente dans les données authentifiées ; l'appareil refuse un recul             | Déni de service (le serveur peut refuser de servir)               |
| Écoute réseau                                                   | TLS + chiffrement applicatif                                                                         | Métadonnées de trafic                                             |
| Téléphone volé ou perdu                                         | Verrouillage par code existant ; clés liées à l'appareil ; retrait et rotation (§ 4.2)               | Données lisibles si l'appareil est déverrouillé                   |
| Vol du code de secours                                          | Avertissements à l'activation ; rotation possible                                                    | Accès complet tant que le code n'est pas changé                   |
| Hameçonnage de l'appairage                                      | QR à usage unique, durée courte, confirmation sur l'appareil existant                                | Utilisateur qui scanne un QR envoyé par un tiers                  |
| Code Web modifié côté serveur                                   | Pas de synchro Web au lancement ; ensuite appareil compagnon limité (`COMPTES_ABONNEMENTS.md` § 7.6) | À traiter avant toute synchro Web                                 |
| Bug de fusion qui perd des données                              | Fonction pure testée ; conflits listés ; N versions sur le serveur ; instantanés locaux ; annulation | Erreur logique non couverte par les tests                         |
| Perte de toutes les clés                                        | Code de secours ; appareils multiples ; sauvegardes `.moni`                                          | Perte définitive des données du serveur (par conception)          |
| Abus (stockage, inscriptions en masse)                          | Taille maximale, limitation de débit, droits d'abonnement                                            | Coût d'exploitation                                               |
| Chaîne d'approvisionnement (dépendances)                        | Bibliothèques auditées (`@noble/*`), versions figées, revue des mises à jour                         | Compromission en amont                                            |
| Second administrateur ou voisin sur un serveur partagé          | Serveur dédié (§ 3.4)                                                                                | Accès de l'hébergeur                                              |

## 6. Feuille de route

| Étape | Contenu                                                                                                                                                                       | Prérequis avant de passer à la suite                                                                                    |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1     | **Fait** : conception et fusion pure testée                                                                                                                                   | Relecture de ce document ; choix du modèle de compte et de l'hébergeur                                                  |
| 2     | Domaine pur sans réseau. Partie cryptographique **préparée en brouillon** le 10/12/2026 ([SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md), `src/features/sync/domain/crypto/`)          | Relecture d'un spécialiste en cryptographie, puis gel du format 1                                                       |
| 3     | Stockage : migration v2 (état de référence, métadonnées), tests de migration et de retour arrière ; « fusionner un fichier .moni » hors ligne pour éprouver la fusion en vrai | Tests sur appareils réels, sauvegarde préalable automatique avant chaque fusion                                         |
| 4     | Serveur prototype local (conteneur), API documentée, tests d'intégration et d'entrées malveillantes                                                                           | Hébergement dédié choisi, contrat de sous-traitance, plan de sauvegarde et de reprise                                   |
| 5     | Client de synchro isolé, bêta fermée **gratuite** (TestFlight, test fermé Google), sur l'infrastructure dédiée                                                                | Politique de confidentialité et mentions à jour, suppression de compte, déclaration ANSSI à vérifier, fiches des stores |
| 6     | Abonnement par achats intégrés, validation serveur                                                                                                                            | Statut d'entreprise, CGV, facturation et TVA, médiation de la consommation, conditions des stores acceptées             |
| 7     | Option : synchro Web, puis partage de budget (clés par appareil)                                                                                                              | Réponse au risque du code Web servi par le serveur                                                                      |

## 7. Coûts, limites et risques

| Poste                                      | Estimation **[H]**                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Hébergement dédié + sauvegardes hors site  | 10 à 50 € par mois                                                                            |
| Comptes développeur                        | Apple 99 $ par an ; Google Play 25 $ une fois                                                 |
| Commissions                                | 10 à 15 % sur mobile selon les programmes ; 5 à 10 % pour un marchand de référence sur le Web |
| Relecture de sécurité externe du protocole | Quelques milliers d'euros                                                                     |
| Conseil juridique (CGV, RGPD, statut)      | Quelques centaines à quelques milliers d'euros                                                |
| Temps d'exploitation                       | Astreinte informelle, mises à jour, réponses aux utilisateurs                                 |

- **Sécurité** : un service en ligne est attaquable 24 h sur 24 ; la cryptographie maison doit être relue ; la
  synchro Web est plus faible.
- **Confidentialité** : la promesse « aucune connexion » devient « aucune connexion tant que tu n'actives pas la
  synchro » ; la permission `INTERNET` s'applique à tous les utilisateurs Android ; les métadonnées existent.
- **Exploitation** : sauvegardes, supervision, incidents, notifications de violation de données (72 h), support.
- **Dépendance** : stores (règles et commissions qui changent, comme en 2025 et 2026), hébergeur, bibliothèques
  d'achats intégrés (modules natifs, build de développement nécessaire).
- **Limites de la fusion actuelle** : sans horodatage, un vrai conflit est tranché par une règle et non par « la
  modification la plus récente » ; les coches faites sur un ancien solde sont abandonnées quand l'autre appareil
  saisit un nouveau solde.

## 8. Recommandations de décisions à prendre

1. Modèle de compte : clé sans e-mail (recommandé) ou e-mail obligatoire.
2. Hébergeur dédié dans l'UE et budget mensuel acceptable.
3. Statut juridique pour encaisser (micro-entreprise ou autre), préalable à toute offre payante.
4. Plateformes au lancement de la synchro : Android et iOS seulement (recommandé), Web plus tard, en appareil
   compagnon (`COMPTES_ABONNEMENTS.md` § 7.6.4).

## 9. Validations professionnelles et informations nécessaires

Ce qui suit n'est pas un avis juridique.

- **RGPD** : rôle de responsable de traitement pour les métadonnées de compte ; registre des traitements ; base
  légale (exécution du contrat) ; durées de conservation ; sous-traitants (hébergeur, marchand de référence, stores)
  et transferts hors UE ; nécessité éventuelle d'une analyse d'impact (données financières, même chiffrées) ;
  procédure de violation de données.
- **Statut et facturation** : immatriculation, TVA (franchise en base ou non, guichet unique OSS pour les ventes
  à des particuliers de l'UE si tu vends en direct), factures. La publication anonyme permise aux particuliers
  (LCEN, art. 1-1, II) ne s'appliquera plus à une activité professionnelle.
- **Consommation** : CGV, droit de rétractation pour un service numérique, résiliation de l'abonnement,
  information précontractuelle, désignation d'un médiateur de la consommation.
- **Suppression de compte** : exigée dans l'application par Apple (règle 5.1.1(v)) et, chez Google, dans
  l'application **et** via une page Web indiquée dans la fiche « Sécurité des données ». Préciser ce qui est
  supprimé tout de suite et ce qui disparaît des sauvegardes à échéance.
- **Stores** : règles d'achat intégré et de liens externes par pays au moment de la publication ; fiches de
  confidentialité (Apple) et « Sécurité des données » (Google) à refaire.
- **Cryptologie** : en France, la fourniture d'un moyen de cryptologie est en principe soumise à déclaration
  auprès de l'ANSSI, sauf exception du décret 2007-663 ; vérifier le régime applicable (classement « grand
  public » notamment) **dès maintenant**, puisque les sauvegardes `.moni` sont déjà chiffrées. Répondre aussi
  correctement au questionnaire d'export d'Apple.
- **Assurance** : responsabilité civile professionnelle pour un service payant (à évaluer).

## Sources consultées le 10 décembre 2026

- Apple, [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) (3.1.1, 3.1.3(b),
  5.1.1(v)) ; synthèses de la mise à jour de mai 2025 :
  [iClarified](https://www.iclarified.com/97192/apple-updates-app-store-rules-to-allow-external-purchase-links-in-us),
  [Michael Tsai](https://mjtsai.com/blog/2025/05/02/app-review-guidelines-updated-for-epic-anti-steering/).
- Google, [Expanded billing choice and lower fees on Google Play](https://android-developers.googleblog.com/2026/06/play-expanded-billing.html)
  (juin 2026) ; [conditions d'accès dans l'EEE](https://support.google.com/googleplay/android-developer/answer/14659200?hl=en) ;
  [exigences de suppression de compte](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en).
- ANSSI, [Contrôle relatif à un moyen de cryptologie](https://cyber.gouv.fr/controle-relatif-un-moyen-de-cryptologie) ;
  [décret 2007-663](https://www.legifrance.gouv.fr/loda/id/JORFTEXT000000646995).
- Serveur : relevés en lecture seule du 9 et du 10 décembre 2026 (ressources, sites, sauvegardes HostKeep).
