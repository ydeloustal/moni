# Sécurité des comptes Moni : analyse des menaces

_Rédigé le 14 décembre 2026, avec la refonte « comptes » (2FA facultative, ajout automatique des appareils,
révocation). Complète [SYNC_PROTOCOLE.md](SYNC_PROTOCOLE.md) (le format chiffré) et
[COMPTES_MISE_EN_PLACE.md](COMPTES_MISE_EN_PLACE.md) (le déploiement). Le format de synchro reste un
**brouillon** jusqu'à sa relecture cryptographique : bêta fermée, données fictives seulement._

## 1. Ce qu'on protège, et où cela vit

Le compte est **facultatif** : sans compte, rien ne sort de l'appareil. Avec un compte, le budget est chiffré
sur l'appareil avant tout envoi ; le serveur (Supabase, Paris) ne garde que des objets chiffrés.

| Secret                                  | Où il vit                                                                                                                               | Qui peut l'utiliser                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Budget en clair                         | L'appareil (SQLite, IndexedDB sur le Web)                                                                                               | L'appareil                                         |
| Clés de données (une par époque)        | Trousseau de l'appareil ; serveur sous forme d'enveloppes                                                                               | Les appareils membres de l'époque                  |
| Clés de l'appareil (signature, échange) | Trousseau (iOS/Android : « cet appareil seulement »)                                                                                    | L'appareil                                         |
| Mot de passe                            | **Nulle part** : seulement saisi                                                                                                        | L'utilisateur                                      |
| `authSecret` (dérivé du mot de passe)   | Supabase (haché par bcrypt)                                                                                                             | Supabase Auth, pour la connexion                   |
| `wrapKey` (dérivée du mot de passe)     | **Mémoire** de l'appareil, le temps de rejoindre la synchro                                                                             | L'appareil                                         |
| Clé de secours `RK` (code de secours)   | Papier ; **trousseau de chaque appareil lié** (depuis le 15/12/2026) ; serveur scellée par `wrapKey` et partagée sous la clé de données | Qui a le code, le mot de passe, ou un appareil lié |
| Session Supabase                        | Trousseau (Web : stockage du navigateur)                                                                                                | L'appareil connecté                                |
| Facteur TOTP (si activé)                | Supabase et l'application d'authentification                                                                                            | L'utilisateur                                      |
| Codes de récupération 2FA               | Papier de l'utilisateur ; serveur : empreintes SHA-256                                                                                  | Qui a un code (une fois)                           |

## 2. Décisions de cette refonte

### 2.1 Double authentification facultative

> **15/12/2026** : le TOTP protège **la connexion par mot de passe** seulement. Le serveur exige `aal2` si un
> facteur TOTP vérifié existe **et** que la session ne vient pas uniquement de Google : revendication `amr` du
> jeton Supabase (`[{ method, timestamp }]`, méthodes `password`, `oauth`, `otp`, `recovery`, `totp`…). Seule
> une session dont toutes les méthodes de premier facteur sont `oauth` est exemptée ; mot de passe, code par
> e-mail (« Mot de passe oublié »), méthode inconnue ou `amr` absent : le code est exigé (règle commune
> `src/features/sync/domain/secondFactor.ts`, serveur et app). L'app ne demande jamais le TOTP après Google et
> n'affiche pas l'option aux comptes sans identité e-mail. **Aucun facteur n'est retiré** : celui d'un compte
> Google reste en base, non exigé. **Comptes mixtes** (e-mail + Google) : TOTP exigé pour la connexion par
> mot de passe, pas pour la connexion Google, dont les protections propres s'appliquent (un attaquant qui
> tient le compte Google contourne donc le TOTP de Moni : c'est le choix assumé).

- Nouveaux comptes : pas de TOTP. Elle s'active et se désactive dans **Réglages → Sécurité** ; la désactiver
  exige une session `aal2` (le code de l'application), comme Supabase l'impose.
- Le serveur exige `aal2` **seulement si l'utilisateur a un facteur TOTP vérifié** (API admin de Supabase,
  réponse gardée 10 s par instance de la fonction : un facteur activé à l'instant protège au plus 10 s plus
  tard ; une récupération par code efface la réponse gardée).
- **Codes de récupération** : 10 codes de 80 bits aléatoires (16 caractères), générés **par le serveur**
  après l'activation, montrés une fois, rangés en empreintes SHA-256 (`sync.mfa_recovery_codes`). Un code,
  saisi à l'étape du code (session `aal1`), supprime le facteur (API admin) et les autres codes ; la
  connexion continue, et l'utilisateur peut réactiver la 2FA. 80 bits rendent inutiles sel et étirement, et
  toute recherche exhaustive.
- **Comptes existants** : leur TOTP est gardé (on ne retire jamais une protection en place). La page Sécurité
  leur indique qu'ils n'ont pas de codes de récupération et que la 2FA est désormais facultative.
- Avec la 2FA, Supabase exige `aal2` pour changer le mot de passe, **même après « mot de passe oublié »** :
  le nouveau mot de passe est appliqué après le code de l'application (ou un code de récupération).

### 2.2 Le mot de passe ne quitte plus l'appareil

scrypt (N = 2^15, r = 8, p = 1, sel = e-mail + étiquette Moni) puis HKDF donnent `authSecret`, envoyé à Supabase
à sa place, et `wrapKey`, qui scelle la clé de secours (SYNC_PROTOCOLE § 15). **Seul `authSecret` (« Mn1-… »)
est jamais envoyé**, y compris quand la connexion échoue : aucun repli vers le mot de passe brut (connexion,
déverrouillage, changement de mot de passe, confirmation avant suppression ; `passwordIsCorrect` refuse toute
autre valeur avant la moindre requête). Un serveur hostile qui répond « identifiants invalides » n'obtient donc
pas le mot de passe, qui ouvrirait le bloc scellé. Les comptes de bêta créés avant le 15/12/2026 (mot de passe
brut chez Supabase) passent par « Mot de passe oublié » ; le message d'échec de connexion le leur indique.
Effets :

- une fuite de la base Supabase ne donne pas les mots de passe, seulement des `authSecret` hachés par bcrypt :
  chaque essai coûte scrypt **et** bcrypt ;
- Supabase ne peut plus juger la force du mot de passe ni le comparer aux fuites connues : l'app impose
  10 caractères, minuscules, majuscules et chiffres **sur l'appareil**. La vérification des mots de passe
  divulgués (HaveIBeenPwned) n'a plus d'effet ; un contrôle local pourra être ajouté.

### 2.3 Appareils

Chaque appareil est inscrit dans le **journal signé** ; la page Sécurité en tire la liste (date d'ajout,
« cet appareil », mode d'ajout). Retirer un appareil change la clé de données (nouvelle époque) : il ne lit
plus rien de ce qui est écrit ensuite, et ses sessions de synchro tombent aussitôt. Se déconnecter fait
quitter le compte à l'appareil (il se retire lui-même, puis oublie ses clés) ; le budget local reste. Pour le
dernier appareil d'un compte Google (sans mot de passe), la confirmation prévient que les données synchronisées
ne seront récupérables qu'avec le code de secours. Un départ qui se termine en arrière-plan n'écrit plus rien
après l'oubli des clés (le stockage vu par l'ancien client est fermé), et les écritures de l'état de synchro
sont faites une à une, sans jamais reprendre une déclaration, une clé ou une version déjà enregistrée.
L'état de synchro est lié à l'utilisateur : celui d'un autre utilisateur n'est jamais réutilisé.

### 2.3 bis Clé de secours sur les appareils (15/12/2026)

Chaque appareil lié garde `RK` dans son trousseau (Web : stockage du site), comme ses autres clés
(SYNC_PROTOCOLE § 17). Les autres appareils l'apprennent d'un bloc chiffré sous la clé de données de l'époque,
que seuls les appareils actifs ouvrent. Effets :

- reposer le bloc scellé (mot de passe oublié, compte ancien) ne change plus le code de secours ;
- le kit de secours se réaffiche (« Voir mon kit de secours », après le mot de passe pour un compte e-mail, le
  code Moni ou le verrouillage du téléphone sinon ; un téléphone sans aucun verrouillage n'a rien à vérifier ;
  une vérification qui échoue ou plante vaut refus ; sur le Web sans code Moni, il faut d'abord en définir
  un) ;
- compte uniquement Google : rappel insistant, non bloquant, de noter le kit (création, migration, retrait),
  jusqu'à « Je l'ai noté » ;
- **nouveau modèle de menace** : un appareil compromis donne `RK`, donc un nouvel appareil (avec la session
  Supabase de l'utilisateur) et la lecture du budget ; c'était déjà le cas pour ses clés de données.
  **Le retrait d'un appareil remplace `RK`** dans le même envoi (`REVOKE_DEVICE` + `CHANGE_RECOVERY` +
  rotation). **Jamais bloqué par le mot de passe** (audit, E1) : avec lui, le bloc scellé est refait ; sans
  lui, il est **supprimé** (il contiendrait l'ancienne `RK`) et reposé automatiquement à la prochaine saisie
  du mot de passe (ou par « Mot de passe oublié » dans Sécurité, sans déconnexion). Entre-temps, un nouvel
  appareil passe par le kit de secours. Les écritures du bloc scellé sont conditionnelles à la tête du
  journal (M1) : un bloc préparé avant un retrait est refusé (409) puis refait sur la nouvelle clé : l'ancienne `RK` ne signe
  plus rien et n'ouvre rien de nouveau (testé). Conséquence : chaque retrait invalide le kit papier ; le
  nouveau kit est proposé aussitôt et reste consultable ;
- appareils liés avant : ils apprennent `RK` (bloc partagé ou bloc scellé) ou, à défaut, la remplacent une
  seule fois, uniquement quand toutes les serrures peuvent être refaites (§ 17.4) ;
- le départ volontaire (déconnexion) efface `RK` de l'appareil sans la remplacer.

### 2.4 À qui appartient le budget local

L'appareil retient l'utilisateur Moni à qui appartient son budget (avec l'état de synchro, dans la base
locale) ; ce lien survit à la déconnexion et disparaît avec « Effacer toutes mes données ». À la connexion :

- budget vide, ou déjà celui de cet utilisateur → lien automatique ;
- budget d'un **autre utilisateur**, ou budget sans propriétaire connu (créé sans compte, ou sur un appareil
  d'avant cet enregistrement) → **rien n'est envoyé** avant le choix, même si l'utilisateur n'a pas encore de
  compte de synchro :
  - compte déjà synchronisé : « Fusionner avec mon compte », « Remplacer par le budget de mon compte »,
    « Annuler » (déconnexion) ;
  - pas encore de compte de synchro : « Utiliser ce budget pour mon compte » (un seul appui, il devient la
    version 1), « Commencer avec un budget vide », « Annuler ».

Les autres voies d'ajout (code de secours, demande, QR) refusent tant que ce choix n'est pas fait.

« Remplacer » et « Commencer avec un budget vide » ajoutent d'abord une **copie de sécurité** du budget
remplacé (une par remplacement, jamais écrasée ni élaguée automatiquement), dans la base locale mais hors de
l'anneau des instantanés, avec sa date et, s'il est connu, le compte Moni d'origine ; effacées avec « Effacer
toutes mes données ». **Réglages → Mes données** liste les copies (date, origine, liste rechargée au retour sur
l'écran) ; chacune se supprime ou se restaure, après confirmation :

- appareil lié à un compte : **ajout** (fusion sans base commune : le contenu de la copie s'ajoute, rien n'est
  supprimé du compte, la version du compte est gardée quand une donnée diffère), synchronisé sur tous les
  appareils ;
- appareil non lié : la copie remplace le budget de l'appareil.

Un échec de restauration ou de suppression s'affiche. Le budget local est remplacé par un budget vide, gardé
comme base dans l'état de synchro de l'appareil (il survit à un redémarrage) ; la première synchro prend le
budget du compte et y fusionne ce qui a été saisi entre-temps (rien n'est perdu).

## 3. Menaces

Pour chaque menace : ce qui protège, ce qui reste possible.

### 3.1 Vol d'identifiants (e-mail + mot de passe)

- **Protège** : la 2FA si l'utilisateur l'a activée. Les limites de tentatives de Supabase.
- **Reste possible sans 2FA** : l'attaquant se connecte, télécharge le bloc scellé et l'ouvre (il a le mot de
  passe) : il ajoute un appareil et **lit le budget**. C'est le prix de l'ajout automatique, assumé pour la
  simplicité, comme chez les gestionnaires de mots de passe.
- **Détection** : l'appareil ajouté apparaît dans la liste (« ajouté avec ton mot de passe ou ton code de
  secours ») ; Supabase envoie un e-mail quand le mot de passe change.
- **Réponse** : retirer l'appareil, changer le mot de passe, créer un nouveau code de secours, activer la 2FA.
- **Recommandation** : proposer la 2FA dès la création du compte (texte d'incitation), sans l'imposer.

### 3.2 Vol de session (jeton Supabase d'un appareil)

- **Protège** : jeton d'accès de 15 min, jetons de rafraîchissement à usage unique, stockés dans le trousseau.
  Les routes de synchro exigent **en plus** une session d'appareil, obtenue en signant un défi avec la clé de
  l'appareil (que le jeton seul ne donne pas).
- **Reste possible** : télécharger le bloc scellé et tenter de **deviner le mot de passe hors ligne** (un
  scrypt par essai). Un mot de passe faible tombe ; un mot de passe long résiste. Créer une demande d'appareil
  (§ 3.7) : elle n'aboutit que si l'utilisateur l'autorise ailleurs.
- **Changement de mot de passe** : le mot de passe actuel est redemandé (et Supabase exige un code par e-mail
  si la session a plus de 24 h) : un jeton volé ne suffit pas à le changer.
- **Suppression du compte** : un compte e-mail redonne son mot de passe (vérifié par `authSecret`) avant que
  quoi que ce soit soit supprimé. Un compte Google confirme deux fois (pas de mot de passe à redemander).

### 3.3 Appareil compromis (logiciel malveillant, appareil déverrouillé entre de mauvaises mains)

- **Reste possible** : tout ce que l'appareil peut faire, y compris lire `RK` (depuis le 15/12/2026) et
  afficher le kit si le verrouillage est contourné. Les clés sont lues en mémoire JavaScript pour signer
  (pas de clés liées au matériel, SYNC_PROTOCOLE § 3). Le verrouillage par code protège l'accès à l'interface,
  pas contre un logiciel qui lit la mémoire.
- **Réponse** : depuis un autre appareil, retirer l'appareil (nouvelle clé de données **et** nouvelle clé de
  secours, dans le même envoi), puis changer le mot de passe.
- **Limite** : ce que l'appareil a déjà lu reste lu.

### 3.4 Serveur compromis (ou hébergeur malhonnête)

- **Protège** : chiffrement de bout en bout. Le serveur ne voit ni budget, ni clé de données, ni mot de passe
  (§ 2.2). Le journal signé empêche d'ajouter un appareil en douce ; les signatures et la chaîne de versions
  détectent toute modification ou retour en arrière (SYNC_PROTOCOLE § 7, § 6).
- **Reste possible** :
  - attaque par dictionnaire sur le bloc scellé et sur les `authSecret` hachés ;
  - **servir du code modifié** à la version Web (le code de la page vient du serveur web) : limite propre au Web ;
  - retenir des nouveautés (déni de service), voir les métadonnées (tailles, heures, nombre d'appareils, IP) ;
  - sur une demande d'appareil, substituer un appareil à lui : une chance sur un million que les codes
    concordent (§ 3.7).
- **Action manuelle** : la fonction se connecte avec le rôle `postgres` ; créer un rôle limité au schéma `sync`.

### 3.5 Perte ou vol du téléphone

- **Protège** : trousseau « cet appareil seulement » (exclu des sauvegardes iOS), verrouillage de l'app,
  verrouillage du téléphone.
- **Retrouver son budget** : sur un autre appareil, se connecter avec le mot de passe (ajout automatique), ou
  le kit de secours ; en dernier recours, une autorisation depuis un autre appareil encore en main.
- **2FA sur le téléphone perdu** : un code de récupération 2FA.
- **Couper l'accès** : retirer le téléphone de la liste des appareils depuis un autre appareil.

### 3.6 Accès aux sauvegardes

- **Sauvegardes Moni** (`.moni`) : chiffrées par leur propre mot de passe (XChaCha20-Poly1305), sans lien avec
  le compte.
- **Sauvegardes du système** : Android autorise la sauvegarde Google (`allowBackup`) ; la base locale (budget
  en clair et partie publique de l'état de synchro) peut s'y trouver, chiffrée par Google. Les clés du trousseau
  ne sont pas sauvegardées (`expo-secure-store` avec `configureAndroidBackup: true`) : un téléphone restauré doit
  rejoindre la synchro à nouveau (mot de passe, autre appareil ou code de secours).
- **Web** : pas de trousseau. Session, clés de l'appareil et budget sont dans le stockage du navigateur, en
  clair pour qui lit le profil. Limite documentée de la version Web.

### 3.7 Attaques sur la synchro

- **Version modifiée, rejouée ou ancienne** : refusée (signature de l'auteur, chaîne des versions, tête jamais
  en arrière).
- **Déclaration falsifiée dans le journal** : refusée (signatures, rejeu complet du journal).
- **Appareil retiré** : refusé à la connexion et à chaque requête ; n'a pas la nouvelle clé.
- **Demande d'appareil détournée** : code à 6 chiffres calculé sur la fiche du nouvel appareil, le compte,
  l'appareil qui approuve et deux nonces, avec engagement puis révélation (SYNC_PROTOCOLE § 16). Tests : fiche
  substituée → codes différents ; nonce modifié après coup → sans effet.
- **Perte d'une modification** : deux appareils modifient en même temps → fusion à trois voies ; une
  modification faite pendant l'aller-retour réseau est refusionnée avant d'écrire (test de `syncService`).
- **Demande approuvée puis expirée, ou abandonnée** : le nouvel appareil vérifie dans le journal signé s'il a
  été ajouté (et par l'appareil du code) et garde alors ses clés ; l'abandon est transmis au serveur, qui
  close la demande pour tous. L'appareil qui approuve réserve la demande (`approving`) avant d'écrire au
  journal : un abandon simultané est refusé, sans appareil fantôme (SYNC_PROTOCOLE § 16). Les réponses aux
  demandes sont des écritures conditionnelles (une seule gagne).
- **Serveur qui ne répond pas** : chaque requête est abandonnée après 25 s, réponse comprise : la synchro et
  Supabase Auth (connexion, rafraîchissement du jeton, par le `fetch` donné au client). Un rafraîchissement
  échoué faute de réseau est une erreur passagère (nouvel essai plus tard), pas une déconnexion. Les actions du
  compte (retrait d'un appareil, code de secours, changement de mot de passe) n'attendent pas la synchro qui
  suit.
- **Reste possible** : un utilisateur qui autorise une demande sans comparer les codes.

### 3.8 Récupération frauduleuse

- **Code de secours volé** : il suffit, avec la session de l'utilisateur, pour ajouter un appareil (comme un
  appareil lié volé, qui garde `RK`). Le délai et
  l'alerte prévus (SYNC_PROTOCOLE § 9.3) **ne sont pas faits** : l'appareil ajouté est visible dans la liste,
  rien de plus. Remède : créer un nouveau code de secours (l'ancien n'ouvre plus rien).
- **Codes de récupération 2FA volés** : ils retirent la 2FA, mais il faut encore le mot de passe.
- **« Mot de passe oublié » détourné** (accès à la boîte e-mail) : l'attaquant fixe un nouveau mot de passe ;
  le bloc scellé ne s'ouvre plus avec, donc **il ne lit pas le budget** sans un appareil lié ou le code de
  secours. Avec la 2FA, il lui faut en plus le code de l'application.

### 3.9 Manipulation de clés

- **Clé de données choisie par le serveur** : impossible, les enveloppes sont signées par un appareil membre et
  la clé doit correspondre à l'engagement inscrit dans le journal.
- **Clé de secours remplacée** : seul un appareil membre peut signer `CHANGE_RECOVERY` ; le bloc scellé est
  remplacé dans le même envoi.
- **Bloc scellé remplacé par le serveur** : il ne s'ouvre pas avec le mot de passe, ou donne une clé dont les
  clés publiques ne sont pas celles du journal : refusé, l'appareil propose une autre voie.
- **Engagement et rotation** : chaque nouvelle époque est annoncée dans le journal avec l'engagement de sa clé ;
  un appareil retiré n'en reçoit jamais l'enveloppe (testé).

## 4. Limites connues

1. Relecture cryptographique du format 1 **obligatoire** avant toute donnée réelle (SYNC_PROTOCOLE § 14,
   questions 13 à 15 ajoutées).
2. Paramètres scrypt choisis pour Hermes sans JIT, sous le minimum de l'OWASP : **à mesurer sur un téléphone
   d'entrée de gamme réel** (Node sans JIT : 7,4 s, borne haute ; Node avec JIT : 0,12 s).
3. Ajout automatique = le mot de passe donne accès au budget (§ 3.1). La 2FA reste facultative.
4. Pas de délai ni d'alerte lors d'une récupération par code de secours ou par mot de passe ; pas de
   notification aux autres appareils (hors liste des appareils).
5. Les demandes d'appareil s'affichent quand l'appareil approbateur a Moni ouvert (relevé toutes les
   quelques secondes) : pas de notification push.
6. Supabase ne voit plus le mot de passe : pas de contrôle des mots de passe divulgués.
7. Clés lues en mémoire JavaScript ; JavaScript ne garantit pas l'effacement de la mémoire.
8. Web : pas de trousseau (§ 3.6), et code servi par le serveur.
9. Limites de débit : celles de Supabase seulement (connexion, e-mails) ; aucune sur les routes de la fonction.
10. Changer d'adresse e-mail n'est pas proposé (le sel des clés en dépend).
11. Le cache « a un facteur TOTP » (10 s) laisse une courte fenêtre après l'activation de la 2FA.
12. Le TOTP de Moni ne protège pas une connexion Google (§ 2.1), même sur un compte mixte.
13. `RK` sur chaque appareil lié (§ 2.3 bis) : chaque retrait d'appareil remplace le kit de secours papier.
14. Web : `RK` dans le stockage du site, comme les autres clés (§ 3.6).
15. Transfert QR local réservé au mode sans compte (pas connecté ou build sans comptes) ; l'export `.moni`
    reste pour tous.

## 5. Tests

- `src/features/sync/domain/crypto/__tests__/` : `passwordKeys`, `recoverySeal`, `deviceRequest` (vecteurs,
  falsifications, coût réel).
- `server/sync-dev/__tests__/security.test.ts` : scellement, changement de mot de passe, mot de passe oublié,
  migration, révocation (l'appareil retiré ne déchiffre plus), départ, code de secours pendant une rotation en
  attente, demandes d'appareil (expirée après approbation, abandon, réponses simultanées) et attaques.
- `server/sync-core/__tests__/accountSecurity.test.ts` : 2FA facultative, session Google (`amr`) exemptée,
  mot de passe et cas douteux non, codes de récupération ; `src/features/sync/domain/__tests__/secondFactor.test.ts`.
- `server/sync-dev/__tests__/recoveryKey.test.ts` : `RK` gardée et partagée, apprise par un appareil approuvé,
  migration (une seule rotation, jamais sans le mot de passe quand il faut resceller), retrait (ancienne `RK`
  refusée et sans effet) ; `src/features/sync/domain/crypto/__tests__/recoveryShare.test.ts`.
- `src/features/account/__tests__/` : connexion (seules des valeurs `Mn1-…` partent, même refusées),
  propriétaire du budget local (choix fusionner / remplacer / annuler), « Remplacer » avec le vrai stockage
  (deux copies successives gardées et restaurables, ajout sans suppression sur un appareil lié, saisies gardées), rafraîchissement de jeton sans réponse avec le vrai
  client Supabase, actions du compte avec une synchro bloquée, écrans de compte et de sécurité, `syncNow`.
- `src/features/settings/__tests__/SafetyCopyRow.test.tsx` : liste des copies, restauration (remplacement ou ajout), suppression, erreurs, rechargement au focus.
- `src/services/storage/__tests__/upgrade.test.ts` : montée de version v2 → v3 (SQLite et IndexedDB).
- `src/services/backend/__tests__/` : délai maximal des requêtes, `passwordIsCorrect` limité à `authSecret`.
- `npm run supabase:e2e` : tout le parcours contre la stack Supabase locale.
