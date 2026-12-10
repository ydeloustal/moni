# Politique de confidentialité de Moni

_Dernière mise à jour : 10 décembre 2026_

## En bref

**Moni ne collecte, ne reçoit et ne transmet aucune donnée.** Tes informations restent sur ton appareil (téléphone,
tablette ou navigateur). Il n'y a ni compte, ni serveur de données, ni publicité, ni traceur, ni mesure d'audience,
ni rapport de plantage automatique. Seul le serveur qui distribue la version web enregistre, comme tout site, des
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

L'éditeur n'a accès à **aucune** de ces données : elles ne lui sont jamais envoyées.

## Aucune connexion réseau

L'application ne contacte aucun serveur : pas de compte, pas de synchronisation, pas de mise à jour à distance, pas
de téléchargement de taux, pas de polices ni d'images externes. Sur Android, l'application ne demande même pas la
permission d'accès à Internet (sa seule permission sensible est la caméra, pour le transfert par QR code et la photo d'un ticket). Dans un navigateur, une politique de sécurité du contenu interdit à la page toute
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

## Tes droits

L'éditeur ne détient aucune de tes données de budget : il ne peut ni y accéder, ni les rectifier, ni les effacer ; tu
en gardes la maîtrise complète sur ton appareil. Pour les journaux du serveur web et les messages que tu lui envoies,
tu peux exercer tes droits (accès, effacement, opposition) auprès de l'éditeur. Pour toute question :
contact@ydeloustal.fr (ton adresse e-mail et ton message servent uniquement à te répondre, puis ne sont pas
conservés au-delà de l'échange). Tu peux aussi adresser une réclamation à la CNIL (www.cnil.fr).

## Enfants

L'application ne collecte aucune donnée, y compris d'enfants.

## Informations financières

Les repères affichés (règle 50/30/20, épargne de précaution, simulateur…) sont des informations générales, jamais un
conseil en investissement. Les intérêts sont des estimations.

## Modifications

Toute évolution qui ajouterait une collecte ou une transmission de données ferait l'objet d'une mise à jour de cette
politique, d'une information dans l'application et des déclarations des stores, **avant** sa mise en service.

---

**Déclarations des stores** — Google Play « Sécurité des données » : aucune donnée collectée, aucune donnée partagée.
App Store « Confidentialité de l'app » : Données non collectées.
