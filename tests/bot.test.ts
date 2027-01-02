import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { scaffoldApp } from '../src/cli.js';
import { createBot, definePlugin, loadDotEnv, loadPluginsFromDirectory } from '../src/index.js';
import {
  createMockClient,
  createMockSlashInteraction,
  createSilentLogger,
} from '../src/testing.js';

describe('LumenBot framework runtime (createBot)', () => {
  it('registers plugins, auto-deploys commands on ready, runs onReady & onShutdown, and shuts down cleanly', async () => {
    const client = createMockClient({ ready: true });
    const destroySpy = vi.fn(async () => {});
    (client as unknown as { destroy: () => Promise<void> }).destroy = destroySpy;

    const restPut = vi.fn(async () => []);
    const onDeployed = vi.fn();
    const onReady = vi.fn();
    const onShutdown = vi.fn();
    const unloaded = vi.fn();

    const pingPlugin = definePlugin({
      name: 'ping',
      commands: [
        {
          kind: 'slash',
          name: 'ping',
          description: 'Ping command',
          async execute({ interaction }) {
            await interaction.reply('pong!');
          },
        },
      ],
      onUnload() {
        unloaded();
      },
    });

    const bot = createBot({
      client,
      logger: createSilentLogger(),
      gracefulShutdown: false,
      plugins: [pingPlugin],
      deploy: {
        enabled: true,
        applicationId: 'app-123',
        guildId: 'guild-1',
        rest: { put: restPut },
        onDeployed,
      },
      onReady,
      onShutdown,
    });

    await bot.start({ skipLogin: true });

    expect(restPut).toHaveBeenCalledTimes(1);
    expect(onDeployed).toHaveBeenCalledWith(
      expect.objectContaining({ count: 1, scope: 'guild', guildId: 'guild-1' }),
    );
    expect(onReady).toHaveBeenCalledTimes(1);

    const { interaction, replies } = createMockSlashInteraction('ping');
    expect(await bot.manager.handleInteraction(interaction)).toBe(true);
    expect(replies[0]?.payload).toBe('pong!');

    await bot.stop();
    expect(unloaded).toHaveBeenCalledTimes(1);
    expect(destroySpy).toHaveBeenCalledTimes(1);
    expect(onShutdown).toHaveBeenCalledTimes(1);
  });

  it('auto-discovers plugins from a directory via loadPluginsFromDirectory and pluginsDir', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lumenkit-plugins-'));
    try {
      const pluginModule = `export default {
  [Symbol.for('lumenkit.plugin')]: true,
  name: 'auto-hello',
  version: '1.0.0',
  commands: [
    {
      kind: 'slash',
      name: 'auto',
      description: 'Auto loaded command',
      async execute({ interaction }) {
        await interaction.reply('auto-ok');
      },
    },
  ],
};
`;
      await writeFile(join(dir, 'hello.plugin.mjs'), pluginModule, 'utf8');
      await writeFile(join(dir, 'ignore.test.mjs'), 'export const notAPlugin = 1;', 'utf8');

      const discovered = await loadPluginsFromDirectory(dir);
      expect(discovered.map((p) => p.name)).toEqual(['auto-hello']);

      const client = createMockClient({ ready: true });
      const bot = createBot({
        client,
        logger: createSilentLogger(),
        gracefulShutdown: false,
        pluginsDir: dir,
      });
      await bot.start({ skipLogin: true });

      const { interaction, replies } = createMockSlashInteraction('auto');
      expect(await bot.manager.handleInteraction(interaction)).toBe(true);
      expect(replies[0]?.payload).toBe('auto-ok');

      await bot.stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('loadDotEnv loads unset variables without overwriting existing process.env values', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lumenkit-env-'));
    const envPath = join(dir, '.env');
    const prevA = process.env['LK_TEST_A'];
    const prevB = process.env['LK_TEST_B'];
    try {
      process.env['LK_TEST_A'] = 'existing';
      delete process.env['LK_TEST_B'];
      await writeFile(envPath, '# comment\nLK_TEST_A=overwritten\nLK_TEST_B="fresh-val"\n', 'utf8');

      const count = loadDotEnv(envPath);
      expect(count).toBe(1);
      expect(process.env['LK_TEST_A']).toBe('existing');
      expect(process.env['LK_TEST_B']).toBe('fresh-val');
    } finally {
      if (prevA === undefined) delete process.env['LK_TEST_A'];
      else process.env['LK_TEST_A'] = prevA;
      if (prevB === undefined) delete process.env['LK_TEST_B'];
      else process.env['LK_TEST_B'] = prevB;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('scaffoldApp creates a complete standalone LumenKit bot project', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lumenkit-app-'));
    try {
      const res = await scaffoldApp({ name: 'demo-bot', targetDir: dir });
      expect(res.files).toHaveLength(6);
      expect(existsSync(join(res.appDir, 'package.json'))).toBe(true);
      expect(existsSync(join(res.appDir, 'tsconfig.json'))).toBe(true);
      expect(existsSync(join(res.appDir, '.env.example'))).toBe(true);
      expect(existsSync(join(res.appDir, 'src', 'index.ts'))).toBe(true);
      expect(existsSync(join(res.appDir, 'src', 'plugins', 'hello.plugin.ts'))).toBe(true);
      expect(existsSync(join(res.appDir, 'src', 'plugins', 'hello.plugin.test.ts'))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
