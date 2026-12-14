/**
 * Boundaries of the app's network and sync code (docs/SYNC_PROTOTYPE.md § 2):
 * - the app never imports the server code;
 * - the network (fetch, Supabase, Google) lives in src/services/backend only;
 * - the sync client is reached from the account feature only, itself built only with
 *   EXPO_PUBLIC_MONI_ACCOUNTS=1 (format 1 is a draft: closed beta, fictitious data only).
 * @jest-environment node
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');
const BACKEND = join('src', 'services', 'backend') + sep;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const appFiles = [...sources(join(ROOT, 'app')), ...sources(join(ROOT, 'src'))];
const importsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/from\s+'([^']+)'/g)].map(m => m[1]);
const rel = (files: string[]) => files.map(f => relative(ROOT, f));

describe('app boundaries', () => {
  it('keeps the server code out of the app', () => {
    const offenders = appFiles.filter(file =>
      importsOf(file).some(spec => /(^|\/)server\//.test(spec)),
    );
    expect(rel(offenders)).toEqual([]);
  });

  it('keeps the network in src/services/backend', () => {
    const outside = appFiles.filter(file => !relative(ROOT, file).startsWith(BACKEND));
    const offenders = outside.filter(
      file =>
        /\b(fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/.test(readFileSync(file, 'utf8')) ||
        importsOf(file).some(spec =>
          /^(@supabase\/|@react-native-google-signin\/|axios$)/.test(spec),
        ),
    );
    expect(rel(offenders)).toEqual([]);
  });

  it('reaches the sync client from the account feature only', () => {
    const allowed = [
      join('src', 'features', 'sync') + sep,
      join('src', 'features', 'account') + sep,
      BACKEND,
    ];
    const offenders = appFiles.filter(
      file =>
        !allowed.some(prefix => relative(ROOT, file).startsWith(prefix)) &&
        importsOf(file).some(spec => spec.includes('features/sync/services')),
    );
    expect(rel(offenders)).toEqual([]);
  });

  it('reaches the backend only from the account feature', () => {
    const offenders = appFiles.filter(
      file =>
        !relative(ROOT, file).startsWith(BACKEND) &&
        !relative(ROOT, file).startsWith(join('src', 'features', 'account') + sep) &&
        importsOf(file).some(spec => spec.includes('services/backend')),
    );
    expect(rel(offenders)).toEqual([]);
  });
});
