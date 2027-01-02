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

  it('scaffoldApp creates a complete standalone LumenKit bot project without pre-env reads or test files in dist', async () => {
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

      const { readFile } = await import('node:fs/promises');
      const tsconfig = JSON.parse(await readFile(join(res.appDir, 'tsconfig.json'), 'utf8')) as {
        exclude?: string[];
      };
      expect(tsconfig.exclude).toEqual(expect.arrayContaining(['**/*.test.ts', '**/*.spec.ts']));

      const entry = await readFile(join(res.appDir, 'src', 'index.ts'), 'utf8');
      expect(entry).not.toContain('process.env');
      expect(entry).toContain('env: true');
      expect(entry).toContain('deploy: true');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reads DISCORD_BOT_TOKEN, DISCORD_APP_ID, DISCORD_DEV_GUILD_ID, and AUTO_REGISTER_COMMANDS from .env after loadDotEnv()', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lumenkit-bot-dotenv-'));
    const envPath = join(dir, '.env');
    const saved = {
      DISCORD_BOT_TOKEN: process.env['DISCORD_BOT_TOKEN'],
      DISCORD_APP_ID: process.env['DISCORD_APP_ID'],
      DISCORD_DEV_GUILD_ID: process.env['DISCORD_DEV_GUILD_ID'],
      AUTO_REGISTER_COMMANDS: process.env['AUTO_REGISTER_COMMANDS'],
    };

    try {
      delete process.env['DISCORD_BOT_TOKEN'];
      delete process.env['DISCORD_APP_ID'];
      delete process.env['DISCORD_DEV_GUILD_ID'];
      delete process.env['AUTO_REGISTER_COMMANDS'];

      await writeFile(
        envPath,
        [
          'DISCORD_BOT_TOKEN=secret-from-dotenv',
          'DISCORD_APP_ID=app-from-dotenv',
          'DISCORD_DEV_GUILD_ID=guild-from-dotenv',
          'AUTO_REGISTER_COMMANDS=true',
        ].join('\n'),
        'utf8',
      );

      const client = createMockClient({ ready: true });
      const loginSpy = vi.fn(async () => 'secret-from-dotenv');
      (client as unknown as { login: (t: string) => Promise<string> }).login = loginSpy;

      const restPut = vi.fn(async () => []);
      const onDeployed = vi.fn();

      const bot = createBot({
        env: envPath,
        client,
        logger: createSilentLogger(),
        gracefulShutdown: false,
        deploy: { rest: { put: restPut }, onDeployed },
        plugins: [
          definePlugin({
            name: 'env-test',
            commands: [
              {
                kind: 'slash',
                name: 'envtest',
                description: 'Env test',
                async execute({ interaction }) {
                  await interaction.reply('ok');
                },
              },
            ],
          }),
        ],
      });

      await bot.start();
      expect(loginSpy).toHaveBeenCalledWith('secret-from-dotenv');
      expect(restPut).toHaveBeenCalledTimes(1);
      expect(onDeployed).toHaveBeenCalledWith(
        expect.objectContaining({ count: 1, scope: 'guild', guildId: 'guild-from-dotenv' }),
      );
      await bot.stop();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('allows start() to be retried cleanly after a failed login attempt', async () => {
    const client = createMockClient({ ready: false });
    let attempts = 0;
    const loginSpy = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Transient gateway error');
      }
      (client as unknown as { markReady: () => void }).markReady();
      return 'tok';
    });
    (client as unknown as { login: (t: string) => Promise<string> }).login = loginSpy;

    const onReady = vi.fn();
    const bot = createBot({
      token: 'tok',
      client,
      logger: createSilentLogger(),
      gracefulShutdown: false,
      onReady,
      plugins: [
        definePlugin({
          name: 'retry-ping',
          commands: [
            {
              kind: 'slash',
              name: 'rping',
              description: 'Retry ping',
              async execute({ interaction }) {
                await interaction.reply('pong');
              },
            },
          ],
        }),
      ],
    });

    await expect(bot.start()).rejects.toThrow('Transient gateway error');
    // Second call must retry and succeed instead of silently no-oping
    await bot.start();
    expect(loginSpy).toHaveBeenCalledTimes(2);
    expect(onReady).toHaveBeenCalledTimes(1);

    const { interaction, replies } = createMockSlashInteraction('rping');
    expect(await bot.manager.handleInteraction(interaction)).toBe(true);
    expect(replies[0]?.payload).toBe('pong');

    await bot.stop();
  });
});
