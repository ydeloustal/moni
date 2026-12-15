# Prototype : passkey avec extension PRF comme « serrure » de la clé de compte `RK`

> **Statut (15/12/2026)** : prototype isolé, **rien n'est branché à l'app ni à la production**. Étape 3 de
> l'architecture de récupération des clés (option A, branche `refonte/cles-compte`, `docs/ARCHITECTURE_CLES_COMPTE.md`).
> Données fictives uniquement. Décision : **en attente des tests sur appareils** (§ 7).

## 1. Ce que le prototype cherche à prouver

Une passkey synchronisée (Gestionnaire de mots de passe Google, trousseau iCloud, gestionnaire tiers) peut-elle
fournir, sur **chaque appareil** de l'utilisateur, le **même secret de 32 octets**, que ni Moni ni Supabase ne
voient, pour sceller `RK` côté serveur et la rouvrir sur un nouvel appareil ?

L'extension WebAuthn PRF (W3C WebAuthn niveau 3, § 10.1.4, Recommandation du 25/08/2026) le permet en théorie :
pour une entrée donnée, l'authentificateur renvoie `HMAC-SHA-256(CredRandom, SHA-256("WebAuthn PRF" ‖ 0x00 ‖
entrée))`, où `CredRandom` est un aléa créé avec la passkey et synchronisé avec elle (extension CTAP2
`hmac-secret`). Le secret ne dépend que de la passkey et de l'entrée.

## 2. Contenu

Tout est neuf, sous `prototypes/passkey-prf/` ; **aucun fichier existant de l'app n'est modifié**, aucune
dépendance n'est ajoutée au `package.json`.

| Fichier                                         | Rôle                                                                                                      |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `src/passkeySeal.ts`                            | Module pur : entrée PRF par compte, HKDF → clé, scellement / ouverture de `RK`                            |
| `src/webauthnJson.ts`                           | Options WebAuthn au format JSON (celui de Credential Manager), lecture des réponses des trois plateformes |
| `src/demo.ts`                                   | Aller-retour commun à la page Web et à l'écran natif (compte fictif, empreintes seulement)                |
| `__tests__/passkeySeal.test.ts`                 | Jest (lancé par `npm run test:ci`)                                                                        |
| `web/index.html`, `web/main.ts`                 | Page autonome : création, PRF, sceller, ouvrir ; CSP sans aucune connexion                                |
| `web/build.mjs`, `web/serve.mjs`, `web/e2e.mjs` | Bundle (esbuild temporaire), serveur local en boucle locale, test automatisé Chrome                       |
| `native/moni-passkey/`                          | Module Expo local : Kotlin (Credential Manager), Swift (AuthenticationServices), plugin de configuration  |
| `native/PrototypePasskeyScreen.tsx`             | Écran de test pour un build jetable                                                                       |
| `well-known/`                                   | Modèles `assetlinks.json`, `apple-app-site-association`, bloc nginx pour l'hôte de test                   |

Le module natif est **hors de `modules/`** exprès : l'autolinking d'Expo ne lie que `modules/` et
`node_modules/`, donc il n'entre dans aucun build tant qu'on ne le copie pas (§ 6).

## 3. Construction cryptographique

Pas de cryptographie maison : primitives @noble et disposition de `recoverySeal.ts` (AES-256-GCM, en-tête en
données associées), HKDF-SHA-256 comme `passwordKeys.ts`.

```text
entrée PRF = "MNSY/1/passkey-prf-input" ‖ 0x00 ‖ version_du_scellé ‖ account_id     (publique, fixe par compte)
secret     = prf.results.first                                                       (32 octets, WebAuthn)
wrapKey    = HKDF-SHA-256(ikm = secret, sel = vide,
                          info = "MNSY/1/passkey-wrap-key" ‖ 0x00 ‖ account_id ‖ credential_id)
scellé     = en-tête ‖ nonce (12) ‖ AES-256-GCM(wrapKey, nonce, aad = en-tête, RK)
en-tête    = préfixe "MNSY" 1 / type 7 / suite 1 ‖ account_id (16) ‖ version (1) ‖ longueur id (2) ‖ credential_id
```

- **Type d'objet 7** (proposition, après `RecoverySeal` = 5 et `RecoveryShare` = 6) : **non enregistré** dans `format.ts`. Taille :
  84 octets d'un scellé par mot de passe + 2 + longueur de l'identifiant de passkey (106 octets pour 20).
- **Entrée fixe et versionnée par compte** : n'importe quel appareil peut demander le secret sans rien lire
  avant ; un autre compte donne un autre secret avec la même passkey ; changer d'entrée = nouvelle version du
  scellé (rotation).
- **Lié à la passkey** : l'identifiant est dans l'en-tête (données associées) et dans `info` ; il sert aussi à
  remplir `allowCredentials`.
- **Vérification de l'utilisateur obligatoire** (`userVerification: 'required'`) : `hmac-secret` garde **deux**
  aléas (`CredRandomWithUV` / `WithoutUV`) ; un secret obtenu sans vérification ne rouvrirait pas le scellé.
- Refus d'un secret de mauvaise taille ou entièrement nul (fournisseur défaillant), erreur unique
  `SyncCryptoError` pour toute autre passkey, autre compte ou bloc modifié.

## 4. Recherche : matrice de support (état au 15/12/2026)

Légende : **C** = confirmé par une source officielle ; **M** = mesuré par des tiers (Corbado, données
communautaires, petits échantillons) ; **?** = incertain, à mesurer sur appareil.

### 4.1 Systèmes et navigateurs

| Cible                                              | Version minimale                                                                       | PRF                                            | Statut                    | Remarques                                                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Spécification                                      | WebAuthn L3, Recommandation 25/08/2026                                                 | `prf`, `eval`, `evalByCredential`              | C                         | Les résultats à la **création** sont facultatifs : prévoir une authentification juste après                   |
| Android, appli native                              | Android 9 (API 28) ; `androidx.credentials` 1.6.0 (stable, 08/04/2026) + Play services | JSON WebAuthn transmis tel quel au fournisseur | C (API) / M (PRF)         | « Support PRF creation for Android versions 13 and below » depuis `credentials` 1.3.0-alpha04                 |
| Android, Chrome / Edge / Samsung Internet          | Chrome Android récent                                                                  | Oui avec le Gestionnaire Google                | M                         | Intention de livraison Chromium 2023 : PRF sur les six plateformes Blink                                      |
| Android, Firefox                                   | 149                                                                                    | Oui                                            | M                         | Bugzilla 1958716 résolu en 149                                                                                |
| iOS / iPadOS, appli native                         | **iOS 18.0**                                                                           | `ASAuthorizationPublicKeyCredentialPRF*`       | C (API)                   | 18.0 à 18.3 : bogues de perte de données en flux inter-appareils (QR), corrigés en 18.4 (M) → **exiger 18.4** |
| iOS, Safari (et Chrome/Firefox iOS, moteur WebKit) | Safari 18                                                                              | Oui avec le trousseau iCloud                   | C (notes Safari 18.0) / M | Flux inter-appareils (QR) signalé sans PRF sur forums Apple jusqu'en 18.4                                     |
| macOS, Safari                                      | 18 (macOS 15)                                                                          | Oui (trousseau iCloud)                         | C / M                     | Clés de sécurité : bogues WebKit ouverts                                                                      |
| macOS, Chrome                                      | 132                                                                                    | Oui (trousseau iCloud)                         | M                         |                                                                                                               |
| macOS, Firefox                                     | 139                                                                                    | Oui                                            | M                         | Bugzilla 1935280                                                                                              |
| Windows 11 (Windows Hello)                         | 24H2/25H2 avec la mise à jour de février 2026 ; Chrome/Edge 147+, Firefox 148+         | Oui                                            | M                         | Avant : pas de PRF avec Windows Hello                                                                         |
| Windows 10                                         | —                                                                                      | Non                                            | M                         |                                                                                                               |
| Linux, Chrome                                      | —                                                                                      | Via clé de sécurité ou téléphone (QR)          | M                         | Le « profil Chrome » comme authentificateur n'a pas PRF                                                       |

### 4.2 Gestionnaires de passkeys

| Fournisseur                            | PRF à la création | PRF à l'authentification    | Statut                                                  |
| -------------------------------------- | ----------------- | --------------------------- | ------------------------------------------------------- |
| Gestionnaire de mots de passe Google   | Oui               | Oui                         | M (91 à 100 %)                                          |
| Trousseau iCloud (Mots de passe Apple) | Oui               | Oui                         | M (100 %)                                               |
| 1Password                              | Oui               | Oui                         | M                                                       |
| Proton Pass, Keeper, Enpass, KeePassDX | Oui               | Oui                         | M                                                       |
| **Samsung Pass**                       | **Non**           | Oui                         | M : la valeur n'arrive qu'à l'authentification suivante |
| **Bitwarden**                          | Partiel           | Partiel                     | M : 0 % sur iOS/Safari, 29 % Android → **non fiable**   |
| Microsoft Password Manager             | Oui               | **Non** (`NotAllowedError`) | M                                                       |
| Dashlane, NordPass                     | Non               | Non                         | M                                                       |

Conclusion de la recherche : **Google et Apple** (les deux cas qui comptent pour Moni) sont annoncés
compatibles des deux côtés ; les gestionnaires tiers sont inégaux. **Rien de cela n'est encore vérifié par nous
sur un appareil.** Les drapeaux de capacité (`getClientCapabilities()['extension:prf']`) sont signalés peu
fiables : seule une cérémonie réelle fait foi.

### 4.3 Ce qu'exige Expo SDK 58

- **Pas de module officiel Expo** pour les passkeys. Bibliothèques existantes (MIT) :
  `react-native-passkeys` 0.4.2 (module Expo, PRF y compris `evalByCredential`, mais dépend de
  `androidx.credentials:1.3.0-alpha01`, une alpha de 2023) et `react-native-passkey` 3.7.1 (module React Native
  classique, PRF depuis 3.3). **Choix du prototype : module Expo local minimal** (≈ 80 lignes Kotlin, ≈ 200
  Swift), pour ne pas mettre une dépendance tierce et une alpha ancienne sur le chemin des clés. À réévaluer :
  `react-native-passkeys` reste une option si le code local devient lourd.
- **Build de développement** obligatoire (pas dans Expo Go), comme `moni-ocr`.
- **Android** : fichier `https://<rpId>/.well-known/assetlinks.json` (relations `handle_all_urls` et
  `get_login_creds`, nom de paquet, empreintes SHA-256 des certificats de signature ; HTTP 200,
  `application/json`, sans redirection) et méta-donnée `asset_statements` dans le manifeste (plugin fourni,
  sortie vérifiée par `expo prebuild`).
- **iOS** : droit `com.apple.developer.associated-domains` = `webcredentials:<rpId>` (`?mode=developer` en
  build de développement) et fichier `https://<rpId>/.well-known/apple-app-site-association`
  (`{"webcredentials":{"apps":["<TEAM_ID>.fr.moni.app"]}}`). `ios.associatedDomains` de la config Expo suffit
  aussi ; le plugin fourni l'ajoute.
- **rpId** : il fixe à jamais à quel site appartiennent les passkeys.
  - Production recommandée : **`moni.ydeloustal.fr`** (le site Web existant ; fichiers servis par le nginx de
    `deploy/`), plutôt que `ydeloustal.fr`, pour que d'autres sites du domaine ne puissent pas utiliser ces
    passkeys.
  - Tests : un hôte séparé **`prf-test.ydeloustal.fr`** (page + deux fichiers, `well-known/nginx-test-host.conf`),
    pour ne rien toucher en production et ne pas laisser de passkeys de test sur le rpId définitif.

## 5. Ce qui a été testé ici, et comment

| Test                                                                                                                            | Moyen                                                                                                                                                  | Résultat                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Formule `hmac-secret` / PRF                                                                                                     | Vecteurs officiels WebAuthn L3 § 16.17.1 (sels et sorties)                                                                                             | ✅ identiques                                                                                                                                                |
| Passkey synchronisée simulée (même `CredRandom` sur 2 appareils)                                                                | Jest                                                                                                                                                   | ✅ scellé sur A, rouvert sur B                                                                                                                               |
| Autre passkey, secret sans vérification, autre compte                                                                           | Jest                                                                                                                                                   | ✅ refusés (`SyncCryptoError`)                                                                                                                               |
| Vecteurs figés (entrée, clé, scellé complet)                                                                                    | Jest                                                                                                                                                   | ✅                                                                                                                                                           |
| Implémentation indépendante                                                                                                     | Web Crypto (HKDF + AES-GCM de Node) rouvre le scellé                                                                                                   | ✅                                                                                                                                                           |
| Altération de chaque octet, tailles, versions, identifiants 0 / 1024 octets, secret nul                                         | Jest                                                                                                                                                   | ✅ refusés                                                                                                                                                   |
| JSON WebAuthn (base64url strict, options, réponses Android / iOS / sans PRF / PRF tardif)                                       | Jest                                                                                                                                                   | ✅                                                                                                                                                           |
| Page Web réelle dans Chrome 159 avec **authentificateur virtuel** (DevTools `WebAuthn.addVirtualAuthenticator`, `hasPrf: true`) | `web/e2e.mjs` (Playwright, Chromium headless)                                                                                                          | ✅ **12/12** (détail ci-dessous)                                                                                                                             |
| Module Kotlin                                                                                                                   | `expo prebuild` + Gradle 9.4.1 `:moni-passkey:compileDebugKotlin` (compileSdk 37, Kotlin 2.2.10, `credentials` 1.6.0) dans une copie jetable du projet | ✅ compile, sans avertissement                                                                                                                               |
| Plugin de configuration                                                                                                         | `expo prebuild` Android + iOS dans la copie jetable                                                                                                    | ✅ méta-donnée, `strings.xml` échappé, droit `webcredentials:`                                                                                               |
| Module Swift                                                                                                                    | — (pas de chaîne Apple sous Linux)                                                                                                                     | ❌ **non compilé** : écrit d'après la documentation Apple et une bibliothèque qui compile (`react-native-passkeys`) ; premier `expo run:ios` à faire sur Mac |
| Appareils réels                                                                                                                 | — (aucun appareil ni émulateur avec compte Google ; quota EAS épuisé jusqu'au 01/01)                                                                   | ⏳ protocole § 6                                                                                                                                             |

Détail du test Web (authentificateur virtuel) :

1. La page voit WebAuthn, un authentificateur de l'appareil et `extension:prf = true`.
2. Création : `prf.enabled = true` **et** un résultat PRF dès la création (comportement CTAP 2.2) → `RK`
   fictive scellée aussitôt.
3. Session 2 (page rechargée, plus rien en mémoire, scellé « rendu par le serveur ») : même secret qu'à la
   création, `RK` rouverte identique. Session 3 : idem.
4. Autre passkey : autre secret, et elle ne rouvre pas le scellé (`SyncCryptoError`).
5. Même passkey, autre compte : autre secret.
6. Authentificateur **sans** PRF : `prf.enabled = false`, aucun secret, ni à la création ni à
   l'authentification → l'app doit passer au repli.
7. Authentificateur **sans** vérification de l'utilisateur : création refusée (`NotAllowedError`).
8. Information : une passkey virtuelle **copiée** dans un autre authentificateur (`WebAuthn.addCredential`)
   ne donne **aucun** secret PRF : le protocole DevTools n'exporte pas `CredRandom`. La synchronisation ne se
   teste donc **que** sur de vrais appareils.

Relancer (outils temporaires, hors `package.json`) :

```bash
npm install --prefix /tmp/prf-tools esbuild playwright-core
PRF_TOOLS=/tmp/prf-tools node prototypes/passkey-prf/web/e2e.mjs        # CHROME=<chemin> si besoin
PRF_TOOLS=/tmp/prf-tools node prototypes/passkey-prf/web/build.mjs && node prototypes/passkey-prf/web/serve.mjs
```

## 6. Protocole de test sur appareils réels

### 6.1 Préparation (une fois)

1. Hôte de test `prf-test.ydeloustal.fr` (DNS + certificat), configuré avec `well-known/nginx-test-host.conf`.
   Y déposer `web/index.html`, le bundle dans `dist/main.js` (`build.mjs`), et les deux fichiers de
   `well-known/` remplis :
   - `assetlinks.json` : `fr.moni.app.dev` + SHA-256 du certificat qui signe le build de test (`keytool -list -v
-keystore …` ; pour un build EAS : `bunx eas-cli credentials`) ;
   - `apple-app-site-association` : `<TEAM_ID>.fr.moni.app.dev`.
   - Vérifier : `curl -sI https://prf-test.ydeloustal.fr/.well-known/assetlinks.json` → `200`,
     `application/json`, pas de redirection ; idem pour le fichier Apple.
2. **Branche jetable** (jamais fusionnée) :
   - `cp -r prototypes/passkey-prf/native/moni-passkey modules/` ;
   - `app/prototype-passkey.tsx` : `export { default } from '../prototypes/passkey-prf/native/PrototypePasskeyScreen';`
   - dans `app.config.ts`, plugins : `['./modules/moni-passkey/app.plugin.js', { domain: 'prf-test.ydeloustal.fr', developerMode: true }]` ;
   - build : `APP_VARIANT=development npx expo run:android` (SDK Android présent sur ce poste) ; iOS :
     `npx expo run:ios --device` sur un Mac, ou `bunx eas-cli build --profile development` après le 01/01.
3. Ouvrir l'écran `moni://prototype-passkey`. Il affiche seulement des **empreintes** (8 premiers octets de
   SHA-256) : le secret PRF et `RK` ne sont jamais montrés.

Pour chaque cas, noter : appareil, version d'OS, version des Play services / du fournisseur, fournisseur
choisi, `prf.enabled`, présence du PRF à la création, empreinte PRF, empreinte `RK`, code d'erreur éventuel.

### 6.2 Cas et résultats attendus

| #   | Cas                                                          | Étapes                                                                                                                                                                      | Attendu                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1  | Android, Gestionnaire Google                                 | « Créer une passkey »                                                                                                                                                       | `prf.enabled=true` ; PRF à la création attendu (sinon « Authentifier et sceller ») ; empreinte `RK` notée                                                                                                                                                                                                                                                                                              |
| A2  | Stabilité                                                    | Fermer l'app, « Authentifier et ouvrir » ×3                                                                                                                                 | Même empreinte PRF à chaque fois ; même empreinte `RK`                                                                                                                                                                                                                                                                                                                                                 |
| A3  | **Même compte Google, 2ᵉ téléphone Android**                 | Copier le scellé (texte) vers le téléphone 2 ; « Authentifier et ouvrir »                                                                                                   | La passkey apparaît (synchronisée) ; **même empreinte PRF et même `RK`**. C'est le test décisif                                                                                                                                                                                                                                                                                                        |
| A4  | Web ↔ appli                                                  | Sur Chrome (ordinateur connecté au même compte Google, ou Chrome Android), ouvrir `https://prf-test.ydeloustal.fr/`, coller le scellé, « Authentifier et sceller / ouvrir » | Même empreinte PRF que dans l'appli (le système applique le même hachage « WebAuthn PRF » que le navigateur)                                                                                                                                                                                                                                                                                           |
| A5  | Samsung Pass                                                 | Choisir Samsung Pass comme fournisseur à la création                                                                                                                        | Attendu : pas de PRF à la création, PRF à l'authentification ; vérifier que « Authentifier et sceller » puis A2 marchent                                                                                                                                                                                                                                                                               |
| A6  | 1Password / Bitwarden                                        | Idem avec chaque gestionnaire                                                                                                                                               | 1Password : comme A1 ; Bitwarden : échec probable (`NO_PRF`) → le repli doit s'afficher, rien ne doit planter                                                                                                                                                                                                                                                                                          |
| A7  | Ancien Android                                               | Android 9 à 13 (Play services)                                                                                                                                              | Comme A1 (support PRF prévu pour ≤ 13 par `credentials`)                                                                                                                                                                                                                                                                                                                                               |
| I1  | iPhone, iOS 18.4+, trousseau iCloud                          | Créer, puis A2                                                                                                                                                              | `prf.enabled=true`, PRF stable                                                                                                                                                                                                                                                                                                                                                                         |
| I2  | **Même identifiant Apple, 2ᵉ appareil** (iPad ou Mac Safari) | Coller le scellé, ouvrir                                                                                                                                                    | Même empreinte PRF et `RK`                                                                                                                                                                                                                                                                                                                                                                             |
| I3  | iOS < 18                                                     | Ouvrir l'écran                                                                                                                                                              | « Module natif : absent ou OS trop ancien », aucun plantage                                                                                                                                                                                                                                                                                                                                            |
| X1  | **Changement d'écosystème Android → iPhone**                 | Scellé créé sur Android (Google) ; sur l'iPhone, « Authentifier et ouvrir »                                                                                                 | Le trousseau iCloud n'a pas la passkey Google. Attendu : soit échec (`E_CANCELLED` / aucun choix), soit passkey utilisée **via le téléphone Android** (QR, hybride) : noter si le PRF revient en hybride (bogues connus sur iOS ≤ 18.3). Dans tous les cas, le parcours final doit être : repli (mot de passe / kit de secours), puis création d'une **nouvelle** passkey iCloud et d'un second scellé |
| X2  | iPhone → Android                                             | Symétrique, avec 1Password comme fournisseur commun puis sans                                                                                                               | Avec 1Password : PRF identique attendu ; sans : comme X1                                                                                                                                                                                                                                                                                                                                               |
| D1  | **Passkey supprimée**                                        | Supprimer la passkey dans le Gestionnaire Google / Réglages › Mots de passe, puis « Authentifier et ouvrir »                                                                | Android `E_NO_CREDENTIAL`, iOS `E_CANCELLED` ; aucune donnée perdue tant qu'une autre serrure existe                                                                                                                                                                                                                                                                                                   |
| D2  | Recréation                                                   | Recréer une passkey (même `user.id`)                                                                                                                                        | Le fournisseur peut **remplacer** l'ancienne : l'ancien scellé devient inutile → toujours resceller juste après la création                                                                                                                                                                                                                                                                            |
| D3  | Verrouillage d'écran retiré                                  | Retirer le code de l'appareil puis réessayer                                                                                                                                | Création / authentification refusées (vérification obligatoire)                                                                                                                                                                                                                                                                                                                                        |
| D4  | Hors ligne                                                   | Mode avion, « Authentifier et ouvrir » avec le scellé déjà collé                                                                                                            | Doit marcher (le PRF est local) ; à noter pour les fournisseurs qui vérifient en ligne                                                                                                                                                                                                                                                                                                                 |

Critères de réussite pour **retenir** l'option : A1, A2, A3, A4, I1, I2 réussis ; D1 à D4 sans perte ni plantage ;
X1 et A6 aboutissent proprement au repli.

## 7. Décision

### Prouvé ici

- La construction (entrée par compte → PRF → HKDF → AES-256-GCM) est correcte, conforme aux vecteurs officiels,
  relue par une implémentation indépendante, et se comporte comme prévu dans un vrai navigateur avec un
  authentificateur PRF : secret stable d'une session à l'autre, identique entre création et authentification,
  différent pour une autre passkey ou un autre compte, absent sans PRF, impossible sans vérification.
- Le pont Android compile avec Expo SDK 58 et `androidx.credentials` 1.6.0 ; le plugin produit la configuration
  attendue.

### Reste à prouver sur appareils

- **La synchronisation du secret** entre deux appareils du même compte Google ou Apple (A3, I2) : impossible à
  simuler ici.
- L'égalité appli ↔ navigateur pour la même passkey (A4).
- Le module Swift : compilation et comportement.
- Le comportement réel de Samsung Pass, Bitwarden, 1Password, et du flux hybride (QR) inter-écosystèmes.

### Risques cryptographiques et de disponibilité

| Risque                                                             | Effet                                                                                                | Parade                                                                                                                                                  |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PRF non disponible (fournisseur, OS ancien, Windows 10, Bitwarden) | Pas de serrure passkey                                                                               | Détecter (`prf.enabled`, résultat absent) et **ne jamais** en faire la seule serrure : mot de passe, kit de secours, Block Store / trousseau (option B) |
| Passkey supprimée ou fournisseur abandonné                         | Serrure perdue                                                                                       | Toujours une autre serrure ; à chaque connexion réussie, vérifier et refaire la serrure passkey                                                         |
| Changement d'écosystème (Android → iPhone)                         | La passkey Google n'est pas sur l'iPhone                                                             | Repli, puis nouvelle passkey et second scellé ; garder **un scellé par passkey** (`credential_id` dans l'en-tête)                                       |
| Recréation de passkey (même `user.id`) remplaçant l'ancienne       | Ancien scellé inutile                                                                                | Resceller immédiatement après toute création ; supprimer les scellés dont la passkey n'existe plus                                                      |
| Secret différent selon la vérification de l'utilisateur            | Échec d'ouverture                                                                                    | `userVerification: 'required'` partout (testé)                                                                                                          |
| Confiance déplacée vers Google / Apple                             | Un attaquant du compte Google **et** d'un facteur de déverrouillage du gestionnaire ouvre la serrure | Risque déjà accepté par l'option A ; à documenter dans `SECURITE.md` lors de l'intégration                                                              |
| Format non relu                                                    | —                                                                                                    | Type 6 non enregistré ; relecture cryptographique indépendante (étape 5) avant toute intégration                                                        |

### Recommandation

**En attente des tests sur appareils** — ni « à retenir » ni « à ne pas retenir » à ce stade.

- Le prototype ne montre **aucun obstacle** côté construction, Web et Android (compilation) ; les sources
  officielles et les mesures publiques sont favorables pour Google et Apple.
- Il faut au minimum A3 (deux Android, même compte Google), I2 (deux appareils Apple) et A4 (appli ↔ Web) réussis
  pour passer à « à retenir », et ce **toujours comme serrure en plus** du mot de passe / kit de secours /
  Block Store, jamais à leur place.
- Si A3 ou I2 échoue, ne pas retenir l'option A et prioriser l'option B (Block Store / trousseau iCloud).
- Prochaine étape concrète : préparer l'hôte `prf-test.ydeloustal.fr` (§ 6.1), puis un build de développement
  Android local (`npx expo run:android`, sans EAS) pour A1 à A7.

## 8. Sources

- W3C, _Web Authentication Level 3_, § 10.1.4 et § 16.17.1 : https://www.w3.org/TR/webauthn-3/
- Android, Credential Manager : https://developer.android.com/identity/passkeys/create-passkeys ,
  https://developer.android.com/identity/credential-manager/prerequisites ,
  notes de version : https://developer.android.com/jetpack/androidx/releases/credentials
- Apple, `ASAuthorizationPublicKeyCredentialPRFAssertionInput` / `…PRFRegistrationInput` (iOS 18.0+) :
  https://developer.apple.com/documentation/authenticationservices/asauthorizationpublickeycredentialprfassertioninput-swift.struct ;
  notes Safari 18.0 (« Added support for the WebAuthn PRF extension ») ; forum Apple 774112 (PRF en flux
  inter-appareils)
- Chromium, _Intent to Ship: WebAuthn PRF extension_ (blink-dev, 2023)
- Mozilla Bugzilla 1935277 (Firefox 135), 1935280 (macOS, 139), 1958716 (Android, 149)
- Corbado, _Passkeys & WebAuthn PRF_ (tableaux mis à jour en 08/2026) : https://www.corbado.com/blog/passkeys-prf-webauthn
- Bibliothèques : `react-native-passkeys` 0.4.2, `react-native-passkey` 3.7.1 (npm)
