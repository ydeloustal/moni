/* eslint-disable no-console */
/**
 * Bundles web/main.ts into <tmp>/moni-passkey-prf/main.js with esbuild, a TEMPORARY tool kept outside the project's
 * package.json: `npm install --prefix <dir> esbuild` then `PRF_TOOLS=<dir> node prototypes/passkey-prf/web/build.mjs`.
 */
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Outside the repository: the bundle is never committed nor linted. */
export const BUNDLE = path.join(os.tmpdir(), 'moni-passkey-prf', 'main.js');
const tools = process.env.PRF_TOOLS;
if (!tools) {
  console.error(
    'PRF_TOOLS must point to a folder where esbuild is installed (npm install --prefix <dir> esbuild).',
  );
  process.exit(1);
}
const esbuild = createRequire(path.join(tools, 'package.json'))('esbuild');

await esbuild.build({
  entryPoints: [path.join(here, 'main.ts')],
  outfile: BUNDLE,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  // Resolves the @/ alias of the app (src/features/sync/domain/crypto) and @noble/*.
  tsconfig: path.join(here, '..', '..', '..', 'tsconfig.json'),
  logLevel: 'warning',
});
console.log(`${BUNDLE} built`);
