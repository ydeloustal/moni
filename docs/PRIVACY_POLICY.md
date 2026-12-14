# Politique de confidentialité de Moni

_Dernière mise à jour : 14 décembre 2026_

## En bref

**Sans compte, Moni ne collecte, ne reçoit et ne transmet aucune donnée.** Tes informations restent sur ton appareil
(téléphone, tablette ou navigateur). Il n'y a ni publicité, ni traceur, ni mesure d'audience, ni rapport de plantage
automatique.

**Le compte Moni est facultatif** et n'existe que dans les applications Android et iOS. Il sert à synchroniser tes
budgets entre tes appareils. Si tu en crées un, l'éditeur traite ton adresse e-mail et les données nécessaires à ta
connexion (voir « Compte Moni (facultatif) »). Tes données de budget sont chiffrées sur ton appareil avant tout envoi :
le serveur ne peut pas les lire. Seul le serveur qui distribue la version web enregistre, comme tout site, des
journaux de connexion techniques, conservés environ 14 jours (voir « Version web : journaux du serveur »).

## Éditeur

Yoan Deloustal, particulier — contact : contact@ydeloustal.fr. Voir aussi les [mentions légales](LEGAL_NOTICE.md).

## Données traitées et lieu de stockage

| Donnée                                                                            | Utilité                               | Où                                  | Qui y accède                                                                           |
| --------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------- |
| Revenus, dépenses, abonnements, catégories, remarques                             | Calcul du budget et des prévisions    | Uniquement sur ton appareil         | Toi seul                                                                               |
| Solde du compte, livrets (type, banque, solde, taux saisi, mouvements), objectifs | Prévisions et estimation des intérêts | Uniquement sur ton appareil         | Toi seul                                                                               |
| Préférences (thème, durée de l'historique)                                        | Affichage                             | Uniquement sur ton appareil         | Toi seul                                                                               |
| Sauvegardes `.moni` (chiffrées) et exports JSON / CSV (non chiffrés)              | Restauration, tableur                 | Là où tu choisis de les enregistrer | Toute personne ayant le fichier (et, pour une sauvegarde chiffrée, la phrase de passe) |

L'éditeur n'a accès à **aucune** de ces données : elles ne lui sont jamais envoyées en clair. Avec un compte, elles
sont envoyées au serveur de synchronisation **chiffrées de bout en bout** (voir ci-dessous).

## Compte Moni (facultatif)

> Le compte et la synchronisation sont **en cours de développement**. Ils ne sont pas encore proposés au public. Cette
> section décrit ce qui s'appliquera à leur ouverture.

Sans compte, rien ne change : Moni reste 100 % locale. Le compte n'est disponible que dans les applications Android
et iOS ; la version web (moni.ydeloustal.fr) reste sans compte et hors ligne.

### Connexion

Tu crées ton compte avec une adresse e-mail et un mot de passe, ou avec « Se connecter avec Google ». À chaque
nouvelle connexion, un code à usage unique (TOTP) tiré de ton application d'authentification est exigé. Ensuite,
l'application se déverrouille avec la biométrie de ton appareil, gérée par le système : Moni ne reçoit aucune donnée
biométrique.

Ton mot de passe ne sert qu'à te connecter : il ne déchiffre pas tes données. Celles-ci se déchiffrent avec une clé
qui reste sur tes appareils, et que tu peux retrouver avec ton **code de secours** ou en reliant un nouvel appareil
par QR code depuis un appareil déjà connecté. Si tu perds tous tes appareils et ton code de secours, l'éditeur ne
peut pas récupérer tes données.

### Données traitées avec un compte

| Donnée                                                                                                                         | Utilité                                                                                                     | Base légale                          |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Adresse e-mail                                                                                                                 | Identifier ton compte, t'envoyer les e-mails du compte (confirmation, réinitialisation, alerte de sécurité) | Exécution du service que tu demandes |
| Mot de passe (seulement son empreinte, jamais en clair)                                                                        | Connexion                                                                                                   | Exécution du service                 |
| Identifiant Google (si tu utilises « Se connecter avec Google ») : identifiant du compte et adresse e-mail transmis par Google | Connexion                                                                                                   | Exécution du service                 |
| Données de double authentification : secret TOTP, codes de secours de connexion (stockés sous forme protégée)                  | Sécuriser la connexion                                                                                      | Exécution du service, sécurité       |
| Liste de tes appareils et leurs clés publiques, dates de synchronisation                                                       | Synchroniser, retirer un appareil                                                                           | Exécution du service                 |
| Données de budget **chiffrées de bout en bout**                                                                                | Synchronisation entre tes appareils                                                                         | Exécution du service                 |
| Journaux techniques : adresse IP, date et heure, type de requête, résultat, identification de l'application                    | Fonctionnement, diagnostic, sécurité (détection des tentatives de connexion abusives)                       | Intérêt légitime de l'éditeur        |

Le serveur ne voit **jamais** le contenu de tes budgets : ni montants, ni catégories, ni libellés, ni noms de
livrets. Il ne voit que des blocs chiffrés, leur taille et leurs dates.

### Sous-traitants

- **Supabase** (Supabase Inc., société américaine) héberge l'authentification, la base de données et les fonctions
  du serveur. Les données sont hébergées dans l'Union européenne, à **Francfort** (Allemagne). Comme société
  américaine, Supabase peut être soumise à des demandes d'autorités américaines (notamment au titre du _CLOUD Act_),
  même pour des données hébergées dans l'UE. C'est pourquoi tes données de budget lui parviennent **chiffrées de bout
  en bout** : ni Supabase, ni l'éditeur, ni une autorité ne peuvent les lire à partir du serveur. Ton adresse e-mail,
  ton identifiant Google, tes données de connexion et les journaux techniques, eux, ne sont pas chiffrés de bout en
  bout. Les transferts éventuels hors de l'UE sont encadrés par les clauses contractuelles types de la Commission
  européenne.
- **Brevo** (Sendinblue SAS, France) envoie les e-mails liés au compte (confirmation d'adresse, réinitialisation du
  mot de passe, alertes de sécurité). Il reçoit ton adresse e-mail et le contenu de ces messages, rien d'autre. Aucun
  e-mail publicitaire n'est envoyé.
- **Google**, si tu choisis « Se connecter avec Google », sait que tu t'es connecté à Moni, selon sa propre politique
  de confidentialité.

Aucune donnée n'est vendue ni utilisée pour de la publicité.

### Durées de conservation

- **Compte, appareils et données chiffrées** : tant que le compte existe. Un compte inactif depuis 12 mois est
  supprimé, après un e-mail d'avertissement.
- **Suppression du compte** : effacement immédiat sur le serveur ; les copies présentes dans les sauvegardes du
  serveur disparaissent à l'expiration de leur délai de conservation, au plus 30 jours.
- **Journaux techniques** : au plus 30 jours, puis suppression automatique.
- **E-mails envoyés par Brevo** : l'historique d'envoi est conservé au plus 30 jours.

### Supprimer ton compte

Dans l'application : Réglages → Compte → « Supprimer mon compte ». Tes données sont effacées du serveur ; celles de ton
appareil restent, et tu peux continuer à utiliser Moni sans compte. Tu peux aussi demander la suppression par e-mail
à contact@ydeloustal.fr.

## Connexions réseau

**Sans compte, l'application ne contacte aucun serveur.** Avec un compte, elle ne contacte que le serveur de
synchronisation décrit ci-dessus. Dans tous les cas, l'application ne contacte aucun autre serveur : pas de mise à jour à distance, pas de
téléchargement de taux, pas de polices ni d'images externes. Les versions Android publiées sans compte ne demandent
même pas la permission d'accès à Internet (leur seule permission sensible est la caméra, pour le transfert par QR
code et la photo d'un ticket) ; les versions qui proposeront le compte la demanderont, uniquement pour la
synchronisation. Dans un navigateur, une politique de sécurité du contenu interdit à la page toute
requête réseau ; seule la version web elle-même est chargée depuis son serveur, comme n'importe quel site (ce
serveur voit l'adresse IP de la connexion, comme pour toute page web, mais ne reçoit aucune donnée de budget ; voir
« Version web : journaux du serveur »).

## Version web : journaux du serveur

La version web est distribuée par un serveur administré par l'éditeur et loué à PulseHeberg, situé en France (voir
les [mentions légales](LEGAL_NOTICE.md)). Les applications Android et iOS ne contactent jamais ce serveur.

Comme tout serveur web, il tient des journaux techniques. Pour chaque fichier demandé, ils contiennent l'adresse IP,
la date et l'heure, l'adresse du fichier demandé, le code de réponse et la taille envoyée, la page d'origine et
l'identification du navigateur. En cas d'erreur, un journal d'erreurs garde aussi l'adresse IP et la requête en cause.
Ils ne contiennent aucune donnée de budget.

- **Utilité** : faire fonctionner le site, diagnostiquer les erreurs et assurer sa sécurité (intérêt légitime de
  l'éditeur). Ils ne servent à aucune statistique de fréquentation, aucune mesure d'audience ni aucune publicité, et
  ne sont transmis à personne.
- **Accès** : seules les personnes disposant d'un accès administrateur au serveur peuvent les consulter, directement
  ou depuis l'outil d'administration du serveur.
- **Durée** : environ 14 jours (rotation quotidienne, 14 journaux conservés), puis suppression automatique.

Avant le 10 décembre 2026, ces journaux alimentaient aussi les statistiques de fréquentation de l'outil
d'administration du serveur. Ce n'est plus le cas, et les statistiques déjà calculées pour Moni ont été supprimées le
10 décembre 2026. Les copies présentes dans les sauvegardes du serveur disparaîtront à l'expiration de leur délai de
conservation, soit sous 7 jours (au plus tard le 17 décembre 2026). Les anciennes lignes du journal qui servait à ces
statistiques sont supprimées automatiquement d'ici le 24 décembre 2026.

## Lecture de tickets, factures et devis

Tu peux photographier un ticket de caisse, ou choisir une image ou un PDF (facture, devis, capture d'écran), pour
que Moni pré-remplisse une dépense. Le texte est lu **sur ton appareil** : ML Kit de Google (modèle intégré à
l'application, sans téléchargement ni connexion) sur Android, Vision d'Apple sur iPhone, et Tesseract.js dans le
navigateur (moteur servi par le site lui-même, puis gardé en cache pour fonctionner hors ligne). L'image ou le PDF
n'est ni envoyé, ni conservé : la copie temporaire est supprimée juste après la lecture. Seule l'opération que tu
valides est enregistrée, comme si tu l'avais saisie à la main. Moni n'accède à tes photos que pour l'image que tu
choisis, et ne lit jamais ta galerie.

## Transfert entre appareils

Tu peux copier tes données d'un appareil à un autre (téléphone, tablette, ordinateur) sans passer par Internet :
l'appareil qui envoie affiche une suite de QR codes, l'autre les lit avec sa caméra. Les données sont compressées
puis **chiffrées** sur l'appareil (Argon2id + XChaCha20-Poly1305) avec un code à usage unique affiché à l'écran : une
personne qui filmerait les QR codes sans ce code ne peut rien en lire. Rien n'est envoyé à un serveur.

La **caméra** n'est utilisée que pendant le scan d'un transfert ou la photo d'un ticket, et seulement si tu l'autorises. Aucune image n'est
enregistrée ni envoyée ; le micro n'est jamais demandé. Dans un navigateur, l'image de la webcam est analysée dans la
page même.

## Sauvegardes du système

- **Android / iOS** : les données de Moni peuvent être incluses dans la sauvegarde automatique de ton téléphone
  (Google / iCloud) selon tes réglages. Elles sont alors conservées par Google ou Apple dans ton compte, selon leurs
  propres conditions. Tu peux désactiver la sauvegarde de Moni dans les réglages du système.
- **Navigateur** : les données sont stockées dans l'espace du site sur ton appareil. Le navigateur peut les effacer
  (nettoyage, navigation privée, manque d'espace) : pense à faire des sauvegardes.

## Sécurité

- Les données sont enregistrées dans l'espace privé de l'application, chiffré par le système lorsque l'appareil est
  protégé par un code.
- Les sauvegardes `.moni` sont chiffrées avec ta phrase de passe (Argon2id et XChaCha20-Poly1305). Une phrase de
  passe oubliée rend la sauvegarde irrécupérable : personne d'autre ne la connaît.
- Les exports JSON et CSV ne sont pas chiffrés : conserve-les en lieu sûr.

## Verrouillage de l'application

L'accès à Moni est protégé par un code à 6 chiffres, et, si ton appareil le permet et si tu l'acceptes, par la
biométrie (empreinte, visage). Le code n'est jamais enregistré en clair : seule une empreinte cryptographique (hachage
salé) est conservée dans le stockage sécurisé du système (trousseau iOS, Keystore Android). La biométrie est gérée
entièrement par le système : Moni ne reçoit ni ne conserve aucune donnée biométrique. Dans un navigateur, l'empreinte
du code est conservée dans l'espace du site.

## Durée de conservation et suppression

Les données sont conservées sur ton appareil jusqu'à ce que tu les effaces : Réglages → « Effacer toutes mes
données », ou désinstallation de l'application (ou suppression des données du site dans le navigateur).

Avec un compte, voir aussi « Compte Moni (facultatif) → Durées de conservation ».

## Tes droits

L'éditeur ne peut pas lire tes données de budget : sans compte, elles ne quittent pas ton appareil ; avec un compte,
il n'en détient qu'une copie chiffrée qu'il ne peut pas déchiffrer. Tu en gardes la maîtrise complète.

Pour les données de ton compte, les journaux des serveurs et les messages que tu envoies, tu disposes des droits
prévus par le RGPD : accès, rectification, effacement, limitation, opposition (pour les traitements fondés sur
l'intérêt légitime) et portabilité. Tu peux modifier ton adresse e-mail et supprimer ton compte directement dans
l'application ; pour le reste, écris à l'éditeur. Une réponse est apportée dans un délai d'un mois. Pour toute question :
contact@ydeloustal.fr (ton adresse e-mail et ton message servent uniquement à te répondre, puis ne sont pas
conservés au-delà de l'échange). Tu peux aussi adresser une réclamation à la CNIL (www.cnil.fr).

## Enfants

Sans compte, l'application ne collecte aucune donnée, y compris d'enfants. Le compte est réservé aux personnes
de 15 ans et plus.

## Informations financières

Les repères affichés (règle 50/30/20, épargne de précaution, simulateur…) sont des informations générales, jamais un
conseil en investissement. Les intérêts sont des estimations.

## Modifications

Toute évolution qui ajouterait une collecte ou une transmission de données ferait l'objet d'une mise à jour de cette
politique, d'une information dans l'application et des déclarations des stores, **avant** sa mise en service.

---

**Déclarations des stores** — Google Play « Sécurité des données » : aucune donnée collectée, aucune donnée partagée.
App Store « Confidentialité de l'app » : Données non collectées. Ces déclarations valent pour les versions actuelles,
sans compte ; elles seront mises à jour avant l'ouverture du compte (adresse e-mail, identifiants, données chiffrées).
