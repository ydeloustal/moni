# Moni : analyse de l'application, monétisation, comptes et transfert de données

> Rédigé le 09/12/2026 à partir du dépôt `ydeloustal/moni` (commit `cdcda95`, version 1.4.1), puis vérifié
> jusqu'au commit `e0e15a4` (version 1.5.0) : les commits intermédiaires ne touchent que le scan de tickets et
> l'OCR, sans effet sur les conclusions. Ce document n'est **pas un avis juridique** : il identifie les questions et les documents à
> préparer, à faire valider par un professionnel (avocat, expert-comptable) avant toute mise en œuvre.

**Légende** utilisée dans tout le document :

- **[F] Fait observé** : vérifié dans le code, la configuration ou la documentation du dépôt (fichier cité).
- **[H] Hypothèse** : estimation, ordre de grandeur ou supposition non vérifiable depuis le dépôt.
- **[R] Recommandation** : ce que je conseille, avec sa justification.

---

## Résumé en dix lignes

1. **[F]** Moni est une appli de budget personnel française, Web + Android + iOS, **100 % locale** : aucun
   compte, aucun serveur, aucune requête réseau, et c'est vérifié techniquement (ESLint, CSP, permission
   `INTERNET` retirée sur Android).
2. **[F]** Sa promesse publique est « gratuite, sans compte, sans serveur, sans traceur », et l'éditeur se
   déclare « particulier, sans but lucratif ». Toute monétisation doit d'abord modifier ces engagements.
3. **[F]** Le code est sous **PolyForm Noncommercial** et tu en es **le seul auteur** : rien ne t'empêche de
   vendre ta propre distribution.
4. **[H]** Le potentiel commercial est **modeste mais réel** sur une niche (personnes attachées à la vie
   privée, en France). Aucune donnée d'usage n'existe pour le mesurer, puisque l'appli n'en collecte pas.
5. **[R]** Modèle le plus cohérent : **appli gratuite et complète hors ligne + synchronisation chiffrée de
   bout en bout optionnelle et payante** (abonnement via les stores), plus un « pourboire » facultatif.
6. **[R]** À écarter : publicité, revente de données, affiliation bancaire.
7. **[F]** Le transfert actuel par QR code est une **copie unique qui remplace tout** sur l'autre appareil.
   Ce n'est pas une synchronisation.
8. **[R]** Court terme, sans compte : améliorer le QR, vérifier la restauration par les sauvegardes du
   système, ajouter une **sauvegarde chiffrée automatique dans un dossier choisi** (iCloud Drive, Google
   Drive…).
9. **[R]** Moyen terme : un **« compte » sans e-mail**, fondé sur une clé de synchronisation. Le QR ne sert
   plus qu'**une fois**, pour appairer un nouvel appareil. Le serveur ne voit que des données chiffrées.
10. **[R]** Prérequis avant d'encaisser le moindre euro : statut professionnel (micro-entreprise),
    mentions légales complètes, recherche de marque, refonte de la politique de confidentialité et des
    déclarations des stores.

---

## 1. Ce que Moni fait réellement

### 1.1 Fonctionnalités

| Domaine                 | Ce que fait l'appli                                                                                                              | Où dans le dépôt                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Budget                  | Lignes récurrentes (fréquence, début/fin, ligne « coupée »), opérations ponctuelles, annulation                                  | `src/features/budget/domain/`, `src/types/domain.ts`                                 |
| Solde                   | Solde saisi à la main à une date + coches « déjà passé » pour ne rien compter deux fois                                          | `src/features/budget/domain/balance.ts`, `app/balance.tsx`                           |
| Prévisions              | Reste du mois, budget par jour, fin de mois prévue, 12 mois, plan d'épargne avec marge de sécurité                               | `src/features/budget/domain/projection.ts`, `src/features/history/`                  |
| Catégories, abonnements | Besoin/envie (règle 50/30/20), coût mensuel et annuel des abonnements                                                            | `src/features/categories/`, `src/features/subscriptions/`                            |
| Épargne                 | Livret A, LDDS, LEP, CEL, PEL, Livret jeune, livrets bancaires ; intérêts par quinzaines ; taux datés et sourcés, embarqués      | `src/features/savings/`, `src/features/savings/data/regulated.json`, `docs/RATES.md` |
| Objectifs               | Montant visé, progression, simulateur                                                                                            | `src/features/goals/`                                                                |
| Repères                 | Mois dans le rouge, fins de contrat, 50/30/20, épargne de précaution (informations générales)                                    | `src/features/insights/domain/insights.ts`                                           |
| Lecture de tickets      | Photo, image ou PDF → opération pré-remplie ; OCR sur l'appareil (ML Kit embarqué, Apple Vision, Tesseract.js servi par le site) | `src/features/scan/`, `modules/moni-ocr/`, `docs/OCR_PLAN.md`                        |
| Verrouillage            | Code à 6 chiffres obligatoire (+ biométrie), relock après 1 min en arrière-plan                                                  | `src/features/lock/`                                                                 |
| Sauvegarde              | Fichier `.moni` chiffré (Argon2id + XChaCha20-Poly1305), exports JSON et CSV en clair, import de l'ancienne version PHP          | `src/features/backup/`                                                               |
| Transfert               | Copie vers un autre appareil par une boucle de QR codes chiffrés + code à usage unique                                           | `src/features/transfer/`                                                             |

### 1.2 Données traitées

**[F]** Toutes les données sont dans un seul objet `BudgetState` (`src/types/domain.ts`), persisté :

- sur iOS et Android, dans une base **SQLite** `moni.db` (`src/services/storage/repository.native.ts`), avec 3
  instantanés de secours (`SNAPSHOTS_KEPT`, `src/services/storage/persistence.ts`) ;
- sur le Web, dans **IndexedDB** via Dexie (`src/services/storage/indexedDbRepository.ts`) ;
- les préférences d'affichage, dans AsyncStorage ou localStorage (`src/services/preferences/preferences.ts`) ;
- l'empreinte du code PIN, dans le Keychain ou le Keystore (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`,
  `src/services/secure/secureStorage.native.ts:5`). Sur le Web, elle est dans **localStorage**
  (`secureStorage.web.ts:10`).

| Donnée                                                                    | Champ(s)                             | Sensibilité                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Revenus et dépenses (libellé, montant, date, catégorie, note)             | `Rule`, `Tx`                         | **Élevée.** Révèle le niveau de vie, les habitudes, la localisation (commerces). Les **libellés et notes libres** peuvent révéler des données « sensibles » au sens de l'art. 9 RGPD (santé : « psy », « pharmacie » ; syndicat ; religion : « don paroisse » ; opinions politiques). |
| Solde du compte courant                                                   | `Settings.balance`                   | Élevée (situation financière)                                                                                                                                                                                                                                                         |
| Livrets : type, **nom de la banque**, solde, mouvements, date d'ouverture | `SavingsAccount`                     | Élevée. Le LEP révèle un plafond de ressources ; le Livret jeune, un âge de 12 à 25 ans.                                                                                                                                                                                              |
| Objectifs                                                                 | `Goal`                               | Moyenne (projets de vie)                                                                                                                                                                                                                                                              |
| Coches d'occurrences                                                      | `marks`, `paid`                      | Faible isolément                                                                                                                                                                                                                                                                      |
| Images de tickets                                                         | non stockées (lues puis supprimées)  | Élevée mais transitoire (`docs/PRIVACY_POLICY.md`, section « Lecture de tickets »)                                                                                                                                                                                                    |
| Code PIN                                                                  | empreinte PBKDF2 (50 000 itérations) | Élevée sur le Web : un PIN à 6 chiffres se retrouve hors ligne en peu de temps à partir de son empreinte (documenté dans `secureStorage.web.ts`)                                                                                                                                      |

**[F]** Aucun identifiant de personne n'existe dans le modèle (pas de nom, pas d'e-mail, identifiants
aléatoires : `src/utils/id.ts`). **[F]** Aucun horodatage de modification ni marqueur de suppression par
élément (`SCHEMA_VERSION = 1`, `src/types/domain.ts:5`). Ce point compte pour une future synchronisation
(§ 3.5).

### 1.3 Réseau et garanties de confidentialité

- **[F]** ESLint interdit `fetch`, `XMLHttpRequest`, `WebSocket` et `EventSource` (`eslint.config.js:35`),
  ainsi que les imports `axios`, `expo-updates` et `expo-web-browser`.
- **[F]** Android de production : `INTERNET` et la plupart des permissions sont **bloquées**
  (`app.config.ts:38`, `:110`). Seules la caméra et la biométrie restent.
- **[F]** Web : CSP `connect-src 'none'` injectée au build (`scripts/build-pwa.mjs:104`).
- **[F]** Pas de mises à jour à distance (OTA) : `updates: { enabled: false }` (`app.config.ts:71`).
- **[F]** Les sauvegardes du système sont autorisées : `allowBackup: true` (`app.config.ts:108`). Les données
  peuvent donc partir chez Google ou Apple, ce que la politique de confidentialité indique.
- **[F]** L'écran « Confidentialité » affiche « Connexions réseau : **Aucune.** »
  (`src/features/settings/screens/PrivacyScreen.tsx:20`).

### 1.4 Le transfert actuel entre appareils

**[F]** Fonctionnement (`src/features/transfer/`) :

1. L'appareil source prend une copie de **tout** l'état, la compresse (fflate), puis la chiffre avec un code
   aléatoire de 10 caractères, soit environ 50 bits (`domain/payload.ts`).
2. Il découpe le résultat en QR codes de 600 caractères (`domain/frames.ts:9`) et les fait défiler à raison
   d'un toutes les 280 ms (`screens/TransferSendScreen.tsx:22`).
3. L'autre appareil scanne la boucle, l'utilisateur **tape le code**, puis l'appli propose une seule action :
   **« Remplacer mes données »** (`screens/TransferReceiveScreen.tsx:84-92`, `:179`).
4. Point d'entrée au premier lancement : « J'ai déjà Moni sur un autre appareil »
   (`src/features/home/HomeScreen.tsx:86`).

**[H] Taille mesurée sur des jeux de données synthétiques** (script hors dépôt, même compression, enveloppe
estimée) :

| Profil                         | JSON brut | Chiffré + base64 | QR codes | Un tour de boucle |
| ------------------------------ | --------- | ---------------- | -------- | ----------------- |
| 6 mois, 20 opérations par mois | 28 Ko     | 6 Ko             | 11       | ≈ 4 s             |
| 2 ans, 40 opérations par mois  | 146 Ko    | 26 Ko            | 45       | ≈ 13 s            |
| 5 ans, 60 opérations par mois  | 492 Ko    | 84 Ko            | 145      | ≈ 41 s            |

Les données réelles se compressent moins bien que ces jeux répétitifs : compte **1,5 à 3 fois plus de QR**,
et souvent 2 ou 3 tours pour rattraper les parties manquées.

**Pourquoi c'est peu pratique** (déduit du code) :

- les **deux appareils** doivent être côte à côte, allumés, l'un filmant l'autre ;
- il faut **taper un code** de 10 caractères ;
- c'est **à sens unique** et **tout ou rien** : aucune fusion, l'appareil cible perd ce qu'il avait ;
- c'est **ponctuel** : chaque modification ultérieure exige un nouveau transfert ;
- deux dérivations Argon2id (envoi et réception), ce qui prend du temps sur un téléphone modeste.

**Conclusion [H]** : le QR code est un **excellent outil d'appairage** (échange ponctuel d'un secret, sans
réseau) mais un **mauvais outil de synchronisation**.

### 1.5 Sécurité existante

- **[F]** Sauvegardes : Argon2id aux paramètres minimaux de l'OWASP (`m = 19 MiB, t = 2`,
  `src/features/backup/domain/crypto.ts:18`), phrase de passe d'au moins 10 caractères (`:17`), en-tête
  authentifié, paramètres bornés à l'import.
- **[F]** Le verrouillage est une **porte d'accès à l'interface**, pas un chiffrement des données : la base
  SQLite n'est pas chiffrée par l'appli (pas de SQLCipher). Elle repose sur le chiffrement du système.
- **[F]** Après une restauration par la sauvegarde du système sur un nouveau téléphone, le PIN (stocké
  `THIS_DEVICE_ONLY`) n'est pas restauré. L'appli passe alors en mode « créer un code »
  (`LockGate.tsx:23`) et ouvre les données restaurées. Ce comportement est cohérent (le PIN protège
  l'appareil, pas la copie), mais il faut le savoir avant de concevoir une synchronisation.

### 1.6 Distribution, positionnement et état du projet

- **[F]** Le Web est déployé sur `moni.ydeloustal.fr`, sur un VPS `mmi24c04.mmi-troyes.fr`
  (`docs/deployment.md`). **[H]** Le domaine laisse penser à un serveur fourni dans un cadre pédagogique :
  vérifie ses conditions d'usage avant d'y héberger une activité commerciale.
- **[F]** La CI ne construit **qu'Android** sur EAS (`.github/workflows/release.yml:218-222`). La soumission
  vise la piste `internal` en `draft` (`eas.json`). Aucun build iOS n'est automatisé.
- **[F]** Licence PolyForm Noncommercial 1.0.0 (`LICENSE`, `package.json`). L'historique Git ne compte
  **qu'un seul auteur** (113 commits). La clause de contribution du README réserve tes droits sur ta propre
  distribution.
- **[F]** Engagements publics : « L'application officielle est gratuite pour tous » (`README.md:110`) ;
  « gratuite, sans compte et sans publicité » (`docs/LEGAL_NOTICE.md:45`) ; éditeur « à titre non
  professionnel, sans but lucratif » (`LEGAL_NOTICE.md:7`, `README.md:97`).
- **[F]** Le cahier des charges note que « **aucun modèle économique n'est retenu** » et place une
  « synchronisation chiffrée de bout en bout auto-hébergeable » en option future
  (`docs/CAHIER_DES_CHARGES.md:135`, `:154`). Il souligne que `commit(fn)` a été pensé pour « une future
  synchronisation » (`:120`).
- **[F]** Dépôt GitHub public créé le 06/11/2026 : 0 étoile, 0 issue, une seule release GitHub (v1.0.0).

### 1.7 Écarts relevés entre la documentation et le code

| Écart                                                                                                                                                                      | Preuve                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| L'hébergeur web est « à compléter », alors que le site est en ligne. C'est une mention **obligatoire** (LCEN).                                                             | `docs/LEGAL_NOTICE.md:18`, `README.md:100`, `docs/deployment.md` |
| Le README dit que la caméra ne sert qu'aux QR codes ; elle sert aussi à photographier les tickets.                                                                         | `README.md:150` contre `app.config.ts` (`CAMERA_PERMISSION`)     |
| Le cahier des charges décrit une mise à jour réseau des taux signée en Ed25519 et une licence « non choisie », et cite des fichiers absents (`STATUS.md`, `SECURITY.md`…). | `docs/CAHIER_DES_CHARGES.md:70`, `:127`                          |

### 1.8 Ce que je n'ai pas pu vérifier

- Le nombre d'utilisateurs, l'usage réel et la rétention : aucune mesure n'existe, par choix.
- La publication effective sur Google Play ou l'App Store, et l'état des comptes développeur.
- La disponibilité de la marque « Moni » (INPI, EUIPO), un point déjà listé comme à faire dans le cahier
  des charges.
- Le comportement réel des sauvegardes et restaurations Google et iCloud sur de vrais appareils.
- Les conditions d'usage du VPS actuel.
- Ta situation personnelle (statut, autres revenus), qui conditionne le choix du statut et la fiscalité.

---

## 2. Moni peut-elle être monétisée ?

### 2.1 Contraintes qui structurent la réponse

1. **La promesse de confidentialité est le produit.** **[F]** README, politique de confidentialité, écran
   « Confidentialité » et architecture convergent tous vers « rien ne quitte l'appareil ». **[H]** Un modèle
   qui l'affaiblit (publicité, données, traceurs) détruirait le seul avantage concurrentiel net face aux
   applis de budget gratuites et aux applis bancaires.
2. **Coût marginal nul aujourd'hui.** **[F]** Sans serveur, chaque utilisateur ne coûte rien. **[H]** Faire
   payer une fonction purement locale est légitime, mais plus difficile à justifier qu'un service qui coûte
   (synchronisation).
3. **Le Web est gratuit et identique.** **[F]** La PWA offre tout sans compte. **[H]** Un verrou payant
   uniquement sur mobile se contourne en passant par le Web ; sans compte, le Web ne peut vérifier aucun
   achat.
4. **Le code est lisible par tous.** **[F]** PolyForm NC autorise l'usage personnel du code. **[H]** Un
   utilisateur technique peut légalement compiler sa propre version sans verrou pour lui-même. Peu de gens le
   feront, mais cela plaide pour faire payer un **service** plutôt qu'un **verrou**.
5. **Statut de l'éditeur.** **[F]** « Particulier, sans but lucratif ». Vendre suppose de passer
   professionnel (§ 4.6), ce qui fait aussi tomber l'anonymat permis par la LCEN aux éditeurs non
   professionnels (`LEGAL_NOTICE.md`, § 1).
6. **Pas de données de marché.** Aucune mesure d'audience, pas d'étoile ni d'issue. **[H]** Le potentiel
   doit être **validé** avant tout investissement lourd (serveur, juridique).

### 2.2 Options de monétisation

#### A. Pourboire ou « soutien » (dons) — **réaliste**

- **Fonctions** : bouton « Soutenir Moni » (achat intégré consommable ou abonnement de soutien sans
  contrepartie), lien GitHub Sponsors ou Liberapay dans le README et sur le site. Contrepartie symbolique
  possible : icône d'appli alternative, badge.
- **Avantages** : aucun conflit avec la promesse, rien à retirer aux utilisateurs, aucun serveur.
- **Limites** : revenus faibles (**[H]** une petite fraction des utilisateurs actifs donne). Sur iOS et
  Android, un pourboire **dans l'appli** passe par les achats intégrés ; les liens de don externes sont
  encadrés par les règles des stores, à vérifier.
- **Risques** : faibles. Il faut quand même un statut adapté et des CGV, car un don en échange d'un
  avantage numérique est une vente.

#### B. Application payante à l'achat — **peu adaptée**

- **Fonctions** : tout, contre 2 à 5 € une fois sur les stores.
- **Avantages** : simple, aucun serveur, cohérent avec « pas de compte ».
- **Limites** : forte friction face aux applis gratuites ; **[F]** le Web resterait gratuit et identique ;
  contraire à l'engagement « gratuite pour tous ».
- **Risques** : peu de téléchargements, et donc pas de bouche-à-oreille.

#### C. Freemium à achat unique « Moni+ » (fonctions locales avancées) — **réaliste, revenus moyens**

- **Fonctions candidates** (toutes locales, sans serveur) : import de relevés **CSV/OFX** (déjà envisagé,
  `CAHIER_DES_CHARGES.md`, § 9, point 5), **plusieurs comptes courants**, rappels par notifications locales,
  widgets, rapports PDF, OCR avancé (phase 2 de `docs/OCR_PLAN.md`), thèmes et icônes.
- **Avantages** : « payer une fois » plaît au public attaché à la vie privée ; aucun coût récurrent.
- **Limites** : il faut développer des fonctions nouvelles dignes d'être payées. **[R]** Ne rends **jamais
  payante une fonction aujourd'hui gratuite** (engagement public, réputation). Le Web resterait sans verrou.
- **Risques** : intégration des achats intégrés, qui demande un build de développement. Une bibliothèque
  d'achats peut ajouter des permissions ou des appels réseau : contrôle le manifeste fusionné et la
  conformité à la règle « 0 réseau ». Un SDK tiers comme RevenueCat ajouterait un sous-traitant et du réseau.

#### D. Abonnement à la synchronisation chiffrée « Moni Sync » — **réaliste, modèle principal recommandé**

- **Fonctions** : synchronisation automatique entre appareils (téléphone, tablette, Web), historique de
  versions dans le nuage, restauration après perte d'un téléphone. Plus tard : **budget partagé** (couple,
  colocation).
- **Avantages** : le prix couvre un **coût réel** (serveur, maintenance) et c'est facile à expliquer ;
  l'appli reste gratuite et complète hors ligne ; cela répond à ton irritant (le transfert par QR).
- **Limites** : un serveur à exploiter et à sécuriser 24 h sur 24 ; il faut ajouter la permission
  `INTERNET` à **tous** les utilisateurs Android, car la permission vaut pour toute l'appli et non pour un
  utilisateur ; la promesse « 0 connexion » devient « 0 connexion tant que tu n'actives pas la synchro ».
- **Risques** : sécurité (fuite, prise de compte), juridique (tu deviens responsable de traitement),
  dépendance aux stores pour la facturation. Tous traités aux § 3 et 4.

#### E. Licences commerciales, marque blanche, partenariats associatifs — **spéculatif**

- **Fonctions** : licence commerciale du code (prévue par le README) ; version adaptée pour des structures
  d'accompagnement budgétaire (Points conseil budget, CCAS, associations) ou d'éducation financière.
- **Limites** : **[F]** PolyForm NC autorise **déjà gratuitement** les associations caritatives et les
  établissements d'enseignement. Seuls le service, l'adaptation ou l'accompagnement seraient payants.
  **[H]** Les cycles de vente sont longs, pour un faible volume.
- **Risques** : dispersion d'un développeur solo.

#### F. Subventions — **spéculatif**

- **[H]** Les fonds « vie privée et logiciel libre » (de type NLnet / NGI) exigent généralement une licence
  open source reconnue par l'OSI. **[F]** PolyForm NC ne l'est pas (`README.md`). En seul auteur, tu pourrais
  changer de licence, mais tu perdrais la protection contre l'usage commercial par des tiers.

#### G. À écarter

| Option                                            | Pourquoi                                                                                                                                                                                                         |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publicité                                         | Exige le réseau, des SDK tiers et un consentement (bandeau, ATT sur iOS). Contraire à la promesse et aux déclarations des stores.                                                                                |
| Revente ou valorisation de données, même agrégées | Contraire à la promesse. Financièrement sensible. Base légale fragile. Et techniquement, l'éditeur n'a aucune donnée.                                                                                            |
| Affiliation bancaire (« ouvre un LEP chez X »)    | Conflit avec « jamais un conseil » (`LEGAL_NOTICE.md`, § 3). **[H]** Peut relever de l'intermédiation en opérations de banque ou du conseil en investissement, avec des statuts réglementés. Perte de confiance. |
| Connexion bancaire (DSP2) payante                 | Exclue par principe (`CAHIER_DES_CHARGES.md`, § 3). Agrégateur tiers, coûts par compte, données bancaires chez un tiers.                                                                                         |

### 2.3 Ordres de grandeur **[H]**

Hypothèses : abonnement Moni Sync à 15 €/an, commission des stores de 15 % (programmes « petites
entreprises » d'Apple et Google, à vérifier au moment du lancement).

| Scénario  | Utilisateurs actifs | Conversion | Abonnés | Revenu net des stores / an |
| --------- | ------------------- | ---------- | ------- | -------------------------- |
| Prudent   | 1 000               | 2 %        | 20      | ≈ 255 €                    |
| Médian    | 10 000              | 3 %        | 300     | ≈ 3 800 €                  |
| Optimiste | 50 000              | 5 %        | 2 500   | ≈ 32 000 €                 |

Coûts fixes **[H]** : compte Apple ≈ 99 $/an, Google 25 $ une fois, serveur européen + sauvegardes ≈ 150 à
500 €/an, domaine. À cela s'ajoutent les cotisations sociales de la micro-entreprise (de l'ordre de 20 à 25 %
du chiffre d'affaires, taux à vérifier) et surtout ton temps. **Lecture** : un revenu d'appoint plausible,
pas une entreprise, sauf traction nettement supérieure. L'essentiel est donc de **mesurer la demande avant
de construire le serveur**.

---

## 3. Comptes utilisateurs et transfert de données

### 3.1 Le besoin réel

Le besoin se décompose en trois cas, qui n'appellent pas la même solution :

1. **Changer de téléphone** (cas le plus fréquent, ponctuel).
2. **Utiliser plusieurs appareils en parallèle** (téléphone + ordinateur), en continu.
3. **Partager un budget** avec une autre personne (couple). C'est le cas qui justifie le plus un service
   payant.

### 3.2 Solutions sans compte (aucun serveur chez toi)

| #   | Solution                                                                                                                                                                                                | Ce que ça change pour l'utilisateur                                                                                 | Complexité                                                                                                                                                                                                | Coût | Confidentialité                                                               | « 0 réseau » conservé ?                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A1  | **QR amélioré** : codes « fontaine » (chaque QR aide, plus besoin d'attendre le tour suivant), cadence et densité adaptatives, code saisi au début, avec le scan qui continue pendant ce temps          | Transfert 2 à 3 fois plus rapide, mêmes limites (ponctuel, tout ou rien)                                            | Faible : `frames.ts` et `payload.ts` sont purs et testés                                                                                                                                                  | 0    | Identique                                                                     | Oui                                                                           |
| A2  | **Sauvegarde/restauration du système** (Google, iCloud, migration de téléphone)                                                                                                                         | Changement de téléphone **sans rien faire**, même plateforme seulement                                              | Faible : **déjà actif** (`allowBackup: true`) ; reste à tester et à expliquer dans l'appli                                                                                                                | 0    | Données chez Google ou Apple selon leurs conditions, PIN non restauré (§ 1.5) | Oui (c'est le système qui transfère)                                          |
| A3  | **Sauvegarde chiffrée automatique dans un dossier choisi** (iCloud Drive, Google Drive, Nextcloud, Proton Drive… via le sélecteur de fichiers) + « Ouvrir la dernière sauvegarde » sur l'autre appareil | Sauvegarde continue, restauration en deux gestes, **multi-plateforme** si les deux appareils voient le même dossier | Moyenne : accès persistant à un dossier (Storage Access Framework sur Android, signets de sécurité sur iOS, à vérifier dans la doc Expo SDK 58) ; Web limité (API File System Access, Chromium seulement) | 0    | Très bonne : fichier `.moni` chiffré, fournisseur choisi par l'utilisateur    | **Oui** : l'appli n'ouvre aucune connexion, le système synchronise le dossier |
| A4  | Réseau local (Wi-Fi)                                                                                                                                                                                    | Rapide quand les deux appareils sont sur le même réseau                                                             | Élevée ; impossible sur le Web sans serveur de signalisation                                                                                                                                              | 0    | Bonne                                                                         | **Non** : il faut la permission `INTERNET` sur Android                        |
| A5  | Bluetooth ou Nearby                                                                                                                                                                                     | Proche de A4                                                                                                        | Élevée, API différentes entre iOS et Android                                                                                                                                                              | 0    | Bonne                                                                         | Permissions Bluetooth nécessaires                                             |

### 3.3 Solutions avec compte (serveur)

| #   | Solution                                                                                                                                              | Expérience                                                          | Complexité                                                                         | Coût récurrent **[H]**                             | Confidentialité                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| B1  | **Synchro chiffrée de bout en bout par instantané** : le serveur stocke un état chiffré + un numéro de version ; la fusion se fait **sur l'appareil** | Très bonne : automatique, multi-appareils, restauration après perte | Moyenne à élevée (crypto, fusion, API, achats intégrés)                            | 10 à 40 €/mois jusqu'à environ 10 000 utilisateurs | **Très bonne** : le serveur ne voit que des données chiffrées et des métadonnées              |
| B2  | **Cadre « local-first » chiffré** (journal d'opérations ou CRDT, avec un relais auto-hébergeable)                                                     | Excellente (fusion fine, temps réel)                                | Élevée : **refonte de la couche de stockage**, dépendance structurante (à évaluer) | Relais à héberger                                  | Très bonne                                                                                    |
| B3  | Backend classique **non chiffré** (base de données en ligne)                                                                                          | Très bonne                                                          | La plus faible                                                                     | Faible à moyen                                     | **Mauvaise** : tu peux lire les budgets, une fuite expose tout, la conformité RGPD s'alourdit |
| B4  | Synchro vers **le stockage de l'utilisateur** (WebDAV, Nextcloud, S3)                                                                                 | Bonne pour un public technique                                      | Moyenne                                                                            | 0 pour toi                                         | Excellente                                                                                    |

**[R]** Écarter **B3**, qui contredit la raison d'être de Moni. **B2** n'a de sens que si le partage en temps
réel devient central. **B4** est un bon complément gratuit pour un public averti, en écho à
« auto-hébergeable » (`CAHIER_DES_CHARGES.md:154`), mais il viendrait plus tard.

### 3.4 Synthèse comparée

| Critère                 | A1 QR amélioré | A3 Dossier cloud | B1 Moni Sync (E2EE)  | B3 Backend clair |
| ----------------------- | -------------- | ---------------- | -------------------- | ---------------- |
| Simplicité d'usage      | ★★             | ★★★              | ★★★★★                | ★★★★★            |
| Effort de développement | ★ (faible)     | ★★★              | ★★★★                 | ★★★              |
| Coût d'exploitation     | 0              | 0                | faible               | faible à moyen   |
| Confidentialité         | ★★★★★          | ★★★★★            | ★★★★                 | ★                |
| Promesse « 0 réseau »   | intacte        | intacte          | opt-in               | rompue           |
| Fusion entre appareils  | non            | non              | oui                  | oui              |
| Payant possible         | non            | via Moni+        | **oui (abonnement)** | oui              |

### 3.5 Architecture recommandée pour « Moni Sync » (B1)

#### Principes

1. **Facultatif et désactivé par défaut.** Sans activation, l'appli ne fait **aucune** requête, comme
   aujourd'hui.
2. **Un « compte » sans e-mail.** L'identité est une **clé de synchronisation** aléatoire de 256 bits créée
   sur le premier appareil. Le serveur ne connaît qu'un identifiant aléatoire et l'empreinte d'un secret
   d'authentification dérivé de cette clé. L'e-mail reste **optionnel** (alertes de sécurité), voire absent
   au début. Le minimum de données est collecté.
3. **Le QR ne sert qu'une fois**, pour **appairer** un nouvel appareil : on transfère la clé (quelques
   dizaines d'octets, donc **un seul QR**) chiffrée avec le code à usage unique. La logique existe déjà
   (`packTransfer`, `QrCode`, `QrScanner`). Ensuite, tout est automatique.
4. **Kit de récupération** : une clé de secours à imprimer ou à enregistrer. Si tous les appareils sont
   perdus sans ce kit, les données du nuage sont irrécupérables, par conception (même logique que la phrase
   de passe aujourd'hui, `LEGAL_NOTICE.md`, § 4).

#### Cryptographie

- Dérivation (HKDF) de la clé racine en `K_chiffrement` (XChaCha20-Poly1305, déjà utilisé) et `K_auth`
  (preuve envoyée au serveur, qui n'en stocke qu'une empreinte).
- Comme la clé est aléatoire et non dérivée d'un mot de passe, une fuite du serveur ne permet **pas** de
  tester des phrases de passe hors ligne. C'est la raison de préférer une clé aux paramètres Argon2 actuels
  (`crypto.ts:18`, minimum OWASP), qui seraient faibles pour des données exposées en ligne.
- Le numéro de version est inclus **dans** la partie chiffrée et authentifiée, pour empêcher un serveur
  compromis de renvoyer une ancienne version sans que ce soit détecté.
- Retrait d'un appareil perdu : rotation de la clé, nouveau chiffrement de l'état, nouvel appairage des
  appareils restants. C'est acceptable à petite échelle ; des clés par appareil viendront plus tard.

#### Fusion des données

**[F]** Les éléments ont des identifiants aléatoires stables et l'état est immuable. **[F]** `diffStates()`
(`src/services/storage/diff.ts`) calcule déjà, élément par élément, les ajouts, modifications et
suppressions entre deux états.

**[R]** La fusion à trois voies côté appareil se construit dessus : base = dernier état synchronisé,
`diff(base, local)` + `diff(base, distant)`, puis application des deux. Un conflit n'apparaît que si le
**même élément** a changé des deux côtés ; il faut alors un horodatage par élément (migration de schéma) ou
un choix explicite de l'utilisateur. Les réglages se fusionnent champ par champ, les coches clé par clé. La
fonction de fusion doit être **pure** et testée comme le test de parité existant
(`src/features/budget/domain/__tests__/parity.test.ts`).

#### Serveur

- API minimale : authentification, `GET /etat` (avec numéro de version), `PUT /etat` (si la version
  correspond, sinon 409 → l'appareil fusionne puis réessaie), liste et retrait des appareils, suppression du
  compte, export des métadonnées.
- Limites : taille maximale d'état (par exemple 5 Mo), limitation de débit, aucune journalisation du contenu
  des requêtes, adresses IP conservées le moins longtemps possible.
- Hébergement **dans l'UE** chez un hébergeur européen, contrat de sous-traitance RGPD, sauvegardes
  chiffrées.
- Abonnements : achats intégrés liés à l'identifiant aléatoire (`appAccountToken` sur iOS,
  `obfuscatedAccountId` sur Android) et vérifiés côté serveur. **[H]** Les notifications temps réel de Google
  passent par Google Cloud Pub/Sub, un sous-traitant de plus ; une interrogation à la demande de l'API Google
  Play peut suffire au début.
- **[H]** Volume : 10 000 utilisateurs × 100 Ko × 10 versions ≈ 10 Go. Un petit serveur suffit.

#### Changements côté application

| Fichier / zone                                                      | Changement                                                                                                                                                                                     |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.config.ts:38`                                                  | Ne plus bloquer `INTERNET` en production (impact sur la promesse publique, à annoncer). Mettre à jour le manifeste de confidentialité iOS si des données sont déclarées.                       |
| `eslint.config.js:35`                                               | Garder l'interdiction de `fetch` partout **sauf** dans `src/services/sync/**`, pour que le réseau reste isolé et auditable.                                                                    |
| `scripts/build-pwa.mjs:104`                                         | CSP `connect-src` limitée au seul domaine de synchro.                                                                                                                                          |
| `src/types/domain.ts`, `sqlite/migrations.ts`, Dexie, `sanitize.ts` | Si horodatage par élément : `SCHEMA_VERSION = 2` + migrations SQLite, IndexedDB et import (procédure déjà décrite dans `docs/OCR_PLAN.md`, § 2, point 4).                                      |
| `src/services/store/budgetStore.ts`                                 | Déclencher la synchro après `flush()` et au passage en arrière-plan ; ajouter « fusionner » à côté de `replaceAll`.                                                                            |
| Nouveau `src/features/sync/`                                        | `domain/` (fusion pure, enveloppe, tests), `services/` (client API, clés en Keychain/Keystore), écrans (activer, appairer, appareils, kit de secours, supprimer le compte).                    |
| Web                                                                 | **[R]** Pas de synchro Web au lancement, ou synchro avec avertissement : les clés y sont moins protégées (`secureStorage.web.ts`) et le code servi par le site peut être modifié côté serveur. |
| Documentation                                                       | `PRIVACY_POLICY.md`, `LEGAL_NOTICE.md`, `NETWORK_AUDIT.md`, `README.md` et `PrivacyScreen.tsx:20` (« Aucune. ») deviennent faux tels quels.                                                    |

#### Changements côté infrastructure

- Un **nouveau serveur dédié** (ne pas réutiliser le VPS actuel, § 1.6), avec un sous-domaine d'API,
  TLS + HSTS, pare-feu, mises à jour automatiques, sauvegardes chiffrées hors site et supervision sans outil
  de suivi tiers.
- La CI ajoute la construction et le déploiement de l'API, ses tests et une analyse des dépendances. Les
  builds iOS EAS sont à ajouter, car aujourd'hui seul Android est construit.
- Des procédures : réponse à incident, restauration testée, rotation des secrets.

---

## 4. Confidentialité, sécurité et obligations (UE et France)

> Pas un avis juridique. L'objectif est de lister ce qui doit être examiné et préparé.

### 4.1 Qualification selon les scénarios

| Scénario                               | Situation au regard du RGPD **[H]**                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aujourd'hui (100 % local)              | L'éditeur ne traite pas les données de budget, puisqu'il ne les reçoit pas. Restent les e-mails de contact et les journaux d'accès du serveur web, qui contiennent des adresses IP.                                                                                                                                                                                                                             |
| A3 (dossier cloud choisi)              | Inchangé : le fichier va chez un fournisseur choisi et contracté par l'utilisateur, sans passer par toi.                                                                                                                                                                                                                                                                                                        |
| B1 (Moni Sync chiffré de bout en bout) | Tu deviens **responsable de traitement** : identifiant de compte, empreinte d'authentification, adresses IP, horodatages, taille des données, appareils, statut d'abonnement. Les **données chiffrées restent des données personnelles** (pseudonymisées, rattachées à un compte), même si tu ne peux pas les lire. Le chiffrement de bout en bout réduit fortement les risques sans supprimer les obligations. |
| B3 (non chiffré)                       | Responsable de traitement de données financières détaillées, susceptibles de révéler des données de l'art. 9 (§ 1.2). Obligations et risques maximaux.                                                                                                                                                                                                                                                          |

### 4.2 Risques liés au stockage et à la synchronisation, et mesures

| Risque                                                                 | Mesure                                                                                                                                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fuite de la base du serveur                                            | Chiffrement de bout en bout avec une clé aléatoire (aucune attaque hors ligne sur un mot de passe) ; métadonnées minimales ; chiffrement au repos du disque |
| Prise de contrôle d'un compte (suppression, écrasement)                | Secret à forte entropie, versions conservées côté serveur, numéro de version authentifié, retrait d'appareil                                                |
| Serveur malveillant ou compromis qui renvoie une vieille version       | Version monotone vérifiée dans le contenu chiffré                                                                                                           |
| Perte de la clé                                                        | Kit de récupération, explications claires, copies locales toujours présentes                                                                                |
| Vol d'un appareil déverrouillé                                         | Verrouillage existant ; retrait de l'appareil et rotation de clé                                                                                            |
| Version Web : code servi modifiable côté serveur, clés en localStorage | Synchro Web différée ou avertie ; CSP stricte ; intégrité des fichiers ; protection des clés à étudier (WebCrypto non extractible)                          |
| Chaîne d'approvisionnement (dépendance ou build compromis)             | Verrouillage des versions (`package-lock.json`), revue des dépendances, CI isolée (déjà en place pour le déploiement), réseau confiné à `src/services/sync` |
| Métadonnées (rythme d'usage)                                           | Regrouper les synchros, ne pas journaliser les contenus, conserver les IP le moins longtemps possible                                                       |
| Indisponibilité ou arrêt du service                                    | L'appli reste pleinement utilisable hors ligne ; export toujours disponible ; préavis d'arrêt prévu dans les CGU                                            |
| Utilisateurs mineurs (Livret jeune : 12 à 25 ans)                      | Classification d'âge des stores, CGU, base légale adaptée, attention à la majorité numérique de 15 ans en France lorsque la base légale est le consentement |

### 4.3 Documents et informations à préparer ou à examiner

| Document / sujet                                  | Pourquoi                                                                                                                                                                                                     | Quand                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| **Mentions légales**                              | Hébergeur obligatoire (**manquant aujourd'hui**, § 1.7) ; en activité professionnelle : identité complète, numéro SIREN, fin de l'anonymat                                                                   | **Tout de suite**, puis à l'immatriculation |
| **Politique de confidentialité**                  | RGPD art. 13 : finalités, bases légales (exécution du contrat pour la synchro), données, sous-traitants, transferts hors UE, durées, droits, réclamation CNIL                                                | Avant toute bêta de la synchro              |
| **CGU** (refonte) et **CGV**                      | Description du service, prix, durée, renouvellement, résiliation, rétractation, garanties des contenus et services numériques, médiation de la consommation, arrêt du service                                | Avant le premier paiement                   |
| Registre des traitements (art. 30)                | Recommandé même pour une petite structure, et exigé si le traitement n'est pas occasionnel                                                                                                                   | Avant la bêta                               |
| Analyse d'impact (AIPD, art. 35)                  | Données financières à caractère hautement personnel : à évaluer ; au minimum, documenter pourquoi elle n'est pas requise                                                                                     | Pendant la conception                       |
| Contrats de sous-traitance (art. 28)              | Hébergeur, éventuel service d'e-mails                                                                                                                                                                        | Avant la bêta                               |
| Durées de conservation                            | Ex. **[H]** : compte inactif 24 mois (avec préavis) ; compte supprimé effacé tout de suite, sauvegardes purgées sous 30 jours ; journaux de sécurité 6 à 12 mois ; pièces comptables 10 ans en vente directe | Avant la bêta                               |
| Procédure d'exercice des droits                   | Accès, effacement, portabilité (l'export JSON existant aide), délai d'un mois                                                                                                                                | Avant la bêta                               |
| Procédure de violation de données (art. 33 et 34) | Notification à la CNIL sous 72 h, information des personnes                                                                                                                                                  | Avant la bêta                               |
| Mesures de sécurité (art. 32)                     | Description de la crypto, gestion des clés, durcissement du serveur, sauvegardes, journalisation                                                                                                             | Pendant la conception                       |
| Déclarations des stores                           | Google « Sécurité des données » et Apple « Confidentialité de l'app » à refaire ; **suppression de compte dans l'appli** (exigence Apple) et via une URL web (exigence Google)                               | Avant la soumission                         |
| Règlement sur les services numériques (DSA)       | **[H]** Un service de stockage peut être un « service d'hébergement » : point de contact, informations dans les CGU, mécanisme de signalement ; à faire qualifier                                            | Avant le lancement                          |
| Cryptologie                                       | **[H]** Déclaration à l'ANSSI et questionnaire d'export d'Apple : à vérifier **dès maintenant** (les sauvegardes chiffrées existent déjà), et à revoir avec la synchro                                       | Maintenant                                  |
| Marque « Moni »                                   | Recherche d'antériorité INPI et EUIPO, puis dépôt (classes à choisir avec un conseil)                                                                                                                        | Avant d'investir dans la marque             |
| Accessibilité (règlement européen EAA)            | **[H]** Les micro-entreprises qui fournissent des services en sont probablement exemptées : à vérifier                                                                                                       | Avant le lancement payant                   |

### 4.4 Statut, fiscalité, consommation

- **[R]** Créer une **micro-entreprise** avant d'encaisser quoi que ce soit, puis faire valider la nature des
  revenus (BNC ou BIC), les cotisations et la TVA par un expert-comptable ou l'URSSAF.
- **[H]** Via les stores, Apple et Google collectent et reversent la TVA européenne. Reste à faire préciser
  qui est le vendeur au sens du droit de la consommation selon le store, avec ses conséquences (médiation,
  rétractation).
- **[H]** En vente directe sur le Web (hors stores) s'ajoutent la TVA (guichet unique OSS au-delà des seuils),
  la résiliation « en trois clics », les factures et un médiateur de la consommation. **[R]** C'est une raison
  de **vendre uniquement via les stores** au début. Un abonnement acheté sur mobile peut ensuite donner accès
  à la synchro sur le Web.
- **[F]** Les mentions « gratuite » et « sans but lucratif » doivent être revues (`README.md`,
  `LEGAL_NOTICE.md`). **[R]** Garantir par écrit que **les fonctions actuelles resteront gratuites**.

---

## 5. Conclusions

### 5.1 Diagnostic synthétique

| Atout                                                                                      | Preuve                                                                             |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Promesse de confidentialité **vérifiable**, rare sur le marché                             | `eslint.config.js:35`, `app.config.ts:38`, `build-pwa.mjs:104`, `NETWORK_AUDIT.md` |
| Fonctions françaises spécifiques (livrets réglementés, quinzaines, taux sourcés)           | `src/features/savings/`, `docs/RATES.md`                                           |
| Qualité d'ingénierie (cœur pur, migrations, tests, CI, rollback)                           | `src/features/*/domain`, `src/services/storage/`, `.github/workflows/`             |
| Architecture prête pour une synchro (état immuable, identifiants aléatoires, `diffStates`) | `budgetStore.ts`, `diff.ts`, `utils/id.ts`                                         |
| Briques crypto et QR réutilisables                                                         | `backup/domain/crypto.ts`, `transfer/`                                             |

| Faiblesse                                                                                       | Preuve                                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Aucune traction mesurée, distribution mobile incomplète (iOS non construit, Android en interne) | GitHub, `release.yml`, `eas.json`                       |
| Saisie manuelle (pas d'import de relevés), un seul compte courant                               | `Settings.balance` unique, `CAHIER_DES_CHARGES.md`, § 9 |
| Transfert entre appareils malcommode                                                            | § 1.4                                                   |
| Engagements « gratuit / sans but lucratif » et mentions légales incomplètes                     | `LEGAL_NOTICE.md:7`, `:18`, `:45`                       |

**Verdict [H]** : Moni est **monétisable de façon cohérente**, à condition de faire payer un **service**
(synchro, partage) et non la confidentialité elle-même. Le potentiel réaliste est un **revenu d'appoint**,
conditionné à une distribution réelle sur les stores. L'étape qui compte le plus n'est pas technique : c'est
de **mesurer la demande**.

### 5.2 Comparaison des modèles les plus pertinents

| Modèle                          | Cohérence avec Moni | Revenu potentiel **[H]** | Effort   | Coût récurrent | Risque principal                        | Verdict                    |
| ------------------------------- | ------------------- | ------------------------ | -------- | -------------- | --------------------------------------- | -------------------------- |
| D. Abonnement Moni Sync         | ★★★★                | moyen                    | élevé    | faible         | Sécurité et conformité d'un serveur     | **Modèle principal**       |
| A. Pourboire / soutien          | ★★★★★               | faible                   | faible   | nul            | Revenus symboliques                     | **Tout de suite**          |
| C. Moni+ à achat unique         | ★★★★                | faible à moyen           | moyen    | nul            | Verrou contournable par le Web          | **Complément**, si demande |
| E. Licences, associations       | ★★★                 | incertain                | variable | variable       | Dispersion                              | Opportuniste               |
| B. Appli payante                | ★★                  | faible                   | faible   | nul            | Peu de téléchargements                  | Non                        |
| Publicité, données, affiliation | ★                   | —                        | —        | —              | Perte de confiance, cadre réglementaire | **Non**                    |

### 5.3 Recommandation : comptes et transfert de données

1. **Pas de compte obligatoire, jamais.** L'appli reste complète, gratuite et hors ligne (engagement
   actuel, avantage concurrentiel).
2. **Tout de suite, sans compte** : (a) QR plus rapide (A1) ; (b) tester et **expliquer** la restauration
   par la sauvegarde du système lors d'un changement de téléphone (A2, déjà active) ; (c) **sauvegarde
   chiffrée automatique dans un dossier choisi** (A3). Ces trois mesures couvrent le cas n° 1 (changer de
   téléphone) sans rien casser.
3. **Ensuite, un « compte » optionnel = Moni Sync (B1)** : clé aléatoire plutôt qu'e-mail, appairage par
   **un seul QR**, chiffrement de bout en bout, fusion sur l'appareil, abonnement via les stores. C'est le
   cas n° 2, puis le cas n° 3 (budget partagé), qui en est l'extension naturelle et payante.
4. **Plus tard, éventuellement** : B4 (synchro vers son propre WebDAV ou Nextcloud) en option gratuite pour
   un public averti. Elle renforce la crédibilité (« tu n'es pas obligé de me faire confiance »).

### 5.4 Fonctionnalités à envisager, par priorité

| Priorité   | Fonctionnalité                                                                                      | Valeur                  | Payant ?            | Appui dans le dépôt                                                              |
| ---------- | --------------------------------------------------------------------------------------------------- | ----------------------- | ------------------- | -------------------------------------------------------------------------------- |
| P0         | Compléter les mentions légales, corriger les écarts de doc (§ 1.7)                                  | Conformité              | —                   | `LEGAL_NOTICE.md:18`, `README.md:150`                                            |
| P0         | Publier sur Google Play puis l'App Store ; suivre les statistiques agrégées des consoles (sans SDK) | Mesurer la demande      | —                   | `release.yml`, `eas.json`                                                        |
| P1         | QR « fontaine » plus rapide (A1)                                                                    | Confort                 | Gratuit             | `transfer/domain/frames.ts`                                                      |
| P1         | Parcours « changer de téléphone » (tester et expliquer A2)                                          | Confort                 | Gratuit             | `app.config.ts:108`                                                              |
| P1         | Sauvegarde chiffrée automatique dans un dossier (A3)                                                | Sécurité des données    | Gratuit             | `backup/services/backupService.ts`                                               |
| P1         | Pourboire / soutien (achats intégrés)                                                               | Premiers revenus        | Payant (facultatif) | —                                                                                |
| P1         | Import de relevés CSV/OFX (local)                                                                   | Forte (moins de saisie) | Gratuit ou Moni+    | `CAHIER_DES_CHARGES.md`, § 9, point 5                                            |
| P2         | **Moni Sync** (E2EE, appairage QR, kit de secours, appareils, suppression de compte)                | Forte                   | **Abonnement**      | `diff.ts`, `crypto.ts`, `transfer/`                                              |
| P2         | Rappels par notifications locales (sauvegarde, taux)                                                | Moyenne                 | Gratuit             | `CAHIER_DES_CHARGES.md`, § 9, point 6 (`POST_NOTIFICATIONS` bloquée aujourd'hui) |
| P3         | **Budget partagé** (couple, colocation)                                                             | Forte                   | Abonnement          | Extension de Moni Sync                                                           |
| P3         | Plusieurs comptes courants, widgets, rapport PDF, OCR phase 2                                       | Moyenne                 | Moni+               | `docs/OCR_PLAN.md`, `Settings.balance`                                           |
| Spéculatif | Synchro auto-hébergée (WebDAV), marque blanche associative, licences commerciales                   | Incertaine              | Variable            | `CAHIER_DES_CHARGES.md:154`, `README.md`                                         |

### 5.5 Feuille de route

Les durées sont des **hypothèses** pour un développeur seul, à temps partiel.

#### Étape 0 : assainir et mesurer (environ 1 mois)

| Technique                                                                   | Sécurité                                                               | Confidentialité                                               | Juridique                                                                                                      |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Builds iOS dans la CI ; tests sur de vrais appareils (dont restauration A2) | Revue des dépendances ; vérifier les paramètres Argon2 des sauvegardes | Corriger le README (caméra) et le cahier des charges obsolète | **Hébergeur dans les mentions légales** ; recherche de marque ; cryptologie (ANSSI, Apple) ; conditions du VPS |

**Sortie** : appli publiée sur au moins un store, mentions conformes, premiers chiffres d'installation.

#### Étape 1 : un meilleur transfert sans serveur et un premier revenu (1 à 3 mois)

| Technique                                                                                              | Sécurité                                              | Confidentialité                                                            | Juridique                                                                                                |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A1 (QR fontaine), A3 (dossier cloud), parcours A2 ; achat intégré « soutien » (contrôler le manifeste) | Tests de la nouvelle enveloppe et des bornes d'import | Aucune collecte : politique inchangée, sauf ajout de la mention des achats | **Micro-entreprise** ; CGU et CGV de base ; mentions professionnelles ; déclarations des stores (achats) |

**Sortie** : transfert nettement plus simple, premiers revenus, **test de la demande** pour la synchro
(question dans l'appli renvoyant vers une page web, liste d'attente).

#### Étape 2 : concevoir Moni Sync (2 à 3 mois, en parallèle)

| Technique                                                                                                                            | Sécurité                                                                                                                                    | Confidentialité                                                                            | Juridique                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Migration de schéma si horodatages ; fusion pure et testée ; module `src/features/sync` ; API minimale ; règle ESLint et CSP ciblées | **Spécification crypto écrite** (dérivation, appairage, rotation, version authentifiée) ; modèle de menaces ; relecture externe si possible | AIPD ou note justifiant son absence ; minimisation (pas d'e-mail) ; durées de conservation | Registre des traitements ; contrat de sous-traitance avec l'hébergeur ; politique de confidentialité v2 ; CGU de service |

**Sortie** : spécification validée, prototype de fusion testé, documents juridiques en brouillon.

#### Étape 3 : bêta fermée de Moni Sync (environ 2 mois)

| Technique                                                                                                                                                                  | Sécurité                                                                                        | Confidentialité                                                                               | Juridique                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Serveur dédié dans l'UE, CI de l'API, achats intégrés liés au compte, TestFlight et test fermé Google (12 testeurs pendant 14 jours, déjà noté dans le cahier des charges) | Durcissement, sauvegardes testées, plan de réponse à incident, procédure de violation sous 72 h | Écran « Confidentialité » et `NETWORK_AUDIT.md` réécrits ; avertissement clair à l'activation | Déclarations des stores ; suppression de compte (dans l'appli et via une URL) ; qualification DSA ; validation des CGV par un professionnel |

**Sortie** : synchro fiable sur quelques dizaines d'utilisateurs, sans perte de données.

#### Étape 4 : lancement payant et suivi

- Abonnement Moni Sync. Engagement écrit que l'appli hors ligne reste gratuite.
- Suivi : taux de conversion (rapports des stores), incidents, coûts du serveur.
- Revue annuelle : sécurité, conservation des données, dépendances.

#### Étape 5 : extensions (si la demande se confirme)

- Budget partagé, Moni+ (CSV/OFX avancé, plusieurs comptes, widgets), synchro auto-hébergée (B4).

---

## Annexe : méthode de l'estimation des QR codes

Jeux de données générés (30 lignes récurrentes, 12 catégories, 4 livrets avec un mouvement par mois,
3 objectifs, une coche par ligne et par mois), sérialisés en JSON, compressés en deflate niveau 9 (comme
fflate), avec 16 octets d'authentification, un encodage base64 et environ 250 octets d'enveloppe. Découpage
en blocs de 600 caractères (`DEFAULT_CHUNK`) et 280 ms par QR (`FRAME_MS`). Les vrais libellés, plus variés,
se compressent moins bien : les chiffres réels sont probablement plus élevés.
