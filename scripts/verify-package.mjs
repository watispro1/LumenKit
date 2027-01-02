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
  typeof root.createBot === 'function',
  typeof root.definePanel === 'function',
  typeof root.definePlugin === 'function',
  typeof root.createLumen === 'function',
  typeof root.LumenError === 'function',
  typeof root.createPluginDisposer === 'function',
  typeof root.createServiceToken === 'function',
  typeof root.safeReply === 'function',
  typeof root.safeUpdate === 'function',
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
  typeof root.createBot === 'function',
  typeof root.definePanel === 'function',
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

  // 5. Verify symlinked CLI bin (mirrors npm's node_modules/.bin/lumenkit symlink)
  const binDir = join(consumerDir, 'node_modules', '.bin');
  const binLink = join(binDir, 'lumenkit');
  execFileSync('mkdir', ['-p', binDir]);
  symlinkSync(join(pkgInstallDir, 'dist', 'bin.mjs'), binLink);

  const cliHelp = execFileSync('node', [binLink, '--help'], {
    cwd: consumerDir,
    encoding: 'utf8',
  });
  if (!cliHelp.includes('create-plugin') || !cliHelp.includes('create-app')) {
    throw new Error('Packed symlinked CLI help output missing create-app or create-plugin');
  }

  const scaffoldDir = join(consumerDir, 'scaffolded');
  execFileSync('node', [binLink, 'create-plugin', 'welcome', '--dir', scaffoldDir], {
    cwd: consumerDir,
    stdio: 'inherit',
  });
  execFileSync('node', [binLink, 'create-app', 'demo-bot', '--dir', scaffoldDir], {
    cwd: consumerDir,
    stdio: 'inherit',
  });

  const { existsSync, readFileSync } = await import('node:fs');
  if (
    !existsSync(join(scaffoldDir, 'welcome.plugin.ts')) ||
    !existsSync(join(scaffoldDir, 'welcome.plugin.test.ts')) ||
    !existsSync(join(scaffoldDir, 'demo-bot', 'src', 'index.ts'))
  ) {
    throw new Error('Packed symlinked CLI failed to create scaffolded files.');
  }

  // Verify generated app's tsconfig excludes test files and boots using ONLY .env
  const appDir = join(scaffoldDir, 'demo-bot');
  const appTsconfig = JSON.parse(readFileSync(join(appDir, 'tsconfig.json'), 'utf8'));
  if (!Array.isArray(appTsconfig.exclude) || !appTsconfig.exclude.includes('**/*.test.ts')) {
    throw new Error('Generated demo-bot tsconfig.json must exclude test files from dist.');
  }
  const appEntry = readFileSync(join(appDir, 'src', 'index.ts'), 'utf8');
  if (appEntry.includes('process.env')) {
    throw new Error('Generated demo-bot src/index.ts must not read process.env before createBot({ env: true }).');
  }

  writeFileSync(
    join(appDir, '.env'),
    'DISCORD_BOT_TOKEN=packed-dotenv-token\nDISCORD_DEV_GUILD_ID=packed-guild-1\n',
  );
  writeFileSync(
    join(appDir, 'verify-dotenv-boot.mjs'),
    `import { createBot } from '@watispro1/lumenkit';
import { createMockClient, createSilentLogger } from '@watispro1/lumenkit/testing';

const client = createMockClient({ ready: true });
let seenToken = null;
client.login = async (t) => { seenToken = t; return t; };

const bot = createBot({
  env: true,
  client,
  logger: createSilentLogger(),
  gracefulShutdown: false,
});
await bot.start();
if (seenToken !== 'packed-dotenv-token') {
  throw new Error('Expected token from .env, got: ' + String(seenToken));
}
await bot.stop();
console.log('Packed create-app .env boot check: OK');
`,
  );
  const cleanEnv = { ...process.env };
  delete cleanEnv.DISCORD_BOT_TOKEN;
  delete cleanEnv.DISCORD_DEV_GUILD_ID;
  execFileSync('node', [join(appDir, 'verify-dotenv-boot.mjs')], {
    cwd: appDir,
    env: cleanEnv,
    stdio: 'inherit',
  });
  console.log('Packed symlinked CLI check: OK');
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
