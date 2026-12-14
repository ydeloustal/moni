# Moni Sync : comptes, abonnements et droits d'accès sur iOS, Android et le Web

_Analyse du 10 décembre 2026. Statut : **étude préalable**, rien n'est implémenté, aucun compte de paiement
n'est créé, rien n'est publié. Le modèle 1 (§ 6.1) est retenu comme base de travail le 10/12/2026. Compléments
du même jour : Google Play Billing et achats Web (§ 4.4 et 4.5), risque des clés sur le Web (§ 7.6)._

> **Révision du 14 décembre 2026** : les décisions **D2**, **D9** et **D12** changent (§ 11.1). Le compte se crée
> désormais avec un e-mail et un mot de passe, ou avec Google, et un code TOTP est exigé à chaque nouvelle connexion.
> Le serveur est Supabase, dans l'UE. Les passages plus bas qui décrivent un compte « sans e-mail » sont l'analyse
> d'origine : en cas de différence, le § 11.1 fait foi.

Ce document complète [SYNC_CONCEPTION.md](SYNC_CONCEPTION.md) (chiffrement, fusion, serveur). Il traite de ce que
celui-ci laissait ouvert : **comment vendre un même abonnement sur trois plateformes et savoir, côté serveur, qui y
a droit**.

Légende :

- **[C]** règle **confirmée** dans une source officielle lue le 10/12/2026 (liste au § 12) ;
- **[H]** **hypothèse** ou estimation, non confirmée ;
- **[V]** question **à faire valider** par un professionnel ou par Apple/Google ;
- **[R]** **recommandation**.

Ce document n'est pas un avis juridique ni fiscal.

## 0. Résumé

1. **[C]** Sur iOS, un abonnement qui débloque une fonction doit pouvoir s'acheter par achat intégré Apple. Une
   app peut donner accès à un abonnement acheté ailleurs (sur le Web, sur Android) **à condition qu'il soit aussi
   vendu en achat intégré dans l'app** (règle 3.1.3(b)). Dans l'UE, l'app ne peut pas renvoyer vers un paiement
   Web sans un droit spécifique d'Apple, lui-même soumis à commission.
2. **[C]** Sur Android, un service de stockage en ligne vendu **dans** l'app passe par Google Play Billing. Une app
   peut en revanche être « consultation seule » : elle débloque un abonnement acheté ailleurs, mais ne vend rien
   et ne met aucun lien vers le paiement. **Vendre par Play Billing et reconnaître aussi un achat Web n'est traité
   par aucun texte de Google** : ni autorisé ni interdit. Il faut une confirmation écrite de Google avant
   d'ouvrir la vente Web (§ 4.4).
3. **[C]** Sur le Web, Moni peut vendre librement, mais devient alors responsable de la TVA, des factures, du droit
   de rétractation et de la résiliation en ligne, **sauf** à passer par un « marchand de référence » (Paddle,
   Stripe Managed Payments) qui vend en son nom.
4. **[R]** Modèle recommandé : **un compte Moni unique, distinct des comptes Apple, Google et du prestataire de
   paiement**, et **un droit « Moni Sync » attaché à ce compte**, quelle que soit la boutique qui l'a vendu. Achat
   intégré sur iOS, Google Play Billing sur Android, marchand de référence sur le Web. **Le serveur de Moni est la
   seule source de vérité** : il vérifie chaque achat auprès d'Apple, de Google ou du prestataire, et la
   synchronisation elle-même ne fonctionne que si le serveur reconnaît le droit. Une valeur stockée sur l'appareil
   ne sert qu'à l'affichage.
5. **[H]** Vendre fait très probablement de toi un **« professionnel » au sens du règlement européen sur les
   services numériques (DSA)**. **[C]** Apple et Google affichent alors publiquement une adresse, un téléphone et un e-mail sur la fiche de
   l'app. Pour un compte de développeur individuel, c'est **ton adresse** (ou une boîte postale chez Apple).
   C'est la première décision à prendre, avant toute ligne de code de paiement (§ 10).
6. **[R]** Sur le Web, le code de l'app est fourni par le serveur à chaque chargement. Qui contrôle ce serveur peut
   lire les données d'un utilisateur précis, sans que personne ne le voie, et aucune protection disponible pour le
   grand public ne l'empêche. Recommandation : **lancer Moni Sync sur iOS et Android d'abord**, garder Moni Web
   entièrement hors ligne, puis ajouter le Web comme **appareil compagnon** relié depuis un mobile, avec des
   limites précises (§ 7.6).
7. Tout ce que Moni fait aujourd'hui **reste gratuit et hors ligne**, sans compte (§ 8).

## 1. Ce qui a changé depuis les notes précédentes

| Élément                                    | Avant                                                                                   | Maintenant                                                                                                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR #28 (mentions légales, confidentialité) | Ouverte (`SYNC_CONCEPTION.md` § 1.6)                                                    | **Fusionnée dans `main`** le 10/12/2026 à 09:15 (commit `b560d4e`). `develop` ne la contient pas encore, ni la branche `feature/sync-fusion` qui en part.                                         |
| Branche de travail                         | `feature/sync-fusion`, rien de commité                                                  | Inchangé : `docs/SYNC_CONCEPTION.md`, `src/features/sync/` et ce document ne sont pas suivis par git.                                                                                             |
| `AGENTS.md`                                | « 100 % offline », aucun appel réseau                                                   | Inchangé. La synchronisation impose de le modifier (§ 11.2, étape 4), avec ton accord.                                                                                                            |
| Synchro Web                                | Reportée après le lancement (`SYNC_CONCEPTION.md` § 4.6)                                | Tu veux iOS, Android **et** Web. Le § 7.6 recommande de différer la synchro Web et de la limiter                                                                                                  |
| Paiement                                   | Achats intégrés d'abord, Web plus tard, chiffres issus en partie de sources secondaires | Règles relues dans les sources officielles. Les conditions européennes d'Apple ont changé le **1er octobre 2026** (§ 3.4). Google applique ses nouveaux frais depuis le **30 juin 2026** (§ 4.3). |
| Lemon Squeezy                              | Cité comme marchand de référence possible                                               | **À écarter** : n'accepte plus d'inscriptions et ferme le 31 mars 2027 (§ 5.3).                                                                                                                   |
| Modèle de compte (clé sans e-mail)         | Question posée, sans réponse                                                            | Toujours ouverte. Cette analyse ne la remet pas en cause : elle reste compatible avec tous les modèles de paiement (§ 6.2).                                                                       |
| Stores                                     | —                                                                                       | Moni n'est publiée sur **aucun** store : le README parle de distribution « prévue ». Aucune contrainte héritée d'une fiche existante.                                                             |

## 2. Point de départ

- **[C]** Moni est une app Expo (SDK 58) pour iOS, Android et le Web (PWA sur moni.ydeloustal.fr), entièrement
  hors ligne, sans compte. Le réseau est bloqué par ESLint, par la permission Android et par la CSP du Web.
- **[C]** Le moteur de fusion à trois voies existe (`src/features/sync/domain/merge.ts`, 27 tests). Il n'est
  branché à rien.
- **[R]** (`SYNC_CONCEPTION.md`) Chiffrement de bout en bout. Le serveur stocke des instantanés chiffrés qu'il ne
  peut pas lire, et le compte est une clé aléatoire avec un code de secours.

Le paiement doit s'insérer dans ce cadre sans le casser : **le serveur ne doit pas avoir besoin d'une identité
réelle pour savoir qu'un compte a payé.**

## 3. iOS : achats intégrés Apple

### 3.1 Règles applicables

| Règle                                 | Ce qu'elle dit [C]                                                                                                                                                                                                                                              | Conséquence pour Moni                                                                                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1.1                                 | Débloquer une fonction ou un abonnement passe par l'achat intégré. Les clés de licence et QR codes de déblocage sont interdits. Il faut un mécanisme de **restauration** des achats.                                                                            | Moni Sync se vend en achat intégré sur iOS. Le QR d'appairage sert à transmettre des **clés**, jamais à débloquer un achat.                                                      |
| 3.1.1(a)                              | Les liens vers un autre moyen de paiement exigent un droit spécifique, selon la région. **Sur la vitrine américaine**, boutons et liens sont permis sans droit spécifique.                                                                                      | Dans l'UE, pas de lien vers le paiement Web dans l'app iOS (sauf le droit payant du § 3.4).                                                                                      |
| 3.1.2(a)                              | Abonnement d'au moins 7 jours, valeur continue (« cloud support » et logiciel en service sont cités), **disponible sur tous les appareils de l'utilisateur**.                                                                                                   | Un abonnement mensuel ou annuel convient. Le droit doit suivre l'utilisateur sur iPhone, iPad, etc.                                                                              |
| 3.1.2(b)                              | Éviter qu'un utilisateur souscrive sans le vouloir plusieurs variantes de la même chose.                                                                                                                                                                        | Ne proposer l'achat que si le compte n'a pas déjà un droit actif, quelle que soit la boutique (§ 6.5).                                                                           |
| 3.1.2(c)                              | Décrire clairement, avant la souscription, ce que l'on obtient pour le prix.                                                                                                                                                                                    | L'écran d'offre explique Moni Sync, le prix, la durée et le renouvellement.                                                                                                      |
| 3.1.3 (intro)                         | Hors exceptions, l'app ne peut pas inciter à payer autrement. On peut en revanche communiquer avec ses utilisateurs **en dehors** de l'app.                                                                                                                     | Le site Web et les e-mails peuvent parler du paiement Web. L'app iOS (UE) ne le peut pas.                                                                                        |
| 3.1.3(a)                              | Les « reader apps » sont limitées aux magazines, livres, musique, vidéo…                                                                                                                                                                                        | Ne s'applique pas à Moni.                                                                                                                                                        |
| 3.1.3(b)                              | Accès multiplateforme permis à un abonnement acheté ailleurs, **s'il est aussi proposé en achat intégré**.                                                                                                                                                      | Un abonnement acheté sur le Web ou sur Android peut être reconnu sur iOS, **à condition** que l'app iOS vende aussi Moni Sync.                                                   |
| 3.1.3(f)                              | Les apps « compagnons » gratuites d'un outil Web payant (VoIP, **stockage en ligne**, e-mail, hébergement) peuvent se passer d'achat intégré, s'il n'y a ni achat ni incitation dans l'app.                                                                     | **[H]** Moni est une app de budget dont la synchro est une option : il est peu probable qu'elle relève de cette exception. **[V]** À ne retenir qu'après confirmation par Apple. |
| 4.8                                   | « Se connecter avec Apple » n'est obligatoire que si l'app propose une connexion tierce (Google, Facebook…). Une app qui n'utilise **que son propre système de comptes** en est exemptée.                                                                       | Avec un compte Moni par clé, pas d'obligation d'ajouter Apple.                                                                                                                   |
| 5.1.1(v)                              | Sans fonction de compte importante, l'app doit fonctionner sans connexion. Si l'app permet de créer un compte, elle doit permettre de **le supprimer dans l'app**.                                                                                              | Moni reste utilisable sans compte. La suppression du compte doit être accessible dans l'app iOS.                                                                                 |
| Page « account deletion »             | La suppression se lance dans l'app ; une désactivation ne suffit pas. On ne peut pas imposer un appel ou un e-mail. Il faut confirmer et annoncer le délai. Il faut **prévenir que la facturation Apple continue** et renvoyer vers la gestion des abonnements. | Parcours de suppression du § 6.8.                                                                                                                                                |
| Page « Auto-renewable subscriptions » | L'écran d'abonnement doit permettre aux abonnés existants de **se connecter ou de restaurer** leurs achats.                                                                                                                                                     | L'écran d'offre a deux boutons secondaires : « J'ai déjà Moni Sync » (code de secours ou appairage) et « Restaurer mes achats ».                                                 |

### 3.2 Mécanismes techniques [C]

- **Lier l'achat au compte** : au moment de l'achat, l'app passe un `appAccountToken`, un **UUID** que Moni
  génère. Apple le renvoie dans la transaction et dans les informations de renouvellement. Une API serveur,
  **Set App Account Token**, permet de l'ajouter ou de le modifier pour un achat fait **hors de l'app** (code
  promotionnel utilisé dans l'App Store, par exemple).
- **Vérifier côté serveur** : l'API App Store Server, authentifiée par un jeton JWT signé avec une clé privée
  créée dans App Store Connect, fournit « Get All Subscription Statuses », « Get Transaction Info », l'historique
  et les remboursements. Les réponses sont signées (JWS) et Apple publie une bibliothèque officielle (App Store
  Server Library) pour les vérifier.
- **Être prévenu** : App Store Server Notifications V2 envoie un `POST` HTTPS (TLS 1.2 ou plus) à l'URL configurée
  dans App Store Connect. Types utiles : `SUBSCRIBED`, `DID_RENEW`, `DID_CHANGE_RENEWAL_STATUS` (résiliation ou
  réactivation), `DID_FAIL_TO_RENEW` (avec ou sans délai de grâce), `GRACE_PERIOD_EXPIRED`, `EXPIRED`, `REFUND`,
  `REVOKE`. Un historique des notifications permet de rattraper celles qui ont été manquées.
- **Restaurer** : sur un nouvel appareil, les transactions sont disponibles **automatiquement** au premier lancement
  (`Transaction.currentEntitlements`). `AppStore.sync()` force une resynchronisation, mais affiche une demande
  d'identifiant Apple : on ne l'appelle que sur un bouton « Restaurer ». Les achats remboursés ou révoqués
  n'apparaissent plus.
- **Gérer ou résilier** : seulement chez Apple. L'app peut ouvrir la feuille système `showManageSubscriptions`
  ou le lien `https://apps.apple.com/account/subscriptions`.
- **Champs utiles** de la transaction : `originalTransactionId` (identifiant stable de l'abonnement),
  `expiresDate`, `revocationDate`, `revocationReason`, `inAppOwnershipType` (acheté ou partagé en famille),
  `environment` (bac à sable ou production), `storefront` (pays de la boutique).
- **Partage familial** : un abonnement peut être partagé avec jusqu'à cinq membres de la famille. Chacun reçoit sa
  propre transaction. **Une fois activé pour un produit, le partage familial ne peut plus être désactivé.**

### 3.3 Coûts Apple [C]

- Programme développeur : **99 USD par an**. Inscription possible comme particulier (nom légal). Une organisation
  doit être une entité juridique avec un numéro D-U-N-S.
- **Small Business Program** (moins d'un million de dollars de recettes par an) : commission de **15 %**. La page
  du programme indique **10 %** pour les abonnements dans l'UE après la première année.
- Hors programme : tu gardes 70 % la première année d'un abonnement, puis 85 %.

### 3.4 Union européenne : conditions en vigueur depuis le 1er octobre 2026 [C]

D'après la page d'Apple sur le DMA :

- les conditions européennes sont unifiées depuis le 1er octobre 2026. La « Core Technology Fee » est remplacée
  par une « Core Technology Commission », et les anciens frais d'acquisition et de services sont supprimés ;
- **achat intégré Apple** : 26 %, ou **15 %** pour les petites entreprises et les abonnements après un an ;
- **paiement alternatif dans l'app** : 20 %, ou 10 % ;
- **lien vers une offre hors de l'app** : 15 %, ou 10 %, sur les ventes faites dans les 7 jours suivant le clic ;
- un moyen de paiement choisi doit être gardé 12 mois, et les ventes alternatives déclarées chaque mois.

**[H]** Pour Moni, un paiement alternatif ou un lien vers le Web ferait économiser au mieux quelques points de
commission, contre un travail de déclaration mensuelle et de conformité. **[R]** Rester sur l'achat intégré Apple
dans l'UE. **[V]** Taux exacts à relire dans l'accord au moment de l'adhésion.

### 3.5 Ce que cela implique pour le parcours iOS

1. L'utilisateur installe Moni et s'en sert gratuitement, sans compte.
2. Il touche « Activer Moni Sync ». L'écran d'offre affiche le prix (achat intégré), « J'ai déjà Moni Sync » et
   « Restaurer mes achats ».
3. S'il achète, le compte Moni est d'abord créé sur l'appareil (clé, code de secours), puis l'achat est lancé
   avec l'`appAccountToken` du compte.
4. Sur iOS, il ne voit **jamais** le prix Web ni un lien vers le Web (UE). Il peut en revanche se connecter avec un
   compte déjà payé sur le Web ou sur Android.

## 4. Android : Google Play Billing

### 4.1 Règles applicables [C]

| Règle                 | Ce qu'elle dit                                                                                                                                                                                                                                                                                                                                                                                                                    | Conséquence pour Moni                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Paiements, § 2        | Les achats numériques **dans l'app** passent par Google Play Billing. Exemples cités : « services de stockage de données » et « logiciels de gestion financière ».                                                                                                                                                                                                                                                                | Vendre Moni Sync dans l'app Android = Play Billing.                                                                |
| Paiements, § 4        | Pas de lien, bouton, webview ou parcours d'inscription qui mène à un autre moyen de paiement, sauf programmes spécifiques (§ 8 et 9 de la règle).                                                                                                                                                                                                                                                                                 | Pas de lien vers le paiement Web dans l'app Android.                                                               |
| FAQ de la règle       | Une app peut être **« consultation seule »**, même si elle fait partie d'un service payant : l'utilisateur se connecte pour accéder à ce qu'il a payé ailleurs. Rien ne doit pouvoir s'acheter dans l'app. Elle peut dire, **sans lien**, qu'une offre existe sur le site.                                                                                                                                                        | Variante possible : Android ne vend rien et reconnaît les achats Web (modèle 2, § 6.1).                            |
| Combinaison           | **Non traitée** par les textes officiels, relus en entier le 10/12/2026 (§ 4.4).                                                                                                                                                                                                                                                                                                                                                  | **[V]** Confirmation écrite de Google à obtenir avant de vendre sur le Web (§ 4.4).                                |
| Suppression de compte | Un chemin **dans l'app** et une **page Web** pour demander la suppression sans réinstaller l'app, déclarée dans le formulaire « Sécurité des données ». Des données peuvent être gardées pour des raisons légitimes (sécurité, fraude, obligations légales) si l'utilisateur en est informé. Si l'utilisateur doit d'abord résilier un abonnement, il faut l'expliquer. Les comptes entièrement hors ligne ne sont pas concernés. | Le verrouillage local actuel n'est pas un « compte ». Moni Sync en sera un : chemin dans l'app + page Web (§ 6.8). |
| Test fermé            | Les comptes personnels créés après le 13/11/2023 doivent faire un test fermé avec au moins 12 testeurs pendant 14 jours avant la production.                                                                                                                                                                                                                                                                                      | Prévoir ce délai pour la bêta (§ 11).                                                                              |

### 4.2 Mécanismes techniques [C]

- **Lier l'achat au compte** : `setObfuscatedAccountId` au lancement de l'achat, **64 caractères au plus**, sans
  donnée personnelle (un e-mail en clair fait **bloquer** l'achat). Google conseille un hachage ou un chiffrement.
  Les achats faits hors de l'app (code promotionnel) n'ont pas d'identifiant : l'app peut alors les attribuer au
  compte connecté.
- **Vérifier côté serveur** : envoyer chaque `purchaseToken` au serveur, en garder la trace et **refuser un jeton
  déjà vu**. Interroger `purchases.subscriptionsv2.get` et vérifier que l'identifiant de compte correspond.
  N'accorder le droit qu'à l'état « acheté », jamais « en attente ».
- **Accuser réception** dans les **3 jours**, sinon l'achat est **remboursé automatiquement**. Google recommande de
  le faire côté serveur, juste après avoir accordé le droit.
- **Être prévenu** : notifications en temps réel (Cloud Pub/Sub), dont `PURCHASED`, `RENEWED`, `CANCELED`,
  `IN_GRACE_PERIOD`, `ON_HOLD`, `RECOVERED`, `RESTARTED`, `REVOKED`, `EXPIRED`. Une notification dit seulement
  que l'état a changé : il faut **rappeler l'API** pour connaître le nouvel état. Les doublons se filtrent par
  `messageId`.
- **Remboursements** : l'API Voided Purchases liste les remboursements, rétrofacturations et révocations, sur
  **30 jours** seulement. Google conseille de l'utiliser en plus des notifications.
- **États et accès** : actif → accès ; délai de grâce → accès ; suspendu (« on hold ») → pas d'accès ; en pause →
  pas d'accès ; résilié mais pas expiré → accès jusqu'à la fin de la période ; expiré ou révoqué → plus d'accès.
- **Changement d'abonnement** : `linkedPurchaseToken` désigne l'ancien jeton. Il faut retirer le droit lié à
  l'ancien jeton pour que deux comptes ne l'aient pas en même temps.
- **Restaurer** : `queryPurchasesAsync()` renvoie les abonnements encore valables du compte Google de l'appareil.
  Une restauration garde le même jeton.
- **Gérer ou résilier** : lien
  `https://play.google.com/store/account/subscriptions?sku=<produit>&package=<paquet>`, utilisable aussi depuis
  un navigateur.

### 4.3 Coûts et programmes Google [C]

- Inscription : **25 USD**, une fois.
- Depuis le **30 juin 2026** (États-Unis, EEE, Royaume-Uni) : frais de service de **10 %** sur les abonnements à
  renouvellement automatique, plus **5 %** de frais de facturation si l'on utilise Google Play Billing. Soit
  **15 %** pour Moni avec Play Billing.
- **Facturation alternative** ou **offres externes** dans l'EEE : 10 % sur les abonnements, déclaration des
  transactions sous 24 heures. Ces programmes sont **réservés aux développeurs enregistrés comme entreprise**. Le
  programme d'offres externes **interdit** en plus d'utiliser Play Billing en parallèle.
- États-Unis : programmes de facturation alternative et de liens externes (10 % sur les abonnements, plus 2,85 USD
  par installation d'app venue d'un lien externe), avec des frais facturés depuis le 1er octobre 2026.
- **TVA** : pour les achats d'utilisateurs de l'UE par Play Billing, **Google détermine, facture et reverse la
  TVA**. Avec une facturation alternative, c'est au développeur de le faire. Les prix affichés en France
  s'entendent TTC.

**[R]** Utiliser Play Billing. Les programmes alternatifs ne font rien gagner sur la commission des abonnements
(10 % dans tous les cas), ajoutent la TVA et la conformité à ta charge, et exigent une entreprise.

### 4.4 Play Billing et achats Web pour le même abonnement : vérification du 10 décembre 2026

Question : l'app Android peut-elle **vendre Moni Sync par Play Billing** et **reconnaître** un abonnement acheté sur
le Web (ou chez Apple) par le même compte Moni ?

**Ce que disent les textes officiels [C]** (règle de paiement et sa FAQ relues en entier, centre des règles,
documentation Billing, annonce de politique du 29 octobre 2026, programme « billing choice ») :

| Point                                                                     | Ce qui est écrit                                                                                                                                                                                                                  | Source                       |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Achat **dans** l'app                                                      | Play Billing obligatoire pour les abonnements, sauf exceptions (§ 3, 8 et 9 de la règle).                                                                                                                                         | Règle de paiement, § 2       |
| Orientation vers un autre paiement                                        | Interdite dans l'app : liens, boutons, webviews, messages, **parcours d'inscription ou de compte** qui mènent à un autre moyen de paiement.                                                                                       | Règle de paiement, § 4 ; FAQ |
| Communication **hors** de l'app                                           | Libre, y compris avec des prix spéciaux (e-mail, site).                                                                                                                                                                           | FAQ                          |
| Pages administratives                                                     | Liens permis vers la gestion du compte, la confidentialité ou l'aide, **s'ils ne mènent pas** à un paiement.                                                                                                                      | FAQ                          |
| Prix                                                                      | Google **n'exige pas** la parité entre plateformes. Dans l'app, le prix affiché doit correspondre à celui de Play Billing.                                                                                                        | FAQ ; règle, § 6             |
| Accès à un achat fait ailleurs                                            | Explicitement permis **seulement** pour une app « consultation seule », dans laquelle **rien** ne s'achète.                                                                                                                       | FAQ                          |
| Achats « faits hors de l'app » dans la doc Billing                        | Il s'agit des codes promotionnels et d'événements Play, pas du Web ni d'iOS.                                                                                                                                                      | Billing, « Integrate »       |
| Programme « billing choice » (EEE et Royaume-Uni, depuis le 30 juin 2026) | Encadre l'achat **à partir d'un lien dans l'app**, à côté de Play Billing, avec écran de choix et 10 % sur les abonnements. Il ne dit rien d'un achat fait sur le site **sans** lien depuis l'app. L'inscription est facultative. | answer/17161464              |
| Programme « offres externes » (EEE)                                       | **Incompatible** avec Play Billing dans la même app.                                                                                                                                                                              | answer/14372887              |
| Annonce du 29 octobre 2026                                                | Aucun changement sur ce point. Précise l'application de la règle aux achats faits par des agents d'IA, et impose la déclaration du statut de professionnel à partir de novembre 2026.                                             | answer/18100766              |

**Conclusion** :

- **[C]** La combinaison n'est **ni autorisée ni interdite explicitement**. Aucun texte officiel ne la traite.
- **[H]** Elle reste cohérente avec la lettre de la règle, si l'app Android ne fait rien qui oriente vers l'achat
  Web : la règle vise l'orientation dans l'app, pas l'existence d'un droit acquis ailleurs, et la FAQ admet des
  prix différents selon la plateforme. Mais l'exemple « consultation seule » suppose qu'on ne vend rien dans
  l'app : un relecteur pourrait en déduire, a contrario, qu'une app qui vend doit tout vendre par Play Billing.
- **[V]** Avant d'ouvrir la vente Web, demander une **confirmation écrite** à Google par le formulaire de contact
  des règles de la Play Console, en décrivant le parcours exact (§ 4.5).

### 4.5 Ce que l'app Android pourra et ne pourra pas faire

| L'app Android **pourra** [C]                                                                                          | L'app Android **ne devra pas** [C]                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Vendre Moni Sync par Play Billing, au prix affiché par Google                                                         | Afficher le prix Web, un lien, un bouton ou un texte qui pousse à acheter sur le Web |
| Se connecter à un compte Moni existant (appairage, code de secours)                                                   | Passer par une page de connexion ou de compte qui mène à un paiement                 |
| Afficher « Abonnement actif jusqu'au … » quelle que soit sa source **[V]**                                            | Rejoindre le programme « offres externes » tout en gardant Play Billing              |
| Renvoyer vers la gestion **administrative** d'un abonnement Web (résiliation, factures), sans page d'achat accessible | Utiliser un lien externe sans s'inscrire à un programme                              |

**[R]** Si Google répond **non** :

1. **Pas de vente Web** : Moni reste vendue par Apple et Google, et le Web sert seulement à accéder au compte
   (modèle 1 sans achat Web).
2. Ou s'inscrire au programme **« billing choice »** dans l'EEE, si une micro-entreprise y est éligible (non
   précisé) : l'app proposerait alors elle-même le choix entre Play Billing et le Web, à 10 %.

**[R]** La vente Web reste donc la **dernière** étape (§ 11), après la réponse de Google.

## 5. Web : paiement direct

### 5.1 Ce que Moni doit gérer si elle vend elle-même [C sauf mention]

| Obligation                             | Source                                                                                    | Effet concret                                                                                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Droit de rétractation de **14 jours**  | Code de la consommation, L221-18                                                          | L'utilisateur peut se rétracter.                                                                                                                                                                                         |
| Service commencé pendant ce délai      | L221-25                                                                                   | Il faut recueillir une **demande expresse** de commencer tout de suite. En cas de rétractation, l'utilisateur paie au prorata ; sans cette demande, il ne doit **rien**.                                                 |
| Exceptions                             | L221-28, 1° (service **entièrement exécuté**) et 13° (**contenu** numérique sans support) | **[V]** Un abonnement de synchro est un **service** continu, rarement « entièrement exécuté » en 14 jours. L'exception ne s'appliquerait donc probablement pas.                                                          |
| **Fonction de rétractation en ligne**  | L221-21, version en vigueur depuis le 19 juin 2026                                        | **[V]** Pour un contrat conclu en ligne, une fonction gratuite de rétractation semble désormais obligatoire. Libellé et forme à faire valider.                                                                           |
| Résiliation en ligne (« trois clics ») | L215-1-1, en vigueur depuis le 1er juin 2023, et communiqué du ministère de l'Économie    | Une fonction gratuite, facile d'accès depuis le site ou l'app, avec un libellé clair (« résilier votre contrat »), et une confirmation sur un support durable. Amendes jusqu'à 15 000 € pour un entrepreneur individuel. |
| Information sur la reconduction        | L215-1                                                                                    | Pour un contrat à **durée déterminée** reconduit tacitement (abonnement **annuel**) : prévenir par écrit 1 à 3 mois avant l'échéance. **[V]** Application à un abonnement mensuel sans terme.                            |
| Conformité des services numériques     | L224-25-1 et suivants (directive 2019/770)                                                | S'applique aussi quand le consommateur « paie » avec ses données. Obligations de conformité et de mises à jour (articles non lus en entier).                                                                             |
| Récupération des contenus              | L221-26-1                                                                                 | Après rétractation, l'utilisateur récupère gratuitement ses contenus dans un format courant. **Moni le permet déjà** : les données restent sur l'appareil, et l'export JSON/CSV existe.                                  |
| Médiation de la consommation           | L612-1                                                                                    | Le consommateur a droit à un médiateur gratuit. **[V]** Choix et adhésion à un médiateur, mention dans les CGV.                                                                                                          |
| TVA des services électroniques         | BOFiP et lignes directrices OSS de la Commission                                          | En dessous de **10 000 € HT** par an de ventes à des particuliers d'autres pays de l'UE, TVA française. Au-delà, TVA du pays du client, déclarée par le guichet unique (OSS).                                            |
| Franchise en base de TVA (2026)        | impots.gouv.fr, BOFiP                                                                     | Seuils maintenus pour les services : **37 500 €** (41 250 € en cours d'année). La réforme à 25 000 € a été abandonnée. **[V]** Articulation avec les ventes intra-UE de services électroniques.                          |
| Conservation des factures              | CNIL (Code de commerce)                                                                   | **10 ans**, même après le départ du client.                                                                                                                                                                              |

### 5.2 Vendre soi-même ou passer par un marchand de référence [C pour les chiffres]

| Option                        | Coût (page tarifs)                                                                                 | Qui vend au consommateur          | Ce qui reste à ta charge                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Stripe Billing** (tu vends) | Cartes EEE 1,5 % + 0,25 € ; Billing 0,7 % ; Stripe Tax 0,5 %                                       | **Toi**                           | TVA (OSS), factures, rétractation, résiliation, litiges, conservation 10 ans                                                                       |
| **Stripe Managed Payments**   | 3,5 % par transaction réussie (**[H]** à ajouter peut-être au traitement des cartes : non précisé) | **Stripe**, marchand de référence | Peu de choses : Stripe gère la taxe, la fraude, les litiges et le support. France éligible. Produits « logiciel/SaaS ». Validation au cas par cas. |
| **Paddle**                    | 5 % + 0,50 USD par transaction                                                                     | **Paddle** (revendeur autorisé)   | Peu de choses. Les conditions acheteur de Paddle prévoient les 14 jours de rétractation pour l'UE.                                                 |
| Lemon Squeezy                 | —                                                                                                  | —                                 | **À écarter** : fermeture le 31 mars 2027.                                                                                                         |

**[H]** Le coût fixe de Paddle pèse lourd sur un petit prix mensuel : 0,50 USD représente environ 17 % d'un
abonnement à 2,99 €. Sur un abonnement annuel, l'écart avec les stores se resserre (§ 9.2).

**[R]** Passer par un **marchand de référence** pour le Web, de préférence Stripe Managed Payments ou Paddle. Tu
n'as alors ni TVA européenne, ni factures aux consommateurs, ni gestion des litiges, et tu reçois des versements
comme avec les stores. **[V]** Vérifier qui porte les obligations de rétractation et de résiliation en ligne
(le marchand de référence, en tant que vendeur ?) et si une **micro-entreprise** est acceptée.

### 5.3 Conséquences sur l'accès depuis les apps

- **[C]** Un abonnement payé sur le Web peut débloquer Moni Sync sur iOS **si** l'app iOS vend aussi Moni Sync en
  achat intégré (règle 3.1.3(b)). L'app iOS ne peut pas mentionner le prix Web (UE).
- **[C]** Sur Android, la reconnaissance d'un achat Web par une app qui vend aussi par Play Billing n'est **ni
  autorisée ni interdite** par les textes officiels (§ 4.4). **[V]** Confirmation écrite de Google à obtenir.
- **[C]** La résiliation d'un abonnement Web se fait sur le Web (portail du prestataire). Les apps peuvent y
  renvoyer, puisque ce n'est pas un lien vers un **achat**. **[V]** À confirmer pour iOS dans l'UE (« lien
  administratif »).

## 6. Compte commun

### 6.1 Les quatre modèles comparés

| Critère               | 1. Achat intégré iOS et Android, Web lié au compte                                                        | 2. Paiement Web uniquement                                                                                                               | 3. Abonnements séparés par plateforme                                                                                    | 4. Agrégateur multiplateforme (RevenueCat)                                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS                   | Achat intégré                                                                                             | **Interdit** de ne pas proposer l'achat intégré, sauf exception 3.1.3(f) non acquise ; liens vers le Web permis seulement aux États-Unis | Achat intégré                                                                                                            | Achat intégré (via le SDK RevenueCat)                                                                                                                                 |
| Android               | Play Billing                                                                                              | Possible en « consultation seule » (aucun achat, aucun lien)                                                                             | Play Billing                                                                                                             | Play Billing (via le SDK)                                                                                                                                             |
| Web                   | Accès avec le compte ; achat Web **en option**                                                            | Achat Web                                                                                                                                | Achat Web                                                                                                                | Achat Web (Stripe ou Paddle via RevenueCat)                                                                                                                           |
| Un même droit partout | Oui (droit attaché au compte)                                                                             | Oui                                                                                                                                      | **Non** : un utilisateur iPhone + ordinateur paierait deux fois, ce qui n'a pas de sens pour une synchro entre appareils | Oui                                                                                                                                                                   |
| Commission            | 15 % stores ; 4 à 17 % Web selon prix et prestataire                                                      | 4 à 17 %                                                                                                                                 | Idem 1                                                                                                                   | Idem 1, **+ 1 %** au-delà de 2 500 USD de revenus mensuels                                                                                                            |
| Travail serveur       | Vérification Apple, Google et Web : à écrire                                                              | Un seul prestataire                                                                                                                      | Simple, mais inutile                                                                                                     | Délégué à RevenueCat (webhooks, API)                                                                                                                                  |
| Confidentialité       | Données de paiement chez Apple, Google et le marchand ; Moni ne garde que des identifiants de transaction | Idem                                                                                                                                     | Idem                                                                                                                     | **Un tiers de plus** : hébergement aux **États-Unis** (AWS), sous-traitants tous américains (dont des fournisseurs d'IA), transferts par clauses contractuelles types |
| Conformité stores     | Conforme                                                                                                  | **Non conforme sur iOS** (hors États-Unis)                                                                                               | Conforme                                                                                                                 | Conforme                                                                                                                                                              |
| Verdict               | **Recommandé**                                                                                            | Possible pour Android et le Web seulement                                                                                                | À écarter                                                                                                                | Possible plus tard si le temps manque ; contraire à la promesse de confidentialité de Moni                                                                            |

**[R]** Modèle 1, avec la vente Web assurée par un marchand de référence. Le Web peut ouvrir **après** les stores
(§ 11) : au début, un utilisateur Web s'abonne depuis son téléphone et accède ensuite au Web avec son compte.

### 6.2 Identités : qui connaît quoi

| Identité                        | Créée par                  | Contient                                                     | Connue de Moni ?                                                                                                                                      |
| ------------------------------- | -------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Compte Moni**                 | L'appareil, à l'activation | Identifiant aléatoire de 128 bits, clé publique de signature | Oui (sans nom ni e-mail)                                                                                                                              |
| **Référence de facturation**    | Le serveur Moni            | UUID aléatoire **distinct** de l'identifiant de compte       | Oui. C'est elle qui est transmise à Apple (`appAccountToken`), à Google (`obfuscatedAccountId`) et au marchand (donnée personnalisée de la commande). |
| Compte Apple                    | Apple                      | Identité, moyen de paiement                                  | Non. Moni reçoit `originalTransactionId`, le pays de la boutique, les dates.                                                                          |
| Compte Google                   | Google                     | Identité, moyen de paiement                                  | Non. Moni reçoit le `purchaseToken`, les dates, l'état.                                                                                               |
| Client du marchand de référence | Paddle / Stripe            | E-mail, nom, pays, moyen de paiement, factures               | Non. Moni reçoit un identifiant client et un identifiant d'abonnement.                                                                                |

**[R]** La référence de facturation distincte évite de donner l'identifiant de compte à des tiers. On peut la
changer (nouvelle référence après une fusion ou un transfert) sans toucher au compte.

**[C]** RevenueCat donne le même conseil pour ses propres identifiants : un UUID impossible à deviner, jamais
d'e-mail.

### 6.3 Ce que le serveur conserve

| Table            | Contenu                                                                                                                                                                                         | Durée **[R]**                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `accounts`       | id, clé publique, date de création, dernière connexion                                                                                                                                          | Jusqu'à la suppression                                                               |
| `devices`        | id, clé publique, dates (aucun nom d'appareil en clair)                                                                                                                                         | Jusqu'au retrait de l'appareil                                                       |
| `snapshots`      | Versions chiffrées (N dernières), taille, empreinte                                                                                                                                             | Jusqu'à la suppression                                                               |
| `billing_refs`   | Référence de facturation ↔ compte                                                                                                                                                               | Jusqu'à la suppression                                                               |
| `entitlements`   | Source (`apple`, `google`, `web`), identifiant externe (`originalTransactionId`, `purchaseToken`, identifiant d'abonnement Web), produit, état, date de fin, renouvellement auto, environnement | Jusqu'à la suppression du compte, puis seulement ce qu'exige la comptabilité **[V]** |
| `billing_events` | Identifiant et date des notifications reçues (pour éliminer les doublons), sans le contenu                                                                                                      | 90 jours                                                                             |

**[H]** Avec les stores et un marchand de référence, la comptabilité de Moni repose sur les **relevés de
versement** des plateformes, et non sur des factures par client. Le lien compte ↔ transaction pourrait alors être
effacé à la suppression du compte. **[V]** À confirmer avec un expert-comptable.

### 6.4 Vérifier les droits sans faire confiance à l'appareil

Le point clé : **la fonction payante est un service rendu par le serveur.** Le serveur n'a donc pas besoin de croire
l'appareil :

1. chaque requête de synchro est authentifiée par la clé du compte (signature d'un défi, voir
   `SYNC_CONCEPTION.md` § 4.5) ;
2. le serveur consulte **sa propre** table `entitlements`, alimentée uniquement par des preuves vérifiées : JWS
   Apple vérifié et confirmé par l'API Apple, jeton Google confirmé par l'API Google, webhook signé du marchand ;
3. sans droit actif, l'envoi de nouvelles versions est refusé (le téléchargement reste possible un temps, § 6.6) ;
4. l'app reçoit un **jeton de droit signé par le serveur** (court, 24 h par exemple) **uniquement pour l'affichage**
   hors connexion. Le modifier sur l'appareil ne débloque rien, puisque le serveur refuse la synchro.

Règle de décision **[R]** : un compte a droit à Moni Sync si au moins une source est dans un état qui donne accès
(Apple : abonné ou en délai de grâce ; Google : actif, en délai de grâce, ou résilié mais pas encore expiré ; Web :
actif ou en délai de grâce du prestataire) **et** que sa date de fin, comparée à l'horloge du serveur, n'est pas
dépassée, **et** qu'elle n'est ni remboursée ni révoquée. Les transactions de bac à sable sont refusées en
production.

Rattrapage : notifications perdues ou serveur indisponible → tâche quotidienne de réconciliation (historique des
notifications Apple, API Voided Purchases de Google, API du prestataire).

### 6.5 Événements à traiter

| Événement                                | Apple                                                                           | Google                                                         | Web                         | Effet sur le droit                                                                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Achat                                    | `SUBSCRIBED` + JWS de l'app                                                     | jeton envoyé par l'app + API                                   | webhook « abonnement créé » | Accordé. Accusé de réception serveur sous 3 jours pour Google.                                                                                                                                                       |
| Renouvellement                           | `DID_RENEW`                                                                     | `RENEWED`                                                      | webhook                     | Date de fin prolongée.                                                                                                                                                                                               |
| Résiliation                              | `DID_CHANGE_RENEWAL_STATUS` (désactivé)                                         | `CANCELED`                                                     | webhook                     | **Garde l'accès** jusqu'à la date de fin ; l'app l'indique.                                                                                                                                                          |
| Échec de paiement                        | `DID_FAIL_TO_RENEW`, `GRACE_PERIOD_EXPIRED`                                     | `IN_GRACE_PERIOD`, puis `ON_HOLD`                              | webhook                     | Accès pendant le délai de grâce, coupé ensuite.                                                                                                                                                                      |
| Expiration                               | `EXPIRED`                                                                       | `EXPIRED`                                                      | webhook                     | Retiré. Lecture seule (§ 6.6).                                                                                                                                                                                       |
| Remboursement, rétrofacturation          | `REFUND`, `REVOKE`                                                              | `REVOKED`, Voided Purchases                                    | webhook                     | **Retiré immédiatement.**                                                                                                                                                                                            |
| Partage familial                         | `SUBSCRIBED` d'un membre ; `REVOKE` à son départ                                | —                                                              | —                           | **[R]** Désactivé au lancement : irréversible, et chaque membre devrait de toute façon avoir son propre compte Moni.                                                                                                 |
| Changement de produit (mensuel → annuel) | notifications de préférence de renouvellement                                   | `linkedPurchaseToken`                                          | webhook                     | Remplacer l'ancien identifiant externe.                                                                                                                                                                              |
| Achat hors app (code promo)              | transaction sans `appAccountToken` → lien serveur via « Set App Account Token » | jeton sans identifiant de compte → attribué au compte connecté | —                           | Rattaché au compte connecté au premier lancement.                                                                                                                                                                    |
| Abonnement déjà actif ailleurs           | —                                                                               | —                                                              | —                           | L'app **n'affiche pas** l'achat si le compte a déjà un droit actif (règle 3.1.2(b)). Si cela arrive malgré tout : avertir et renvoyer vers la résiliation de l'un des deux, sans remboursement automatique possible. |

### 6.6 Fin de l'abonnement

**[R]** :

- la synchro s'arrête : le serveur refuse les nouvelles versions ;
- **les données locales restent intactes et utilisables** : aucune fonction gratuite n'est touchée ;
- le serveur garde les versions chiffrées **60 jours** en lecture seule, pour un réabonnement ou un dernier
  téléchargement, puis les supprime. L'app prévient avant ;
- le compte sans abonnement ni connexion depuis 12 mois est supprimé, après avertissement dans l'app.

Ces durées sont des propositions à fixer dans la politique de confidentialité et les CGU.

### 6.7 Nouvel appareil, changement de plateforme, perte du compte

| Situation                                     | Parcours **[R]**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nouvel appareil, un ancien est à portée       | « J'ai déjà Moni Sync » → scanner le QR d'appairage sur l'ancien → le nouvel appareil a les clés → le serveur reconnaît le droit **quelle que soit la boutique**. Aucune restauration d'achat nécessaire.                                                                                                                                                                                                                                                                                                        |
| Nouvel appareil, aucun ancien                 | Saisir le code de secours sur iOS ou Android → même résultat. Moni Web ne l'accepte pas : il se relie seulement depuis un mobile (§ 7.6.4).                                                                                                                                                                                                                                                                                                                                                                      |
| Passage d'iPhone à Android                    | Comme ci-dessus. L'abonnement Apple **continue d'être facturé par Apple**. L'app Android affiche « Abonnement App Store actif jusqu'au … » et explique comment le gérer depuis un appareil Apple ou apps.apple.com. Pour passer à Google Play : résilier chez Apple, puis s'abonner sur Android à l'échéance. L'app propose l'achat dès que le renouvellement Apple est désactivé.                                                                                                                               |
| Compte perdu (ni appareil ni code de secours) | Les **données du serveur sont irrécupérables** (chiffrement de bout en bout). L'utilisateur crée un nouveau compte et peut réimporter un fichier `.moni`. Son **abonnement**, lui, peut être rattaché au nouveau compte : « Restaurer mes achats » sur iOS ou Android (la preuve vient du store connecté à l'appareil), ou sur le Web en donnant le numéro de commande et l'e-mail de facturation, vérifiés auprès du prestataire puis oubliés. L'ancien compte perd le droit et sera supprimé faute d'activité. |
| Achat déjà rattaché à un autre compte         | **[R]** Transfert vers le compte qui présente une preuve valide du store (comme le réglage par défaut de RevenueCat), journalisé, avec un message dans l'app. Limiter le nombre de transferts par période pour éviter le partage d'un même abonnement.                                                                                                                                                                                                                                                           |

### 6.8 Suppression du compte

**[R]** Parcours identique sur iOS et Android. Moni Web passe par la page décrite plus bas :

1. Réglages → Moni Sync → « Supprimer mon compte Moni Sync ». L'appareil signe la demande avec la clé du compte.
2. Avant de confirmer, si un abonnement **Apple ou Google** est actif : expliquer qu'il **continuera d'être facturé**
   tant qu'il n'est pas résilié, et ouvrir la gestion des abonnements de la boutique (exigence d'Apple). Proposer
   d'attendre la fin de la période ou de supprimer tout de suite (Apple exige que la suppression immédiate reste
   possible).
3. Abonnement **Web** : le serveur le résilie lui-même via l'API du prestataire.
4. Le serveur supprime immédiatement les versions chiffrées, les appareils, les clés publiques et les références de
   facturation. Les sauvegardes du serveur les effacent à la fin de leur durée de conservation, annoncée à
   l'utilisateur.
5. Les données locales de l'appareil **ne sont pas touchées** : Moni continue de fonctionner hors ligne.

Page Web exigée par Google **[C]** (§ 4.1) : **[R]** une page à part, sur une adresse distincte de l'app Web, qui
ne détient aucune clé et ne charge aucun script tiers. Elle explique la suppression dans l'app et accepte une
demande confirmée par un **code de suppression à usage unique** affiché dans l'app. Elle ne demande jamais le code
de secours (§ 7.6.4). **[V]** Faire confirmer par Google que ce parcours suffit. Une personne qui a tout perdu ne
peut pas prouver qu'elle possède le compte. Ses données, illisibles, disparaîtront avec la suppression
automatique des comptes inactifs.

## 7. Architecture recommandée

### 7.1 Vue d'ensemble

```
Appareils (iOS / Android / Web)            Serveur Moni (UE)                      Tiers
────────────────────────────────           ───────────────────────                ──────────────
Clés du compte (Keychain / Keystore /      API : comptes, appareils,              App Store (achats intégrés,
 IndexedDB sur le Web)                      versions chiffrées                     API serveur, notifications)
Données locales (SQLite / IndexedDB)       Service des droits :                   Google Play (Billing,
Moteur de fusion (fait)                     vérifie, stocke, décide                API Developer, Pub/Sub)
Écran d'offre :                            Réception : notifications Apple,       Marchand de référence Web
 - iOS : StoreKit                           Pub/Sub Google, webhooks Web           (paiement hébergé, portail,
 - Android : Play Billing                  Réconciliation quotidienne              webhooks)
 - Web : redirection vers la page          Base PostgreSQL + sauvegardes
   de paiement du prestataire               chiffrées hors site
```

### 7.2 Inscription et achat

```mermaid
sequenceDiagram
    autonumber
    actor U as Utilisateur
    participant A as App Moni
    participant S as Serveur Moni
    participant B as Boutique (Apple / Google / marchand Web)
    U->>A: « Activer Moni Sync »
    A->>A: Crée la clé du compte, affiche le code de secours
    U->>A: Confirme deux groupes du code
    A->>S: Crée le compte (identifiant, clé publique)
    S-->>A: Session + référence de facturation (UUID)
    A->>S: Droit actif ?
    S-->>A: Non → afficher l'offre (sinon : pas d'achat proposé)
    U->>A: Achète
    alt iOS / Android
        A->>B: Achat avec appAccountToken / obfuscatedAccountId = référence
        B-->>A: Transaction signée / purchaseToken
        A->>S: Transmet la preuve
        S->>B: Vérifie (API App Store Server / subscriptionsv2.get)
        S->>B: Accusé de réception (Google, sous 3 jours)
    else Web
        A->>S: Demande une session de paiement
        S->>B: Crée la session (référence dans les métadonnées)
        A->>B: Redirection vers la page de paiement hébergée
        B->>S: Webhook signé « abonnement créé »
    end
    S->>S: Enregistre le droit (source, identifiant externe, fin)
    S-->>A: Jeton de droit signé (affichage seulement)
    A->>S: Première synchronisation
```

Sur le Web, les premières étapes n'existent pas : Moni Web ne crée pas de compte, il est relié depuis un mobile
(§ 7.6.4). La branche « Web » part donc d'un appareil Web déjà relié, à l'étape 8 de la feuille de route.

### 7.3 Vérification d'accès à chaque synchronisation

```mermaid
sequenceDiagram
    autonumber
    participant A as App Moni
    participant S as Serveur Moni
    participant N as Notifications (Apple / Google / Web)
    N-)S: Changement d'état (renouvellement, remboursement…)
    S->>S: Rappelle l'API de la source, met à jour le droit
    A->>S: Envoi d'une version (requête signée par la clé de l'appareil, D12)
    S->>S: Signature valide ? Droit actif selon la base et l'horloge du serveur ?
    alt Droit actif
        S-->>A: Version acceptée
    else Pas de droit
        S-->>A: Refus « abonnement requis » (lecture seule 60 jours)
        A->>A: Données locales intactes, offre de réabonnement
    end
```

### 7.4 Restauration et changement de plateforme

```mermaid
sequenceDiagram
    autonumber
    actor U as Utilisateur
    participant N as Nouvel appareil
    participant O as Ancien appareil
    participant S as Serveur Moni
    alt Ancien appareil disponible
        O->>N: QR d'appairage (clés chiffrées, usage unique)
        O->>S: Enregistre la clé du nouvel appareil
    else Code de secours (iOS ou Android seulement)
        U->>N: Saisit le code de secours
        N->>S: Demande d'enregistrement, prouvée par le code
        S->>S: Prévient les autres appareils, délai si aucun ne confirme
    end
    N->>S: Ouvre une session avec la clé de l'appareil
    S-->>N: Droit actif (Apple, Google ou Web, peu importe)
    N->>S: Télécharge, déchiffre, fusionne
    opt Achat non rattaché (compte recréé)
        U->>N: « Restaurer mes achats »
        N->>S: Preuve du store de l'appareil
        S->>S: Vérifie, transfère le droit vers ce compte, journalise
    end
```

### 7.5 Choix techniques

- **[R]** Service des droits **écrit dans Moni**, en TypeScript, avec la bibliothèque officielle d'Apple
  (App Store Server Library) et l'API Google Play Developer. Une machine à états pure, testée avec des
  notifications enregistrées dans les bacs à sable, décide du droit (même approche que `merge.ts`).
- **[C]** Les achats intégrés exigent un **build de développement**, pas Expo Go. Expo cite deux bibliothèques :
  `expo-iap` et `react-native-purchases` (RevenueCat). **[R]** `expo-iap`, pour ne pas dépendre de RevenueCat.
- **[R]** Paiement Web par **redirection** vers la page hébergée du prestataire : aucun script de paiement chargé
  dans la page de Moni (§ 7.6).
- **[R]** Hébergement : serveur dédié ou PaaS dans l'UE, distinct du VPS partagé (`SYNC_CONCEPTION.md` § 3.4).
  Quatre points d'entrée publics : API, notifications Apple, Pub/Sub Google (push), webhooks du prestataire.
- **[R]** Secrets : clé privée App Store Connect, compte de service Google, secret de webhook du prestataire,
  clé de signature des jetons de droit. Ils sont stockés hors du dépôt, et chacun a sa procédure de rotation.

### 7.6 Le cas du Web : risque des clés de chiffrement (analyse du 10 décembre 2026)

#### 7.6.1 Situation actuelle [C]

- La PWA est servie par le VPS partagé. Son service worker (`scripts/build-pwa.mjs`) met en cache les fichiers de
  la version, puis appelle `skipWaiting()` et `clients.claim()`. Une nouvelle version déposée sur le serveur
  remplace donc l'ancienne dès la navigation suivante.
- La CSP est injectée dans `index.html` par une balise `<meta>` : `script-src 'self'`, `connect-src 'none'`,
  `form-action 'none'`. Elle empêche un script injecté par une faille d'envoyer des données. Elle n'arrête pas un
  serveur compromis, puisque c'est lui qui sert `index.html`, et donc la CSP.
- Le budget est stocké en clair dans IndexedDB, et l'empreinte du code PIN dans `localStorage`
  (`secureStorage.web.ts`). Le verrouillage Web protège d'un accès occasionnel à un navigateur ouvert, pas d'une
  copie du profil du navigateur. La page Confidentialité le dit déjà.

#### 7.6.2 Ce que la synchro change

Sur mobile, le code qui manipule les clés est signé et distribué par Apple et Google, identique pour tous les
utilisateurs. Moni n'utilise pas de mises à jour à distance (OTA), interdites par `AGENTS.md`. Modifier ce code
exige de publier une version examinée par le store et visible de tous.

Sur le Web, le code est fourni par le serveur :

- **[C]** Le navigateur vérifie si le service worker a changé à chaque navigation, sans tenir compte du cache
  HTTP (comportement par défaut depuis Chrome 68), et au plus tard toutes les 24 heures.
- **[H]** Aucune des sources lues ne donne à l'ancien service worker un moyen de refuser une nouvelle version. Le
  serveur garde la main : on ne peut pas « épingler » le code dans le navigateur.
- **Conséquence** : qui contrôle ce que sert l'adresse de l'app (serveur, chaîne de déploiement, DNS, certificat)
  peut servir à **un seul utilisateur** un code qui lit ses données déchiffrées et sa clé. Ni toi ni les autres
  utilisateurs ne le verraient.

| Élément compromis                                      | iOS et Android                                              | Web                                                                                        |
| ------------------------------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Serveur de synchro ou sa base                          | Données chiffrées et métadonnées seulement                  | Idem, si l'app Web n'est pas servie par ce serveur                                         |
| Hébergement de l'app Web, DNS, certificat, déploiement | Aucun effet                                                 | **Lecture de tout ce que l'utilisateur ouvre ensuite**, éventuellement ciblée et invisible |
| Dépendance npm piégée au moment du build               | Touche toutes les plateformes (même code JavaScript)        | Idem                                                                                       |
| Compte développeur Apple ou Google                     | Version malveillante possible, mais examinée et vue de tous | Sans objet                                                                                 |
| Extension de navigateur autorisée sur tous les sites   | Sans objet                                                  | Peut lire la page. Hors de portée de Moni, à signaler à l'utilisateur                      |

#### 7.6.3 Protections possibles et leurs limites

| Mesure                                                                                   | Protège contre                                                                                                                    | Ne protège pas contre                                                                                                                                                          | Statut                                                                                   |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Clé Web Crypto **non exportable** (`extractable: false`), gardée dans IndexedDB          | Un script injecté ne peut pas emporter la clé : il ne peut s'en servir que tant que la page est ouverte                           | Un code malveillant servi par le serveur, qui déchiffre puis envoie les données. **Une copie du profil** : la spécification n'exige pas que la clé soit protégée sur le disque | **[C]** MDN, spécification Web Crypto § 5.2 et § 6.2                                     |
| CSP stricte (`script-src 'self'`, aucun script tiers, `connect-src` limité à l'API)      | Failles XSS, scripts tiers, envoi de données vers un autre domaine par un script injecté                                          | Un serveur compromis, qui sert aussi la CSP                                                                                                                                    | **[C]** déjà en place, à adapter                                                         |
| Trusted Types (`require-trusted-types-for 'script'`)                                     | Injections de code par le DOM                                                                                                     | Un serveur compromis                                                                                                                                                           | **[C]** « Baseline 2026 » sur MDN ; **[H]** compatibilité avec react-native-web à tester |
| Intégrité des sous-ressources (SRI)                                                      | Un fichier modifié sur un CDN tiers                                                                                               | Le serveur principal, qui sert aussi les empreintes                                                                                                                            | **[C]** MDN ; explicatif WICG des Isolated Web Apps                                      |
| Hébergement dédié et durci, déploiement par la CI seulement, double authentification     | Rend l'attaque plus difficile                                                                                                     | La confiance dans l'hébergeur et dans l'éditeur reste nécessaire                                                                                                               | **[R]**                                                                                  |
| Builds reproductibles et empreintes publiées                                             | Permet à des tiers de vérifier après coup ce qui a été publié                                                                     | Une attaque ciblée : rien ne compare ce que reçoit un utilisateur à l'empreinte publiée                                                                                        | **[H]**                                                                                  |
| Extension de vérification : Code Verify (Meta), WEBCAT (Freedom of the Press Foundation) | Compare le code reçu à une source indépendante                                                                                    | Code Verify est propre aux services de Meta et avertit sans bloquer. WEBCAT est une version alpha expérimentale, avec une extension pour Firefox seulement                     | **[C]** inutilisable pour le grand public aujourd'hui                                    |
| Isolated Web Apps (Chrome) : app Web signée, installée comme un paquet                   | La signature remplace la confiance dans le serveur                                                                                | Réservé aux ChromeOS gérés par une entreprise et à quelques partenaires                                                                                                        | **[C]** chromeos.dev                                                                     |
| Limites fonctionnelles du § 7.6.4                                                        | Ce qu'une session Web piégée peut faire de **durable** (ajouter un appareil, voler le code de secours, garder l'accès au serveur) | La lecture des données pendant la session                                                                                                                                      | **[R]**                                                                                  |

**Correction** : la version précédente de ce paragraphe disait qu'une clé non exportable « gêne une copie du
profil ». La spécification Web Crypto ne le garantit pas : ce n'est donc pas un argument.

**Effacement par Safari [C]** : Safari efface tout le stockage écrit par les scripts (IndexedDB, `localStorage`,
service worker) d'un site resté sans interaction pendant 7 jours d'utilisation de Safari. Les web apps ajoutées à
l'écran d'accueil ont leur propre compteur et ne sont pas concernées en pratique. `navigator.storage.persist()`
n'est accordé que selon des heuristiques. Sur Safari, en onglet, la clé du Web peut donc disparaître : il faudra
relier l'appareil. Ce n'est pas une perte de données si un autre appareil existe. Ce risque concerne déjà les
données locales de Moni Web aujourd'hui.

**Conclusion [R]** : aucune mesure disponible pour le grand public ne supprime le risque du code servi par le
serveur. Sur le Web, le chiffrement de bout en bout protège contre une fuite du **serveur de synchro**, pas contre
l'**hébergeur ou l'éditeur de l'app Web**. L'app, la politique de confidentialité et les fiches doivent le dire
ainsi, sans parler de chiffrement de bout en bout sans cette nuance pour le Web.

#### 7.6.4 Recommandation : différer, puis limiter

**[R] Différer la synchro Web.** Moni Sync sort d'abord sur iOS et Android. Moni Web reste entièrement hors ligne,
avec `connect-src 'none'` inchangé : sa promesse actuelle reste vérifiable dans le navigateur. La synchro Web vient
dans une étape suivante (§ 11.2, étape 7), quand :

- la synchro mobile est stable ;
- l'app Web qui synchronise est servie par un hébergement dédié et durci ;
- une relecture de sécurité a porté sur ce paragraphe.

Le paiement Web arrive en dernier (étape 8) : il a besoin d'une session Web authentifiée et de la réponse de
Google (§ 4.4).

**[R] Limites à appliquer à la synchro Web :**

1. **Appareil compagnon.** Moni Web ne crée pas de compte et ne peut pas être le seul appareil. Il se relie en
   affichant un QR que l'on scanne avec un iPhone ou un Android déjà relié, comme pour WhatsApp Web. L'appareil
   mobile approuve chaque liaison.
2. **Jamais de code de secours sur le Web**, ni affiché ni saisi. Un faux site qui imite Moni pour demander ce
   code est l'hameçonnage le plus rentable : le refuser partout sur le Web rend toute demande suspecte.
3. **Pas d'opération sensible depuis le Web** : ni approuver un appareil, ni retirer un appareil, ni afficher ou
   renouveler le code de secours, ni supprimer le compte (§ 6.8). Un code piégé servi une seule fois ne peut alors pas s'installer durablement.
4. **Une clé d'authentification par appareil**, créée sur l'appareil (non exportable sur le Web) et enregistrée
   par l'appareil mobile qui approuve. Le serveur n'accepte que les appareils enregistrés. Une clé racine volée
   sur le Web ne suffit alors pas pour se connecter au serveur. C'est une modification de `SYNC_CONCEPTION.md`
   § 4.2, où la clé d'authentification dérive de la clé racine (décision D12). Le code de secours permet encore
   d'enregistrer un appareil quand il n'en reste aucun, depuis iOS ou Android : les autres appareils sont
   prévenus et peuvent refuser, et un délai (par exemple 72 heures) s'applique si aucun ne confirme. Une clé
   racine volée ne donne donc pas d'accès immédiat et discret.
5. **Accès limité dans le temps** : l'autorisation d'un appareil Web expire sans nouvelle approbation depuis un
   mobile (par exemple après 30 jours). Le mobile affiche la liste des appareils et leur dernière activité, et
   prévient à chaque liaison Web.
6. **Activation volontaire et expliquée** : désactivée par défaut, avec un écran qui explique la différence de
   sécurité avant l'activation.
7. **Retrait rapide** : retirer l'appareil Web depuis un mobile déclenche le changement de clé déjà prévu.
8. **Origines séparées** : l'app Web qui synchronise sur sa propre adresse, l'API sur une autre qui ne sert aucune
   page, et le paiement sur la page du prestataire. Aucun script tiers dans l'origine qui détient les clés
   (décision D13).
9. **Sur Safari**, recommander l'ajout à l'écran d'accueil.

**Option à évaluer** : sur le Web, envelopper la clé par une phrase secrète demandée à chaque ouverture.
`PBKDF2` est disponible dans Web Crypto, Argon2 ne l'est pas **[H]**. Cela protège d'une copie du profil, mais pas
d'un code piégé qui lit la phrase au moment de la saisie.

**Lecture seule** : l'idée d'un Web limité à la lecture (ancienne recommandation de D3) réduit le risque
d'altération des données, pas celui de leur lecture, qui est le principal. Elle n'est pas retenue comme mesure
principale.

#### 7.6.5 À décider avant l'étape 2

Le format chiffré et les clés seront figés à l'étape 2. Deux choix conditionnent le Web :

- **Algorithme de chiffrement des versions (D11).**
  - **[C]** Web Crypto propose AES-GCM, AES-KW, Ed25519 et X25519, mais pas XChaCha20-Poly1305, prévu dans
    `SYNC_CONCEPTION.md` § 4.2 comme pour les sauvegardes `.moni`. Avec XChaCha20, le Web chiffrerait en
    JavaScript (`@noble/ciphers`) et la clé resterait dans la mémoire du script, donc emportable.
  - **[C]** `expo-crypto` 58 propose AES-GCM natif sur Android, iOS et le Web (`aesEncryptAsync`, clés de
    256 bits, nonce de 12 octets).
  - **[R]** AES-256-GCM pour le format de synchro, avec un nonce aléatoire par version. Le nombre de versions
    chiffrées par clé reste très loin de la limite de ce mode. Les sauvegardes `.moni` gardent XChaCha20-Poly1305,
    sans migration. Des vecteurs de test communs vérifieront que les implémentations natives et Web s'accordent.
- **Clé d'authentification par appareil (D12)**, voir le point 4 ci-dessus.
- **[C]** La documentation d'`expo-crypto` indique que `getRandomBytes` peut se rabattre sur `Math.random` en
  développement. **[R]** Générer les clés avec une source qui ne se rabat jamais, et le vérifier par un test.

## 8. Ce qui reste gratuit et hors ligne

**[R]** Sans compte, sans réseau, sans limite de durée : budget, récurrences, opérations, prévisions, livrets et
simulations, objectifs, catégories, verrouillage, sauvegardes `.moni`, exports JSON/CSV, transfert par QR entre
appareils.

Moni Sync ajoute **uniquement** la synchronisation automatique et la copie chiffrée sur le serveur. L'app ne fait
**aucune** requête tant que Moni Sync n'est pas activé, et l'arrêt de l'abonnement ne bloque jamais les données
locales.

## 9. Coûts, dépendances, fraude, confidentialité et exploitation

### 9.1 Coûts

| Poste                                                   | Montant                                                                            | Statut    |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------- |
| Apple Developer Program                                 | 99 USD par an                                                                      | [C]       |
| Google Play Console                                     | 25 USD, une fois                                                                   | [C]       |
| Commission Apple (petite entreprise)                    | 15 % ; 10 % après un an pour les abonnements dans l'UE, selon la page du programme | [C]       |
| Google (abonnement, Play Billing, EEE)                  | 10 % + 5 %                                                                         | [C]       |
| Paddle                                                  | 5 % + 0,50 USD par transaction                                                     | [C]       |
| Stripe Managed Payments                                 | 3,5 % par transaction (+ traitement des cartes ?)                                  | [C] / [H] |
| RevenueCat (si retenu)                                  | 1 % au-delà de 2 500 USD de revenus mensuels                                       | [C]       |
| Hébergement dédié (API + PWA) et sauvegardes hors site  | 15 à 60 € par mois                                                                 | [H]       |
| Médiateur de la consommation, expert-comptable, juriste | Quelques centaines à quelques milliers d'euros par an                              | [H]       |

### 9.2 Exemple de recette nette pour 1 abonné **[H]**

Prix TTC hypothétiques de **2,99 € par mois** et **24,99 € par an**, TVA française à 20 %. Les commissions sont
supposées calculées sur le prix HT.

| Canal                                              | Mensuel (2,49 € HT) | Annuel (20,83 € HT) |
| -------------------------------------------------- | ------------------- | ------------------- |
| Apple (15 %)                                       | ≈ 2,12 €            | ≈ 17,70 €           |
| Google (15 %)                                      | ≈ 2,12 €            | ≈ 17,70 €           |
| Paddle (5 % + 0,50 USD ≈ 0,46 €)                   | ≈ 1,90 €            | ≈ 19,33 €           |
| Stripe Managed Payments (3,5 % + 1,5 % + 0,25 € ?) | ≈ 2,12 €            | ≈ 19,54 €           |

Lecture : sur le Web, l'annuel est nettement plus avantageux que le mensuel. Les bases de calcul réelles (TTC ou
HT, conversion USD/EUR) restent à vérifier.

### 9.3 Dépendances

- Apple et Google : règles et commissions qui changent souvent (2025 et 2026). Les fonctions locales n'en
  dépendent pas, ce qui limite le risque.
- Marchand de référence : changer de prestataire Web impose de faire migrer les abonnés. Lemon Squeezy montre
  qu'un prestataire peut fermer.
- RevenueCat (si retenu) : hébergement aux États-Unis et liste de sous-traitants américains, dont des fournisseurs
  d'IA, d'après sa page des sous-traitants (novembre 2026).

### 9.4 Fraude

| Risque                                              | Parade                                                                                                                     |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Faux reçu ou valeur modifiée sur l'appareil         | Le droit ne vient que du serveur, après vérification de la signature et appel à l'API de la boutique.                      |
| Réutilisation d'un même achat sur plusieurs comptes | Identifiant externe unique en base ; transfert journalisé et limité.                                                       |
| Remboursement puis usage continu                    | Notifications `REFUND`/`REVOKE`/`REVOKED`, Voided Purchases, webhooks ; retrait immédiat.                                  |
| Transactions de test en production                  | Contrôle du champ `environment` (Apple) et du compte de test (Google).                                                     |
| Partage d'un compte entre plusieurs personnes       | Limite d'appareils par compte (par exemple 5). Un compte partagé, c'est aussi des données partagées, ce qui freine l'abus. |
| Rétrofacturation Web                                | Gérée par le marchand de référence.                                                                                        |

### 9.5 Confidentialité

- **[C]** Un identifiant aléatoire, une adresse IP et un état d'abonnement restent des **données personnelles**
  (RGPD, art. 4(1), « identifiant en ligne »). Moni reste responsable de traitement pour ces métadonnées.
- **[C]** Si les données chiffrées fuitent, l'information des personnes n'est pas obligatoire quand les données sont
  inintelligibles, par exemple chiffrées (art. 34(3)(a)). La notification à la CNIL sous 72 heures peut l'être
  (art. 33).
- **[C]** Registre des traitements : l'exemption sous 250 salariés ne vaut pas pour un traitement non occasionnel
  (art. 30(5)). Un service d'abonnement est continu.
- **[C]** Analyse d'impact : obligatoire si au moins 2 des 9 critères de la CNIL sont réunis. Les données
  financières ne sont pas citées en tant que telles. **[V]** Le critère « données hautement personnelles »
  s'applique-t-il à des données financières qu'on ne peut pas lire ?
- **[C]** CNIL : journaux d'accès des personnes autorisées conservés 6 mois à 1 an. Les journaux nginx de Moni
  (14 jours) ne sont pas concernés.
- Apple, Google et le marchand de référence sont responsables de leurs propres traitements de paiement. **[V]**
  Rôles exacts (responsables distincts ou sous-traitants) à faire préciser.

### 9.6 Charge d'exploitation **[H]**

- Surveiller quatre points d'entrée et une réconciliation quotidienne.
- Renouveler les secrets (clé Apple, compte de service Google, webhooks).
- Répondre aux demandes « je ne retrouve pas mon abonnement » et aux transferts.
- Rapprocher les versements des stores et du prestataire dans la comptabilité.
- Suivre les changements de règles des stores (au moins deux fois par an).
- Maintenir les produits dans App Store Connect, Play Console et chez le prestataire (prix, pays, taxes).

## 10. Statut professionnel et coordonnées publiques

- **[C]** Apple doit vérifier puis **afficher** sur la fiche de l'app, dans l'UE, l'adresse, le téléphone et
  l'e-mail des développeurs qui se déclarent « professionnels » (DSA, articles 30 et 31). Un particulier fournit
  une adresse physique ou une **boîte postale**. Une organisation reprend l'adresse de son numéro D-U-N-S.
- **[C]** (page Google lue seulement par recherche, à relire) Google demande à **tous** les comptes de déclarer
  leur statut, professionnel ou non, avant le **1er février 2027**, sous peine de blocage des mises à jour, voire de retrait de l'app. Pour un compte
  personnel professionnel, **le téléphone et l'adresse sont affichés** sur la fiche.
- **[H]** Vendre un abonnement est une activité commerciale. Tu serais donc « professionnel », ce qui met fin à la
  publication anonyme envisagée dans les mentions légales (LCEN). **[V]** À confirmer.
- **[R]** Avant de vendre : créer un statut (micro-entreprise par exemple) avec une **adresse de domiciliation**
  et un numéro dédié, ou un compte organisation. Les programmes alternatifs de Google exigent de toute façon une
  entreprise.
- **[C]** Les seuils de la micro-entreprise et de la franchise de TVA (§ 5.1) laissent de la marge pour démarrer.

## 11. Feuille de route

### 11.1 Décisions

| #   | Décision                                                                                          | Bloque                                                 | Recommandation                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Statut juridique et coordonnées publiques (DSA)                                                   | Toute vente, la déclaration Google avant le 01/02/2027 | Micro-entreprise + domiciliation, après avis d'un professionnel                                                                                                                                         |
| D2  | Modèle de compte                                                                                  | Étape 2                                                | **Révisé le 14/12/2026** : e-mail + mot de passe, ou Google ; TOTP à chaque nouvelle connexion ; code de secours ou appairage par QR pour déchiffrer (détail ci-dessous)                                |
| D3  | Calendrier de la synchro Web                                                                      | Étape 7, hébergement                                   | Après le lancement mobile, en appareil compagnon limité (§ 7.6.4)                                                                                                                                       |
| D4  | Modèle de paiement                                                                                | Intégrations                                           | **Décidé le 10/12/2026** : modèle 1 comme base de travail (§ 6.1)                                                                                                                                       |
| D5  | Prestataire Web                                                                                   | Étape 8                                                | Stripe Managed Payments ou Paddle, après D10 et vérification de l'éligibilité d'une micro-entreprise                                                                                                    |
| D6  | Service des droits maison ou RevenueCat                                                           | Serveur                                                | Maison                                                                                                                                                                                                  |
| D7  | Offre : prix, mensuel et/ou annuel, essai gratuit, partage familial                               | Fiches des stores                                      | Annuel mis en avant, essai court, sans partage familial                                                                                                                                                 |
| D8  | Politiques : lecture seule après expiration, suppression des comptes inactifs, transferts d'achat | CGU, politique de confidentialité                      | 60 jours ; 12 mois ; transfert sur preuve du store                                                                                                                                                      |
| D9  | Hébergeur dans l'UE                                                                               | Étape 3 (prototype), puis étape 5                      | **Révisé le 14/12/2026** : Supabase, région UE (Paris, eu-west-3), pour l'API, l'authentification et la base ; e-mails par Brevo ; l'app Web synchronisée reste sur un hébergement statique dédié (D13) |
| D10 | Vente Web avec Play Billing dans l'app Android                                                    | Étape 8                                                | Demander une confirmation écrite à Google (§ 4.4). En cas de refus : pas de vente Web, ou programme « billing choice »                                                                                  |
| D11 | Algorithme du format de synchro                                                                   | Étape 2                                                | **Décidé le 10/12/2026** : AES-256-GCM ; `.moni` garde XChaCha20-Poly1305 ([SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md))                                                                                      |
| D12 | Authentification au serveur                                                                       | Étape 2                                                | **Révisé le 14/12/2026** : la clé de connexion par appareil ([SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md) § 7 et 10) est conservée et s'ajoute au JWT Supabase                                                |
| D13 | Adresse de l'app Web synchronisée                                                                 | Étape 7                                                | Adresse séparée : moni.ydeloustal.fr reste hors ligne, avec `connect-src 'none'`                                                                                                                        |

**D2 en détail (révision du 14/12/2026).** Le modèle « clé sans e-mail » est abandonné : il rendait la perte
d'accès trop fréquente et ne permettait ni de prévenir l'utilisateur, ni de lui faire retrouver son compte.

- **Connexion** : e-mail + mot de passe, ou « Se connecter avec Google ». Un code **TOTP** (application
  d'authentification) est exigé à **chaque nouvelle connexion** d'un appareil, quelle que soit la méthode. Ensuite,
  l'app se déverrouille par la **biométrie** de l'appareil.
- **Déchiffrement** : le mot de passe **ne déchiffre rien**. Il ne sert qu'à prouver l'identité au serveur. La clé de
  données reste celle du format 1 ([SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md)) : un nouvel appareil l'obtient par
  **appairage QR** depuis un appareil déjà relié, ou en saisissant le **code de secours**. Un serveur compromis, ou
  une personne qui a volé le mot de passe et le TOTP, n'obtient donc que des blocs chiffrés.
- **Perte** : sans appareil relié ni code de secours, les données du serveur sont perdues, même si l'utilisateur
  retrouve l'accès à son compte. L'abonnement, lui, reste rattaché au compte.
- **Conséquences** : l'adresse e-mail devient une donnée personnelle traitée (politique de confidentialité mise à
  jour le 14/12/2026) ; les e-mails du compte passent par Brevo ; le compte existe sur mobile seulement en v1.

**D9 en détail.** Supabase (Supabase Inc., société américaine) fournit l'authentification, Postgres et les Edge
Functions, en région UE (Paris, eu-west-3). Société américaine, elle peut être soumise au _CLOUD Act_ : c'est acceptable
parce que les données de budget sont chiffrées de bout en bout. Les données non chiffrées de bout en bout (e-mail,
identifiant Google, données de connexion, journaux) restent exposées à ce risque, ce que dit la politique de
confidentialité.

**D12 en détail.** Chaque requête de synchronisation porte deux preuves : le **JWT Supabase** de la session
(compte connecté, TOTP validé) et la **signature de l'appareil** avec sa propre clé. Le serveur refuse une requête
dont l'appareil a été retiré du journal signé, même si le JWT est encore valide. Retirer un appareil suffit donc à
lui couper l'accès, sans attendre l'expiration de la session.

**[R]** D13 en détail : une même adresse obligerait à ouvrir la CSP vers l'API pour **tous** les visiteurs, même
ceux qui n'activent pas la synchro. Leur protection actuelle, imposée par le navigateur, deviendrait une simple
promesse. Avec une adresse séparée, l'app hors ligne garde sa garantie, et seule l'app synchronisée dépend de
l'hébergement durci. En contrepartie, les données ne passent pas d'une adresse à l'autre automatiquement : il faut
un transfert par QR ou un fichier `.moni`, ou relier l'app Web synchronisée depuis un mobile, qui lui envoie les
données.

### 11.2 Étapes

| Étape | Contenu                                                                                                                                                                                                                                                                                                                                                                                                                                    | Condition pour continuer                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 0     | Décisions D1, D2 (révisée le 14/12/2026), D11 et D12 (révisée le 14/12/2026) ; avis professionnels (§ 13) ; question écrite à Google (D10), envoyée tôt car la réponse peut prendre du temps                                                                                                                                                                                                                                               | Statut créé avant toute vente                                                                                            |
| 1     | **Fait** : fusion pure et testée                                                                                                                                                                                                                                                                                                                                                                                                           | —                                                                                                                        |
| 2     | Domaine pur, sans réseau. **Partie cryptographique préparée le 10/12/2026, en brouillon** ([SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md)) : clés, code de secours, format chiffré (D11), clés et journal des appareils (D12), vecteurs de test, vérification croisée avec Web Crypto. **Machine à états des droits préparée le 10/12/2026** ([DROITS_ABONNEMENT.md](DROITS_ABONNEMENT.md)) : code pur, non branché, règles des stores à confirmer | **Relecture d'un spécialiste en cryptographie** (SYNC_PROTOCOLE.md § 14), puis gel du format 1                           |
| 3     | Serveur prototype local : comptes, appareils, versions, service des droits branché sur les **bacs à sable** (Apple sandbox, testeurs de licence Google)                                                                                                                                                                                                                                                                                    | Tests d'intégration, scénarios de fraude du § 9.4                                                                        |
| 4     | App mobile : build de développement, écran d'offre, restauration, gestion et suppression du compte, page Web de demande de suppression (§ 6.8), isolement du réseau dans `src/services/sync`, mise à jour d'`AGENTS.md`                                                                                                                                                                                                                    | Revue de la politique de confidentialité, des fiches « Sécurité des données » et des étiquettes de confidentialité Apple |
| 5     | Bêta fermée gratuite : TestFlight et test fermé Google (12 testeurs, 14 jours), achats en bac à sable                                                                                                                                                                                                                                                                                                                                      | Hébergement définitif, sauvegardes, procédure d'incident                                                                 |
| 6     | Lancement payant iOS + Android                                                                                                                                                                                                                                                                                                                                                                                                             | CGU/CGV, médiateur, statut DSA, déclaration ANSSI vérifiée                                                               |
| 7     | Synchro Web en appareil compagnon : adresse séparée (D13), hébergement statique dédié, liaison par QR depuis un mobile, limites du § 7.6.4, CSP avec Trusted Types                                                                                                                                                                                                                                                                         | Relecture de sécurité du § 7.6, texte de la politique de confidentialité sur la limite du Web, bêta fermée               |
| 8     | Paiement Web via le marchand de référence                                                                                                                                                                                                                                                                                                                                                                                                  | Réponse écrite de Google (D10), contrat du prestataire, fonctions de rétractation et de résiliation en ligne             |

## 12. Sources consultées (10 décembre 2026)

### Apple (officiel)

- [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) : 3.1.1, 3.1.1(a), 3.1.2,
  3.1.3(a), (b), (f), 4.8, 5.1.1. Dernière mise à jour indiquée : 16 octobre 2026, relevée par un résumé et
  **à reconfirmer**.
- [Offering account deletion in your app](https://developer.apple.com/support/offering-account-deletion-in-your-app/)
- [DMA and apps in the EU](https://developer.apple.com/support/dma-and-apps-in-the-eu/) (conditions unifiées du
  1er octobre 2026)
- [Small Business Program](https://developer.apple.com/app-store/small-business-program/),
  [Auto-renewable subscriptions](https://developer.apple.com/app-store/subscriptions/),
  [Programme développeur](https://developer.apple.com/programs/)
- Documentation StoreKit et API serveur, lue sous forme de données brutes :
  [appAccountToken(_:)](<https://developer.apple.com/documentation/storekit/product/purchaseoption/appaccounttoken(_:)>),
  [appAccountToken (API serveur)](https://developer.apple.com/documentation/appstoreserverapi/appaccounttoken),
  [App Store Server API](https://developer.apple.com/documentation/appstoreserverapi),
  [Generating JSON Web Tokens](https://developer.apple.com/documentation/appstoreserverapi/generating-json-web-tokens-for-api-requests),
  [notificationType](https://developer.apple.com/documentation/appstoreservernotifications/notificationtype),
  [Enabling App Store Server Notifications](https://developer.apple.com/documentation/appstoreservernotifications/enabling-app-store-server-notifications),
  [JWSTransactionDecodedPayload](https://developer.apple.com/documentation/appstoreserverapi/jwstransactiondecodedpayload),
  [revocationReason](https://developer.apple.com/documentation/appstoreserverapi/revocationreason),
  [sync()](<https://developer.apple.com/documentation/storekit/appstore/sync()>),
  [currentEntitlements](https://developer.apple.com/documentation/storekit/transaction/currententitlements),
  [showManageSubscriptions(in:)](<https://developer.apple.com/documentation/storekit/appstore/showmanagesubscriptions(in:)>),
  [Supporting Family Sharing](https://developer.apple.com/documentation/storekit/supporting-family-sharing-in-your-app),
  [External Purchase](https://developer.apple.com/documentation/storekit/external-purchase)
- [DSA trader requirements (App Store Connect)](https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/)
- [Schedule 2 du contrat développeur](https://developer.apple.com/support/downloads/terms/schedules/Schedule-2-and-3-English.pdf)
  (Apple agit comme mandataire ou commissionnaire), trouvé par recherche et **non lu en entier**.
- Vitrine américaine : la règle 3.1.1(a) a été lue. La page Apple dédiée à cette vitrine n'a pas pu être lue :
  l'URL renvoie vers l'accueil du support.

### Google (officiel)

- Règles de paiement : [answer/9858738](https://support.google.com/googleplay/android-developer/answer/9858738),
  FAQ [answer/10281818](https://support.google.com/googleplay/android-developer/answer/10281818)
- [Blog du 24 juin 2026 : choix de facturation et frais](https://android-developers.googleblog.com/2026/06/play-expanded-billing.html),
  [frais de service](https://support.google.com/googleplay/android-developer/answer/112622)
- EEE : [facturation alternative](https://support.google.com/googleplay/android-developer/answer/12348241),
  [offres externes](https://support.google.com/googleplay/android-developer/answer/14372887),
  [choix de facturation](https://support.google.com/googleplay/android-developer/answer/17161464),
  [changements des offres externes](https://support.google.com/googleplay/android-developer/answer/16505463)
- États-Unis : [facturation alternative](https://support.google.com/googleplay/android-developer/answer/16497028),
  [liens externes](https://support.google.com/googleplay/android-developer/answer/16470497)
- [Suppression de compte](https://support.google.com/googleplay/android-developer/answer/13327111),
  [tests des nouveaux comptes personnels](https://support.google.com/googleplay/android-developer/answer/14151465),
  [inscription](https://support.google.com/googleplay/android-developer/answer/6112435),
  [profil de paiement](https://support.google.com/googleplay/android-developer/answer/7161426),
  [TVA](https://support.google.com/googleplay/android-developer/answer/138000),
  [statut de professionnel](https://support.google.com/googleplay/android-developer/answer/17594752) (lu
  seulement par recherche)
- Billing : [intégration](https://developer.android.com/google/play/billing/integrate),
  [sécurité](https://developer.android.com/google/play/billing/security),
  [cycle de vie](https://developer.android.com/google/play/billing/lifecycle/subscriptions),
  [abonnements et lien de gestion](https://developer.android.com/google/play/billing/subscriptions),
  [notifications en temps réel](https://developer.android.com/google/play/billing/rtdn-reference),
  [setObfuscatedAccountId](<https://developer.android.com/reference/com/android/billingclient/api/BillingFlowParams.Builder#setObfuscatedAccountId(java.lang.String)>),
  [purchases.subscriptionsv2](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2)
  (lu en partie), [Voided Purchases](https://developers.google.com/android-publisher/voided-purchases)
- Relu le 10/12/2026 pour la combinaison Play Billing + achats Web (§ 4.4) : règles de paiement et FAQ en entier,
  [centre des règles](https://play.google/developer-content-policy/),
  [annonce de politique du 29 octobre 2026](https://support.google.com/googleplay/android-developer/answer/18100766),
  [programmes de contenu externe](https://support.google.com/googleplay/android-developer/topic/16470499),
  [liens de paiement externes (aide utilisateur)](https://support.google.com/googleplay/answer/16805335),
  [programme de paiements externes](https://developer.android.com/google/play/billing/externalpaymentlinks)

### Sécurité du Web (spécifications et éditeurs de navigateurs)

- Service workers : [spécification W3C (brouillon du 8 décembre 2026)](https://w3c.github.io/ServiceWorker/),
  [MDN `update()`](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerRegistration/update),
  [MDN « Using Service Workers »](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers),
  [web.dev, cycle de vie](https://web.dev/articles/service-worker-lifecycle)
- Web Crypto : [spécification W3C (brouillon du 22 octobre 2026)](https://w3c.github.io/webcrypto/),
  [MDN `CryptoKey.extractable`](https://developer.mozilla.org/en-US/docs/Web/API/CryptoKey/extractable),
  [MDN `SubtleCrypto`](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto),
  [Expo SDK 58 `expo-crypto`](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/)
- [MDN Subresource Integrity](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity),
  [MDN Trusted Types](https://developer.mozilla.org/en-US/docs/Web/API/Trusted_Types_API)
- Vérification du code : [Meta, Code Verify (2022, mis à jour en 2023)](https://engineering.fb.com/2022/03/10/security/code-verify/),
  [WEBCAT (Freedom of the Press Foundation)](https://github.com/freedomofpress/webcat),
  [Isolated Web Apps (ChromeOS)](https://chromeos.dev/en/web/isolated-web-apps),
  [explicatif WICG](https://github.com/WICG/isolated-web-apps)
- WebKit : [blocage des cookies tiers et limite de 7 jours (2020)](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/),
  [politique de stockage (2023)](https://webkit.org/blog/14403/updates-to-storage-policy/)

### Droit français et européen (officiel)

- Légifrance, Code de la consommation :
  [L221-18 à L221-28](https://www.legifrance.gouv.fr/codes/section_lc/LEGITEXT000006069565/LEGISCTA000032221365/)
  (rétractation),
  [L215-1 et L215-1-1](https://www.legifrance.gouv.fr/codes/section_lc/LEGITEXT000006069565/LEGISCTA000032221235/)
  (reconduction, résiliation en ligne),
  [L224-25-1 et suivants](https://www.legifrance.gouv.fr/codes/section_lc/LEGITEXT000006069565/LEGISCTA000044132837/)
  (contenus et services numériques). L612-1 (médiation) n'a été lu que par extrait de recherche.
- Ministère de l'Économie : [résiliation en trois clics](https://presse.economie.gouv.fr/01062023-cp-entree-en-vigueur-de-la-resiliation-en-ligne-des-contrats-en-trois-clics/),
  [délais de rétractation (DGCCRF)](https://www.economie.gouv.fr/dgccrf/les-fiches-pratiques/les-delais-de-reflexion-ou-de-retractation),
  [franchise de TVA](https://www.economie.gouv.fr/entreprises/gerer-sa-fiscalite-et-ses-impots/autres-impots-et-taxes/entreprises-pouvez-vous-beneficier-de-la-franchise-de-tva)
- Fiscalité : [BOFiP franchise en base (2026)](https://bofip.impots.gouv.fr/bofip/849-PGP.html/identifiant=BOI-TVA-DECLA-40-10-10-20260701),
  [BOFiP services électroniques](https://bofip.impots.gouv.fr/bofip/11964-PGP.html/identifiant=BOI-TVA-CHAMP-20-50-40-20-20190925),
  [fiche impots.gouv 2026 « petites entreprises »](https://www.impots.gouv.fr/sites/default/files/media/3_Documentation/depliants/pro_fiche_regimes_reserves_aux_petites_entreprises_2026.pdf),
  [lignes directrices OSS de la Commission (2021)](https://vat-one-stop-shop.ec.europa.eu/system/files/2021-07/OSS_guidelines_fr.pdf).
  Ces sources ont été trouvées par recherche ; le guichet OSS lui-même n'a pas pu être lu.
- CNIL : [texte du RGPD, chapitres 1, 3 et 4](https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre4),
  [durées de conservation](https://www.cnil.fr/fr/passer-laction/les-durees-de-conservation-des-donnees),
  [analyse d'impact](https://www.cnil.fr/fr/RGPD-analyse-impact-protection-des-donnees-aipd),
  [journalisation](https://www.cnil.fr/fr/la-cnil-publie-une-recommandation-relative-aux-mesures-de-journalisation),
  [droit à l'effacement](https://www.cnil.fr/fr/comprendre-mes-droits/le-droit-leffacement-supprimer-vos-donnees-en-ligne)

### Prestataires (pages officielles des entreprises)

- RevenueCat : [identifiants](https://www.revenuecat.com/docs/customers/identifying-customers),
  [restauration](https://www.revenuecat.com/docs/projects/restore-behavior),
  [Web](https://www.revenuecat.com/docs/web/overview), [Expo](https://www.revenuecat.com/docs/getting-started/installation/expo),
  [tarifs](https://www.revenuecat.com/pricing), [confidentialité](https://www.revenuecat.com/privacy),
  [DPA](https://www.revenuecat.com/dpa), [sous-traitants](https://www.revenuecat.com/subprocessors)
- Stripe : [tarifs](https://stripe.com/fr/pricing), [portail client](https://docs.stripe.com/customer-management),
  [Managed Payments](https://docs.stripe.com/payments/managed-payments)
- Paddle : [tarifs](https://www.paddle.com/pricing), [conditions acheteur](https://www.paddle.com/legal/invoiced-consumer-terms),
  [confidentialité](https://www.paddle.com/legal/privacy) ;
  Lemon Squeezy : [tarifs (annonce de fermeture)](https://www.lemonsqueezy.com/pricing)
- Expo : [In-app purchases](https://docs.expo.dev/guides/in-app-purchases/)

### Non lus ou illisibles

- EUR-Lex (RGPD, directives 2019/770 et 2011/83) : page vide pour un outil automatique ; le texte du RGPD a été lu
  sur le site de la CNIL.
- Lignes directrices 01/2025 du CEPD sur la pseudonymisation, liste CNIL des traitements soumis à analyse
  d'impact, recommandation CNIL sur les applications mobiles : PDF non lisibles par l'outil.
- Article 9 bis du règlement 282/2011 (boutique présumée vendeuse pour la TVA), décret sur la résiliation en
  ligne, L221-14, texte complet de L612-1.
- Google : programme de facturation alternative de l'EEE (answer/12348241) et changements des offres externes
  (answer/16505463) non relus le 10/12 ; la fin des pages Billing « Integrate » et « Subscriptions » n'a été lue
  qu'en résumé. Aucune date de mise à jour n'apparaît sur les pages d'aide de Google.
- Spécification des service workers lue en partie seulement (début du texte) : l'absence de moyen de refuser une
  mise à jour reste une hypothèse (§ 7.6.2).
- Tableaux de compatibilité des navigateurs non vérifiés : Ed25519 et X25519 dans Web Crypto, Trusted Types par
  navigateur. Dates de version de WEBCAT non confirmées. PBKDF2 dans Web Crypto non revérifié.

## 13. Validations professionnelles nécessaires

| Domaine      | Question                                                                                                                                                                                                                                        | Interlocuteur                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Statut       | Forme juridique, domiciliation, statut DSA, fin de l'anonymat LCEN                                                                                                                                                                              | Expert-comptable, juriste                           |
| TVA          | Qui est redevable selon le canal (Apple comme commissionnaire, Google, marchand de référence) ; articulation entre franchise en base et OSS ; article 9 bis du règlement 282/2011                                                               | Expert-comptable                                    |
| Comptabilité | Pièces à conserver 10 ans quand on ne vend que par des intermédiaires ; peut-on effacer le lien compte ↔ transaction à la suppression                                                                                                           | Expert-comptable                                    |
| Consommation | Qui est le vendeur pour un achat intégré ; rétractation (L221-25, L221-28) pour un service continu ; fonction de rétractation en ligne (L221-21) ; reconduction (L215-1) ; résiliation en ligne (L215-1-1) selon le canal ; médiateur (L612-1)  | Juriste en droit de la consommation                 |
| CGU / CGV    | Rédaction, durées du § 6.6, transferts d'achat, perte définitive des données sans code de secours                                                                                                                                               | Juriste                                             |
| RGPD         | Registre ; analyse d'impact ; rôle d'Apple, Google et du marchand ; information des personnes ; durées de conservation ; transferts hors UE si RevenueCat                                                                                       | Juriste ou DPO externe                              |
| Stores       | Android : confirmation **écrite** que l'app peut vendre par Play Billing **et** reconnaître un achat Web (D10, § 4.4) ; iOS : lien vers le portail Web pour **résilier** ; page Web de suppression confirmée par un code à usage unique (§ 6.8) | Support Apple (App Review) et Google (Play Console) |
| Cryptologie  | Déclaration ou exemption ANSSI (déjà nécessaire pour `.moni`), questionnaire d'export d'Apple                                                                                                                                                   | Juriste, ANSSI                                      |
| Sécurité     | Relecture du protocole de clés (AES-256-GCM, clés par appareil : D11, D12), du service des droits, et du modèle de menaces Web (§ 7.6) avant l'étape 7 ; test d'intrusion de l'app Web synchronisée                                             | Auditeur sécurité                                   |
