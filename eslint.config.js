// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const prettierRecommended = require('eslint-plugin-prettier/recommended');

module.exports = defineConfig([
  expoConfig,
  prettierRecommended,
  {
    ignores: [
      'expo-env.d.ts',
      'dist/*',
      'coverage/*',
      '.expo/*',
      'android/*',
      'ios/*',
      'public/sw.js',
      'public/ocr/*',
      // Other checkouts of this repository (parallel work sessions): never linted from here.
      '.claude/**',
      // Deno code (Supabase Edge Functions), checked by Deno; _shared is generated.
      'supabase/functions/*',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    rules: {
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Network access is forbidden: Moni is 100% offline.' },
        { name: 'XMLHttpRequest', message: 'Network access is forbidden: Moni is 100% offline.' },
        { name: 'WebSocket', message: 'Network access is forbidden: Moni is 100% offline.' },
        { name: 'EventSource', message: 'Network access is forbidden: Moni is 100% offline.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'axios', message: 'Network access is forbidden.' },
            { name: 'expo-updates', message: 'OTA updates are disabled.' },
            { name: 'expo-web-browser', message: 'No external browsing from the app.' },
          ],
        },
      ],
    },
  },
  {
    // Local development prototype of the sync server: Node only, never bundled with the app.
    files: ['server/**/*.{ts,mjs}'],
    rules: { 'no-console': 'off' },
  },
  {
    // Development check against the local Supabase stack: Node only, never bundled with the app.
    files: ['server/supabase-e2e/**/*.ts'],
    rules: { 'no-restricted-globals': 'off' },
  },
  {
    // The app's ONLY network door, used by builds with Moni accounts (EXPO_PUBLIC_MONI_ACCOUNTS=1).
    files: ['src/services/backend/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'XMLHttpRequest', message: 'Use fetch, in src/services/backend only.' },
        { name: 'WebSocket', message: 'No realtime connection.' },
        { name: 'EventSource', message: 'No realtime connection.' },
      ],
    },
  },
  {
    // Everywhere else in the app, the network libraries stay out.
    files: ['src/**/*.{ts,tsx}', 'app/**/*.{ts,tsx}'],
    ignores: ['src/services/backend/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'axios', message: 'Network access is forbidden.' },
            { name: 'expo-updates', message: 'OTA updates are disabled.' },
            { name: 'expo-web-browser', message: 'No external browsing from the app.' },
            {
              name: '@supabase/supabase-js',
              message: 'Only src/services/backend talks to Supabase.',
            },
            {
              name: '@react-native-google-signin/google-signin',
              message: 'Only src/services/backend talks to Google.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.{js,mjs}', 'public/**/*.js', '*.config.js'],
    languageOptions: {
      globals: {
        require: 'readonly',
        module: 'writable',
        process: 'readonly',
        __dirname: 'readonly',
        console: 'readonly',
      },
    },
    rules: { 'no-console': 'off' },
  },
]);
