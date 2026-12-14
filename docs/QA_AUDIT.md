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
