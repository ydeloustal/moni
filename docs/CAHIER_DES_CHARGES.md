# Cahier des charges : Moni (v1.5.0)

> Synthèse rédigée le 04/11/2026, mise à jour le 09/12/2026 pour la version 1.5.0 à partir du code et des documents
> de ce dépôt (`app.config.ts`, `docs/`, `src/`). Les renvois vers des documents absents du dépôt ont été retirés.

---

## 1. Présentation

**Moni** est une application de **gestion de budget personnel** pour le **Web, Android et iOS**, conçue pour protéger la vie privée : toutes les données restent sur l'appareil de l'utilisateur. Il n'y a ni compte, ni serveur de données, ni publicité, ni traceur.

Elle prend la suite d'une **ancienne version PHP** (hors de ce dépôt), utilisée par une seule personne et hébergée sur un VPS. Les calculs de cette version ont été repris en TypeScript et l'interface a été entièrement réécrite.

## 2. Objectifs

| Objectif                          | Ce qu'il implique                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| Savoir où on en est               | Solde réel, reste du mois, montant à dépenser par jour, fin de mois prévue                |
| Anticiper                         | Prévisions sur 12 mois et plan d'épargne qui ne descend jamais sous une marge de sécurité |
| Suivre son épargne                | Livrets français, intérêts estimés selon la règle officielle, objectifs                   |
| Garder la maîtrise de ses données | Fonctionnement local, sauvegarde chiffrée, exports ouverts                                |
| Coûter presque rien               | Pas de serveur applicatif : environ 15 à 200 €/an selon les plateformes                   |

## 3. Périmètre

- **Utilisateurs visés** : particuliers en France (les taux réglementés sont propres à la France), sans connaissance financière particulière.
- **Plateformes** : Web (site statique), Android (cible API 36), iOS. Une seule base de code React Native + Expo SDK 58.
- **Exclu par principe** : connexion aux comptes bancaires (DSP2), conseil sur des produits financiers précis, publicité ciblée, collecte de données.

## 4. Fonctions demandées

### 4.1 Revenus et dépenses

- **Lignes récurrentes** : jour du mois (31 signifie le dernier jour), fréquence mensuelle, tous les 2 mois, trimestrielle, semestrielle ou annuelle, mois de début et de fin.
- Une ligne peut être **« coupée »** : elle reste enregistrée mais n'est plus comptée, pour simuler « et si j'arrêtais ça ? ».
- **Modification à partir d'un mois donné** (par exemple une hausse de loyer) : les mois passés restent exacts.
- **Opérations ponctuelles** datées. Elles sont cochées automatiquement si leur date est déjà passée.
- **Dupliquer**, **annuler** après un ajout, une modification ou une suppression.

### 4.2 Catégories

- Personnalisables : nom, couleur, nature « besoin » ou « envie » (utilisée pour la règle 50/30/20).
- À la suppression d'une catégorie, ses opérations sont réaffectées à une autre.

### 4.3 Abonnements

- Une ligne peut être marquée comme abonnement. Une vue dédiée affiche le coût **lissé par mois** et **par an**.

### 4.4 Solde et mise à jour

- L'utilisateur saisit le solde lu dans l'appli de sa banque, à une date donnée.
- Il coche les opérations « déjà passées ». **Aucune opération n'est comptée deux fois** et un écart éventuel est signalé.
- Ce comportement est vérifié par un test de parité avec la version PHP.

### 4.5 Tableau de bord (accueil)

- Reste du mois, montant à dépenser par jour, fin de mois prévue.
- Prévisions sur 12 mois et **plan d'épargne prudent**, réglé par la marge de sécurité.

### 4.6 Historique et statistiques

- Mois passés et à venir (sur 6 ou 12 mois), moyennes, tendance (dépenses comparées à la moyenne des 3 mois précédents), dépenses par catégorie avec graphiques.

### 4.7 Épargne

- **Livrets réglementés** : Livret A, LDDS, LEP, CEL, PEL (au taux de sa « génération », selon la date d'ouverture). Livret jeune avec contrôle du plancher légal. Livret bancaire ou autre avec un taux saisi par l'utilisateur et un rappel de vérification après 6 mois. Plafonds pris en compte.
- Versements et retraits, **intérêts estimés selon la règle officielle des quinzaines**, y compris quand le taux change en cours d'année.
- **Un taux n'est jamais inventé** : une quinzaine sans taux connu est signalée comme telle.
- **Taux datés et sourcés** (Journal officiel, Service-Public.fr) dans `src/features/savings/data/regulated.json`, avec une alerte si une révision est en retard. Voir [RATES.md](RATES.md).
- **Aucune mise à jour des taux par le réseau** : les taux sont intégrés à l'application et une nouvelle version est publiée à chaque révision.

### 4.8 Objectifs et simulateur

- Objectifs d'épargne : montant visé, progression, délai estimé.
- Simulateur : versement mensuel et durée, au taux du Livret A comparé à un taux choisi par l'utilisateur.

### 4.9 Repères

- Mois dans le rouge, fins de contrat, coût total des abonnements, règle 50/30/20, épargne de précaution.
- Ce sont des informations **générales**, jamais un conseil en investissement.

### 4.10 Sauvegarde, export, import

- **Sauvegarde chiffrée `.moni`** (Argon2id + XChaCha20-Poly1305), avec une phrase de passe d'au moins 10 caractères et un rappel au bout de 30 jours.
- **Exports JSON** (toutes les données) et **CSV** (opérations), avec une protection contre l'injection de formules dans le CSV.
- **Import** : sauvegarde Moni, export JSON, ou **export de l'ancienne version PHP** converti automatiquement (euros convertis en centimes, abonnements, coches conservées).
- **Récupération** : si les données enregistrées sont illisibles, la dernière copie saine est utilisée (trois copies sont conservées). Sinon un écran propose de restaurer une sauvegarde. Rien n'est jamais effacé automatiquement.

### 4.11 Verrouillage

- **Code à 6 chiffres obligatoire**, choisi au premier lancement (suites et chiffres répétés refusés), et **biométrie** (empreinte, visage) si l'appareil le permet.
- Le code n'est jamais stocké : seule une empreinte salée (PBKDF2), dans le Keychain ou le Keystore (dans le stockage du site sur le web).
- Attentes croissantes après 5 échecs (30 s, puis doublées, jusqu'à 15 min). Nouveau verrouillage après le délai choisi (immédiat, 1, 5, 15 min ou 1 h) : 5 min par défaut pour un code créé depuis ce réglage, une minute conservée pour un code plus ancien tant que l'utilisateur n'a rien choisi.
- Code oublié : effacer les données de l'appareil puis restaurer une sauvegarde.

### 4.12 Transfert entre appareils

- Copie de toutes les données vers un autre appareil par une **boucle de QR codes**, sans réseau : données compressées puis chiffrées (Argon2id + XChaCha20-Poly1305) avec un **code à usage unique** de 10 caractères affiché par l'appareil qui envoie.
- L'appareil qui reçoit **remplace** ses données après confirmation.
- Accessible au premier lancement (« J'ai déjà Moni sur un autre appareil ») et depuis la sauvegarde.

### 4.13 Lecture de tickets

- Photo, image ou PDF (3 pages au plus) d'un ticket, d'une facture ou d'un devis, lu **sur l'appareil** : ML Kit intégré sur Android, Apple Vision sur iOS, Tesseract.js servi par le site sur le web.
- Pré-remplissage d'une opération à valider (magasin, montant, date, catégorie, alerte en cas de doublon). L'image n'est pas conservée. Voir [OCR_PLAN.md](OCR_PLAN.md).

### 4.14 Réglages et confidentialité

- Thème clair ou sombre et sept couleurs d'accent, marge de sécurité, code de verrouillage et biométrie, sauvegarde et transfert, page « Confidentialité » (aucun traceur, connexions réseau), mentions légales, **« Effacer toutes mes données »**.

### 4.15 Écrans

- Onglets : **Accueil**, **Opérations**, **Prévisions**, **Épargne**, avec au centre un bouton « Ajouter une opération ». Les réglages s'ouvrent depuis la barre du haut (ou le menu latéral sur grand écran).
- Fenêtres : opération, solde, catégories, catégorie, abonnements, livret, taux, objectif, lecture de ticket, sauvegarde, envoi et réception d'un transfert, code de verrouillage, réglages, confidentialité, mentions légales.

## 5. Exigences non fonctionnelles

| Domaine                   | Exigence                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Confidentialité**       | Aucune collecte et aucun SDK d'analyse, de publicité ou de plantage. Pas de permission `INTERNET` en production ; seules la biométrie (verrouillage) et la caméra (transfert par QR code, photo de tickets) sont autorisées. Les autres permissions sont bloquées. Voir [PRIVACY_POLICY.md](PRIVACY_POLICY.md) et [NETWORK_AUDIT.md](NETWORK_AUDIT.md). |
| **Sécurité**              | Validation stricte de tout ce qui vient de l'extérieur (`sanitizeState`, `parseRatesFile`), imports limités à 20 Mo, CSP stricte sur le web (`connect-src 'none'`).                                                                                                                                                                                     |
| **Fiabilité des calculs** | Montants en **centimes entiers**. Cœur de calcul **pur** (`src/features/*/domain`). Parité avec la version PHP au centime près sur 300 budgets aléatoires.                                                                                                                                                                                              |
| **Intégrité des données** | Écritures transactionnelles (SQLite, IndexedDB) et trois copies saines conservées pour la récupération. Format versionné (`SCHEMA_VERSION`) avec migrations testées. Une version plus ancienne de l'appli refuse d'ouvrir des données plus récentes.                                                                                                    |
| **Performances**          | 300 lignes récurrentes, 18 000 opérations sur 10 ans : environ 76 ms de calcul sous Node (mesure de la première rédaction, non refaite depuis). Seuls les éléments modifiés sont réécrits à chaque enregistrement.                                                                                                                                      |
| **Accessibilité**         | Rôles et libellés pour les lecteurs d'écran, zones tactiles d'au moins 44 px.                                                                                                                                                                                                                                                                           |
| **Qualité**               | `npm run check` lance le typage, ESLint, les tests Jest et le contrôle de fraîcheur des taux ; la CI vérifie aussi le formatage et `expo-doctor`. La CI échoue chaque lundi si les taux sont périmés.                                                                                                                                                   |

## 6. Architecture technique

```
app/ (routes Expo Router) → src/features/*/screens → src/services/store (état, commit) → src/features/*/domain (calculs purs)
                                                     src/services/storage (SQLite / IndexedDB), secure, files, preferences
```

- **Données stockées** : lignes récurrentes, opérations, catégories, livrets, objectifs, coches de statut (opérations comprises dans le solde ou passées depuis), réglages.
- **Persistance** : sur mobile, base SQLite `moni.db` dans l'espace privé de l'appli. Sur le web, IndexedDB. Toujours via l'interface `BudgetRepository`. Enregistrement 300 ms après une modification, et forcé quand l'appli passe en arrière-plan.
- **Modification de l'état** : uniquement par `commit(fn)` avec une fonction pure. C'est ce qui permet l'annulation, les tests et une future synchronisation.
- **Déploiement web** : site statique servi par nginx, un dossier par version et un lien symbolique, ce qui permet de revenir instantanément à la version précédente. Voir [deployment.md](deployment.md).

## 7. Contraintes légales et publication

- À faire valider par un professionnel : mentions légales et conditions d'utilisation ([LEGAL_NOTICE.md](LEGAL_NOTICE.md)), politique de confidentialité ([PRIVACY_POLICY.md](PRIVACY_POLICY.md)), déclarations Google Play « Data safety » et Apple « Data Not Collected ».
- **Licence** : PolyForm Noncommercial 1.0.0, retenue le 06/11/2026 ([LICENSE](../LICENSE)). Le code est « source disponible », pas open source au sens de l'OSI.
- **Identifiant `fr.moni.app` provisoire.** Il ne pourra plus changer après la publication.
- Recherche d'antériorité sur la marque « Moni ».
- Google Play, compte personnel : test fermé avec 12 testeurs pendant 14 jours avant la production.

## 8. Coûts estimés

Environ **15 à 80 €/an** pour le web et Android, environ **110 à 200 €/an** avec iOS. Le vrai coût est la maintenance, estimée à 4 à 8 h par mois (taux deux fois par an, mises à jour d'Expo, dépendances). **Aucun modèle économique n'est retenu** : dons, subventions ou appli payante restent à décider.

## 9. Avancement (au 09/12/2026, version 1.5.0)

| Plateforme   | État                                                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Web          | **Déployée** sur https://moni.ydeloustal.fr à chaque version (voir [deployment.md](deployment.md)).                         |
| Android      | Builds de production (`.aab` et `.apk`) lancés sur EAS à chaque version. La soumission à Google Play n'est pas automatisée. |
| iOS          | **Aucun build automatisé** : la CI ne construit que pour Android.                                                           |
| PHP (legacy) | Hors de ce dépôt.                                                                                                           |

**Restent à faire, par ordre de priorité :**

1. Tests sur de vrais téléphones Android et iOS (stockage, partage de fichiers, durée du chiffrement Argon2id, lecture de tickets, TalkBack et VoiceOver).
2. Vérifier l'export et l'import de fichiers depuis l'interface. La logique est testée, mais pas les boîtes de dialogue.
3. Sélecteur de date natif (pour l'instant, saisie au format JJ/MM/AAAA).
4. Import de relevés bancaires CSV ou OFX, sans connexion à la banque.
5. Rappels par notifications locales (sauvegarde, révision des taux).
6. Plus tard, et seulement si la demande existe : catalogue communautaire des livrets bancaires, synchronisation chiffrée de bout en bout auto-hébergeable, traductions.

## 10. Décisions en attente (porteur de projet)

- Identifiant d'application définitif (`fr.moni.app`).
- Modèle de financement.
- Déploiement des correctifs de la version PHP (hors de ce dépôt).
- Publication sur les stores.
- Relecture juridique (mentions légales, confidentialité, repères, chiffrement, marque).
