# Audits QA indépendants de la refonte « simplification »

Auditeur : agent `moni-qa-reviewer` (lecture seule, `.claude/agents/moni-qa-reviewer.md`), indépendant des agents
de développement. Périmètre : `git diff origin/main...HEAD` sur la branche `refonte/simplification`.

## Audit n°1 (15/12/2026) — verdict : NON VALIDÉ

Vérifications : `tsc`, `expo lint`, `sync-edge-shared --check` OK ; `npm run test:ci` 66 suites / 522 tests OK.

### Critique

- **C1 — Repli « mot de passe brut »** (`src/features/account/services/authService.ts` : `signIn`,
  `unlockWithPassword`, `changePassword`, via `passwordIsCorrect`). Si la connexion avec `authSecret` échoue, le
  mot de passe brut est envoyé à Supabase, sans limite. Un serveur hostile répond « identifiants invalides » et
  obtient le mot de passe → `wrapKey` → `RK` → budget : le chiffrement de bout en bout tombe. Correction : supprimer
  le repli (bêta : les anciens comptes passent par « mot de passe oublié »). Tests : aucune valeur autre que
  `Mn1-…` n'est jamais envoyée, même avec un serveur qui refuse.

### Élevé

- **E1 — Budget local d'un autre utilisateur versé dans un compte** (`syncService.ts` : `ensureOwner`,
  `setUpSync`). Après déconnexion de A, la connexion de B crée son compte de synchro avec le budget de A ou le
  fusionne dans le sien, sans question. Fuite et pollution irréversibles. Correction : retenir à qui appartient le
  budget local ; si autre utilisateur ou budget local non vide au premier lien, demander « fusionner / remplacer
  (avec sauvegarde) / annuler ». Tests : aucun `createAccount` ni fusion sans choix.
- **E2 — Actions du compte bloquées derrière le moteur, aucun délai réseau** (`syncTransport.ts`,
  `syncAfterChange`). Une requête qui ne répond jamais bloque le moteur et toutes les actions du compte qui
  l'attendent. Correction : délai maximal (AbortController) dans le transport, ne pas attendre le moteur. Tests :
  moteur bloqué → `revokeDevice` se termine ; délai dépassé → erreur passagère puis nouvel essai.

### Moyen

- **M1** — Code de secours alors qu'une rotation est en attente (dernier appareil déconnecté) : la jonction
  réussit mais le rescellement reçoit 409 et une erreur s'affiche. Ne pas faire échouer une jonction réussie.
- **M2** — Compte Google, dernier appareil : la déconnexion le retire ; sans code de secours, données
  inaccessibles. Avertir explicitement.
- **M3** — Délai de verrouillage des PIN existants passé de 1 à 5 min sans prévenir. Garder 60 s si un PIN
  existe sans réglage.

### Faible

- **F1** — Le `replaceAll` de la synchro relance une synchro inutile (« en attente » ~3 s).
- **F2** — `leave()` en arrière-plan peut réécrire l'état de synchro après `forget()` ; écritures concurrentes de
  `syncClient` (dernier écrit gagne).
- **F3** — Upsert sans condition des demandes d'appareil (réponses simultanées).
- **F4** — Demande approuvée puis expirée : le nouvel appareil oublie ses clés (appareil fantôme) ; annulation
  seulement locale.
- **F5** — Erreur de `refreshSession()` ignorée après récupération/désactivation 2FA.
- **F6** — Suppression du compte sans redemander le mot de passe.
- **F7** — Le service worker interroge le serveur à chaque retour sur l'onglet, même sans compte.
- **F8** — Deux scrypt de 32 Mio en parallèle dans `changePassword` (mémoire sur téléphone modeste).

### Vérifié sans problème

Séparation `authSecret`/`wrapKey`, scellement AES-GCM, engagement/révélation des demandes d'appareil,
révocation + rotation atomiques, règles serveur (aal2 conditionnel, codes 2FA à usage unique, propriétaire seul,
CORS), migration additive, refusion de `syncNow`, PIN existants vérifiables, aucun réseau sans compte, transfert QR
intact, session web de verrouillage limitée à une échéance ≤ 1 h, aucun secret commité.

## Contre-audit n°2 (15/12/2026) — verdict : NON VALIDÉ

Vérifications : `tsc`, `expo lint`, `sync-edge-shared --check` OK ; 68 suites / 556 tests OK.

Corrections de l'audit n°1 : **C1, E2, M1, M2, M3, F1–F8 corrigés** (tests vérifiant réellement la propriété ;
aucun chemin n'envoie autre chose que `Mn1-…` à Supabase, garde dans `passwordIsCorrect`). **E1 partiellement**.

### Nouveaux constats

- **N1 (Élevé, bloquant)** — « Remplacer » : la copie de sécurité est un instantané ordinaire (anneau de 3),
  écrasé en quelques minutes par les instantanés suivants, et aucun écran ne permet de la restaurer, alors que
  l'écran promet une copie. Corriger : copie dédiée hors de l'anneau + « Restaurer » dans Réglages → Mes données ;
  test avec dépôt réel (sans simuler `saveSnapshot`).
- **N2 (Moyen)** — Saisies faites entre « Remplacer » et la première synchro jetées (`adoptRemote`). Fusionner
  avec l'état vide de remplacement comme base.
- **N3 (Moyen)** — Budget au propriétaire inconnu (appareils de bêta) téléversé dans le compte d'un autre
  utilisateur sans question. Demander quand le budget est non vide et le propriétaire inconnu.
- **N4 (Moyen)** — Appels Supabase Auth (`getSession`, rafraîchissement) sans délai : la synchro automatique peut
  rester figée. `fetch` avec délai dans `createClient`.
- **N5 (Faible)** — Course approbation / annulation d'une demande d'appareil → appareil fantôme ; la doc affirme à
  tort une écriture conditionnelle. Réserver la demande avant `appendLog`.
- **N6 (Faible)** — Le test de « Remplacer » simule `saveSnapshot` et ne vérifie pas la restauration.

## Audit final n°3 (15/12/2026) — verdict : VALIDÉ

Vérifications : `tsc`, `npm run lint`, `sync-edge-shared --check` OK ; 71 suites / 563 tests OK.

Corrections du contre-audit n°2 : **N1 à N6 corrigés** (copie dédiée hors de l'anneau, testée avec un dépôt
réel sur SQLite et IndexedDB ; fusion en mode adoption ; question pour propriétaire inconnu ; délai Supabase Auth
avec le vrai client ; réservation `approving` en compare-and-set + migration additive vérifiée).

Aucun constat Critique ni Élevé. Les 18 parcours utilisateurs : aucun cassé.

Constats restants (traités après l'audit, voir le journal de `REFACTOR_PROGRESS.md`) :

- **M-a (Moyen)** — un second « Remplacer » écrase la copie précédente.
- **M-b (Moyen)** — restaurer la copie sur un appareil lié supprime du compte ce qui n'est pas dans la copie.
- **F-a** liste non rechargée au retour sur Réglages ; **F-b** rejet non géré à la suppression ; **F-c** réservation
  `approving` bloquée si la fonction s'arrête ; **F-d** base d'adoption en mémoire seulement ; **F-e** pas de test de
  montée de version v2 → v3 ; **F-f** suivi pas à jour.

## Vérification des corrections finales (15/12/2026) — verdict : VALIDÉ

72 suites / 571 tests, `tsc`, `lint`, `sync-edge-shared --check` OK. M-a, M-b, F-a à F-e corrigés (copies multiples
jamais écrasées, restauration additive sur appareil lié, réservation `approving` limitée à 1 min, base d'adoption
persistée, tests de montée de version v2 → v3 sur SQLite et Dexie). Migration `reserved_at` additive et sûre.

Restent deux points faibles non bloquants : une base locale v3 de développement de l'ancienne définition
(`safety_copy`, jamais publiée) ne se répare pas seule (« Remplacer » y échoue sans rien perdre) ; deux
approbations qui se chevauchent après expiration de la réservation peuvent réafficher une demande déjà aboutie.

## Branche `refonte/cles-compte` (16/12/2026)

- **Audit** : NON VALIDÉ. E1 (retrait d'un appareil volé impossible sans mot de passe), M1 (serrure écrite sans
  condition), M2 (comptes mixtes : session Google exemptée de TOTP recevant la serrure), M3 (rappel du kit pour
  Google), F1–F5. Vérifié sans problème : règle `amr` fermée par défaut, objet type 6, révocation avec rotation de
  `RK`, QR retiré des parcours avec compte, prototype passkey isolé (type 7 non enregistré).
- **Contre-audit** (`2b88fdb`) : **VALIDÉ**. Tous corrigés et testés (624 tests). Reste pour la relecture
  cryptographique : F3 (même clé de données utilisée par AES-GCM, HKDF et l'engagement) ; risque résiduel faible : tout
  perdre avant d'avoir ressaisi le mot de passe après un retrait sans mot de passe → nouveau kit seulement.
