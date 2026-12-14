/**
 * Lets Node (>= 23.6, which strips TypeScript types natively) run the repository's TypeScript for the local
 * sync prototype: resolves the "@/" alias to src/ and extensionless relative imports to .ts files.
 * Development only: `node --import ./server/register-ts.mjs server/<file>.ts`.
 */
import { existsSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SRC = new URL('../src/', import.meta.url);
const EXTENSIONS = ['.ts', '.tsx', '/index.ts'];

function withExtension(url) {
  const path = fileURLToPath(url);
  if (existsSync(path) && statSync(path).isFile()) return url;
  for (const extension of EXTENSIONS) {
    if (existsSync(path + extension)) return pathToFileURL(path + extension).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromRepo = context.parentURL && !context.parentURL.includes('/node_modules/');
    let target = null;
    if (specifier.startsWith('@/')) target = new URL(specifier.slice(2), SRC).href;
    else if (fromRepo && (specifier.startsWith('./') || specifier.startsWith('../'))) {
      target = new URL(specifier, context.parentURL).href;
    }
    const resolved = target && withExtension(target);
    if (resolved && /\.tsx?$/.test(resolved)) {
      return { url: resolved, format: 'module-typescript', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
