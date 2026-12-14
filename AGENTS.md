This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `app/` (project root) — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code in `src/` (components, features, services, hooks, theme, types, utils).
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Project constraints

- Offline by default: no network calls at runtime (no fetch, XHR, WebSocket), no remote fonts/images, no analytics, no OTA updates. ESLint and `server/sync-dev/__tests__/boundaries.test.ts` enforce it.
- Single exception: Moni accounts (optional sign-in + end-to-end encrypted sync, Supabase), built only with `EXPO_PUBLIC_MONI_ACCOUNTS=1`, on every platform (web included: its CSP then allows Moni's Supabase project only). The account is optional: signed out, the app works offline as before. All network code lives in `src/services/backend` and is reached only from `src/features/account`. Without the flag, Android builds keep INTERNET blocked. The server never receives budget data in clear. Setup: docs/COMPTES_MISE_EN_PLACE.md.
- All money values are integer cents. Business logic in `src/features/*/domain` is pure (no React, no clock, no storage).
- All persistence goes through the `BudgetRepository` interface in `src/services/storage`.
- `server/sync-core` holds the sync server rules, shared by the local dev server (`server/sync-dev`, Node, loopback, in memory) and the Supabase Edge Function (`supabase/functions/sync`). After editing it, run `node scripts/sync-edge-shared.mjs` (CI checks the copy in `supabase/functions/_shared`). The app never imports `server/`.
- The sync format (format 1) is a draft until its cryptographic review: builds with accounts are for the closed beta, fictitious data only.
