# Moni Sync : protocole cryptographique, format 1 (brouillon)

_Rédigé le 10 décembre 2026. Statut : **brouillon non figé**. Ce document, le code de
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

| Champ            | Taille | Valeur                                                                                          |
| ---------------- | ------ | ----------------------------------------------------------------------------------------------- |
| `magic`          | 4      | `MNSY` (`4d 4e 53 59`)                                                                          |
| `format_version` | 1      | `1`                                                                                             |
| `object_type`    | 1      | `1` version de données, `2` déclaration d'appareil, `3` enveloppe de clé, `4` offre d'appairage |
| `suite`          | 1      | `1` (§ 2)                                                                                       |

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

**[R]** `RK` n'est **jamais enregistrée** :

- ni sur le serveur, ni sur les appareils ;
- elle est montrée une fois à la création, puis à chaque renouvellement (§ 9.3) ;
- l'appareil l'efface de la mémoire aussitôt que possible. **[H]** JavaScript ne garantit pas cet effacement.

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
6. Afficher le code de secours et faire confirmer deux groupes, puis oublier `RK`.
7. Envoyer le tout au serveur en une seule opération.

### 9.2 Ajout d'un appareil par QR (appairage)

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

Sans appareil ni code, les données du serveur sont irrécupérables, par conception.

**Renouveler le code de secours**, depuis un appareil actif :

1. Tirer une nouvelle `RK` et en dériver les nouvelles clés de secours.
2. Signer `CHANGE_RECOVERY`, puis faire une rotation (§ 9.5). L'enveloppe de secours n'existe que pour la
   nouvelle époque.
3. **[R]** Le serveur efface les enveloppes de secours des époques précédentes : l'ancien code n'ouvre alors plus
   rien de ce que garde le serveur.

### 9.4 Retrait d'un appareil

Depuis un appareil actif, ou avec le code de secours : `REVOKE_DEVICE(X)`, puis une rotation (§ 9.5).

- Le serveur refuse X dès que la déclaration est enregistrée.
- **Limite** : X garde ce qu'il avait déjà lu, et les clés des époques passées.

### 9.5 Rotation de la clé de données

L'appareil qui fait la rotation :

1. Tire `DK_{e+1}` et signe `ROTATE_EPOCH(e+1, engagement)`.
2. Chiffre `DK_{e+1}` pour **chaque appareil actif** et pour la **clé de secours en vigueur**. C'est possible
   sans connaître `RK`, grâce à la clé publique d'échange de secours.
3. Chiffre à nouveau l'état courant dans une nouvelle version de l'époque `e + 1`.
4. Envoie le tout en une seule opération. Le serveur l'accepte seulement si la tête du journal n'a pas bougé :
   sinon, l'appareil recommence après relecture.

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
- **Il ne voit pas** : le contenu des budgets, les clés de données, la clé de secours ni les clés secrètes des
  appareils.

## 12. Correspondance avec le code

Tout est dans `src/features/sync/domain/crypto/`. C'est du code pur : sans réseau, sans stockage, sans horloge,
et sans aléa propre.

| Fichier           | Rôle                                                             |
| ----------------- | ---------------------------------------------------------------- |
| `bytes.ts`        | Lecture et écriture binaires strictes                            |
| `format.ts`       | Préfixe commun, constantes, étiquettes                           |
| `primitives.ts`   | AES-256-GCM, HKDF, SHA-256, ECDSA et ECDH P-256 (sur `@noble/*`) |
| `hpke.ts`         | HPKE mode base, un seul message (RFC 9180)                       |
| `recoveryCode.ts` | Code de secours, clés de secours                                 |
| `deviceKeys.ts`   | Paires d'appareil, fiche, offre d'appairage                      |
| `envelope.ts`     | Versions de données (§ 6)                                        |
| `keyWrap.ts`      | Enveloppes de clé et engagement (§ 8)                            |
| `deviceLog.ts`    | Déclarations, rejeu du journal, anti-retour en arrière (§ 7)     |
| `pairing.ts`      | Confirmation d'appairage (§ 9.2)                                 |
| `auth.ts`         | Message signé de connexion (§ 10)                                |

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

**Condition de gel** : le rapport est traité, les vecteurs sont régénérés, et ce document passe du statut
« brouillon » au statut « figé ».
