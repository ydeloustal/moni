/**
 * Boundaries of the sync prototype (docs/SYNC_PROTOTYPE.md § 2):
 * - the app never imports the development server;
 * - the sync client is not wired into the app before the cryptographic review of format 1.
 * @jest-environment node
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');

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

describe('sync prototype boundaries', () => {
  it('keeps the development server out of the app', () => {
    const offenders = appFiles.filter(file =>
      importsOf(file).some(spec => /(^|\/)server\//.test(spec)),
    );
    expect(offenders.map(f => relative(ROOT, f))).toEqual([]);
  });

  it('does not wire the sync client into the app yet (draft protocol)', () => {
    const outside = appFiles.filter(file => !file.includes(join('src', 'features', 'sync')));
    const offenders = outside.filter(file =>
      importsOf(file).some(spec => spec.includes('features/sync/services')),
    );
    expect(offenders.map(f => relative(ROOT, f))).toEqual([]);
  });

  it('keeps the network out of the app code, the sync client included', () => {
    const offenders = appFiles.filter(file =>
      /\b(fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/.test(readFileSync(file, 'utf8')),
    );
    expect(offenders.map(f => relative(ROOT, f))).toEqual([]);
  });
});
