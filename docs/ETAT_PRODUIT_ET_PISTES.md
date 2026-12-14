# Moni : état du produit, comptes, synchronisation, prix et synchronisation bancaire

> **Date** : 10 décembre 2026. **Statut** : analyse de travail, rien n'est décidé ni implémenté au-delà de ce que
> dit le § 1. Ce document **n'est pas un avis juridique, fiscal ou comptable**. Les points juridiques sont à faire
> valider (§ 7).
>
> Il complète, sans les répéter :
>
> - [SYNC_CONCEPTION.md](SYNC_CONCEPTION.md) : architecture de la synchro, fusion ;
> - [COMPTES_ABONNEMENTS.md](COMPTES_ABONNEMENTS.md) : comptes et abonnements sur iOS, Android et le Web, modèle 1
>   retenu ;
> - [SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md) : protocole cryptographique, en brouillon ;
> - [DROITS_ABONNEMENT.md](DROITS_ABONNEMENT.md) : machine à états des droits.

Légende :

- **[C]** confirmé par une source officielle ou par le code, lu le 10/12/2026 ;
- **[E]** estimation chiffrée ;
- **[H]** hypothèse ;
- **[R]** recommandation ;
- **[V]** à faire valider ou confirmer.

## 0. En bref

> **Mise à jour du 14 décembre 2026 : comptes et synchro en cours de développement.** Le compte (e-mail + mot de
> passe ou Google, TOTP à chaque nouvelle connexion, puis biométrie) et la synchro chiffrée de bout en bout sont en
> cours de développement, sur mobile seulement, avec Supabase (UE) et Brevo pour les e-mails. Tout est **derrière un
> drapeau** désactivé par défaut : l'app publiée reste 100 % locale. Tant que le format 1
> ([SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md)) n'a pas été relu par un spécialiste en cryptographie, seules des **données
> fictives** passent par le serveur. Les décisions D2, D9 et D12 ont été révisées
> ([COMPTES_ABONNEMENTS.md](COMPTES_ABONNEMENTS.md) § 11.1). Les passages ci-dessous qui disent que rien n'est
> développé, ou qui décrivent un compte sans e-mail, datent du 10/12/2026.

- **Aujourd'hui, Moni est une app complète, gratuite, 100 % locale et sans compte**, publiée sur le Web
  (application installable, utilisable hors ligne). Android et iOS sont prêts à être compilés, mais ne sont pas
  publiés dans les stores.
- **La synchronisation et l'offre payante n'existent que sur le papier et dans du code préparatoire** : fusion,
  cryptographie, droits d'abonnement (106 tests). Aucun de ces modules n'est branché à l'app ni à un serveur.
- **Le « compte Moni » n'existe pas encore.** Les comptes que Moni suit (compte courant, livrets) sont des données
  locales. Ils resteront chiffrés de bout en bout dans la synchro : le serveur ne les verra jamais.
- **Prix [E][R]** : Moni Sync autour de **19,99 € par an** (fourchette 14,99 à 24,99 €), ou **2,49 € par mois**,
  essai court, tout le reste gratuit. C'est en dessous des apps concurrentes, qui incluent la connexion bancaire.
  Une concurrente (Spendee) offre même la synchro gratuitement. Ce prix reste à tester en bêta.
- **Synchronisation bancaire automatique : pas réaliste pour Moni à court terme.**
  - Il faudrait un statut réglementé, ou un contrat avec un prestataire agréé, sur devis.
  - Les données bancaires passeraient en clair chez un tiers et probablement par le serveur de Moni.
  - L'utilisateur devrait se réauthentifier auprès de sa banque au moins tous les 180 jours.
  - **[R]** Commencer par l'**import de relevés** (CSV, OFX), local, gratuit et hors ligne.

## 1. État des lieux

### 1.1 Dépôt et branches [C]

| Élément              | État                                                                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version              | 1.5.0 (`package.json`)                                                                                                                                                                                                                          |
| Branche de travail   | `feature/sync-fusion`, partie de `67848bc` (même commit que `develop`)                                                                                                                                                                          |
| `main` distant       | `b560d4e` : contient en plus la PR ydeloustal/moni#28 (mentions légales et confidentialité), **pas encore reportée dans `develop`** ni dans la branche de travail                                                                               |
| Modifié, non commité | `package.json` et `package-lock.json` : ajout de `@noble/curves` 2.4.0                                                                                                                                                                          |
| Non suivi par git    | `docs/ANALYSE_MONETISATION.md`, `COMPTES_ABONNEMENTS.md`, `SYNC_CONCEPTION.md`, `SYNC_PROTOCOLE.md`, `DROITS_ABONNEMENT.md`, ce document, `src/features/sync/`, `src/features/entitlements/`, ainsi que `.idea/` et `design/` (fichiers locaux) |
| Contrôles            | `npm run check` passe (typecheck, lint, tests)                                                                                                                                                                                                  |

### 1.2 Ce qui existe et fonctionne dans l'app [C]

| Domaine                   | Fonctions                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Budget                    | Revenus et dépenses récurrents (mensuels à annuels, période de validité, ligne « coupée » pour simuler), opérations ponctuelles, solde saisi avec pointage des opérations déjà passées |
| Prévisions                | Reste à dépenser par jour, fin de mois prévue, 12 mois à venir, plan d'épargne qui garde une marge de sécurité                                                                         |
| Historique                | Moyennes, tendances, dépenses par catégorie sur 6 ou 12 mois                                                                                                                           |
| Catégories et abonnements | Catégories « besoin » ou « envie » (repère 50/30/20), coût mensuel et annuel des abonnements                                                                                           |
| Épargne                   | Livret A, LDDS, LEP, CEL, PEL, Livret jeune, livrets bancaires, autres ; mouvements ; estimation des intérêts avec un fichier de taux vérifié (`rates:check`)                          |
| Objectifs                 | Montant visé, progression, délai estimé, simulateur                                                                                                                                    |
| Scan                      | Ticket, facture ou capture lus **sur l'appareil** (OCR). Le fichier temporaire est supprimé après la lecture                                                                           |
| Sécurité locale           | Verrouillage par code à 6 chiffres ou biométrie                                                                                                                                        |
| Sauvegarde                | Fichier `.moni` chiffré par phrase de passe (Argon2id + XChaCha20-Poly1305) ; exports JSON et CSV ; import des données Moni et de l'ancienne version PHP                               |
| Transfert                 | Copie vers un autre appareil par une suite de QR codes, chiffrée avec un code à usage unique de 10 caractères                                                                          |
| Interface                 | Thème clair ou sombre, 7 couleurs d'accent, contraste WCAG AA vérifié par un test                                                                                                      |
| Stockage                  | SQLite sur iOS et Android, IndexedDB sur le Web, derrière l'interface `BudgetRepository`. Pas de chiffrement propre à l'app : la base repose sur la protection de l'appareil           |
| Réseau                    | **Aucun appel à l'exécution.** Sur le Web, la CSP l'impose au navigateur (`connect-src 'none'`)                                                                                        |
| Plateformes               | Web : application installable à moni.ydeloustal.fr, en production. Android et iOS : profils de build EAS prêts, **publication dans les stores prévue mais pas faite**                  |
| Juridique                 | Mentions légales et politique de confidentialité dans l'app et dans `docs/` (fusionnées dans `main`)                                                                                   |

### 1.3 Ce qui est seulement documenté ou conçu

| Document                                         | Contenu                                                                                       | État                                                                  |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [SYNC_CONCEPTION.md](SYNC_CONCEPTION.md)         | Architecture de la synchro, modèle de menaces, fusion, feuille de route                       | Conception                                                            |
| [COMPTES_ABONNEMENTS.md](COMPTES_ABONNEMENTS.md) | Achats Apple, Google et Web ; compte commun ; restauration ; suppression ; décisions D1 à D13 | Modèle 1 retenu le 10/12/2026                                         |
| [SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md)           | Format 1 : nonces, version, clés, appareils, récupération                                     | **Brouillon**, relecture cryptographique exigée avant tout usage réel |
| [DROITS_ABONNEMENT.md](DROITS_ABONNEMENT.md)     | Machine à états des droits, règles des stores à confirmer                                     | Conception + code non branché                                         |
| `ANALYSE_MONETISATION.md`                        | Première analyse de la monétisation                                                           | Non suivi par git, document de stratégie                              |

### 1.4 Code préparatoire non relié à l'app [C]

Aucun fichier de `app/` ni des autres fonctionnalités n'importe ces modules (vérifié par recherche dans le code).

| Module                              | Rôle                                                                                                                                              | Tests |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `src/features/sync/domain/merge.ts` | Fusion à trois voies de deux états de budget, avec la liste des conflits                                                                          | 27    |
| `src/features/sync/domain/crypto/`  | Format 1 : code de secours, HPKE, enveloppe des versions, envoi des clés, journal signé des appareils, vecteurs de test, compatibilité Web Crypto | 49    |
| `src/features/entitlements/domain/` | Droits d'abonnement : événements vérifiés, ordre, doublons, rattachement, décision d'accès, traduction Apple et Google                            | 30    |

### 1.5 Ce qui reste à développer pour la synchro payante

Dans l'ordre de la feuille de route (§ 8) :

- **Relecture cryptographique**, puis gel du format 1.
- **Serveur** :
  - comptes, appareils, défis de connexion, versions chiffrées, journal des appareils ;
  - service des droits branché sur les stores (adaptateurs, signatures, réconciliation) ;
  - jeton d'affichage signé ;
  - base de données, sauvegardes, supervision ;
  - page Web de suppression du compte.
- **App** :
  - stockage des clés dans le trousseau de l'appareil ;
  - client de synchro, isolé dans `src/services/sync` ;
  - écrans : activation, code de secours, appairage par QR, liste des appareils, conflits, offre, restauration,
    suppression ;
  - SDK d'achat ;
  - build de développement.
- **Exploitation et juridique** :
  - statut, CGU et CGV, médiateur, politique de confidentialité mise à jour ;
  - fiches des stores et déclarations de confidentialité ;
  - bêta fermée.

## 2. Deux sortes de « comptes »

### 2.1 Les comptes financiers suivis dans Moni [C]

Ce sont des **données de l'utilisateur**, saisies à la main et stockées sur l'appareil :

- **un compte courant** : un solde saisi à une date, et le pointage des opérations déjà passées ;
- **des livrets et comptes d'épargne** : produit, banque (texte libre), solde, taux, date d'ouverture, mouvements ;
- **des objectifs** d'épargne.

Moni ne gère pas plusieurs comptes courants, ni les cartes à débit différé, les crédits, les placements ou les
autres devises. Elle n'est reliée à aucune banque.

Dans la synchro, ces comptes ne sont **qu'un contenu du budget chiffré**. Le serveur n'en voit ni le nombre, ni les
noms, ni les montants ([SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md) § 11).

### 2.2 Le compte utilisateur Moni (en cours de développement)

C'est l'identité qui permet la synchro et l'abonnement. **Modèle révisé le 14/12/2026 (décision D2)** : e-mail +
mot de passe, ou Google, avec un **TOTP** à chaque nouvelle connexion, puis déverrouillage par biométrie. Le mot de
passe ne déchiffre rien : la clé des données s'obtient par **appairage QR** ou avec le **code de secours**. Le
compte est développé derrière un drapeau, avec des données fictives uniquement, jusqu'à la relecture
cryptographique.

Le tableau ci-dessous décrit encore le modèle d'origine (clé sans e-mail) ; seules la création et la connexion
changent : elles passent par Supabase Auth, et la clé de chaque appareil s'ajoute au JWT (D12).

| Besoin                    | Ce qu'il faut                                                                                                                                                                                                                                                                                             | État                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Création**              | L'appareil tire l'identifiant, sa clé d'appareil et la clé de données, puis affiche le code de secours (56 caractères) et demande de le recopier. Le serveur enregistre l'identifiant, le premier appareil et le journal signé                                                                            | Protocole et code préparés (`deviceLog`, `recoveryCode`) ; serveur et écrans à faire |
| **Connexion**             | Pas de mot de passe : chaque appareil signe un défi du serveur avec **sa** clé (D12)                                                                                                                                                                                                                      | Décrit (SYNC_PROTOCOLE § 10) ; à coder à l'étape 3                                   |
| **Modification**          | Il n'y a ni e-mail ni nom à changer. On peut seulement renouveler le code de secours, renouveler la clé d'un appareil ou changer d'abonnement                                                                                                                                                             | Décrit (§ 9.3 et 9.6) ; journal codé                                                 |
| **Récupération**          | Ajouter un appareil par QR depuis un appareil déjà relié ; ou saisir le code de secours sur iOS ou Android, avec un **délai** (par exemple 72 h) et une alerte aux autres appareils. Sans appareil ni code, les données du serveur sont perdues, mais l'abonnement peut être rattaché à un nouveau compte | Décrit ; délai et alertes côté serveur à faire                                       |
| **Gestion des appareils** | Liste des appareils, retrait d'un appareil suivi d'un changement de clé obligatoire, limite par compte (par exemple 5)                                                                                                                                                                                    | Journal et rotation codés ; écrans et serveur à faire                                |
| **Suppression**           | Dans l'app (signée par l'appareil), avec un avertissement si un abonnement Apple ou Google est actif ; abonnement Web résilié par le serveur ; données du serveur effacées tout de suite, sauvegardes à leur échéance ; page Web avec un code de suppression à usage unique (exigence Google)             | Conçu (COMPTES § 6.8) ; effet « résilier le Web » codé ; le reste à faire            |
| **Export des données**    | Les exports **existent déjà** : `.moni`, JSON, CSV. Ils couvrent la portabilité des données de budget. À ajouter : l'export des **métadonnées du serveur** (dates, appareils, état de l'abonnement) sur demande (droit d'accès, RGPD art. 15) **[R]**                                                     | Local fait ; serveur à faire                                                         |

### 2.3 Ce qui reste gratuit et hors ligne [R]

Tout ce qui existe aujourd'hui (§ 1.2), sans limite de durée, sans compte et sans réseau. L'app ne fait **aucune**
requête tant que Moni Sync n'est pas activé. Une fin d'abonnement ne touche jamais aux données locales. L'import de
relevés bancaires proposé au § 5.6 resterait lui aussi local et gratuit.

## 3. Fonctions de synchronisation

### 3.1 Données à synchroniser

| Donnée                                                                                                                                              | Synchronisée ?                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Récurrences, opérations, catégories, livrets et mouvements, objectifs, pointages, réglages du budget (solde, marge de sécurité, taux du simulateur) | **Oui**, dans la version chiffrée                                                                                  |
| Notes libres des opérations et récurrences                                                                                                          | Oui, chiffrées comme le reste : ce sont des données personnelles                                                   |
| Date de la dernière sauvegarde (`lastBackupAt`)                                                                                                     | **[V]** Plutôt propre à chaque appareil : à sortir du budget synchronisé ou à fusionner en gardant la plus récente |
| Thème et couleur d'accent                                                                                                                           | **[R]** Non, c'est un choix propre à chaque appareil                                                               |
| Code de verrouillage, biométrie                                                                                                                     | **Jamais** : ils restent dans le trousseau de l'appareil                                                           |
| Clés de synchro                                                                                                                                     | Jamais en clair : chaque appareil a les siennes, et la clé de données circule chiffrée pour chaque appareil        |
| Images scannées                                                                                                                                     | Rien à synchroniser : elles ne sont pas conservées                                                                 |

### 3.2 Conflits

Moteur codé dans `merge.ts`, testé, non branché :

- fusion à trois voies, champ par champ : les modifications de deux appareils sur des champs différents se
  cumulent ;
- aucun ajout n'est perdu ;
- si le même champ est modifié des deux côtés, une **règle fixe** tranche et le conflit est signalé. Il n'y a pas
  d'horodatage, faute d'horloge fiable entre appareils ;
- le solde du compte et son pointage sont traités d'un bloc, de même que le solde d'un livret avec sa date et ses
  mouvements. On évite ainsi un mélange incohérent.

**[R]** L'app montrera un écran « Modifications fusionnées » avec la liste des conflits et la valeur gardée. On
pourra choisir l'autre valeur.

### 3.3 Suppressions

- Supprimé d'un côté et non modifié de l'autre : supprimé.
- Supprimé d'un côté et modifié de l'autre : **la version modifiée est gardée**, et un conflit est signalé.
- **[R]** Le serveur garde les **N dernières versions** chiffrées (par exemple 10). On peut ainsi revenir en arrière
  après une suppression massive par erreur. C'est en plus des sauvegardes `.moni`.

### 3.4 Plusieurs appareils

- Chaque version désigne sa version parente. Un appareil en retard fusionne avant d'envoyer.
- Chaque appareil a ses propres clés. Le journal signé des appareils empêche le serveur d'en ajouter un.
- Retirer un appareil oblige à changer la clé de données. L'appareil retiré garde ce qu'il avait déjà lu, mais ne
  reçoit plus rien.
- **[R]** Limite de 5 appareils par compte. Le Web n'est qu'un appareil compagnon, plus tard (étape 7).

### 3.5 Perte d'accès

| Situation                                        | Conséquence                                                                                                                                                                                              |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Un appareil perdu, un autre disponible           | Le retirer depuis l'autre, ce qui change la clé de données                                                                                                                                               |
| Tous les appareils perdus, code de secours connu | Récupération sur un nouvel appareil, après le délai ; les autres appareils sont prévenus                                                                                                                 |
| Code de secours perdu, un appareil encore relié  | Générer un nouveau code depuis cet appareil                                                                                                                                                              |
| Ni appareil ni code                              | Les données du serveur sont **irrécupérables** (chiffrement de bout en bout). Le dernier fichier `.moni` reste utilisable. L'abonnement est rattachable à un nouveau compte par « Restaurer mes achats » |
| Fin de l'abonnement                              | Synchro arrêtée ; données locales intactes ; lecture seule 60 jours **[R]**                                                                                                                              |

### 3.6 Hors ligne d'abord

L'app reste la source de vérité. La synchro est opportuniste : à l'ouverture, après une modification, ou sur un
bouton. Les modifications faites hors ligne sont fusionnées à la synchro suivante. Une panne du serveur ne bloque
jamais l'usage.

## 4. Monétisation et prix

### 4.1 Faits

**Commissions et frais** [C], vérifiés le 10/12/2026 (détails et sources dans COMPTES_ABONNEMENTS § 3.3, 4.3, 5.2
et 9.1) :

| Canal                                             | Coût                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apple, Small Business Program                     | 15 % ; la page du programme indique 10 % pour les abonnements dans l'UE après un an. Adhésion de 99 USD par an                                                                                                                                                                         |
| Google Play (EEE, abonnements, avec Play Billing) | 10 % + 5 % = 15 %. Inscription de 25 USD, une seule fois                                                                                                                                                                                                                               |
| Paddle (marchand de référence)                    | 5 % + 0,50 USD par transaction                                                                                                                                                                                                                                                         |
| Stripe Managed Payments                           | 3,5 % par transaction ; frais de traitement des cartes éventuels **[V]**                                                                                                                                                                                                               |
| TVA                                               | Prélevée et reversée par Google pour les achats Play dans l'UE [C]. Apple et les marchands de référence font de même **[V]** (règle de la boutique présumée vendeuse, règlement 282/2011 art. 9 bis, non relu aujourd'hui). Taux normal français de 20 % **[H]**, non relu aujourd'hui |

**Micro-entreprise** [C], [economie.gouv.fr](https://www.economie.gouv.fr/entreprises/gerer-sa-micro-entreprise/micro-entreprises-quel-est-le-montant-de-vos-cotisations-sociales)
(page du 06/03/2026) et [service-public](https://entreprendre.service-public.gouv.fr/vosdroits/F23267) (vérifiée
le 13/05/2026) :

| Élément                                                 | 2026                              |
| ------------------------------------------------------- | --------------------------------- |
| Cotisations, prestations de services commerciales (BIC) | 21,2 % du chiffre d'affaires      |
| Cotisations, autres prestations de services (BNC)       | 25,6 % du chiffre d'affaires      |
| Versement libératoire de l'impôt (option)               | 1,7 % (BIC services), 2,2 % (BNC) |
| Plafond de chiffre d'affaires, services                 | 83 600 €                          |

**[V]** Questions pour un expert-comptable :

- la vente d'abonnements par les stores relève-t-elle des BIC ou des BNC ;
- le chiffre d'affaires à déclarer est-il le prix payé ou le versement net de commission ? Avec Apple vendeur
  présumé, c'est plutôt le versement **[H]**.

**Hébergement** [C], [hetzner.com](https://www.hetzner.com/cloud/cost-optimized/) (lu le 10/12/2026, prix HT) :

| Offre                                                                                                   | Prix                                           |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Serveur CAX11 (2 vCPU ARM, 4 Go, 40 Go)                                                                 | 6,49 € par mois                                |
| Serveur CX23                                                                                            | 5,99 € par mois, « indisponible » à la lecture |
| [Storage Box](https://www.hetzner.com/storage/storage-box/) BX11 (1 To), pour les sauvegardes hors site | 3,20 € par mois                                |

Les prix de Scaleway et d'OVHcloud n'ont pas pu être lus, et le coût du VPS actuel (PulseHeberg) n'est pas
connu **[V]**.

**Prix des apps comparables** [C], lus le 10/12/2026 :

| App                                                                                                                    | Offre payante                                                                              | Contenu                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Bankin' ([App Store FR](https://apps.apple.com/fr/app/bankin-la-meilleure-app-pour-g%C3%A9rer-mon-argent/id447040033)) | Plus 4,99 € par mois ou 39,99 € par an ; Pro 19,99 € par mois ou 99,99 € par an            | Agrégation bancaire ; Plus : comptes épargne et bourse, export, catégories personnalisées  |
| Linxo ([site](https://www.linxo.com/linxo-app-historique/))                                                            | Premium 4 € par mois                                                                       | Agrégation ; prévision de solde à 30 jours, recherche, catégories                          |
| Finary ([site](https://finary.com/fr/pricing), extrait automatique)                                                    | Lite 54,99 €, Plus 149,99 €, Pro 349,99 € par an                                           | Patrimoine ; synchronisations illimitées                                                   |
| YNAB ([site](https://www.ynab.com/pricing))                                                                            | 14,99 USD par mois ou 109 USD par an                                                       | Budget, synchro entre appareils, partage jusqu'à 6 personnes, import bancaire (UE compris) |
| Spendee ([site](https://www.spendee.com/))                                                                             | Plus 2,49 USD par mois ou 27,99 USD par an ; Premium 5,99 USD par mois ou 35,99 USD par an | **Synchro entre appareils gratuite** ; connexion bancaire en Premium                       |
| Monarch, Copilot                                                                                                       | 99,99 et 109 USD par an                                                                    | Marché américain surtout                                                                   |

**Ce qu'on en retient [H]** :

- Les offres payantes françaises (Bankin', Linxo) font payer la **connexion bancaire** et l'analyse, autour de 40 à
  50 € par an.
- Une synchro seule, sans connexion bancaire, se vend mal plus cher que Spendee Plus. Spendee l'offre même
  gratuitement.
- La valeur propre de Moni Sync est la **confidentialité** : sans e-mail, chiffrée de bout en bout, sans traceur.
  Cela s'adresse à un public plus restreint, mais prêt à payer pour ça.

### 4.2 Ce qui pourrait être payant

| Fonction                                                                                | Coût pour Moni                                         | Valeur perçue                                    | Compatible avec la promesse « gratuit, local » ?                               | Recommandation                                                              |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| **Synchro multi-appareils chiffrée**                                                    | Serveur, support, stores : un coût **récurrent**       | Forte pour qui a plusieurs appareils ou un foyer | Oui : c'est un service nouveau, qui exige un serveur                           | **Payant, par abonnement**                                                  |
| Copie de sauvegarde automatique sur le serveur (versions)                               | Inclus dans la synchro                                 | Moyenne : rassure                                | Oui                                                                            | Incluse dans Moni Sync                                                      |
| Budget partagé à deux (foyer)                                                           | Fort : partage de clés entre comptes, droits, conflits | Forte                                            | Oui                                                                            | Plus tard, dans une offre « Foyer » **[H]**                                 |
| Import de relevés (CSV, OFX)                                                            | Aucun coût de fonctionnement                           | Forte : moins de saisie                          | Oui, si local                                                                  | **Gratuit [R]** : il sert la promesse et l'adoption                         |
| Fonctions locales avancées (comptes courants multiples, statistiques, rappels, widgets) | Développement seulement                                | Moyenne                                          | Faire payer une fonction locale crée deux catégories d'utilisateurs hors ligne | Gratuit, ou un **achat unique** facultatif « soutien », sans compte **[H]** |
| Connexion bancaire automatique                                                          | Élevé et récurrent (prestataire, conformité)           | Forte                                            | Non : données en clair chez un tiers (§ 5)                                     | **Pas maintenant**                                                          |
| Dons                                                                                    | Aucun                                                  | —                                                | Oui                                                                            | Possible plus tard, après vérification des règles des stores **[V]**        |

### 4.3 Fourchettes de prix pour Moni Sync [E]

Hypothèses :

- prix TTC en France ;
- commission calculée sur le prix HT, avec une TVA de 20 % [H] ;
- 15 % de commission pour les stores ;
- Paddle à 5 % + 0,46 € (0,50 USD au taux supposé dans COMPTES § 9.2) ;
- cotisations BNC de 25,6 % appliquées au versement reçu [V].

| Offre               | Prix TTC    | HT      | Net store | Net Paddle | Net store après cotisations |
| ------------------- | ----------- | ------- | --------- | ---------- | --------------------------- |
| Annuel bas          | 14,99 €     | 12,49 € | 10,62 €   | 11,41 €    | 7,90 €                      |
| **Annuel proposé**  | **19,99 €** | 16,66 € | 14,16 €   | 15,37 €    | 10,53 €                     |
| Annuel haut         | 24,99 €     | 20,83 € | 17,70 €   | 19,33 €    | 13,17 €                     |
| Mensuel bas         | 1,99 €      | 1,66 €  | 1,41 €    | 1,12 €     | 1,05 €                      |
| **Mensuel proposé** | **2,49 €**  | 2,08 €  | 1,76 €    | 1,51 €     | 1,31 €                      |
| Mensuel haut        | 2,99 €      | 2,49 €  | 2,12 €    | 1,90 €     | 1,58 €                      |

Sur le Web, le frais fixe de Paddle rend le **mensuel peu intéressant**. L'annuel est à mettre en avant partout.

### 4.4 Ordres de grandeur des coûts [E]

| Poste                                                                               | Par an                                                 |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Apple Developer Program                                                             | 99 USD [C]                                             |
| Serveur + stockage des sauvegardes (Hetzner, HT)                                    | ≈ 116 € [C pour les prix, E pour le choix]             |
| Médiateur de la consommation                                                        | quelques dizaines à quelques centaines d'euros **[H]** |
| **Fonctionnement, hors conseils**                                                   | **≈ 250 à 450 €**                                      |
| Ponctuel : relecture cryptographique, avis juridique et comptable, test d'intrusion | plusieurs milliers d'euros **[H]**, devis à obtenir    |

Lecture **[E]**, avec environ 10,50 € nets par abonné annuel :

- **environ 25 à 45 abonnés** couvrent le fonctionnement ;
- **plusieurs centaines** sont nécessaires pour amortir sur 2 ou 3 ans les dépenses ponctuelles, si elles atteignent
  5 000 à 10 000 €.

Ces chiffres justifient de faire valider le prix et la demande en **bêta fermée** avant les dépenses lourdes.

### 4.5 Recommandation [R]

1. Une seule offre payante, **Moni Sync** : annuel à 19,99 € mis en avant, mensuel à 2,49 €. Un essai gratuit court
   (offre d'introduction des stores) **[V]**, sans partage familial (D7).
2. Tout le reste gratuit et hors ligne, y compris le futur import de relevés.
3. Tester la volonté de payer pendant la bêta, par exemple avec deux prix proposés à des groupes différents, si les
   stores le permettent **[V]**, avant de figer les prix.
4. Garder « Foyer » (budget partagé) comme piste d'une **deuxième** offre, quand la synchro sera stable.
5. Ne pas vendre d'accès « à vie » à la synchro : le coût du serveur est récurrent.

## 5. Synchronisation bancaire automatique

### 5.1 Cadre légal

**Confirmé [C]** par la lecture directe d'EUR-Lex le 10/12/2026, dans un navigateur :

- **Définition.** Le « service d'information sur les comptes » est un service en ligne qui fournit des informations
  consolidées sur un ou plusieurs comptes de paiement détenus auprès d'autres prestataires (DSP2, directive
  2015/2366, art. 4, point 16 ; annexe I, point 8).
- **Statut.** Un prestataire qui ne fournit que ce service bénéficie d'un régime allégé : un **enregistrement** au
  lieu d'un agrément complet (art. 33). Il doit avoir une **assurance de responsabilité civile professionnelle** ou
  une garantie comparable (art. 5, paragraphe 3). Le considérant 35 juge disproportionné de lui imposer des fonds
  propres.
- **Obligations du prestataire** (art. 67, paragraphe 2) :
  - n'agir qu'avec le **consentement explicite** de l'utilisateur ;
  - protéger les identifiants de connexion ;
  - s'identifier auprès de la banque à chaque session ;
  - n'accéder qu'aux comptes désignés ;
  - ne pas demander de données de paiement sensibles ;
  - **n'utiliser ni conserver les données qu'à des fins de ce service** expressément demandé.
- **Authentification forte** (règlement délégué 2018/389 modifié par 2022/2360, version consolidée du 25/07/2023) :
  - art. 10 bis : la banque n'applique pas l'authentification forte quand l'accès par le prestataire se limite au
    solde et aux opérations des **90 derniers jours** ;
  - elle l'applique au **premier accès**, puis **si plus de 180 jours** se sont écoulés depuis la dernière
    authentification forte faite par ce biais ;
  - art. 36, paragraphe 5 : sans demande de l'utilisateur, le prestataire peut accéder aux comptes **au plus 4 fois
    par 24 heures**.
- **Réforme.** Le règlement sur les services de paiement (PSR, procédure 2023/0210(COD)) et la DSP3
  (2023/0209(COD)) **attendent la deuxième lecture du Parlement**. Le vote en séance est prévu le **15/12/2026**
  (Observatoire législatif, lu le 10/12/2026). Leur date d'application n'est pas connue **[V]**.
- **Accès aux données financières.** Le règlement FIDA (2023/0205(COD)) attend la position du Parlement en première
  lecture. Dernier événement : le 18/12/2024. Un retrait éventuel n'a pas été vérifié **[V]**.

**Non vérifié [V]** :

- La transposition française (Code monétaire et financier, procédure d'enregistrement à l'ACPR, instruction
  2019-I-22) n'a pas pu être lue : Légifrance a présenté une vérification anti-robot, qui n'a pas été contournée,
  et le PDF de l'ACPR a refusé l'accès.
- Surtout : **une app qui s'appuie sur un prestataire agréé a-t-elle besoin d'un statut** (agent, ou autre) ? Cela
  dépend de qui fournit le service à l'utilisateur. C'est la première question à poser à un juriste spécialisé ou
  à l'ACPR.

### 5.2 Trois façons de faire

| Option                             | Ce que c'est                                                                                            | Réaliste pour Moni ?                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A. Devenir prestataire enregistré  | Enregistrement à l'ACPR, assurance, sécurité, gouvernance, connexion directe aux interfaces des banques | **Non** : disproportionné pour un développeur seul                                    |
| B. Passer par un prestataire agréé | Le prestataire recueille le consentement, se connecte aux banques et renvoie les données à Moni         | **Pas maintenant** : contrats sur devis, conformité, serveur, confidentialité (§ 5.4) |
| C. Importer des relevés            | L'utilisateur télécharge un fichier dans l'espace en ligne de sa banque et l'ouvre dans Moni            | **Oui** : local, sans contrat, sans réglementation des services de paiement           |

### 5.3 Prestataires (pages officielles lues le 10/12/2026)

| Prestataire                                                                            | Statut annoncé                                                                 | Prix public                                             | Accès                                                                                                                                                        | Couverture annoncée                                            |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| [Powens](https://powens.com/) (ex Budget Insight)                                      | Établissement de paiement, ACPR (France)                                       | Non public                                              | Bac à sable ; production sur contrat **[H]**                                                                                                                 | 1 800+ banques en Europe                                       |
| [Bridge](https://www.bridgeapi.io/securite-conformite) (Bankin')                       | Établissement de paiement agréé, ACPR                                          | Non public (« Réserver une démo »)                      | Sur devis                                                                                                                                                    | Non vérifié                                                    |
| [Linxo Connect](https://www.linxo.com/)                                                | Établissement de paiement agréé, ACPR                                          | Non public                                              | Contact                                                                                                                                                      | 1 700+ connecteurs                                             |
| [Enable Banking](https://enablebanking.com/)                                           | Prestataire d'information sur les comptes enregistré (FIN-FSA, Finlande)       | Non public (« Get a Quote »)                            | « Applications restreintes » pour un **usage personnel** avec ses propres comptes (changelog publié le 13/11/2026) ; production publique sur contrat **[H]** | 2 700+ banques, 30 pays ; consentement de 180 jours par défaut |
| [Tink](https://www.tink.com/pricing/) (Visa)                                           | Non vérifié                                                                    | Prix affichés réservés aux **clients existants**        | Plan Standard en libre-service, Enterprise sur devis ; pas de paiement à l'usage                                                                             | 3 000+ connexions, 18 pays                                     |
| [GoCardless Bank Account Data](https://docs.gocardless.com/bank-account-data/overview) | Prestataire d'information sur les comptes autorisé (GoCardless SAS dans l'EEE) | Non public                                              | **Fermeture aux nouvelles inscriptions** annoncée par des sources tierces, **non confirmée** sur les pages officielles lues **[V]**                          | EEE ; 24 mois d'historique ; 90 jours d'accès continu          |
| [Yapily](https://www.yapily.com/pricing)                                               | Yapily Connect UAB, Banque de Lituanie                                         | Sur devis                                               | Contact                                                                                                                                                      | 2 000+ banques, 19 pays                                        |
| [Salt Edge](https://www.saltedge.com/)                                                 | « PSD2-licensed »                                                              | Non public                                              | Inscription en ligne                                                                                                                                         | 5 000+ établissements, 50+ pays                                |
| [TrueLayer](https://truelayer.com/fr-fr/)                                              | Banque centrale d'Irlande (UE)                                                 | Non public                                              | Console ouverte                                                                                                                                              | Surtout le paiement par virement                               |
| [Plaid](https://plaid.com/pricing/)                                                    | Non vérifié                                                                    | UE et Royaume-Uni : **offres personnalisées seulement** | Sur devis                                                                                                                                                    | Non vérifié                                                    |

Aucun statut n'a été vérifié dans les registres ACPR (REGAFI) ou de l'ABE : ce sont les déclarations des sites.

### 5.4 Consentement, renouvellement, données transmises, risques

- **Consentement** : recueilli par le prestataire, qui en est responsable (art. 67). Sa durée dépend du prestataire
  (180 jours chez Enable Banking, 90 jours d'accès continu chez GoCardless). La banque redemande une
  authentification forte **au moins tous les 180 jours** [C]. L'utilisateur doit donc revenir régulièrement
  valider l'accès, faute de quoi la synchronisation s'arrête : c'est une source connue de frustration et de
  support **[H]**.
- **Données transmises** : titulaire, IBAN, soldes, opérations (date, libellé, contrepartie, montant). C'est ce que
  documente GoCardless ; pour les autres, ce n'est pas vérifié. Les **libellés** révèlent souvent la santé, la
  religion, l'engagement syndical ou politique (pharmacie, dons, cotisations) : des données sensibles au sens de
  l'art. 9 du RGPD peuvent s'en déduire **[H]**.
- **Confidentialité, le point bloquant** :
  - les données passent **en clair** chez le prestataire, ce qui est inévitable ;
  - et, dans les intégrations documentées, **par un serveur** qui détient les secrets d'API. Chez GoCardless, un
    secret et un jeton accompagnent chaque appel **[H]** ;
  - Moni verrait alors des données bancaires en clair, contrairement à sa promesse actuelle et à la synchro chiffrée
    de bout en bout. Il faudrait une analyse d'impact (AIPD), un registre détaillé et des contrats de
    sous-traitance **[V]**.
  - **[H]** Une variante où l'app appelle directement le prestataire avec un jeton de courte durée éviterait le
    passage par le serveur de Moni. C'est à vérifier chez chaque prestataire.
- **Coûts** : non publics. Ils seraient probablement facturés par connexion ou par utilisateur et par mois, plus un
  minimum contractuel **[H]**. Une offre bancaire devrait coûter au moins le prix de Bankin' Plus (40 € par an) pour
  rester rentable **[E]**.
- **Dépendance** : changer de prestataire oblige tous les utilisateurs à redonner leur consentement. Les conditions
  évoluent aussi : fermetures annoncées, réservation aux clients existants **[C]** pour Tink.
- **Réglementation en mouvement** : la PSR changera les règles d'accès (vote prévu le 15/12/2026). Mieux vaut
  attendre le texte définitif.

### 5.5 Verdict [R]

La synchronisation bancaire automatique **n'est pas réaliste pour Moni aujourd'hui** :

- statut incertain (§ 5.1) ;
- contrats sur devis ;
- données bancaires en clair chez des tiers et sans doute sur le serveur de Moni ;
- réauthentification au moins tous les 180 jours ;
- coût récurrent qui imposerait un prix proche de celui des agrégateurs, alors que Moni se distingue justement par
  la confidentialité.

À réévaluer quand trois conditions seront réunies : la PSR publiée et sa date d'application connue, une demande
réelle mesurée pendant la bêta, et un devis de prestataire avec un avis juridique sur le statut.

### 5.6 Alternative recommandée : l'import de relevés [R]

- **Formats** : CSV d'abord (universel). OFX et QIF ensuite, souvent proposés par les banques françaises **[H]**,
  à vérifier banque par banque. CAMT.053 (ISO 20022) plutôt utilisé par les entreprises **[H]**.
- **Fonctionnement** :
  - lecture **sur l'appareil**, comme le scan, sans réseau ;
  - aperçu avant import ;
  - correspondance des colonnes CSV, mémorisée par banque ;
  - repérage des doublons (date, montant, libellé) ;
  - catégorisation par règles locales (« libellé contient… ») ;
  - option pour pointer les opérations importées et recaler le solde.
- **Intérêts** :
  - beaucoup moins de saisie ;
  - aucun contrat, aucun coût récurrent, aucune donnée chez un tiers ;
  - utile à tous, avec ou sans Moni Sync ;
  - compatible avec la CSP actuelle et la promesse « 0 appel réseau ».
- **Limites** :
  - geste manuel, par exemple une fois par mois ;
  - formats CSV différents d'une banque à l'autre ;
  - quelques banques n'exportent pas toutes les opérations récentes **[H]**.

## 6. Autres pistes produit (sans engagement)

| Piste                                            | Pour qui                | Effort                                           | Remarque                                                                                       |
| ------------------------------------------------ | ----------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Import de relevés CSV et OFX                     | Tous                    | Moyen                                            | Priorité (§ 5.6)                                                                               |
| Plusieurs comptes courants                       | Couples, comptes joints | Élevé : modèle de données, prévisions, migration | Demande probable **[H]** ; à préparer avant la synchro pour ne pas changer le format deux fois |
| Rappels locaux (prélèvement à venir, sauvegarde) | Tous                    | Faible à moyen                                   | Notifications **locales**, sans serveur                                                        |
| Widgets (reste à dépenser)                       | Mobile                  | Moyen                                            | Natif : build de développement                                                                 |
| Budget partagé (Foyer)                           | Couples                 | Élevé                                            | Après Moni Sync (§ 4.2)                                                                        |
| Connexion bancaire                               | —                       | Très élevé                                       | Non (§ 5.5)                                                                                    |

## 7. Validations professionnelles nécessaires

| Domaine                                         | Questions                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **RGPD**                                        | Registre des traitements (art. 30, traitement non occasionnel) ; base légale de chaque traitement (contrat, obligation légale) ; durées de conservation (lecture seule 60 jours, comptes inactifs 12 mois, journaux) ; AIPD pour la synchro, **obligatoire** en cas de connexion bancaire **[V]** ; contrats avec l'hébergeur et le prestataire de paiement ; rôles d'Apple, de Google et du marchand de référence ; export des métadonnées (art. 15) |
| **Vente d'abonnements**                         | CGU et CGV ; droit de rétractation de 14 jours et demande expresse d'exécution immédiate ; fonction de rétractation en ligne (version de L221-21 en vigueur depuis le 19/06/2026) ; résiliation en trois clics ; information sur la reconduction ; médiateur de la consommation ; qui est le vendeur selon le canal                                                                                                                                   |
| **Fiscal et social**                            | BIC ou BNC ; chiffre d'affaires brut ou net de commission ; franchise en base de TVA, guichet unique (OSS) et article 9 bis ; conservation des pièces                                                                                                                                                                                                                                                                                                 |
| **Stores**                                      | Combinaison Play Billing + achat Web (D10, question écrite à Google) ; page Web de suppression avec code à usage unique ; règles d'Apple sur les liens et l'achat ailleurs (3.1.1 et 3.1.2) ; essai gratuit et tests de prix                                                                                                                                                                                                                          |
| **Cryptologie**                                 | Déclaration éventuelle auprès de l'ANSSI (moyens de cryptologie) ; formalités d'export des stores                                                                                                                                                                                                                                                                                                                                                     |
| **Sécurité**                                    | Relecture du protocole par un spécialiste en cryptographie (SYNC_PROTOCOLE § 14) ; test d'intrusion du serveur avant le lancement payant                                                                                                                                                                                                                                                                                                              |
| **Données bancaires** (si la piste est reprise) | Statut nécessaire pour une app qui s'appuie sur un prestataire agréé (agent ou autre), avis de l'ACPR ou d'un juriste spécialisé ; contrat et partage des responsabilités ; AIPD ; données sensibles déduites des libellés                                                                                                                                                                                                                            |
| **Statut et identité**                          | Forme juridique, adresse publique (DSA, Google avant le 01/02/2027), fin de l'anonymat permis par la LCEN si l'activité devient commerciale                                                                                                                                                                                                                                                                                                           |

## 8. Feuille de route priorisée

Chaque étape indique les décisions à prendre **avant** de la commencer. Les numéros D1 à D13 renvoient à
COMPTES_ABONNEMENTS § 11.1.

| Priorité | Étape                                                                                                                                                  | Décisions à prendre avant                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1        | **Ranger le dépôt** : reporter `main` (PR ydeloustal/moni#28) dans `develop`, puis commiter la conception et le code préparatoire sur une branche      | Quels documents publier dans le dépôt **public**. Les analyses de prix et de stratégie (`ANALYSE_MONETISATION.md`, ce document) peuvent rester privées |
| 2        | **Import de relevés CSV et OFX**, local et gratuit, utile tout de suite et indépendant de la synchro                                                   | Formats et banques à tester en premier ; règles de doublons ; écran d'aperçu                                                                           |
| 3        | **Préalables de la synchro**, en parallèle : statut (D1) ; relecture cryptographique ; question écrite à Google (D10) ; avis RGPD, CGV et fiscal (§ 7) | Choix et budget du relecteur ; statut ; envoi de la question à Google (toi seul peux l'envoyer)                                                        |
| 4        | **Fin de l'étape 2** : intégrer les retours de la relecture, figer le format 1, fixer la politique des droits                                          | Prix et essai (D7) ; durées de lecture seule et de transfert (D8) ; plusieurs comptes courants dans le format 1, ou plus tard                          |
| 5        | **Étape 3 : serveur prototype**, en local, avec les bacs à sable d'Apple et de Google                                                                  | Hébergeur dans l'UE (D9) ; service des droits maison (D6) ; langage et base du serveur                                                                 |
| 6        | **Étape 4 : intégration mobile** (clés, synchro, écrans, achats), puis **étape 5 : bêta fermée** avec test de prix                                     | CGU, CGV et politique de confidentialité mises à jour ; médiateur ; textes des fiches des stores                                                       |
| 7        | **Étape 6 : lancement payant** sur iOS et Android                                                                                                      | Test d'intrusion fait ; prix figés ; support prêt                                                                                                      |
| 8        | **Étapes 7 et 8** : appareil compagnon Web, puis paiement Web                                                                                          | Adresse séparée (D13) ; réponse de Google (D10) ; prestataire Web (D5)                                                                                 |
| 9        | **Connexion bancaire** : réévaluation seulement                                                                                                        | PSR publiée ; demande mesurée ; devis ; avis sur le statut (§ 5.5)                                                                                     |

## 9. Sources (consultées le 10/12/2026)

- **Droit européen** (EUR-Lex, lu dans un navigateur) :
  - [directive 2015/2366 (DSP2)](https://eur-lex.europa.eu/legal-content/FR/TXT/HTML/?uri=CELEX:32015L2366), art. 4
    point 16, art. 5 § 3, art. 33, art. 67, considérant 35 ;
  - [règlement délégué 2018/389, version consolidée au 25/07/2023](https://eur-lex.europa.eu/legal-content/FR/TXT/HTML/?uri=CELEX:02018R0389-20230725),
    art. 10 bis et art. 36 § 5.
- **Procédures européennes** (Observatoire législatif) :
  [PSR 2023/0210(COD)](<https://oeil.europarl.europa.eu/oeil/en/procedure-file?reference=2023/0210(COD)>),
  [DSP3 2023/0209(COD)](<https://oeil.europarl.europa.eu/oeil/en/procedure-file?reference=2023/0209(COD)>),
  [FIDA 2023/0205(COD)](<https://oeil.europarl.europa.eu/oeil/en/procedure-file?reference=2023/0205(COD)>).
- **ABE** : [Q&A 2023_6820](https://www.eba.europa.eu/single-rule-book-qa/qna/view/publicId/2023_6820) (art. 10 bis,
  29/09/2023).
- **ACPR** :
  [page DSP2](https://acpr.banque-france.fr/fr/reglementation/focus-sur-la-reglementation/bancaire-et-financiere/directive-sur-les-services-de-paiement-dsp2)
  (mise à jour le 26/12/2025).
- **Micro-entreprise** :
  [economie.gouv.fr, cotisations](https://www.economie.gouv.fr/entreprises/gerer-sa-micro-entreprise/micro-entreprises-quel-est-le-montant-de-vos-cotisations-sociales)
  (06/03/2026) ; [service-public, F23267](https://entreprendre.service-public.gouv.fr/vosdroits/F23267) (vérifiée le
  13/05/2026).
- **Hébergement** : [Hetzner Cloud](https://www.hetzner.com/cloud/cost-optimized/),
  [Storage Box](https://www.hetzner.com/storage/storage-box/).
- **Apps comparables** : pages citées au § 4.1.
- **Prestataires bancaires** : pages citées au § 5.3, plus le
  [changelog d'Enable Banking d'octobre 2026](https://www.enablebanking.com/blog/2026/16/11/changelog-october-2026-675wa).
- **Stores, commissions, TVA, droit de la consommation** : sources de COMPTES_ABONNEMENTS § 12 (même date).

**Non lus** (refus d'accès, vérification anti-robot non contournée, ou page absente) :

- Légifrance (Code monétaire et financier) ;
- instruction ACPR 2019-I-22 ;
- autoentrepreneur.urssaf.fr ;
- les prix de Scaleway et d'OVHcloud ;
- la page des hausses de prix de Hetzner ;
- les registres REGAFI et de l'ABE ;
- l'annonce officielle de GoCardless sur les inscriptions ;
- la page de prix d'Enable Banking ;
- le texte de la PSR.
