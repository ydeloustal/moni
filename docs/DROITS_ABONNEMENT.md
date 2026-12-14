# Droits d'abonnement Moni Sync : machine à états

> **Statut (10 décembre 2026)** : code pur et testé, **non branché**. Pas d'achat, pas d'appel aux stores, pas de
> serveur, pas d'activation payante. Ce code est fait pour tourner **sur le serveur** : la décision d'accès ne
> vient jamais d'une valeur envoyée par l'application.
>
> Code : `src/features/entitlements/domain/`. Conception d'ensemble :
> [COMPTES_ABONNEMENTS.md](COMPTES_ABONNEMENTS.md) § 6 et 7. Protocole cryptographique, toujours en brouillon :
> [SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md).

Légende : **[C]** confirmé par une source officielle lue le 10/12/2026 ; **[H]** hypothèse ; **[R]**
recommandation ; **[V]** à faire valider ou confirmer.

## 1. Principe

1. Le serveur ne croit que ce qu'il a **vérifié lui-même** auprès d'Apple, de Google ou du prestataire Web.
2. Une notification de store n'est qu'un **signal**. Après l'avoir authentifiée, le serveur **relit l'état** de
   l'abonnement dans l'API du store. C'est cet état complet (un « instantané ») qui entre dans la machine.
   - Google l'impose **[C]** : ses notifications disent seulement que l'état a changé.
   - Pour Apple, c'est un choix **[R]** : il donne la même règle aux deux stores et règle le problème des
     notifications qui arrivent dans le désordre.
3. La machine ne connaît que des instantanés vérifiés. Elle n'a aucune valeur « l'app l'a dit » :
   - le type `Evidence` ne propose que `apple-server-api`, `google-developer-api` et `web-provider-api` ;
   - un événement qui porte autre chose, ou la preuve d'un autre store, est refusé (`unverified`) ;
   - la preuve envoyée par l'app (`ClientPurchaseProof`) n'est acceptée que par les adaptateurs de stores, qui la
     vérifient avant de produire un instantané.
4. Le droit est rattaché au **compte Moni**, et non à l'appareil ou au compte Apple ou Google.

## 2. Modèle

### 2.1 Statuts communs

| Statut    | Sens                                                                                     | Accès                  |
| --------- | ---------------------------------------------------------------------------------------- | ---------------------- |
| `pending` | Paiement pas encore abouti à l'inscription (Google)                                      | Non                    |
| `active`  | Période payée en cours, renouvellement actif ou non (une résiliation reste `active`)     | Jusqu'à `expiresAt`    |
| `grace`   | Renouvellement échoué, le store réessaie et laisse l'accès                               | Jusqu'à `graceEndsAt`  |
| `on-hold` | Renouvellement échoué, sans délai de grâce (Apple « billing retry », Google « on hold ») | Non                    |
| `paused`  | Mis en pause (Google)                                                                    | Non                    |
| `expired` | Terminé                                                                                  | Non                    |
| `revoked` | Remboursé, rétrofacturé ou retiré (partage familial)                                     | Non, **immédiatement** |

### 2.2 Événements reçus

| Type                 | Origine                                                     | Contenu                                                                |
| -------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| `store`              | Notification authentifiée, ou réconciliation quotidienne    | Instantané relu dans l'API, date de lecture, identifiant               |
| `claim`              | « Restaurer mes achats », code promo, changement de compte  | Compte authentifié + instantané vérifié à partir de la preuve de l'app |
| `billing-ref-issued` | Le serveur crée une référence de facturation avant un achat | Référence ↔ compte                                                     |
| `account-deleted`    | Suppression du compte                                       | Compte                                                                 |

La **référence de facturation** est un UUID distinct de l'identifiant de compte. Elle est transmise à Apple
(`appAccountToken`), à Google (`obfuscatedExternalAccountId`) et au prestataire Web (donnée de la commande)
([COMPTES_ABONNEMENTS.md](COMPTES_ABONNEMENTS.md) § 6.2).

### 2.3 Événements métier

Les événements demandés ne sont pas envoyés tels quels par les stores. La machine les **déduit** en comparant
l'ancien et le nouvel instantané (`describeTransition`). Ils servent à l'historique du compte et aux messages de
l'app.

| Événement métier                   | Déduit quand…                                                                            | Effet sur l'accès                      |
| ---------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------- |
| Achat (`purchased`)                | l'abonnement devient actif (première fois, ou réabonnement)                              | Accordé                                |
| Renouvellement (`renewed`)         | il reste actif et `expiresAt` avance                                                     | Prolongé                               |
| Annulation (`renewal-disabled`)    | le renouvellement passe à « non »                                                        | **Gardé** jusqu'à la fin de la période |
| Réactivation (`renewal-enabled`)   | le renouvellement repasse à « oui »                                                      | —                                      |
| Période de grâce (`grace-started`) | le statut passe à `grace`                                                                | Gardé jusqu'à la fin de la grâce       |
| Suspension (`on-hold`), pause      | statut `on-hold` ou `paused`                                                             | Coupé                                  |
| Rétablissement (`recovered`)       | retour à `active` après `grace` ou `on-hold`                                             | Rendu                                  |
| Expiration (`expired`)             | statut `expired`. La date de fin suffit : l'accès s'arrête sans attendre la notification | Coupé                                  |
| Remboursement (`refunded`)         | statut `revoked` pour cause de remboursement                                             | Coupé immédiatement                    |
| Révocation (`revoked`)             | statut `revoked` pour une autre cause (rétrofacturation, partage familial)               | Coupé immédiatement                    |
| Changement de produit              | `productId` change (mensuel ↔ annuel)                                                    | —                                      |
| Rattachement (`linked`)            | un compte réclame un achat sans propriétaire                                             | Accordé à ce compte                    |
| Transfert (`transferred`)          | un autre compte présente une preuve valide du même achat                                 | Passe au nouveau compte                |
| Détachement (`unlinked`)           | suppression du compte                                                                    | Retiré                                 |

## 3. Règles

### 3.1 Événements répétés

- Chaque événement a un identifiant : `notificationUUID` d'Apple, `messageId` de Pub/Sub pour Google, identifiant
  du webhook pour le Web, ou un identifiant choisi pour une réconciliation.
- Un identifiant déjà appliqué donne `duplicate` et ne change rien.
- Les identifiants sont rangés par type et par store pour qu'ils ne se confondent pas.
- **[R]** Le stockage peut oublier les identifiants au bout de 90 jours (§ 6.3 de COMPTES_ABONNEMENTS). Une vieille
  notification rejouée plus tard reste sans effet grâce à la règle d'ordre (§ 3.2).

### 3.2 Événements dans le désordre

- Chaque instantané porte la date à laquelle le serveur l'a lu dans l'API (`observedAt`). Un instantané plus
  ancien que celui qu'on connaît est ignoré (`stale`). Il ne sert qu'à apprendre la référence de facturation
  quand la version récente ne l'a pas.
- **À date égale**, l'instantané le plus restrictif l'emporte : `revoked` > `expired` > `on-hold`/`paused` >
  `grace` > `pending` > `active`. En dernier recours, un ordre fixe sur les identifiants départage.
- Conséquence vérifiée par un test (200 tirages, avec doublons) : pour les événements de stores, **l'état final ne
  dépend que de l'ensemble des événements reçus, pas de leur ordre**.
- Les `claim`, `billing-ref-issued` et `account-deleted` viennent du serveur Moni lui-même. Ils sont appliqués
  dans l'ordre où il les reçoit, ce qui est nécessaire pour la limite de transferts.
- Une référence de facturation connue **après** l'achat rattache quand même l'achat : le propriétaire est calculé
  au moment de la décision, et non figé à l'arrivée.

### 3.3 Rattachement à un compte Moni

Le propriétaire d'un achat (`ownerOf`) est, dans cet ordre :

1. le dernier compte qui l'a **réclamé** avec une preuve vérifiée ;
2. sinon le compte de sa **référence de facturation** ;
3. sinon le propriétaire de l'achat qu'il **remplace** (Google `linkedPurchaseToken` : passage au mensuel ou à
   l'annuel, réabonnement).

Un compte supprimé ne possède plus rien.

Réclamation (`claim`) :

| Situation                    | Résultat                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| Achat sans propriétaire      | Rattaché (`linked`). Cas d'un code promo ou d'un achat fait hors de l'app.                              |
| Déjà au même compte          | Rien de plus.                                                                                           |
| Appartient à un autre compte | Transféré (`transferred`), dans la limite de **2 transferts par 30 jours** par achat ; au-delà, refusé. |
| Compte supprimé              | Refusé.                                                                                                 |

**[R]** Les valeurs (2 transferts par 30 jours, lecture seule de 60 jours) sont des propositions dans
`DEFAULT_POLICY`. Elles sont à fixer avec les CGU (décision D8).

### 3.4 Décision d'accès

`decideAccess(état, compte, politique, heure du serveur)` renvoie `full`, `read-only` ou `none`.

Un achat donne l'accès complet s'il remplit toutes ces conditions :

- il appartient au compte ;
- il vient du bon environnement : un achat de **bac à sable** ne donne jamais accès en production ;
- il a été acheté par le titulaire (`purchased`), et non partagé en famille (partage familial désactivé, D7) ;
- il n'a pas été **remplacé** par un autre achat (un remplacement encore « en attente » ne compte pas) ;
- il est `active` ou `grace`, avec une date de fin postérieure à l'heure du serveur.

Si aucun achat ne remplit ces conditions, l'accès est en **lecture seule** pendant 60 jours après la fin du
dernier accès : téléchargement des versions chiffrées, pas d'envoi. Ensuite, aucun accès.

Si plusieurs achats donnent accès en même temps (par exemple Apple et Web), `multipleActive` le signale. L'app
explique comment en résilier un ; aucun remboursement automatique n'est possible.

Ce que fait le serveur de cette décision **[R]** :

- il refuse l'envoi de versions sans accès complet ;
- il donne à l'app un jeton signé de courte durée, **pour l'affichage seulement**. Le modifier sur l'appareil ne
  débloque rien.

### 3.5 Effets à exécuter

La machine ne contacte aucun store. Elle dit au serveur ce qu'il doit faire :

- `pendingAcknowledgements(état)` : achats Google à **accuser réception** dans les 3 jours **[C]**, sinon Google
  les rembourse. Seuls figurent les achats qui ont un propriétaire et qui donnent accès. Un achat qu'on ne sait pas
  attribuer n'est donc pas confirmé.
- Suppression de compte : `cancel-web-subscription` pour chaque abonnement Web actif. Le serveur le résilie chez
  le prestataire (COMPTES_ABONNEMENTS § 6.8). Les abonnements Apple et Google ne peuvent être résiliés que par
  l'utilisateur : l'app le prévient **avant** la suppression.

### 3.6 Instantanés incohérents

Un instantané mal formé est refusé (`invalid-snapshot`), ce qui protège contre un bug d'adaptateur. Exemples :

- `active` sans date de fin ;
- `grace` sans fin de grâce ;
- `revoked` sans date ni motif, ou un motif de révocation sur un abonnement non révoqué ;
- date négative ;
- identifiant vide ;
- achat qui se remplace lui-même.

## 4. Fournisseurs

Chaque store est derrière sa propre interface (`providers.ts`) : `AppleAdapter`, `GooglePlayAdapter`,
`WebBillingAdapter`. Toutes savent vérifier une preuve envoyée par l'app, traiter une notification et relire un
état. Chacune ajoute ce qui lui est propre :

- Apple : « Set App Account Token » et l'historique des notifications ;
- Google : l'accusé de réception et l'API Voided Purchases ;
- Web : la résiliation.

**Aucune n'est implémentée.** Seules les traductions des valeurs documentées vers le modèle commun sont codées,
sans réseau, pour Apple (`apple.ts`) et Google (`google.ts`).

### 4.1 Apple (App Store Server API)

**[C]** Documentation lue le 10/12/2026 (pages JSON de developer.apple.com) :

| Valeur Apple                                                    | Statut Moni                                                            |
| --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `status` 1 (actif)                                              | `active`. Le renouvellement vient de `autoRenewStatus` (0 non, 1 oui). |
| `status` 2 (expiré)                                             | `expired`                                                              |
| `status` 3 (« billing retry »)                                  | `on-hold`                                                              |
| `status` 4 (« billing grace period »)                           | `grace`, fin = `gracePeriodExpiresDate`                                |
| `status` 5 (révoqué : remboursé ou partage familial retiré)     | `revoked`                                                              |
| `revocationDate` présente                                       | `revoked` **quel que soit le statut** (choix prudent **[R]**)          |
| `revocationReason` 0 ou 1                                       | motif `refund` (les deux valeurs sont des remboursements)              |
| `inAppOwnershipType` `PURCHASED` / `FAMILY_SHARED` / `ASSIGNED` | `purchased` / `family-shared` / `other` : seul `purchased` donne accès |
| `environment` `Production` / `Sandbox`                          | `production` / `sandbox`                                               |
| `appAccountToken`                                               | référence de facturation                                               |
| `originalTransactionId`                                         | identifiant de l'abonnement                                            |

À confirmer **[V]** :

- `signedDate` est l'heure de **signature** des données. La documentation ne dit pas que c'est l'heure de création
  de la notification. C'est pour cela que l'ordre repose sur l'heure de lecture par le serveur.
- `notificationUUID` sert à repérer les doublons **[C]**. La documentation lue ne dit pas qu'Apple réutilise le
  même identifiant quand elle renvoie une notification : la politique de renvoi n'a pas été lue.
- Un remboursement porte sur une transaction précise. Il faut vérifier qu'après un `REFUND`, l'état relu par « Get
  All Subscription Statuses » reflète bien la perte d'accès de la période en cours.
- Statut d'un achat `ASSIGNED` : non utile tant que Moni ne vend pas de licences par sièges.

### 4.2 Google Play (Play Developer API)

**[C]** Documentation lue le 10/12/2026 (`purchases.subscriptionsv2`, référence des notifications RTDN, Voided
Purchases) :

| État `subscriptionState`                       | Statut Moni                                                |
| ---------------------------------------------- | ---------------------------------------------------------- |
| `SUBSCRIPTION_STATE_PENDING`                   | `pending`                                                  |
| `SUBSCRIPTION_STATE_ACTIVE`                    | `active`                                                   |
| `SUBSCRIPTION_STATE_CANCELED`                  | `active`, sans renouvellement (accès jusqu'à l'expiration) |
| `SUBSCRIPTION_STATE_IN_GRACE_PERIOD`           | `grace`                                                    |
| `SUBSCRIPTION_STATE_ON_HOLD`                   | `on-hold`                                                  |
| `SUBSCRIPTION_STATE_PAUSED`                    | `paused`                                                   |
| `SUBSCRIPTION_STATE_EXPIRED`                   | `expired`                                                  |
| `SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED` | `expired`, **sans** remplacer l'ancien abonnement          |
| `SUBSCRIPTION_STATE_UNSPECIFIED`               | refusé                                                     |

Autres correspondances :

- `lineItems[].expiryTime` : date de fin (la plus tardive des lignes).
- `autoRenewingPlan.autoRenewEnabled` : renouvellement.
- `acknowledgementState` `ACKNOWLEDGEMENT_STATE_PENDING` : à accuser réception.
- `externalAccountIdentifiers.obfuscatedExternalAccountId` : référence de facturation.
- `linkedPurchaseToken` : achat remplacé.
- `testPurchase` présent : `sandbox`.

Également confirmé **[C]** :

- les notifications RTDN signalent seulement un changement ; il faut appeler `subscriptionsv2.get` ;
- l'API Voided Purchases ne remonte que **30 jours** en arrière ;
- les achats initiaux doivent être confirmés sous **3 jours**. Cette information vient d'un résumé de la page,
  tronquée ; la phrase exacte est à relire.

À confirmer **[V]** :

- **Fin de la période de grâce.** Le code suppose que `expiryTime` donne la fin de la grâce pendant
  `IN_GRACE_PERIOD`. Le champ `inGracePeriodStateContext` existe mais n'a pas été lu en détail.
- **Révocation.** Après un `SUBSCRIPTION_REVOKED` (code 12), l'adaptateur doit fournir la date de révocation,
  puisque l'API indique alors probablement « expiré ». Les codes `voidedReason` et `voidedSource` ne sont pas
  définis sur la page lue ; tant qu'ils ne sont pas lus, le motif est `other`.
- **Partage familial des abonnements Google** : non étudié. Tout achat Google est traité comme `purchased`.

### 4.3 Web (prestataire non choisi)

Il n'y a pas de traduction codée tant que le prestataire n'est pas choisi (décision D5 : Stripe Managed Payments
ou Paddle). L'adaptateur devra :

- vérifier la signature de chaque webhook ;
- relire l'abonnement dans l'API du prestataire, comme pour les stores ;
- traduire ses statuts vers les statuts communs (par exemple « past due » → `grace` ou `on-hold` selon le réglage
  de relance) ;
- savoir résilier un abonnement.

## 5. Limites

- **Aucun branchement.**
  - Pas de serveur, de base de données ni d'appel aux stores, et aucune vérification réelle de signature (JWS
    Apple, Pub/Sub Google, webhooks).
  - La sécurité réelle dépendra de ces adaptateurs, qui n'existent pas.
- **Un état en mémoire, à plat.** Le serveur devra le ranger en base, avec des transactions pour que deux
  événements traités en même temps ne s'écrasent pas.
- **L'heure de lecture comme ordre.** Si deux lectures de l'API se croisent, la plus récente gagne. C'est voulu.
  Si l'horloge du serveur recule, une lecture peut être écartée à tort. La réconciliation quotidienne corrige ce
  cas.
- **Le jeton d'affichage signé n'est pas codé.** Il relève du serveur (étape 3).
- **Le rattachement par numéro de commande sur le Web** (compte perdu, COMPTES_ABONNEMENTS § 6.7) n'est pas
  modélisé. Ce sera un `claim` produit par l'adaptateur Web.
- **Rien n'est validé par Apple, Google ni un juriste.** Durées de lecture seule et de transfert, partage
  familial : voir les décisions D7 et D8.

## 6. Tests

`src/features/entitlements/domain/__tests__/` contient 30 tests :

- achat, renouvellement, annulation, grâce, suspension, rétablissement, expiration sans notification,
  remboursement ;
- refus du bac à sable, du partage familial, des achats en attente ou en pause ;
- doublons, instantanés en retard, égalités ;
- ordre quelconque (200 tirages, avec doublons) ;
- refus des états non vérifiés et des instantanés incohérents ;
- rattachement après un code promo, transferts et leur limite, référence de facturation connue après l'achat ;
- passage au mensuel ou à l'annuel sur Google ;
- double abonnement ;
- suppression de compte ;
- accusés de réception Google ;
- traduction des cinq statuts Apple et des neuf états Google ;
- lecture des dates RFC 3339 sans horloge.

## 7. Sources (lues le 10/12/2026)

- Apple :
  - [status](https://developer.apple.com/documentation/appstoreserverapi/status) ;
  - [JWSTransactionDecodedPayload](https://developer.apple.com/documentation/appstoreserverapi/jwstransactiondecodedpayload) ;
  - [JWSRenewalInfoDecodedPayload](https://developer.apple.com/documentation/appstoreserverapi/jwsrenewalinfodecodedpayload) ;
  - [revocationReason](https://developer.apple.com/documentation/appstoreserverapi/revocationreason) ;
  - [inAppOwnershipType](https://developer.apple.com/documentation/appstoreserverapi/inappownershiptype) ;
  - [notificationType](https://developer.apple.com/documentation/appstoreservernotifications/notificationtype) ;
  - [responseBodyV2DecodedPayload](https://developer.apple.com/documentation/appstoreservernotifications/responsebodyv2decodedpayload).
- Google :
  - [purchases.subscriptionsv2](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2) ;
  - [référence RTDN](https://developer.android.com/google/play/billing/rtdn-reference) ;
  - [Voided Purchases](https://developers.google.com/android-publisher/voided-purchases) ;
  - [intégration de Play Billing](https://developer.android.com/google/play/billing/integrate).
