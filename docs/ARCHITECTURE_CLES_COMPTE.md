# Récupération des clés d'un compte Moni : proposition d'architecture

> **Statut (15/12/2026)** : étapes 1 et 2 **faites** (branche `refonte/cles-compte`, non déployées : voir
> `COMPTES_MISE_EN_PLACE.md`). Étapes 3 à 5 à faire. Objectif : avec un compte (Google ou e-mail),
> installer Moni sur un nouvel appareil, se connecter, et retrouver son budget **sans QR code, sans
> appairage, sans ancien téléphone**, tout en gardant le chiffrement de bout en bout.

## 1. Le fait cryptographique de départ

« Se connecter avec Google » prouve **qui** est l'utilisateur, mais ne fournit **aucun secret** que le serveur de
Moni ignore : le jeton OAuth est vu par Supabase, l'identité Google est connue de Moni. Donc :

> Une récupération automatique fondée **uniquement** sur la connexion Google implique que le serveur de Moni
> (ou quelqu'un qui le contrôle) puisse déchiffrer le budget.

Pour garder le chiffrement de bout en bout, le nouvel appareil doit obtenir un secret **hors du serveur Moni**.
Les candidats sérieux s'appuient sur les mécanismes que l'utilisateur possède déjà (son compte Google/Apple et
leur synchronisation chiffrée de bout en bout), pas sur Moni.

## 2. État actuel (audit)

| Point                 | Aujourd'hui                                                                                       | Problème                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Clé maîtresse         | Clé de secours `RK` (32 octets), jamais gardée sur les appareils                                  | Ajouter un nouveau moyen de récupération oblige à faire tourner `RK` et à montrer un nouveau code  |
| E-mail + mot de passe | `RK` scellée par une clé dérivée du mot de passe (scrypt)                                         | Bon parcours ; absent pour les comptes d'avant la refonte tant qu'un appareil lié n'a pas rescellé |
| Google                | Aucun secret → autorisation par un autre appareil (code à 6 chiffres), QR ou code de secours      | Contraire à l'objectif : dépendance à l'ancien téléphone                                           |
| 2FA                   | `aal2` exigé dès qu'un facteur TOTP existe, quel que soit le mode de connexion                    | Les comptes Google créés quand la 2FA était obligatoire ont un TOTP → redemandé                    |
| QR                    | « Avancé : QR code » dans la page de jonction, « Ajouter un appareil par QR code » dans le compte | Le QR doit être réservé au mode sans compte                                                        |

## 3. Options comparées

| Option                                                                                                                                                                 | Chiffrement de bout en bout                                                                                                                                 | Expérience nouvel appareil                                                       | Plateformes                                                                                                                                         | Risques / coût                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Passkey avec extension PRF** (WebAuthn)                                                                                                                           | **Oui** : la passkey, synchronisée par Google Password Manager ou le trousseau iCloud, fournit un secret que ni Moni ni Supabase ne voient ; il scelle `RK` | Empreinte / visage, puis tout est automatique                                    | Android (Credential Manager, Google Password Manager), iOS 18+, Chrome/Safari récents. **Support PRF à vérifier par un prototype** sur chaque cible | Module natif à ajouter (pas de module Expo officiel), domaine associé (`assetlinks.json`, `apple-app-site-association`) sur `ydeloustal.fr`. Gestionnaires tiers sans PRF : repli nécessaire |
| **B. Stockage synchronisé de la plateforme** : Android **Block Store** (Google, chiffré de bout en bout avec le verrouillage de l'écran), trousseau iCloud synchronisé | **Oui vis-à-vis de Moni** (le serveur Moni ne voit rien) ; repose sur la sauvegarde chiffrée de Google/Apple                                                | Automatique si le nouveau téléphone a été restauré depuis le compte Google/Apple | Android, iOS ; **pas le Web**                                                                                                                       | Modules natifs à écrire ; ne marche pas si l'utilisateur n'a pas activé/restauré la sauvegarde                                                                                               |
| **C. Mot de passe** (actuel, comptes e-mail)                                                                                                                           | Oui (le serveur ne voit qu'une valeur dérivée)                                                                                                              | Taper son mot de passe                                                           | Partout                                                                                                                                             | Mot de passe oublié = repli nécessaire ; force brute hors ligne si le serveur est compromis (scrypt)                                                                                         |
| **D. Code de secours** (actuel)                                                                                                                                        | Oui                                                                                                                                                         | Saisir le code                                                                   | Partout                                                                                                                                             | Souvent perdu : repli seulement                                                                                                                                                              |
| **E. Approbation par un autre appareil** (actuel)                                                                                                                      | Oui                                                                                                                                                         | Ouvrir l'ancien téléphone                                                        | Partout                                                                                                                                             | Contraire à l'objectif : repli seulement                                                                                                                                                     |
| **F. Séquestre côté serveur** (clé gardée par Moni, éventuellement dans un KMS/HSM)                                                                                    | **Non** : l'exploitant ou un attaquant du serveur peut lire les budgets                                                                                     | Automatique avec Google seul                                                     | Partout                                                                                                                                             | Change la promesse de confidentialité ; refusé                                                                                                                                               |
| **G. PIN court + coffre matériel à limite d'essais** (type Signal SVR, Juicebox)                                                                                       | Oui si le coffre est correct                                                                                                                                | Saisir un PIN de 4 à 6 chiffres                                                  | Partout                                                                                                                                             | Infrastructure lourde ; à réévaluer plus tard                                                                                                                                                |

## 4. Recommandation

### 4.1 Une clé de compte, plusieurs « serrures »

- `RK` devient la **clé du compte** : elle reste la clé de secours du protocole (aucun changement du format 1), mais
  chaque appareil lié la garde dans son stockage sécurisé (trousseau ; stockage du site sur le Web). Conséquence :
  ajouter ou refaire une serrure ne demande plus de rotation ni de nouveau code, et le « kit de secours » peut être
  réaffiché à tout moment.
- Le serveur garde des **serrures** : `RK` scellée (AES-256-GCM, comme aujourd'hui) par :
  1. le mot de passe (comptes e-mail) — existe ;
  2. une passkey PRF (tous les comptes, proposée automatiquement à la création si la plateforme le permet) ;
  3. sur mobile, une copie dans Block Store / trousseau iCloud (comptes Google sans passkey PRF) ;
  4. le code de secours (toujours, mais présenté comme un « kit de secours » facultatif, pas comme une étape).
- Nouvel appareil : connexion → l'app essaie les serrures disponibles sans rien demander d'autre que l'empreinte
  (passkey) ou le mot de passe déjà saisi → `RK` → `RECOVERY_ADD_DEVICE` (parcours déjà testé) → budget.
- L'approbation par un autre appareil et le QR **disparaissent du parcours** ; l'approbation reste un dernier
  recours caché derrière « Je n'arrive pas à retrouver mes données ».

### 4.2 Parcours visés

| Situation                                                            | Ce que fait l'utilisateur                                                                                         |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Création du compte (Google)                                          | « Continuer avec Google » → « Protéger ton budget avec ta passkey » (empreinte) → c'est tout                      |
| Nouveau téléphone, compte Google                                     | Installer Moni → « Continuer avec Google » → empreinte (passkey synchronisée par Google) → budget                 |
| Nouveau téléphone restauré depuis la sauvegarde Google, sans passkey | « Continuer avec Google » → rien d'autre (Block Store)                                                            |
| Compte e-mail                                                        | Mot de passe → budget                                                                                             |
| Tout perdu                                                           | Kit de secours ; sinon, si un ancien appareil existe, l'approuver ; sinon données irrécupérables (par conception) |

### 4.3 2FA

- La 2FA Moni (TOTP) est une protection **de la connexion par mot de passe**. Le serveur exige `aal2` seulement si
  un facteur TOTP existe **et** que la session vient d'une connexion par mot de passe (revendication `amr` du
  jeton). Une connexion Google ne demande jamais de code Moni ; les protections propres au compte Google
  s'appliquent normalement.
- Les comptes uniquement Google ne voient pas l'option TOTP.
- **Fait le 15/12/2026, sans retrait** : la règle `amr` suffit ; les facteurs existants sont gardés (on ne retire
  aucune protection), simplement non exigés pour une connexion Google. La migration ci-dessous est abandonnée.
- Migration : les facteurs TOTP des comptes **uniquement Google** (créés quand la 2FA était imposée) sont retirés
  (API d'administration), après l'arrivée de la règle ci-dessus côté serveur.

### 4.4 QR

- Le transfert local par QR est réservé au mode sans compte : visible dans Réglages → Mes données seulement
  sans compte connecté. L'export `.moni` reste disponible pour tous.
- L'appairage par QR du compte est retiré de l'interface (le protocole reste dans le code, utilisé par aucun
  écran, puis supprimé après une version).

## 5. Analyse de sécurité

| Menace                                   | Effet de la proposition                                                                                                                                                                                                 |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Serveur Moni compromis                   | Ne voit que des serrures scellées : passkey PRF et Block Store ne lui laissent rien à attaquer ; la serrure mot de passe reste attaquable hors ligne (scrypt), comme aujourd'hui                                        |
| Compte Google piraté (mot de passe seul) | La passkey synchronisée par Google Password Manager reste chiffrée par le verrouillage d'écran d'un ancien appareil ou le PIN du gestionnaire : l'attaquant ne l'ouvre pas sans ce facteur. Même chose pour Block Store |
| Appareil compromis                       | Il garde désormais `RK` en plus de ses clés : il pourrait se réajouter après révocation → **la révocation fait tourner `RK` et refait les serrures** (demande le mot de passe ou l'empreinte une fois)                  |
| Perte de tous les appareils              | Passkey et Block Store sont dans le compte Google/Apple : récupération normale. Sans eux : kit de secours                                                                                                               |
| Perte du compte Google                   | Le compte Moni lié à Google ne peut plus se connecter : prévoir l'ajout d'un e-mail + mot de passe comme second moyen de connexion                                                                                      |

Nouveau risque accepté : on fait confiance au chiffrement de bout en bout de Google/Apple pour leurs passkeys et
Block Store, au lieu de faire confiance au serveur de Moni. C'est le modèle de Bitwarden (déverrouillage par
passkey PRF) et de nombreuses applications chiffrées.

## 6. Comptes existants et migration

1. Comptes e-mail d'avant la refonte : « Mot de passe oublié » une fois (déjà demandé), puis la serrure mot de
   passe est posée automatiquement par n'importe quel appareil lié.
2. Les appareils déjà liés n'ont pas `RK` : au prochain lancement, chacun fait **une** rotation de la clé de
   secours (`change-recovery`, déjà implémentée), garde la nouvelle `RK` et repose les serrures disponibles. Le
   nouveau kit de secours est proposé, sans être obligatoire.
3. Comptes uniquement Google : TOTP gardé mais non exigé (fait) ; à la prochaine ouverture, proposition de passkey.
4. Rien à migrer côté données locales ; côté serveur, une table additive « serrures » (type, données scellées,
   date), avec retour arrière par simple suppression.

## 7. Plan proposé

| Étape | Contenu                                                                                                                                                             | Risque                                                    |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 1     | **Fait** — 2FA jamais demandée à une connexion Google (`amr`), TOTP gardé ; QR et approbation retirés du parcours du compte ; QR de transfert seulement sans compte | Faible, pas de changement cryptographique                 |
| 2     | **Fait** (SYNC_PROTOCOLE § 17) — `RK` gardée par les appareils liés ; rotation à la révocation ; kit de secours réaffichable                                        | Moyen : changement de modèle de menace documenté et testé |
| 3     | **Prototype** passkey PRF (Android, iOS, Web) sur de vrais appareils, puis serrure passkey                                                                          | Dépend du support PRF réel                                |
| 4     | Serrure Block Store / trousseau iCloud pour les comptes Google sans passkey                                                                                         | Modules natifs à écrire                                   |
| 5     | Relecture cryptographique indépendante du tout (déjà requise pour le format 1)                                                                                      | —                                                         |

Sans les étapes 3 ou 4, un compte Google ne peut pas retrouver son budget **automatiquement** sur un nouveau
téléphone tout en gardant le chiffrement de bout en bout : il reste le kit de secours ou un ancien appareil.
