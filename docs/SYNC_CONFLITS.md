# Synchronisation : modifications simultanées et conflits

Ce document explique ce qui se passe quand deux appareils du même compte Moni modifient le budget en même temps
(ou l'un d'eux hors ligne). Code : `src/features/sync/domain/merge.ts` (fusion) et
`src/features/account/sync/` (synchronisation automatique). Rappel : le format de synchro (format 1) est un
brouillon jusqu'à sa revue cryptographique ; les versions avec comptes servent à la bêta fermée, avec des données
fictives uniquement.

## 1. Le principe

- **Le budget local reste la référence sur l'appareil.** Une modification est enregistrée tout de suite sur
  l'appareil, puis envoyée quelques secondes plus tard. Tant que l'envoi n'a pas réussi (hors ligne, serveur
  indisponible), elle reste sur l'appareil, « en attente », et la synchro réessaie toute seule : après 5 s, 10 s,
  20 s… jusqu'à 5 min entre deux essais, et tout de suite au retour du réseau (Web) ou quand l'app revient au
  premier plan.
- **Fusion à trois voies.** Chaque appareil garde la dernière version sur laquelle il était d'accord avec le
  serveur (la « base »). À la synchro, il compare : ce que **lui** a changé depuis la base, et ce que **le
  serveur** (les autres appareils) a changé depuis la base. Les deux séries de changements sont combinées ; rien
  n'est écrasé en bloc.
- **Élément par élément, champ par champ.** Une opération modifiée sur le téléphone (montant) et sur la tablette
  (note) garde les deux changements. Un vrai conflit n'existe que si **le même champ** a été changé
  **différemment** des deux côtés.
- **En cas de vrai conflit, la version du serveur gagne**, c'est-à-dire celle de l'appareil qui a synchronisé le
  premier. Ce choix est le même sur tous les appareils, ils finissent donc tous avec le même budget. Moni n'utilise
  pas l'heure des appareils (« le dernier qui écrit gagne ») : les horloges des téléphones ne sont pas fiables.
- **Rien ne disparaît en silence.** Supprimé d'un côté mais modifié de l'autre : la version modifiée est gardée.
- **Chaque conflit est compté** (`SyncOutcome.conflicts`) et décrit (`MergeConflict` : type, zone, élément, côté
  gardé), pour pouvoir le montrer à l'utilisateur.
- **Une synchro à la fois.** Si un autre appareil envoie sa version pendant ce temps, le serveur refuse la
  seconde ; l'appareil retélécharge, refusionne et renvoie (jusqu'à 3 fois, puis nouvel essai plus tard).

## 2. Par type de données

| Données                                                               | Ajout des deux côtés                                                                                                                                                                                                                                 | Même élément modifié des deux côtés                                                                                                                                                                                                                                                                                        | Supprimé d'un côté, modifié de l'autre                                                                                                                                                                                                          |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Opérations** (dépenses et revenus ponctuels)                        | Les deux sont gardées.                                                                                                                                                                                                                               | Champ par champ. Type et catégorie vont ensemble (un revenu n'a pas de catégorie). Même champ changé différemment : version du serveur.                                                                                                                                                                                    | La version modifiée est gardée (conflit signalé).                                                                                                                                                                                               |
| **Opérations récurrentes** (salaire, loyer, abonnements)              | Les deux sont gardées.                                                                                                                                                                                                                               | Champ par champ, avec trois paires indissociables : type + catégorie, fréquence + mois de référence, premier + dernier mois. On ne mélange jamais la moitié d'une période de l'un avec l'autre moitié de l'autre.                                                                                                          | La version modifiée est gardée.                                                                                                                                                                                                                 |
| **Catégories**                                                        | Les deux sont gardées, dans l'ordre de l'appareil qui a réordonné la liste, les ajouts de l'autre placés après leur voisin.                                                                                                                          | Champ par champ (nom, couleur, besoin / envie).                                                                                                                                                                                                                                                                            | La catégorie modifiée est gardée.                                                                                                                                                                                                               |
| **Éléments d'une catégorie supprimée ailleurs**                       | Une opération ajoutée hors ligne dans une catégorie que l'autre appareil a supprimée suit la **catégorie de remplacement** choisie lors de la suppression, quand elle est claire ; sinon elle passe « sans catégorie ». Conflit `reference` signalé. | —                                                                                                                                                                                                                                                                                                                          | —                                                                                                                                                                                                                                               |
| **Livrets** (épargne)                                                 | Les deux sont gardés.                                                                                                                                                                                                                                | Nom, banque, taux… champ par champ ; produit + taux personnalisé ensemble. Le **solde saisi** et sa date forment un bloc : si les deux appareils saisissent un nouveau solde, le plus récent (date du solde) gagne.                                                                                                        | Le livret modifié est gardé (un mouvement ajouté compte comme une modification).                                                                                                                                                                |
| **Mouvements d'un livret** (versements, retraits)                     | Les deux sont gardés, triés par date.                                                                                                                                                                                                                | Champ par champ.                                                                                                                                                                                                                                                                                                           | La version modifiée est gardée. Exception voulue : après un nouveau solde saisi, les mouvements datés d'avant ce solde sont déjà inclus dedans et ne sont pas rajoutés (conflit `savings-balance` signalé si l'autre appareil en avait ajouté). |
| **Objectifs**                                                         | Les deux sont gardés.                                                                                                                                                                                                                                | Champ par champ. Le montant épargné est une valeur saisie (pas un ajout) : changé des deux côtés, la version du serveur gagne.                                                                                                                                                                                             | L'objectif modifié est gardé.                                                                                                                                                                                                                   |
| **Réglages** (marge de sécurité, taux de comparaison)                 | —                                                                                                                                                                                                                                                    | Champ par champ ; même champ : version du serveur. La date de dernière sauvegarde garde toujours la plus récente.                                                                                                                                                                                                          | —                                                                                                                                                                                                                                               |
| **Solde du compte**                                                   | —                                                                                                                                                                                                                                                    | Le solde, sa date et les cases cochées forment un bloc. Un seul appareil saisit un nouveau solde : il gagne, et les cases cochées sur l'ancien solde par l'autre sont abandonnées (conflit `balance`). Les deux en saisissent un : le plus récent gagne. Même solde saisi des deux côtés : les cases cochées sont réunies. | —                                                                                                                                                                                                                                               |
| **Marques** (cases « inclus dans le solde », « passé sur le compte ») | Réunies, case par case.                                                                                                                                                                                                                              | Même case changée différemment : version du serveur.                                                                                                                                                                                                                                                                       | Une case d'une opération ou d'une échéance supprimée disparaît avec elle (sans conflit : elle n'a plus de sens).                                                                                                                                |

Cas particuliers :

- **Première liaison sans base commune** (deux appareils qui avaient chacun leur budget) : les deux budgets sont
  réunis, et chaque différence sur un même élément est un conflit réglé par la version du serveur. Deux opérations
  identiques saisies séparément sur les deux appareils (identifiants différents) apparaissent deux fois.
- **Versions de Moni différentes** : si les deux budgets n'ont pas la même version de format, la synchro s'arrête
  (« Mets Moni à jour ») au lieu de fusionner des données qu'elle ne comprend pas.

## 3. Ce que voit l'utilisateur

L'indicateur de synchro (`SyncIndicator`) affiche : « À jour », « Synchronisation… », « En attente » (envoi dans
quelques secondes), « Hors ligne : en attente » (les modifications restent sur l'appareil) ou « Problème de
synchronisation », avec une phrase d'explication. Il n'affiche rien sans compte.

Problèmes qui arrêtent les essais automatiques (pas de boucle) : appareil retiré du compte, données refusées par
les contrôles de sécurité (signature, retour en arrière du serveur), version de Moni trop ancienne. Ils attendent
une action explicite (`requestAccountSync()`) ou une nouvelle connexion. Session refusée ou erreur inconnue :
nouvel essai à la prochaine action (retour au premier plan, modification), sans minuterie.

## 4. Limites connues

- **Pas de choix manuel** : un vrai conflit est réglé automatiquement (version du serveur) ; la liste des conflits
  existe mais n'est pas encore montrée à l'utilisateur.
- **Modification pendant une synchro** : `syncNow` lit le budget local, puis remplace le budget par le résultat de
  la fusion. Une modification faite **pendant** l'aller-retour réseau, avant ce remplacement, n'est pas dans le
  résultat et peut être perdue. La fenêtre est courte (une ou deux secondes) ; correction proposée dans
  `src/features/account/services/syncService.ts` : avant `replaceAll`, si le budget a changé depuis la lecture,
  refusionner (base = budget lu, local = budget actuel, distant = résultat) ou ne pas remplacer et resynchroniser.
- **Mobile** : sans dépendance supplémentaire, l'app ne reçoit pas les événements réseau ; elle déduit l'absence
  de réseau des échecs et réessaie avec une attente croissante (5 s à 5 min), et tout de suite au retour au
  premier plan.
- **Relevé périodique** : toutes les 60 s au premier plan seulement ; en arrière-plan, rien n'est envoyé ni
  relevé (les modifications partent au prochain retour au premier plan).
