import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cooldown,
  createHotReloader,
  createLumen,
  createNecordProvider,
  definePlugin,
  deployCommands,
  guildOnly,
  requireChannel,
  requireRole,
  type CooldownStore,
} from '../src/index.js';
import {
  createMockAutocompleteInteraction,
  createMockClient,
  createMockMessage,
  createMockMessageContextInteraction,
  createMockSlashInteraction,
  createSilentLogger,
} from '../src/testing.js';

describe('runtime hardening, deployment, guards, and hot reload', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('deploys global and guild command payloads via deployCommands()', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    await lumen.register(
      definePlugin({
        name: 'deploy-demo',
        commands: [
          { kind: 'slash', name: 'status', description: 'Check status', execute() {} },
        ],
      }),
    );

    const calls: Array<{ route: string; body: unknown }> = [];
    const mockRest = {
      async put(route: `/${string}`, opts: { body: unknown }) {
        calls.push({ route, body: opts.body });
        return opts.body;
      },
    };

    const globalRes = await deployCommands(lumen, {
      applicationId: 'app-123',
      rest: mockRest,
    });
    expect(globalRes.scope).toBe('global');
    expect(globalRes.count).toBe(1);
    expect(calls[0]?.route).toBe('/applications/app-123/commands');

    const guildRes = await deployCommands(lumen, {
      applicationId: 'app-123',
      guildId: 'guild-999',
      rest: mockRest,
    });
    expect(guildRes.scope).toBe('guild');
    expect(calls[1]?.route).toBe('/applications/app-123/guilds/guild-999/commands');

    await expect(deployCommands(lumen, { applicationId: 'app-123' })).rejects.toThrow(/token/);
  });

  it('handles autocomplete, message context menus, and command name collisions', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    await lumen.register(
      definePlugin({
        name: 'alpha',
        commands: [
          {
            kind: 'slash',
            name: 'search',
            description: 'Search items',
            execute() {},
            async autocomplete({ interaction }) {
              const query = interaction.options.getFocused();
              await interaction.respond([{ name: `Match: ${query}`, value: query }]);
            },
          },
          {
            kind: 'message',
            name: 'Bookmark',
            async execute({ interaction }) {
              await interaction.reply(`Saved: ${interaction.targetMessage.content}`);
            },
          },
        ],
      }),
    );

    const auto = createMockAutocompleteInteraction('search', 'query', 'lumen');
    expect(await lumen.handleInteraction(auto.interaction)).toBe(true);
    expect(auto.responses[0]).toEqual([{ name: 'Match: lumen', value: 'lumen' }]);

    const msgCtx = createMockMessageContextInteraction('Bookmark', 'Hello world');
    expect(await lumen.handleInteraction(msgCtx.interaction)).toBe(true);
    expect(msgCtx.replies[0]?.payload).toBe('Saved: Hello world');

    // Duplicate slash command name rolls back cleanly
    await expect(
      lumen.register(
        definePlugin({
          name: 'beta',
          commands: [{ kind: 'slash', name: 'search', description: 'dup', execute() {} }],
        }),
      ),
    ).rejects.toThrow(/already registered/);
    expect(lumen.hasPlugin('beta')).toBe(false);
  });

  it('supports mention-as-prefix, requireRole, requireChannel, silent deny, skipPluginGuards, and injectable CooldownStore', async () => {
    const client = createMockClient({ ready: true, botUserId: '999888777' });
    const lumen = createLumen(client, {
      prefix: '!',
      allowMentionPrefix: true,
      logger: createSilentLogger(),
    });

    const sharedStoreMap = new Map<string, number>();
    const externalStore: CooldownStore = {
      tryAcquire(k, durationMs) {
        const exp = sharedStoreMap.get(k);
        if (exp !== undefined && exp > 1_000) return exp - 1_000;
        sharedStoreMap.set(k, 1_000 + durationMs);
        return 0;
      },
    };

    const plugin = definePlugin({
      name: 'guard-extras',
      guards: [guildOnly()],
      commands: [
        {
          kind: 'prefix',
          name: 'ping',
          skipPluginGuards: true,
          async execute({ message, prefix }) {
            await message.reply(`pong via ${prefix.trim()}`);
          },
        },
        {
          kind: 'slash',
          name: 'vip',
          description: 'VIP only',
          guards: [
            requireRole('role-vip', { silent: true }),
            requireChannel('chan-vip'),
            cooldown({ durationMs: 5_000, store: externalStore, now: () => 1_000 }),
          ],
          async execute({ interaction }) {
            await interaction.reply('vip ok');
          },
        },
      ],
    });

    await lumen.register(plugin);

    // Mention prefix works even in DM because skipPluginGuards is true
    const mentionMsg = createMockMessage('<@999888777> ping', { guildId: null });
    expect(await lumen.handleMessage(mentionMsg.message)).toBe(true);
    expect(mentionMsg.replies[0]).toBe('pong via <@999888777>');

    // Missing role with silent: true produces NO reply
    const noRole = createMockSlashInteraction('vip', { channelId: 'chan-vip', memberRoleIds: [] });
    expect(await lumen.handleInteraction(noRole.interaction)).toBe(true);
    expect(noRole.replies).toHaveLength(0);

    // Has role, wrong channel produces normal ephemeral reply
    const wrongChan = createMockSlashInteraction('vip', {
      channelId: 'chan-other',
      memberRoleIds: ['role-vip'],
    });
    expect(await lumen.handleInteraction(wrongChan.interaction)).toBe(true);
    expect(wrongChan.replies).toHaveLength(1);

    // Has role & right channel succeeds and records into external CooldownStore
    const ok = createMockSlashInteraction('vip', {
      channelId: 'chan-vip',
      memberRoleIds: ['role-vip'],
    });
    expect(await lumen.handleInteraction(ok.interaction)).toBe(true);
    expect(ok.replies[0]?.payload).toBe('vip ok');
    expect(sharedStoreMap.size).toBe(1);
  });

  it('detaches Necord provider cleanly via onModuleDestroy()', async () => {
    const client = createMockClient({ ready: true });
    const unloaded = vi.fn();
    const plugin = definePlugin({ name: 'necord-test', onUnload: unloaded });

    const provider = createNecordProvider('CLIENT', [plugin], { logger: createSilentLogger() });
    const manager = (await provider.useFactory(client)) as Awaited<ReturnType<typeof provider.useFactory>> & {
      onModuleDestroy(): Promise<void>;
    };

    expect(manager.hasPlugin('necord-test')).toBe(true);
    await manager.onModuleDestroy();
    expect(unloaded).toHaveBeenCalledTimes(1);
    expect(manager.hasPlugin('necord-test')).toBe(false);
  });

  it('watches and hot-reloads a plugin file from disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lumenkit-hot-'));
    tempDirs.push(dir);
    const pluginFile = join(dir, 'live-plugin.mjs');

    const writeVersion = (version: string) =>
      writeFile(
        pluginFile,
        `export default {
          [Symbol.for('lumenkit.plugin')]: true,
          name: 'live',
          version: '${version}',
          commands: [{
            kind: 'slash',
            name: 'live',
            description: 'live',
            async execute({ interaction }) { await interaction.reply('${version}'); }
          }]
        };\n`,
        'utf8',
      );

    await writeVersion('1.0.0');

    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    const reloaded = vi.fn();

    const reloader = createHotReloader(lumen, {
      debounceMs: 30,
      onReload: reloaded,
    });

    try {
      const name = await reloader.watchFile(pluginFile);
      expect(name).toBe('live');

      const r1 = createMockSlashInteraction('live');
      await lumen.handleInteraction(r1.interaction);
      expect(r1.replies[0]?.payload).toBe('1.0.0');

      await writeVersion('2.0.0');
      await vi.waitFor(() => expect(reloaded).toHaveBeenCalledWith('live', pluginFile), {
        timeout: 3000,
      });

      const r2 = createMockSlashInteraction('live');
      await lumen.handleInteraction(r2.interaction);
      expect(r2.replies[0]?.payload).toBe('2.0.0');
    } finally {
      reloader.close();
    }
  });
});
