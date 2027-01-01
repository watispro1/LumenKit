import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dirname, '..');
const workDir = mkdtempSync(join(tmpdir(), 'lumenkit-pack-verify-'));

try {
  // 1. Pack the built package tarball
  const packOut = execFileSync('npm', ['pack', '--pack-destination', workDir], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim();
  const tarballName = packOut.split(/\r?\n/).at(-1)?.trim();
  if (!tarballName) {
    throw new Error('npm pack did not output a tarball filename.');
  }
  const tarballPath = join(workDir, tarballName);

  // 2. Extract tarball into a clean consumer project's node_modules/@watispro1/lumenkit
  const consumerDir = join(workDir, 'consumer');
  const pkgInstallDir = join(consumerDir, 'node_modules', '@watispro1', 'lumenkit');
  execFileSync('mkdir', ['-p', pkgInstallDir]);
  execFileSync('tar', ['-xzf', tarballPath, '-C', pkgInstallDir, '--strip-components=1']);

  // Link discord.js peer dependency from workspace node_modules
  symlinkSync(
    join(repoRoot, 'node_modules', 'discord.js'),
    join(consumerDir, 'node_modules', 'discord.js'),
    'dir',
  );

  // 3. Verify ESM consumer imports across all 4 entrypoints
  writeFileSync(
    join(consumerDir, 'test-esm.mjs'),
    `import * as root from '@watispro1/lumenkit';
import * as adapters from '@watispro1/lumenkit/adapters';
import * as stores from '@watispro1/lumenkit/stores';
import * as testing from '@watispro1/lumenkit/testing';

const checks = [
  typeof root.definePlugin === 'function',
  typeof root.createLumen === 'function',
  typeof root.LumenError === 'function',
  typeof root.createPluginDisposer === 'function',
  typeof root.createServiceToken === 'function',
  typeof root.safeReply === 'function',
  typeof adapters.createSapphirePlugin === 'function',
  typeof stores.JsonFileConfigStore === 'function',
  typeof testing.createMockClient === 'function',
];
if (!checks.every(Boolean)) {
  throw new Error('ESM export verification failed: ' + JSON.stringify(checks));
}
console.log('Packed ESM consumer check: OK');
`,
  );
  execFileSync('node', [join(consumerDir, 'test-esm.mjs')], { cwd: consumerDir, stdio: 'inherit' });

  // 4. Verify CJS consumer requires across all 4 entrypoints
  writeFileSync(
    join(consumerDir, 'test-cjs.cjs'),
    `const root = require('@watispro1/lumenkit');
const adapters = require('@watispro1/lumenkit/adapters');
const stores = require('@watispro1/lumenkit/stores');
const testing = require('@watispro1/lumenkit/testing');

const checks = [
  typeof root.definePlugin === 'function',
  typeof root.createLumen === 'function',
  typeof root.LumenError === 'function',
  typeof root.createPluginDisposer === 'function',
  typeof adapters.createNecordProvider === 'function',
  typeof stores.CachedConfigStore === 'function',
  typeof testing.createMockSlashInteraction === 'function',
];
if (!checks.every(Boolean)) {
  throw new Error('CJS export verification failed: ' + JSON.stringify(checks));
}
console.log('Packed CJS consumer check: OK');
`,
  );
  execFileSync('node', [join(consumerDir, 'test-cjs.cjs')], { cwd: consumerDir, stdio: 'inherit' });

  // 5. Verify CLI executable from the packed tarball
  const cliOut = execFileSync('node', [join(pkgInstallDir, 'dist', 'cli.mjs'), '--help'], {
    cwd: consumerDir,
    encoding: 'utf8',
  });
  if (!cliOut.includes('create-plugin')) {
    throw new Error('Packed CLI help output missing create-plugin');
  }
  console.log('Packed CLI check: OK');
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
