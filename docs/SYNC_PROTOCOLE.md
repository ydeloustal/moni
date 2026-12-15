# Moni Sync : protocole cryptographique, format 1 (brouillon)

_Rédigé le 10 décembre 2026, complété le 14 décembre 2026 (§ 9.3 à 9.5 côté client, § 15 et § 16). Statut :
**brouillon non figé**. Ce document, le code de
`src/features/sync/domain/crypto/` et ses vecteurs de test peuvent encore changer. **Aucune mise en service avant
la relecture d'un spécialiste en cryptographie** (§ 14). Rien n'est branché au réseau ni au stockage._

Ce document précise ce que [SYNC_CONCEPTION.md](SYNC_CONCEPTION.md) (§ 4.2 et 4.3) et
[COMPTES_ABONNEMENTS.md](COMPTES_ABONNEMENTS.md) (§ 7.6 et 11.1) laissaient ouvert, avec les décisions du
10 décembre 2026 :

- **D11** : les versions de données sont chiffrées en **AES-256-GCM**.
- **D12** : chaque appareil a **sa propre clé de connexion**, au lieu d'une clé dérivée de la clé racine.
- La synchro Web reste **différée**. Le protocole est conçu pour qu'un navigateur puisse un jour garder ses clés
  non exportables (Web Crypto), sans changer le format.

Légende : **[C]** vérifié (source ou test), **[H]** hypothèse, **[R]** recommandation, **[Q]** question pour la
relecture cryptographique (§ 14).

## 1. Objectifs et limites

**Ce que le protocole doit garantir** :

1. Le serveur ne peut ni lire les budgets ni les modifier sans que les appareils s'en aperçoivent.
2. Seuls les appareils approuvés par un appareil déjà membre (ou par le code de secours) reçoivent la clé.
3. Un appareil retiré ne peut plus lire les données écrites **après** son retrait.
4. Le serveur ne peut ni rejouer une ancienne version, ni réécrire l'historique des appareils, sans être détecté.
5. Les appareils et les navigateurs peuvent tous lire le même format.

**Ce qu'il ne garantit pas** :

- Ni la disponibilité ni la fraîcheur : le serveur peut refuser de répondre ou cesser d'envoyer les nouveautés.
- Il ne cache pas les **métadonnées** : taille, fréquence et date des envois, nombre d'appareils, adresses IP.
- Il ne protège pas un appareil compromis **pendant** qu'il est déverrouillé.
- Le retrait d'un appareil n'efface pas ce qu'il a déjà lu.
- Il ne règle pas le risque propre au Web (code fourni par le serveur) : voir `COMPTES_ABONNEMENTS.md` § 7.6.

## 2. Primitives (suite 1)

| Usage                    | Primitive                                                               | Référence                   |
| ------------------------ | ----------------------------------------------------------------------- | --------------------------- |
| Chiffrement des versions | AES-256-GCM, nonce de 96 bits, étiquette de 128 bits                    | NIST SP 800-38D             |
| Dérivation               | HKDF-SHA-256                                                            | RFC 5869                    |
| Hachage                  | SHA-256                                                                 | FIPS 180-4                  |
| Signature                | ECDSA P-256 avec SHA-256, signature brute `r ‖ s` de 64 octets          | FIPS 186-5, RFC 6979        |
| Envoi d'une clé          | HPKE mode « base », DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-256-GCM | RFC 9180 (suite 0x0010/1/2) |
| Clé secrète dérivée      | Réduction d'une sortie HKDF de 48 octets modulo l'ordre de la courbe    | FIPS 186-5, annexe A.2.1    |

**Pourquoi P-256** :

- **[C]** Web Crypto sait signer et faire un échange de clés en P-256 avec des clés non exportables. Le test
  `webcrypto.test.ts` le vérifie pour Node.
- **[H]** C'est aussi la courbe des puces de sécurité des téléphones (Secure Enclave, Android Keystore). Une
  version ultérieure pourrait y garder les clés d'appareil. À confirmer dans la documentation d'Apple et
  d'Android.

**Bibliothèques** :

- `@noble/ciphers` 2.4.0 pour AES-GCM, `@noble/hashes` 2.4.0 pour HKDF et SHA-256, et `@noble/curves` 2.4.0
  pour P-256, ajoutée le 10/12/2026 dans la version qui va avec `@noble/hashes` 2.4.0.
- C'est du JavaScript pur, identique sur iOS, Android et le Web, sans code natif : aucun build de développement
  n'est nécessaire.

**Règles d'implémentation [R]** :

- Une clé ne sert qu'à un seul usage : on ne signe jamais avec une clé d'échange.
- Toutes les données authentifiées ou signées sont **binaires et canoniques** (pas de JSON) : entiers en gros
  boutiste, champs de taille fixe, une seule longueur variable par objet.
- Les signatures sont **exclues des empreintes** qui chaînent les objets. Une signature ECDSA modifiée par un
  tiers reste valide (malléabilité) : elle ne doit pas pouvoir changer l'identité d'un objet.
- La vérification ECDSA accepte les deux valeurs possibles de `s`. Web Crypto produit les deux, et `@noble/curves`
  n'accepte par défaut que la plus petite : le code passe `lowS: false` à la vérification. **[C]** testé.
- Le domaine ne tire **aucun aléa** lui-même. Les octets aléatoires (clés, nonces, éphémères) sont fournis par
  l'appelant, ce qui rend le code pur et les vecteurs reproductibles. **[R]** L'appelant (étape 4) utilise le
  générateur du système. La documentation d'`expo-crypto` indique que `getRandomBytes` peut se rabattre sur
  `Math.random` en développement : un test devra le vérifier.
- Une erreur de déchiffrement ou de signature renvoie le même message, quelle que soit sa cause.

## 3. Identifiants et clés

| Élément                                | Taille    | Créé par                                 | Conservé                                              | Connu du serveur ?             |
| -------------------------------------- | --------- | ---------------------------------------- | ----------------------------------------------------- | ------------------------------ |
| `account_id`                           | 16 octets | Premier appareil, au hasard              | Appareils, serveur                                    | Oui                            |
| `RK`, clé de secours                   | 32 octets | Premier appareil, au hasard              | **Nulle part** : montrée une fois, en code de secours | Non                            |
| Paires de secours (signature, échange) | P-256     | Dérivées de `RK` (§ 5)                   | Recalculées depuis le code quand il le faut           | Clés publiques seulement       |
| `device_id`                            | 16 octets | Chaque appareil, au hasard               | Appareil, serveur                                     | Oui                            |
| Paire de signature de l'appareil       | P-256     | L'appareil, au hasard                    | Trousseau de l'appareil                               | Clé publique seulement         |
| Paire d'échange de l'appareil          | P-256     | L'appareil, au hasard                    | Trousseau de l'appareil                               | Clé publique seulement         |
| `DK_e`, clé de données de l'époque `e` | 32 octets | L'appareil qui ouvre l'époque, au hasard | Appareils actifs ; envoyée chiffrée (§ 8)             | Non : seulement ses enveloppes |

Une **époque** est la période pendant laquelle une même clé de données sert. On passe à la suivante quand un
appareil est retiré ou quand le code de secours change (§ 9).

Sur iOS et Android, les clés secrètes sont rangées par `expo-secure-store`, dans le Keychain ou le Keystore. **[H]**
Elles sont lues en mémoire JavaScript pour signer : ce ne sont pas des clés liées au matériel. Sur le Web, plus
tard, ce seront des clés Web Crypto non exportables.

## 4. Version du format

Chaque objet binaire commence par le même préfixe de 7 octets :

| Champ            | Taille | Valeur                                                                                                                                |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `magic`          | 4      | `MNSY` (`4d 4e 53 59`)                                                                                                                |
| `format_version` | 1      | `1`                                                                                                                                   |
| `object_type`    | 1      | `1` version, `2` déclaration, `3` enveloppe de clé, `4` offre d'appairage, `5` clé scellée (§ 15), `6` clé de secours partagée (§ 17) |
| `suite`          | 1      | `1` (§ 2)                                                                                                                             |

**Règles** :

- **[R]** Un lecteur **refuse** toute version de format, toute suite ou tout type inconnu. Il ne tente jamais une
  lecture « au mieux ».
- Le préfixe fait partie des données authentifiées ou signées : on ne peut pas le modifier sans casser l'objet.
- **Évolution** :
  - chaque appareil annonce dans sa fiche (`max_format`, § 7.1) la plus haute version qu'il sait lire ;
  - un futur format 2 sera activé par une déclaration dédiée (type réservé `7`), seulement quand **tous** les
    appareils actifs le savent lire ;
  - après cette déclaration, les appareils refusent toute nouvelle version écrite en format 1 : on ne peut pas
    forcer un retour à l'ancien format.
- **Tant que le format 1 est en brouillon**, ses vecteurs peuvent changer sans changer le numéro. Une fois figé
  après la relecture, toute modification imposera un nouveau numéro.
- Les sauvegardes `.moni` (XChaCha20-Poly1305) et le stockage local ne changent pas. Rien n'est encore conservé
  dans ce format, donc aucune migration n'est nécessaire à cette étape.

## 5. Code de secours et clés de secours

**Contenu** : `0x01` (version du code) ‖ `RK` (32 octets) ‖ somme de contrôle (2 octets), soit 35 octets.

- La somme de contrôle vaut les 2 premiers octets de `SHA-256("MNSY/1/recovery-code" ‖ 0x01 ‖ RK)`.
- Les 280 bits sont écrits en **base 32 de Crockford** : 56 caractères, affichés en 14 groupes de 4 séparés par
  des tirets.
- **Lecture** :
  - majuscules et minuscules sont acceptées, espaces et tirets ignorés ;
  - `O` est lu comme `0`, `I` et `L` comme `1`, `U` est refusé ;
  - une longueur, un caractère, une version ou une somme de contrôle invalide donne une erreur précise. Un tel
    message ne révèle rien : le code est vérifié sur l'appareil.
- **[C]** testé : une faute de frappe sur un caractère est détectée (la somme de contrôle de 16 bits laisse passer
  une erreur sur 65 536).

**Clés de secours** (déterministes, recalculables depuis le code) :

- signature : `p256.utils.randomSecretKey(HKDF-SHA-256(RK, sel vide, "MNSY/1/recovery-sign", 48))` ;
- échange : la même chose avec `"MNSY/1/recovery-kem"`.

Leurs clés publiques sont inscrites dans le journal des appareils (§ 7). Le serveur retrouve le compte à partir de
la clé publique de signature de secours. Il n'a donc jamais besoin de `account_id` pour une récupération, ni d'une
valeur qu'on pourrait deviner.

**[R]** `RK` n'est **jamais enregistrée en clair** :

- ni sur le serveur, ni sur les appareils ;
- elle est montrée une fois à la création, puis à chaque renouvellement (§ 9.3) ;
- l'appareil l'efface de la mémoire aussitôt que possible. **[H]** JavaScript ne garantit pas cet effacement.
- **Exception (14/12/2026)** : pour un compte e-mail + mot de passe, le serveur garde `RK` **chiffrée par une
  clé dérivée du mot de passe** (§ 15). Il ne peut pas l'ouvrir ; un nouvel appareil de l'utilisateur, oui.

## 6. Version de données (type 1)

| Champ              | Taille   | Contenu                                                                       |
| ------------------ | -------- | ----------------------------------------------------------------------------- |
| préfixe            | 7        | § 4, `object_type = 1`                                                        |
| `account_id`       | 16       |                                                                               |
| `epoch`            | 4        | Époque de la clé de données utilisée (≥ 1)                                    |
| `version_number`   | 4        | 1 pour la première, puis +1                                                   |
| `parent_hash`      | 32       | Empreinte de la version parente ; 32 zéros pour la version 1                  |
| `schema_version`   | 2        | Version de `BudgetState` (aujourd'hui 1)                                      |
| `content_type`     | 1        | `1` = JSON UTF-8 de `BudgetState`, non compressé                              |
| `author_device_id` | 16       | Appareil qui a écrit la version                                               |
| `nonce`            | 12       | Nonce AES-GCM, aléatoire                                                      |
| `ciphertext`       | variable | AES-256-GCM(`DK_epoch`, `nonce`, données associées = les 94 octets ci-dessus) |
| `signature`        | 64       | ECDSA de l'auteur sur tout ce qui précède                                     |

- **Empreinte de version** : `SHA-256(en-tête ‖ ciphertext)`, sans la signature.
- **À la lecture**, l'appareil vérifie dans l'ordre :
  1. le préfixe ;
  2. `account_id` ;
  3. que l'auteur est un appareil actif pendant l'époque `epoch` (§ 7.3) ;
  4. la signature ;
  5. le déchiffrement.

  Ensuite, hors de ce module, il vérifie que `version_number` avance et que `parent_hash` descend de la dernière
  version connue (`SYNC_CONCEPTION.md` § 4.3).

- **Taille** : refus au-delà de 16 Mio.

### 6.1 Gestion des nonces

- **[R]** Chaque chiffrement d'une version utilise un **nouveau nonce de 96 bits tiré au hasard** par le
  générateur du système. On n'utilise pas de compteur : plusieurs appareils écrivent avec la même clé sans se
  coordonner, et un compteur se répéterait.
- **Limite** : la probabilité que deux nonces aléatoires se répètent avec une même clé reste négligeable tant
  que le nombre de chiffrements est très inférieur à 2^32. La recommandation NIST SP 800-38D (§ 8.3) plafonne
  l'usage d'une clé à 2^32 chiffrements avec des nonces aléatoires (référence non relue le 10/12/2026).
  - Le champ `version_number` fait 32 bits : un compte ne peut pas dépasser 2^32 versions, quelle que soit
    l'époque.
  - En pratique, une version par synchronisation représente quelques milliers par an.
  - **[R]** Garde-fou côté client (étape 4) : ouvrir une nouvelle époque dès qu'une clé a chiffré 2^24 versions.
    La probabilité de collision reste alors inférieure à 2^-49.
- **Enveloppes de clé** : HPKE dérive une clé et un nonce uniques d'une **nouvelle clé éphémère** à chaque
  envoi, et chaque contexte HPKE ne chiffre qu'un message. Aucun nonce n'est à gérer.
- **Déclarations d'appareil** : elles sont signées, pas chiffrées. Pas de nonce.
- **[Q]** AES-GCM-SIV ou XChaCha20 supporteraient mieux une répétition de nonce, mais Web Crypto ne les propose
  pas (D11). Faut-il dériver une sous-clé par version, avec un sel aléatoire de 32 octets dans l'en-tête, pour
  supprimer cette limite ?

## 7. Journal des appareils (type 2)

Le serveur conserve une **liste chaînée de déclarations signées**. Chaque appareil la rejoue et en déduit seul
qui est membre. Le serveur ne peut donc pas ajouter un appareil à son insu.

### 7.1 Fiche d'appareil (147 octets, incluse dans d'autres objets)

`device_id` (16) ‖ clé publique de signature (65, non compressée) ‖ clé publique d'échange (65) ‖ `max_format` (1).

Aucun nom ni modèle d'appareil n'y figure. **[R]** Un nom lisible pourra être ajouté plus tard, chiffré avec la
clé de données.

### 7.2 Format d'une déclaration

| Champ         | Taille   | Contenu                                                       |
| ------------- | -------- | ------------------------------------------------------------- |
| préfixe       | 7        | `object_type = 2`                                             |
| `account_id`  | 16       |                                                               |
| `seq`         | 4        | 0, 1, 2…                                                      |
| `prev_hash`   | 32       | Empreinte de la déclaration précédente ; zéros pour `seq = 0` |
| `kind`        | 1        | Type de déclaration (tableau suivant)                         |
| `created_at`  | 8        | Secondes depuis 1970, horloge de l'appareil, **indicatif**    |
| `signer_kind` | 1        | `1` appareil, `2` clé de secours                              |
| `signer_id`   | 16       | `device_id` du signataire ; zéros pour la clé de secours      |
| `body_length` | 2        |                                                               |
| `body`        | variable |                                                               |
| `signature`   | 64       | ECDSA du signataire sur tout ce qui précède                   |

**Empreinte** : `SHA-256` de tout ce qui précède la signature.

| `kind` | Nom                   | Contenu (`body`)                                                                                | Signée par                             |
| ------ | --------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1      | `GENESIS`             | Fiche du premier appareil, clés publiques de secours (2 × 65), époque `1`, engagement de `DK_1` | L'appareil de la fiche                 |
| 2      | `ADD_DEVICE`          | Fiche du nouvel appareil                                                                        | Un appareil actif                      |
| 3      | `RECOVERY_ADD_DEVICE` | Fiche du nouvel appareil                                                                        | La clé de secours                      |
| 4      | `REVOKE_DEVICE`       | `device_id` retiré                                                                              | Un appareil actif ou la clé de secours |
| 5      | `ROTATE_EPOCH`        | Nouvelle époque (`e + 1`), engagement de la nouvelle clé                                        | Un appareil actif                      |
| 6      | `CHANGE_RECOVERY`     | Nouvelles clés publiques de secours (2 × 65)                                                    | Un appareil actif                      |
| 7      | réservé               | Passage à un nouveau format (§ 4)                                                               | —                                      |

**Engagement de clé** : `SHA-256("MNSY/1/dk-commit" ‖ account_id ‖ epoch ‖ DK_epoch)`. Il permet à chaque appareil
de vérifier qu'il a reçu la même clé que les autres. AES-GCM ne garantit pas seul qu'un texte chiffré ne s'ouvre
qu'avec une seule clé.

### 7.3 Règles de validation (fonction `replayDeviceLog`)

1. `seq` commence à 0 et se suit sans trou. `prev_hash` correspond à l'empreinte précédente. `account_id`, le
   format et la suite sont les mêmes partout.
2. `GENESIS` est la déclaration 0, et n'existe qu'à cet endroit.
3. Le signataire est un appareil **actif à ce moment-là**, ou la clé de secours **en vigueur**, selon ce que le
   type autorise. La signature est vérifiée avec sa clé publique.
4. Un `device_id` n'est jamais réutilisé, même après un retrait. Les clés publiques doivent être des points valides
   de la courbe.
5. `REVOKE_DEVICE` et `CHANGE_RECOVERY` imposent une **rotation** : tant qu'un `ROTATE_EPOCH` n'a pas suivi, seuls
   `REVOKE_DEVICE`, `CHANGE_RECOVERY`, `RECOVERY_ADD_DEVICE` et `ROTATE_EPOCH` sont admis. Un journal qui se
   termine avec une rotation en attente est « incomplet » : un appareil peut le lire, mais pas écrire.
6. `ROTATE_EPOCH` annonce exactement l'époque suivante.
7. `created_at` n'est pas vérifié : le domaine n'a pas d'horloge, et celle d'un appareil n'est pas fiable.

Le résultat donne :

- les appareils, chacun actif ou retiré, avec un indicateur « ajouté par le code de secours » ;
- les clés publiques de secours en vigueur ;
- l'époque courante et son engagement ;
- pour chaque époque, les appareils qui y ont été actifs ;
- la tête du journal (`seq` et empreinte).

**Anti-retour en arrière** : chaque appareil garde la dernière tête acceptée. Un nouveau journal doit la contenir
à la même position (`extendsHead`). Sinon, le serveur a réécrit l'histoire : l'appareil refuse et alerte.
**Limite** : un serveur peut toujours **retenir** les nouvelles déclarations. Ce n'est détectable que par une
absence de nouveautés.

## 8. Enveloppe de clé (type 3)

| Champ              | Taille | Contenu                                       |
| ------------------ | ------ | --------------------------------------------- |
| préfixe            | 7      | `object_type = 3`                             |
| `account_id`       | 16     |                                               |
| `epoch`            | 4      | Époque de la clé envoyée                      |
| `recipient_kind`   | 1      | `1` appareil, `2` clé de secours              |
| `recipient_id`     | 16     | `device_id`, ou zéros pour la clé de secours  |
| `sender_device_id` | 16     | Appareil qui envoie                           |
| `enc`              | 65     | Clé éphémère HPKE                             |
| `ciphertext`       | 48     | `DK_epoch` (32) + étiquette (16)              |
| `signature`        | 64     | ECDSA de l'expéditeur sur tout ce qui précède |

- HPKE mode base, avec pour `info` les 60 premiers octets (du préfixe à `sender_device_id`) et des données
  associées vides.
- **Pourquoi signer l'enveloppe** : en mode base, HPKE n'authentifie pas l'expéditeur. Le serveur connaît la clé
  publique d'échange du destinataire. Sans signature, il pourrait fabriquer une enveloppe contenant **une clé
  choisie par lui**, puis lire ce que l'appareil chiffrerait avec. La signature d'un appareil actif pendant
  l'époque l'en empêche. **[Q]** Fallait-il plutôt utiliser le mode « auth » de HPKE ?
- **À la réception**, l'appareil vérifie :
  - que l'expéditeur a été actif pendant l'époque ;
  - la signature ;
  - le déchiffrement ;
  - puis l'**engagement** de l'époque inscrit dans le journal.

## 9. Cycle de vie des clés

### 9.1 Création du compte et de la clé de données (premier appareil)

1. Tirer `account_id`, `RK`, `DK_1` et les deux paires de l'appareil.
2. Dériver les clés de secours de `RK`.
3. Signer `GENESIS` (fiche, clés publiques de secours, époque 1, engagement de `DK_1`).
4. Chiffrer `DK_1` pour la clé de secours (enveloppe signée par l'appareil).
5. Chiffrer l'état courant en version 1.
6. Afficher le code de secours. **Depuis le 15/12/2026**, l'appareil garde `RK` dans son stockage sécurisé
   (§ 17) au lieu de l'oublier.
7. Envoyer le tout au serveur en une seule opération, avec `RK` partagée sous `DK_1` (§ 17).

### 9.2 Ajout d'un appareil par QR (appairage)

> **15/12/2026** : plus proposé par aucun écran (le QR est réservé au transfert local du mode sans compte,
> `ARCHITECTURE_CLES_COMPTE.md` § 4.4). Le code et ses tests restent une version, puis seront supprimés.

1. Le nouvel appareil N crée ses paires de clés et un **secret d'appairage** aléatoire de 32 octets. Il affiche
   une **offre d'appairage** (type 4) : le préfixe, sa fiche et ce secret, soit 186 octets.
2. Un appareil actif A la scanne. Le QR est un canal direct entre deux écrans, que le serveur ne peut pas
   modifier. A demande à l'utilisateur de confirmer.
3. A signe `ADD_DEVICE(N)` et chiffre `DK_e` pour N (enveloppe signée). Il calcule une **confirmation**
   `HMAC-SHA-256(K, "MNSY/1/pairing-confirm" ‖ account_id ‖ empreinte de ADD_DEVICE(N))`, avec
   `K = HKDF(secret, sel vide, "MNSY/1/pairing-key", 32)`. Il envoie les trois.
4. N se connecte (§ 10), récupère le journal et vérifie qu'il contient bien **sa propre fiche**, ajoutée par un
   appareil actif. Il vérifie ensuite la confirmation, puis ouvre l'enveloppe.

**Pourquoi la confirmation** (ajoutée le 10/12/2026 avec le prototype local) : N apprend son compte par le
serveur. Sans elle, un serveur malhonnête pourrait recopier la fiche publique de N dans un compte qu'il contrôle
et y envoyer N, qui chiffrerait alors ses données avec une clé choisie par le serveur. Le secret ne passe que
par le QR : le serveur ne peut pas calculer la confirmation. Limite : quelqu'un qui photographie le QR **et**
contrôle le serveur pourrait la calculer.

Moni Web suivra le même parcours le jour venu : le navigateur affiche le QR et le téléphone le scanne
(`COMPTES_ABONNEMENTS.md` § 7.6.4).

### 9.3 Récupération par le code de secours (iOS et Android seulement)

1. Lire le code, dériver les clés de secours. Le serveur retrouve le compte par la clé publique de signature de
   secours.
2. N crée ses paires de clés et signe `RECOVERY_ADD_DEVICE(N)` avec la clé de secours. Il peut y joindre
   `REVOKE_DEVICE` pour les appareils perdus.
3. **[R]** Côté serveur (étape 3) :
   - prévenir les appareils actifs ;
   - imposer un **délai** (par exemple 72 heures) avant de fournir l'enveloppe de secours et les versions, sauf
     si un appareil actif confirme ;
   - un appareil actif peut refuser en retirant N.
4. N ouvre l'enveloppe de secours de l'époque courante et vérifie son engagement. Si des appareils ont été
   retirés, N **ouvre une nouvelle époque** (§ 9.5).

Sans appareil ni code (ni mot de passe, § 15), les données du serveur sont irrécupérables, par conception.

**État du code (14/12/2026)** :

- **[C]** Route `POST /v0/recovery` (utilisateur connecté, son propre compte) ; le client
  (`joinWithRecoveryKey`) signe `RECOVERY_ADD_DEVICE` et ouvre l'enveloppe de secours de l'époque courante.
- **[C]** Le serveur ne renvoie que les enveloppes de secours **de la clé en vigueur** : celles des époques
  antérieures au dernier `CHANGE_RECOVERY` sont écartées (l'ancien code n'ouvre plus rien de ce qu'il sert).
  Le client ignore une enveloppe d'une époque passée qu'il ne sait pas ouvrir, pas celle de l'époque courante.
- **Non fait** : le délai et l'alerte du point 3. Ils restent une limite (docs/SECURITE.md). Atténuation : le
  nouvel appareil apparaît dans la liste des appareils, marqué « ajouté avec le mot de passe ou le code de
  secours », et peut être retiré.

**Renouveler le code de secours**, depuis un appareil actif :

1. Tirer une nouvelle `RK` et en dériver les nouvelles clés de secours.
2. Signer `CHANGE_RECOVERY`, puis faire une rotation (§ 9.5). L'enveloppe de secours n'existe que pour la
   nouvelle époque. **[C]** Les deux déclarations, les enveloppes et le nouveau bloc scellé (§ 15) partent
   dans **un seul** ajout au journal : le serveur remplace le bloc en même temps (il le supprime si l'ajout
   n'en contient pas), jamais sans changement de clé de secours.
3. **[R]** Le serveur efface les enveloppes de secours des époques précédentes : l'ancien code n'ouvre alors plus
   rien de ce que garde le serveur.

### 9.4 Retrait d'un appareil

Depuis un appareil actif, ou avec le code de secours : `REVOKE_DEVICE(X)`, puis une rotation (§ 9.5).

- Le serveur refuse X dès que la déclaration est enregistrée.
- **Limite** : X garde ce qu'il avait déjà lu, et les clés des époques passées.

**[C] Codé le 14/12/2026, complété le 15/12/2026** (`syncClient.revokeDevice`) : `REVOKE_DEVICE(X)`,
`CHANGE_RECOVERY` (X connaissait `RK`, § 17) et `ROTATE_EPOCH` sont signés et envoyés **dans le même ajout**
(pas d'état intermédiaire), avec le nouveau bloc scellé (mot de passe exigé si le compte en a un) et la
nouvelle `RK` partagée sous la nouvelle clé, avec les enveloppes de la nouvelle clé pour les seuls
appareils restants et pour la clé de secours. La synchronisation suivante, lancée aussitôt par l'app, réécrit
le budget dans la nouvelle époque. Testé : X est refusé (`revoked`), ses sessions tombent, aucune enveloppe de
la nouvelle époque ne lui est destinée, et sa clé d'époque 1 n'ouvre pas la version suivante.

**Départ volontaire** (déconnexion, `leave`) : l'appareil signe son propre `REVOKE_DEVICE`, puis oublie ses clés.
Retiré, il ne peut plus signer la rotation : **le premier appareil actif qui se synchronise la termine**
(`completeRotation`), y compris un appareil ajouté ensuite par la clé de secours (`RECOVERY_ADD_DEVICE` reste
admis pendant une rotation en attente, § 7.3).

### 9.5 Rotation de la clé de données

L'appareil qui fait la rotation :

1. Tire `DK_{e+1}` et signe `ROTATE_EPOCH(e+1, engagement)`.
2. Chiffre `DK_{e+1}` pour **chaque appareil actif** et pour la **clé de secours en vigueur**. C'est possible
   sans connaître `RK`, grâce à la clé publique d'échange de secours.
3. Chiffre à nouveau l'état courant dans une nouvelle version de l'époque `e + 1`.
4. Envoie le tout en une seule opération. Le serveur l'accepte seulement si la tête du journal n'a pas bougé :
   sinon, l'appareil recommence après relecture.

**[C] Côté client** (`rotate`) : l'ajout est refusé (409) si le journal a bougé ; le client relit et
recommence (3 essais). La nouvelle version n'est pas dans le même envoi : la synchronisation suivante réécrit
la tête dès qu'elle est dans une époque plus ancienne que l'époque courante. Entre les deux, les appareils
lisent la tête avec l'ancienne clé, qu'ils ont déjà.

**Déclencheurs** :

- un retrait d'appareil ;
- un changement de code de secours ;
- le garde-fou des 2^24 versions (§ 6.1) ;
- **[R]** éventuellement une rotation périodique, par exemple annuelle.

### 9.6 Renouvellement des clés d'un appareil

Pas de type dédié dans le format 1 :

1. L'appareil se crée une nouvelle fiche (nouvel identifiant et nouvelles paires).
2. Il signe `ADD_DEVICE` avec son ancienne clé.
3. Il se retire avec `REVOKE_DEVICE(ancienne fiche)`.
4. Il fait la rotation avec la nouvelle clé.

Usage : soupçon de fuite, ou réinstallation.

## 10. Connexion au serveur (D12)

**[R]** Défini ici, codé à l'étape 3 :

1. Le serveur envoie un défi aléatoire de 32 octets.
2. L'appareil signe avec sa clé de signature :
   `"MNSY/1/auth" ‖ account_id ‖ device_id ‖ longueur (1 octet) ‖ identifiant du serveur (UTF-8) ‖ défi`.
   L'appareil refuse un défi qui annonce un autre identifiant de serveur que celui attendu.
3. Le serveur vérifie la signature avec la clé publique du journal, et que l'appareil est actif.
4. Il délivre alors un jeton de session court.

Une `RK` volée ne suffit pas à se connecter. Il faut passer par `RECOVERY_ADD_DEVICE`, qui est visible des autres
appareils et soumis au délai.

## 11. Ce que voit le serveur

- **Il voit** :
  - les identifiants de compte et d'appareils ;
  - les clés publiques ;
  - le journal des appareils, avec ses dates indicatives ;
  - les numéros d'époque et de version ;
  - les tailles et les heures d'envoi ;
  - les adresses IP.
- **Il voit aussi (14/12/2026)** : le bloc scellé de la clé de secours (§ 15, opaque), les demandes d'appareil
  (fiches publiques, nonces, état, § 16), et les empreintes SHA-256 des codes de récupération 2FA ; depuis le
  15/12/2026, la clé de secours partagée (§ 17, opaque, avec son numéro d'époque).
- **Il ne voit pas** : le contenu des budgets, les clés de données, la clé de secours ni les clés secrètes des
  appareils, **ni le mot de passe** (il reçoit `authSecret`, § 15).

## 12. Correspondance avec le code

Tout est dans `src/features/sync/domain/crypto/`. C'est du code pur : sans réseau, sans stockage, sans horloge,
et sans aléa propre.

| Fichier            | Rôle                                                             |
| ------------------ | ---------------------------------------------------------------- |
| `bytes.ts`         | Lecture et écriture binaires strictes                            |
| `format.ts`        | Préfixe commun, constantes, étiquettes                           |
| `primitives.ts`    | AES-256-GCM, HKDF, SHA-256, ECDSA et ECDH P-256 (sur `@noble/*`) |
| `hpke.ts`          | HPKE mode base, un seul message (RFC 9180)                       |
| `recoveryCode.ts`  | Code de secours, clés de secours                                 |
| `deviceKeys.ts`    | Paires d'appareil, fiche, offre d'appairage                      |
| `envelope.ts`      | Versions de données (§ 6)                                        |
| `keyWrap.ts`       | Enveloppes de clé et engagement (§ 8)                            |
| `deviceLog.ts`     | Déclarations, rejeu du journal, anti-retour en arrière (§ 7)     |
| `pairing.ts`       | Confirmation d'appairage (§ 9.2)                                 |
| `auth.ts`          | Message signé de connexion (§ 10)                                |
| `passwordKeys.ts`  | `authSecret` et `wrapKey` dérivés du mot de passe (§ 15)         |
| `recoverySeal.ts`  | Clé de secours scellée par le mot de passe (§ 15)                |
| `deviceRequest.ts` | Engagement et code à 6 chiffres des demandes d'appareil (§ 16)   |

## 13. Vecteurs et tests

- **HPKE** : vérifié avec les vecteurs officiels de la RFC 9180, annexe A.3.1 (même construction, en AES-128-GCM).
  La suite AES-256-GCM utilisée par Moni passe par le même code.
- **Web Crypto** (`webcrypto.test.ts`, implémentation de Node) :
  - déchiffrement d'une version ;
  - vérification croisée des signatures dans les deux sens, y compris les `s` élevés ;
  - même secret ECDH avec des clés non exportables.
- **Vecteurs de Moni** : `__tests__/vectors.v1.json`, produits à partir d'un aléa fixe. Ils permettront de vérifier
  une autre implémentation (serveur, Web Crypto). Ils restent en **brouillon** jusqu'au gel du format.

## 14. Relecture cryptographique : à faire avant toute mise en service

Je ne peux pas faire réaliser cette relecture moi-même. Le choix du spécialiste et son coût te reviennent.

**Périmètre** : ce document, `src/features/sync/domain/crypto/` et ses tests, et le modèle de menaces
(`SYNC_CONCEPTION.md` § 5, `COMPTES_ABONNEMENTS.md` § 7.6).

**Livrable attendu** : un rapport écrit, puis une contre-vérification des corrections.

**Questions précises** :

1. Nonces aléatoires AES-GCM, avec le garde-fou de 2^24 versions par clé : suffisant, ou faut-il dériver une
   sous-clé par version (§ 6.1) ?
2. L'engagement `SHA-256` de la clé dans le journal compense-t-il l'absence d'engagement de clé d'AES-GCM ?
3. HPKE en mode base + signature ECDSA de l'enveloppe, plutôt que le mode « auth » (§ 8).
4. Clés de secours de signature et d'échange dérivées de la même `RK` par HKDF, avec des étiquettes distinctes,
   puis réduction FIPS 186-5 A.2.1 (§ 5).
5. Code de secours : `RK` de 256 bits sans étirement, somme de contrôle de 16 bits.
6. Empreintes calculées sans les signatures (malléabilité ECDSA), règles de rejeu, anti-retour en arrière (§ 7.3).
7. Délai et notification de la récupération : les bons paramètres ?
8. ECDSA : `@noble/curves` (RFC 6979, avec aléa supplémentaire) et Web Crypto (aléatoire) ; vérification sans
   « low-S ».
9. Clés d'appareil lues en mémoire JavaScript sur mobile, ou clés liées au matériel dès la version 1 ?
10. Métadonnées visibles du serveur (§ 11) : acceptables pour une app de budget ?
11. Revue du code : usage des bibliothèques, comparaisons, uniformité des erreurs, absence de fuite par les
    messages.
12. Confirmation d'appairage par un secret passé dans le QR (§ 9.2) : suffisante contre un serveur qui invente un
    compte ? Faut-il en plus un code court à comparer à l'écran ?

13. Scellement de `RK` par le mot de passe (§ 15) : paramètres scrypt (N = 2^15, r = 8, p = 1) suffisants
    pour un bloc que tout détenteur de la session Supabase peut télécharger ? Sel = e-mail normalisé + étiquette.
14. Code à 6 chiffres des demandes d'appareil (§ 16) : engagement puis révélation suffisants ? 20 bits
    contre un serveur actif qui n'a qu'un essai par demande.
15. `authSecret` envoyé au serveur : la séparation par HKDF de `authSecret` et `wrapKey` suffit-elle à ce que
    Supabase (ou une fuite de sa base) n'apprenne rien de `wrapKey` sans attaque par dictionnaire sur scrypt ?
16. Clé de secours partagée sous la clé de données (§ 17) : dérivation HKDF par compte et par époque,
    AES-256-GCM, et modèle « chaque appareil lié garde `RK` » (rotation de `RK` à chaque retrait).

**Condition de gel** : le rapport est traité, les vecteurs sont régénérés, et ce document passe du statut
« brouillon » au statut « figé ».

## 15. Clé de secours scellée par le mot de passe (comptes e-mail, 14/12/2026)

But : qu'un nouvel appareil d'un compte e-mail + mot de passe rejoigne la synchronisation **sans QR ni code de
secours**, sans que le serveur puisse lire quoi que ce soit. Même famille que Bitwarden ou 1Password ; aucune
construction nouvelle : scrypt (RFC 7914), HKDF-SHA-256 (RFC 5869), AES-256-GCM.

### 15.1 Dérivation (`passwordKeys.ts`)

```
sel    = "MNSY/1/password-salt" ‖ 0x00 ‖ UTF-8(e-mail en minuscules, sans espaces autour)
maître = scrypt(UTF-8(NFC(mot de passe)), sel, N = 2^15, r = 8, p = 1, 32 octets)
authSecret = "Mn1-" ‖ base64url(HKDF(maître, sel vide, "MNSY/1/auth-secret", 32))
wrapKey    = HKDF(maître, sel vide, "MNSY/1/recovery-wrap-key", 32)
```

- `authSecret` est envoyé à Supabase Auth **à la place du mot de passe** (inscription, connexion, changement).
  Le préfixe `Mn1-` garantit une majuscule, une minuscule et un chiffre : les règles du projet (10 caractères,
  minuscules, majuscules, chiffres) sont toujours satisfaites (47 caractères, sous la limite de 72 de bcrypt).
  Conséquence : Supabase ne voit plus le mot de passe, et ne peut donc plus vérifier sa force ni le comparer
  aux fuites connues. **L'app vérifie la force sur l'appareil** (`strongEnough`).
- `wrapKey` ne quitte jamais l'appareil. Elle est gardée **en mémoire seulement** entre la connexion et le
  moment où l'appareil a rejoint la synchronisation (`passwordSession.ts`).
- **Paramètres** : 32 Mio de mémoire. Mesuré le 14/12/2026 (`@noble/hashes` 2.4.0) : 118 ms sous Node 24
  (V8 avec JIT), 7,4 s sous Node `--jitless` (interpréteur pur, borne haute pessimiste pour Hermes, qui n'a pas
  de JIT mais un interpréteur plus rapide). La dérivation n'a lieu qu'à la connexion ou au changement de mot
  de passe, en asynchrone (`scryptAsync`, l'interface reste fluide). L'OWASP recommande au moins N = 2^17
  (128 Mio) : trop lent et trop gourmand pour un téléphone d'entrée de gamme sans JIT. **À mesurer sur un
  appareil réel avant le gel** ; une version 2 des paramètres se ferait par un nouveau numéro de bloc et une
  connexion « essai v2, sinon v1 ».
- Le sel contient l'e-mail : changer d'adresse imposerait de tout re-dériver. L'app ne propose pas de changer
  d'adresse.

### 15.2 Bloc scellé (`recoverySeal.ts`, type 5, 84 octets)

| Champ          | Taille | Contenu                                                                           |
| -------------- | ------ | --------------------------------------------------------------------------------- |
| préfixe        | 7      | `object_type = 5`                                                                 |
| `account_id`   | 16     |                                                                                   |
| `seal_version` | 1      | `1` = paramètres du § 15.1                                                        |
| `nonce`        | 12     | Aléatoire (générateur du système), nouveau à chaque scellement                    |
| `ciphertext`   | 48     | AES-256-GCM(`wrapKey`, `nonce`, données associées = les 24 premiers octets, `RK`) |

Le serveur vérifie seulement la structure et que `account_id` est celui du compte. Il le range dans
`sync.accounts.recovery_seal` et le rend au propriétaire (`GET /v0/accounts/mine`, champ `recoverySeal`).

### 15.3 Parcours

- **Premier appareil** : `createAccount(budget, { sealWith: wrapKey })` envoie le bloc avec la genèse.
- **Nouvel appareil** (`joinWithPassword`) : connexion → bloc → `RK` déchiffrée en mémoire → les clés de secours
  dérivées doivent être **celles du journal signé** (sinon : bloc périmé) → parcours du § 9.3
  (`RECOVERY_ADD_DEVICE` signé par la clé de secours) → synchronisation. Aucune action de l'utilisateur.
- **Changement de mot de passe, connecté** (`resealRecovery`) : le mot de passe actuel est vérifié, l'ancienne
  `wrapKey` ouvre le bloc, la nouvelle le scelle à nouveau (`POST /v0/recovery-seal`, session d'appareil). Le
  code de secours ne change pas.
- **Mot de passe oublié** : le bloc ne s'ouvre plus. Un appareil déjà lié, dès qu'il connaît le nouveau mot
  de passe, **rescelle la même `RK`** qu'il garde (§ 17, depuis le 15/12/2026 : pas de nouveau code). Un
  appareil qui ne la connaît pas encore (lié avant) **remplace la clé de secours** (`CHANGE_RECOVERY` +
  rotation + nouveau bloc) et propose le nouveau code. Sans appareil lié : le code de secours (le bloc est alors
  refait avec la même `RK`), ou une demande approuvée par un autre appareil (§ 16) suivie du remplacement.
- **Comptes existants** (bêta d'avant le 15/12/2026, mot de passe brut chez Supabase) : **aucun repli** vers le
  mot de passe brut, qui ne quitte jamais l'appareil (un serveur hostile répondant « identifiants invalides »
  l'obtiendrait, et avec lui le bloc scellé). Ces comptes passent par « Mot de passe oublié » (code par
  e-mail, nouveau mot de passe → `authSecret`). Un appareil déjà lié sans bloc fait le remplacement de la clé
  de secours, puis scelle (`ensureRecoverySeal`).

### 15.4 Ce que cela change pour la sécurité

Le bloc ne vaut que ce que vaut le mot de passe : quiconque obtient la session Supabase de l'utilisateur (ou
la base du serveur) peut le télécharger et tester des mots de passe hors ligne, au coût d'un scrypt par essai.
C'est le compromis de tous les gestionnaires de mots de passe ; il est détaillé dans `docs/SECURITE.md`. Le
journal signé reste la seule source de vérité : un appareil ajouté ainsi y apparaît (« ajouté avec le mot de
passe ou le code de secours ») et peut être retiré.

## 16. Demande d'appareil approuvée par un autre appareil (14/12/2026)

Pour les comptes Google (pas de mot de passe) et quand le bloc du § 15 ne s'ouvre plus. **Depuis le
15/12/2026, dernier recours seulement** : l'écran la propose derrière « Je n'arrive pas à retrouver mes
données », après le mot de passe et le kit de secours. Le QR du § 9.2 n'est plus proposé.

1. Le nouvel appareil N crée ses paires et un nonce `nN` (32 octets). Il envoie sa fiche et l'engagement
   `SHA-256("MNSY/1/device-request-commit" ‖ nN)` (`POST /v0/device-requests`, utilisateur connecté). Valable
   10 minutes, 3 demandes ouvertes au plus par compte.
2. Un appareil A du compte voit la demande à sa synchronisation (`GET /v0/device-requests`) et répond aussitôt
   avec son propre nonce `nA` (`answer`). **A garde en mémoire la fiche qu'il a vue et son nonce** : il ne les
   reprend jamais du serveur.
3. N reçoit la réponse, garde la **première** (compte, identifiant de A, `nA`) dans son stockage, puis révèle
   `nN` (`reveal`). Le serveur et A vérifient `nN` contre l'engagement.
4. Les deux écrans affichent le même code :
   `6 chiffres = (32 premiers bits de SHA-256("MNSY/1/device-request-code" ‖ fiche de N ‖ account_id ‖ id de A ‖ nN ‖ nA)) mod 10^6`.
5. L'utilisateur compare et autorise sur A : `ADD_DEVICE(N)` + enveloppe, avec l'identifiant de la demande.
6. N se connecte (§ 10) et vérifie : le compte annoncé est celui du code, sa fiche y est ajoutée **par A**
   (signataire de la déclaration), l'enveloppe s'ouvre et correspond à l'engagement de l'époque. Si la demande
   a expiré entre-temps (404), N fait la même vérification dans le journal : ajouté, il garde ses clés (pas
   d'appareil fantôme) ; sinon il les oublie.
7. N peut abandonner (`cancel`, utilisateur connecté) : la demande est close pour tous les appareils, mais
   seulement tant qu'elle est `pending`.
8. Approbation sans course possible avec l'abandon : à l'étape 5, le serveur **réserve** d'abord la demande
   (`pending` → `approving`, écriture conditionnelle), puis ajoute la déclaration au journal, puis passe la
   demande à `approved`. La réservation tombe au bout d'une minute si l'appel ne se termine pas (fonction
   arrêtée) : la demande redevient annulable et approuvable. Si l'ajout échoue, la demande ne revient à
   `pending` que si le journal ne contient pas la déclaration (une erreur après validation vaut succès). Un `cancel` reçu pendant `approving` ou après `approved` est refusé (409) : N vérifie alors le
   journal et termine son ajout (ou attend qu'il soit fini) au lieu d'oublier ses clés. Chaque réponse
   (`answer`, `reveal`, `decline`, `cancel`, réservation, approbation) est une écriture conditionnelle sur
   l'état attendu de la demande : de deux réponses simultanées, une seule est retenue, l'autre reçoit 409 (ou
   404 pour une approbation d'une demande close). Limite : un abandon envoyé hors ligne reste local ; une
   approbation faite ensuite laisse l'appareil dans la liste, d'où il peut être retiré.

**Pourquoi l'engagement** : sans lui, un serveur malhonnête qui choisirait ses valeurs après avoir vu celles de
l'autre côté pourrait essayer un million de fiches jusqu'à obtenir le même code. Avec l'engagement, chaque
camp a fixé sa part avant de connaître l'autre : le serveur n'a **qu'une chance sur un million** par demande,
qu'il substitue la fiche de N ou qu'il envoie N dans un compte à lui. Testé : fiche substituée → codes
différents ; nonce de A modifié après coup → le code de N ne change pas.

**Limite** : 20 bits, adaptés à une comparaison humaine immédiate ; ils ne protègent pas un utilisateur qui
autorise sans comparer. L'écran le demande explicitement.

## 17. Clé de secours gardée par les appareils liés (15/12/2026)

But (`ARCHITECTURE_CLES_COMPTE.md` étape 2) : `RK` devient la clé du compte. Chaque appareil lié la garde dans
son stockage sécurisé (trousseau iOS/Android « cet appareil seulement » ; Web : stockage du site, comme ses
autres clés), à côté de ses clés. Elle sert à reposer les serrures (bloc scellé du § 15, bloc partagé
ci-dessous), à réafficher le kit de secours, et elle est remplacée à chaque retrait d'appareil. Aucun
changement des objets existants du format 1 ; un objet ajouté.

### 17.1 Clé de secours partagée (`recoveryShare.ts`, type 6, 87 octets)

| Champ        | Taille | Contenu                                                                     |
| ------------ | ------ | --------------------------------------------------------------------------- |
| préfixe      | 7      | `object_type = 6`                                                           |
| `account_id` | 16     |                                                                             |
| `epoch`      | 4      | Époque dont la clé de données protège le bloc (≥ 1)                         |
| `nonce`      | 12     | Aléatoire (générateur du système), nouveau à chaque bloc                    |
| `ciphertext` | 48     | AES-256-GCM(`K`, `nonce`, données associées = les 27 premiers octets, `RK`) |

```
K = HKDF-SHA-256(DK_epoch, sel vide, "MNSY/1/recovery-share-key" ‖ account_id ‖ u32(epoch), 32)
```

- Seuls les détenteurs de `DK_epoch` l'ouvrent : les appareils actifs de l'époque (et `RK` elle-même, par
  l'enveloppe de secours). Un appareil retiré ne reçoit jamais la clé de l'époque suivante.
- Le client ne fait confiance à la `RK` ouverte que si les clés de secours qui en dérivent sont **celles du
  journal signé** (même règle qu'au § 15) : un serveur qui sert un vieux bloc ou un bloc d'un autre compte
  n'obtient rien.
- Testé : vecteur Web Crypto (HKDF puis AES-GCM), toute modification détectée (époque comprise), autre clé,
  autre compte.

### 17.2 Stockage et routes

- `sync.accounts.recovery_share` (migration additive `20261215200000_recovery_share.sql`) : un bloc par
  compte, le plus récent.
- `POST /v0/accounts` : champ facultatif `recoveryShare` (époque 1).
- `POST /v0/log` : champ `recoveryShare` accepté **seulement** avec un `ROTATE_EPOCH`, pour la nouvelle
  époque. Un `CHANGE_RECOVERY` sans nouveau bloc efface l'ancien (il contient l'ancienne clé).
- `GET /v0/recovery-share` (session d'appareil) : `{ share, seal }` (le bloc scellé du § 15 aussi : un
  appareil doit savoir s'il existe).
- `POST /v0/recovery-share` (session d'appareil) : `{ share, expectedHead }`, écrit seulement si le journal
  n'a pas bougé et si aucune rotation n'est en attente, pour l'époque courante.

### 17.3 Parcours

- **Création** : le premier appareil garde `RK` et envoie le bloc de l'époque 1.
- **Ajout par mot de passe ou code de secours** : l'appareil connaît `RK` (il vient de l'utiliser), la garde,
  et repose les serrures si besoin.
- **Ajout par approbation** : l'appareil apprend `RK` du bloc partagé (`ensureRecoveryKey`).
- **Rotation** (retrait, départ, garde-fou) : l'appareil qui la fait partage `RK` sous la nouvelle clé s'il la
  connaît ; sinon un appareil qui la connaît le fera à sa prochaine vérification.
- **« Voir mon kit de secours »** : le code de `RK` (si c'est la clé en vigueur d'après le journal), après le
  mot de passe (compte e-mail, vérifié par `authSecret`) ou le déverrouillage de l'app (code Moni, sinon
  verrouillage du téléphone).

### 17.4 Migration des appareils liés avant le 15/12/2026 (`ensureRecoveryKey`)

Dans l'ordre, sans jamais affaiblir une serrure :

1. apprendre `RK` du bloc partagé, ou du bloc scellé si le mot de passe vient d'être saisi ;
2. la connaissant : la partager sous la clé de données courante, resceller avec le mot de passe saisi si le
   bloc manque ou a été fait pour un autre mot de passe (même `RK`, pas de nouveau code) ;
3. ne pouvant pas l'apprendre : **une** rotation (`CHANGE_RECOVERY` + `ROTATE_EPOCH`, nouveau bloc scellé et
   nouveau bloc partagé dans le même envoi), **seulement** si toutes les serrures peuvent être refaites : avec
   le mot de passe en mémoire pour un compte e-mail ou dès qu'un bloc scellé existe ; à l'ouverture du compte
   pour un compte sans mot de passe. Sans mot de passe alors qu'il en faut un : rien n'est fait. Le client
   refuse aussi toute rotation de `RK` de migration ou de renouvellement sans `sealWith` quand le serveur garde
   (ou cache) un bloc scellé (`needs-password`) ; seul le retrait d'appareil peut le supprimer (§ 17.5) : une serrure mot de passe ne disparaît jamais, et ne pointe jamais vers une ancienne
   `RK`. Les autres appareils apprennent la nouvelle `RK` du bloc partagé : pas de rotations en cascade.
   La vérification en arrière-plan (synchro) n'en fait jamais : un nouveau kit n'est créé que là où il peut
   être proposé (écran du compte), sans bloquer.

### 17.5 Retrait d'un appareil

L'appareil retiré connaissait `RK` : `REVOKE_DEVICE` + `CHANGE_RECOVERY` + `ROTATE_EPOCH` dans un seul ajout,
avec le bloc partagé sous la nouvelle clé et, si le mot de passe est donné, le bloc scellé refait. **Jamais
bloqué par le mot de passe** : sans lui, le bloc scellé est supprimé dans le même ajout et reposé par
`ensureRecoveryKey` à la prochaine saisie du mot de passe. `POST /v0/recovery-seal` exige `expectedHead` et
n'écrit que si le journal n'a pas bougé (écriture conditionnelle sur `log_seq`). Une session Google exemptée
du TOTP d'un compte qui en a un ne reçoit pas le bloc scellé (`sealWithheld`).
Testé (`server/sync-dev/__tests__/recoveryKey.test.ts`, e2e) : l'appareil retiré, avec l'ancienne `RK`, ne
peut plus se réajouter (`RECOVERY_ADD_DEVICE` signé par l'ancienne clé refusé par le client et par le
serveur), n'ouvre ni l'enveloppe de secours ni le bloc partagé de la nouvelle époque ; l'appareil restant
apprend la nouvelle `RK`. Le départ volontaire (déconnexion) ne change pas `RK` : l'appareil l'efface avec
ses autres clés.
