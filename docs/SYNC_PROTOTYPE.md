# Prototype local de synchronisation : décisions d'implémentation

> **Statut (10 décembre 2026)** : prototype **local**, testé, **non branché à l'app**. Le format 1
> ([SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md)) reste un **brouillon** tant qu'un spécialiste en cryptographie ne l'a
> pas relu.

## 1. Ce qui ne doit recevoir aucune donnée réelle avant la relecture

- **Le format 1** : versions chiffrées, enveloppes de clé, journal des appareils, code de secours, appairage.
- **Le serveur de développement** (`server/sync-dev/`) : en mémoire, sans authentification de transport (HTTP
  simple), sans sauvegarde ni journalisation.
- **Le client de synchro** (`src/features/sync/services/`) : il exige
  `acknowledge: 'format-1-draft:fictitious-data-only'` pour démarrer.
- **Aucune version de l'app** (stores, Web) ne doit inclure la synchro. Un test le vérifie
  (`server/sync-dev/__tests__/boundaries.test.ts`).

Le jeu de données de démonstration est fictif. Chaque libellé finit par « (fictif) », ce qui permet de vérifier
que le serveur ne le stocke jamais en clair.

## 2. Frontières

| Couche      | Dossier                                                  | Réseau              | Rôle                                                                                            |
| ----------- | -------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------- |
| Chiffrement | `src/features/sync/domain/crypto/`                       | Non                 | Format 1, pur : pas d'horloge, pas d'aléa propre                                                |
| Contrat     | `src/features/sync/domain/api.ts`                        | Non                 | Routes, corps JSON, encodage strict (base64 pour le binaire, hexadécimal pour les identifiants) |
| Fusion      | `src/features/sync/domain/merge.ts`                      | Non                 | Fusion à trois voies, déjà en place                                                             |
| Client      | `src/features/sync/services/`                            | **Non**             | Création du compte, appairage, synchro ; ne parle qu'à une interface `SyncTransport`            |
| Transport   | `server/sync-dev/httpTransport.ts`, `memoryTransport.ts` | Oui (boucle locale) | Démo et tests seulement : **aucun transport dans l'app**                                        |
| Serveur     | `server/sync-dev/handler.ts` + `http.ts`                 | Boucle locale       | Stocke des objets opaques, vérifie ce qu'il peut sans aucun secret                              |

Le serveur vérifie, sans jamais pouvoir lire un budget :

- le journal signé, rejoué en entier à chaque ajout ;
- la signature des enveloppes de clé et des versions ;
- l'auteur de chaque version, qui doit être l'appareil connecté ;
- la chaîne des versions : numéro suivant et parent égal à la tête ;
- l'époque courante.

## 3. Décisions prises pour coder

1. **Confirmation d'appairage.** Le protocole ne disait pas comment le nouvel appareil vérifie qu'il rejoint le
   compte de l'appareil qui l'a scanné. Ajouts :
   - un secret de 32 octets dans le QR (offre de 186 octets) ;
   - une confirmation HMAC envoyée par l'appareil qui approuve.

   Détail et limite : [SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md) § 9.2. Question ajoutée pour la relecture (§ 14,
   n° 12).

2. **Connexion.** Elle suit SYNC_PROTOCOLE § 10 : défi de 32 octets à usage unique, valable 60 s, puis jeton de
   15 min.
   - Le nouvel appareil trouve son compte en demandant un défi pour son identifiant : le serveur répond avec le
     compte, et la confirmation d'appairage protège ce point.
   - L'appareil refuse un autre identifiant de serveur que celui attendu.
   - Un appareil retiré perd ses sessions immédiatement.
3. **API « v0 »**, en JSON :

   | Route                                                                | Rôle                                               |
   | -------------------------------------------------------------------- | -------------------------------------------------- |
   | `POST /v0/accounts`                                                  | création : genèse, enveloppe de secours, version 1 |
   | `POST /v0/auth/challenge`                                            | défi pour un appareil                              |
   | `POST /v0/auth/session`                                              | jeton de session contre la signature du défi       |
   | `GET`/`POST /v0/log`                                                 | lire ou ajouter des déclarations                   |
   | `GET /v0/wraps`                                                      | enveloppes de clé de l'appareil connecté           |
   | `GET /v0/pairing`                                                    | confirmation d'appairage de l'appareil connecté    |
   | `GET /v0/versions/head`, `GET /v0/versions/{n}`, `POST /v0/versions` | tête, lecture, envoi d'une version                 |

   L'ajout de déclarations exige la tête attendue : en cas de conflit, le serveur répond 409.

4. **Une version = le budget entier.** Le client ne télécharge que la tête. Le serveur garde les 10 dernières
   versions.
5. **Fusion.** Base = dernière version commune. Si les deux appareils ont modifié la même valeur, la version
   déjà sur le serveur l'emporte, ce qui fait converger les appareils, et le conflit est rendu à l'app.
   - Un appareil qui vient d'être relié et qui n'a pas de budget prend celui du serveur.
   - S'il en a un, les deux sont réunis et chaque divergence est signalée.
   - Si un autre appareil envoie entre-temps, le client relit, refusionne et réessaie (3 fois).
6. **Anti-retour en arrière.**
   - Le client garde tout le journal accepté, et ne demande que la suite.
   - Il refuse une tête de version plus ancienne, ou de même numéro mais différente.
   - Il vérifie le parent quand la nouvelle version suit directement la sienne.
7. **Ce que l'appareil garde** (`SyncStore`) : identifiants, clés, journal, clés de données, dernière version
   commune. Le prototype garde tout en mémoire.
8. **Exécution du serveur.** Node 24 exécute directement le TypeScript du dépôt. `server/register-ts.mjs` résout
   l'alias `@/` et les imports sans extension. Il n'y a aucune nouvelle dépendance.
   - Conséquence : le code partagé ne doit pas utiliser les propriétés de paramètre ni les `enum` de
     TypeScript, que Node ne sait pas exécuter. `ByteReader` a été adapté.
9. **Paiement hors champ.** Le serveur de développement laisse tout compte envoyer des versions (`canUpload`).
   La machine à états des droits ([DROITS_ABONNEMENT.md](DROITS_ABONNEMENT.md)) n'est pas encore branchée.

## 4. Bloqué, ou pas encore fait

| Point                                                 | Pourquoi                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Brancher l'app au réseau** (écrans, synchro réelle) | Trois raisons. (a) `AGENTS.md` et ESLint imposent « 0 appel réseau » : il faut ta décision pour un transport isolé dans `src/services/sync`, avec une exception limitée. (b) Le format est en brouillon : pas de vraies données. (c) Sur le Web, la CSP (`connect-src 'none'`) et la décision D13 (adresse séparée) |
| Clés dans le trousseau du téléphone                   | Il faut `expo-secure-store` (ou équivalent) et un build de développement, à faire au moment du branchement                                                                                                                                                                                                          |
| Récupération par le code de secours                   | Faite (route `/v0/recovery`, utilisateur connecté), ainsi que l'ajout par le mot de passe (§ 15) ; reste le délai et l'alerte (SYNC_PROTOCOLE § 9.3)                                                                                                                                                                |
| Retrait d'un appareil, rotation de la clé             | **Fait le 14/12/2026** : client (`revokeDevice`, `leave`, `changeRecovery`) et serveur ; voir SYNC_PROTOCOLE § 9.4 et 9.5                                                                                                                                                                                           |
| Persistance, hébergement                              | Serveur en mémoire ; base de données, sauvegardes et hébergeur (D9) à décider à l'étape 3 « réelle »                                                                                                                                                                                                                |
| Paiement                                              | Après la synchro, comme demandé                                                                                                                                                                                                                                                                                     |

## 5. Lancer et vérifier

```bash
npm run sync:demo
```

Ce script lance un serveur sur un port libre de la boucle locale et fait jouer deux appareils simulés :

- création du compte ;
- appairage par QR ;
- envoi, réception et fusion ;
- vérification que le serveur ne garde rien en clair.

```bash
npm run sync:server
```

Lance le serveur seul sur `127.0.0.1:8787`. Pour y faire jouer la démo :
`MONI_SYNC_DEV_URL=http://127.0.0.1:8787 npm run sync:demo`.

```bash
npx jest server/sync-dev src/features/sync
```

Lance les tests :

- parcours complet, en mémoire et par HTTP ;
- attaques : compte inventé par le serveur, déclaration falsifiée, version modifiée ou ramenée en arrière,
  session sans signature valide, défi d'un autre serveur ;
- frontières entre l'app, le serveur et le réseau.
