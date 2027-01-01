import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, GatewayIntentBits, PermissionsBitField, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  CachedConfigStore,
  JsonFileConfigStore,
  MemoryConfigStore,
  cooldown,
  createHotReloader,
  createLumen,
  createMemoryCooldownStore,
  deferAndRun,
  definePlugin,
  getLumenManager,
  isLumenError,
  nsfwOnly,
  ownerOnly,
  requireChannel,
  requirePermissions,
  resolveConfig,
  satisfiesSemver,
  type CooldownStore,
} from '../src/index.js';
import {
  createMockAutocompleteInteraction,
  createMockButtonInteraction,
  createMockClient,
  createMockMessage,
  createMockSlashInteraction,
  createSilentLogger,
} from '../src/testing.js';

describe('P0 & P1 audit regression suite', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  async function makeTempDir(prefix = 'lumenkit-audit-'): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it('P0-3: catches throwing guard denial replies and throwing async prefix() without unhandled rejection', async () => {
    const client = createMockClient({ ready: true });
    const errors: string[] = [];
    const lumen = createLumen(client, {
      logger: createSilentLogger(),
      async prefix() {
        throw new Error('db down');
      },
      onGuardDenied() {
        throw new Error('reply failed');
      },
      onError(_err, info) {
        errors.push(`${info.phase}:${info.target ?? ''}`);
      },
    });

    await lumen.register(
      definePlugin({
        name: 'safe',
        commands: [
          {
            kind: 'slash',
            name: 'secret',
            description: 'owner only',
            guards: [ownerOnly()],
            execute() {},
          },
        ],
      }),
    );

    const { interaction } = createMockSlashInteraction('secret', { userId: 'not-owner' });
    await expect(lumen.handleInteraction(interaction)).resolves.toBe(true);

    const { message } = createMockMessage('!ping');
    await expect(lumen.handleMessage(message)).resolves.toBe(false);

    expect(errors).toContain('guard:secret');
    expect(errors).toContain('command:prefix-resolver');
  });

  it('P0-4: dynamic component customIds share one stable cooldown bucket', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    let hits = 0;

    await lumen.register(
      definePlugin({
        name: 'shop',
        components: [
          {
            kind: 'button',
            customId: 'buy',
            guards: [cooldown({ durationMs: 60_000, now: () => 1_000 })],
            execute() {
              hits += 1;
            },
          },
        ],
      }),
    );

    for (let i = 0; i < 5; i++) {
      const { interaction } = createMockButtonInteraction(`buy:${i}`, { userId: 'u-1' });
      await lumen.handleInteraction(interaction);
    }

    expect(hits).toBe(1);
  });

  it('P0-5: 20 concurrent calls against an async atomic CooldownStore allow only 1', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    const backing = createMemoryCooldownStore(() => 1_000);
    const asyncAtomicStore: CooldownStore = {
      async tryAcquire(key, durationMs) {
        const res = backing.tryAcquire(key, durationMs);
        await new Promise((r) => setTimeout(r, 5));
        return res;
      },
    };

    let hits = 0;
    await lumen.register(
      definePlugin({
        name: 'race',
        commands: [
          {
            kind: 'slash',
            name: 'claim',
            description: 'claim',
            guards: [cooldown({ durationMs: 60_000, store: asyncAtomicStore })],
            execute() {
              hits += 1;
            },
          },
        ],
      }),
    );

    await Promise.all(
      Array.from({ length: 20 }, () => {
        const { interaction } = createMockSlashInteraction('claim', { userId: 'u-1' });
        return lumen.handleInteraction(interaction);
      }),
    );

    expect(hits).toBe(1);
  });

  it('P0-6: JsonFileConfigStore deduplicates concurrent first writes and refuses to overwrite wrong-shape JSON', async () => {
    const dir = await makeTempDir();
    const existingFile = join(dir, 'existing.json');
    const seed = new JsonFileConfigStore({ filePath: existingFile });
    await seed.set('p', 'g0', { a: 0 });

    const fresh = new JsonFileConfigStore({ filePath: existingFile });
    await Promise.all([fresh.set('p', 'g1', { a: 1 }), fresh.set('p', 'g2', { a: 2 })]);

    const verify = new JsonFileConfigStore({ filePath: existingFile });
    expect((await verify.getAll('p')).size).toBe(3);

    // Wrong-shape file must NOT be clobbered
    const preciousFile = join(dir, 'precious.json');
    await writeFile(preciousFile, '{"myData":"precious"}', 'utf8');
    const badStore = new JsonFileConfigStore({ filePath: preciousFile });
    await expect(badStore.set('p', 'g1', { a: 1 })).rejects.toSatisfy((e: unknown) =>
      isLumenError(e, 'CONFIG_VALIDATION_FAILED'),
    );
    expect(await readFile(preciousFile, 'utf8')).toBe('{"myData":"precious"}');
  });

  it('P0-7 & P0-8: concurrent setGuildConfig preserves both keys and removed schema fields do not crash getGuildConfig', async () => {
    const dir = await makeTempDir();
    const store = new JsonFileConfigStore({ filePath: join(dir, 'cfg.json') });
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { configStore: store, logger: createSilentLogger() });

    const ctx = await lumen.register(
      definePlugin({
        name: 'prefs',
        config: {
          x: { type: 'number', default: 0 },
          y: { type: 'number', default: 0 },
        },
      }),
    );

    await Promise.all([
      ctx.setGuildConfig('g1', { x: 1 }),
      ctx.setGuildConfig('g1', { y: 2 }),
    ]);

    const merged = await ctx.getGuildConfig('g1');
    expect(merged).toEqual({ x: 1, y: 2 });

    // Simulate plugin upgrade that removed field "y" and tightened "x"
    await store.set('prefs', 'g2', { x: 5, removedField: 'legacy' });
    const afterUpgrade = await ctx.getGuildConfig('g2');
    expect(afterUpgrade).toEqual({ x: 5, y: 0 });
  });

  it('P1-1 & P1-3: autocomplete runs non-deferred guards, returns [] on deny, and never burns cooldowns; failed later guard does not burn cooldown', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { ownerIds: ['owner-1'], logger: createSilentLogger() });
    let execCount = 0;

    await lumen.register(
      definePlugin({
        name: 'guarded',
        commands: [
          {
            kind: 'slash',
            name: 'admin',
            description: 'admin',
            guards: [
              cooldown({ durationMs: 60_000, now: () => 1_000 }),
              ownerOnly(),
              requireChannel('chan-ok'),
            ],
            async autocomplete({ interaction }) {
              await interaction.respond([{ name: 'Secret', value: 'secret' }]);
            },
            execute() {
              execCount += 1;
            },
          },
        ],
      }),
    );

    // Non-owner autocomplete gets []
    const deniedAuto = createMockAutocompleteInteraction('admin', 'q', 's', {
      userId: 'normal',
      channelId: 'chan-ok',
    });
    await lumen.handleInteraction(deniedAuto.interaction);
    expect(deniedAuto.responses[0]).toEqual([]);

    // Owner autocomplete succeeds AND does NOT burn cooldown
    const okAuto = createMockAutocompleteInteraction('admin', 'q', 's', {
      userId: 'owner-1',
      channelId: 'chan-ok',
    });
    await lumen.handleInteraction(okAuto.interaction);
    expect(okAuto.responses[0]).toEqual([{ name: 'Secret', value: 'secret' }]);

    // Owner in WRONG channel fails requireChannel AND does NOT burn cooldown
    const wrongChan = createMockSlashInteraction('admin', {
      userId: 'owner-1',
      channelId: 'chan-bad',
    });
    await lumen.handleInteraction(wrongChan.interaction);
    expect(execCount).toBe(0);

    // Owner in RIGHT channel immediately succeeds!
    const rightChan = createMockSlashInteraction('admin', {
      userId: 'owner-1',
      channelId: 'chan-ok',
    });
    await lumen.handleInteraction(rightChan.interaction);
    expect(execCount).toBe(1);
  });

  it('P1-2: prefix commands use channel.permissionsFor(member) and nsfwOnly checks thread parent', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    let ran = 0;

    await lumen.register(
      definePlugin({
        name: 'perms',
        commands: [
          {
            kind: 'prefix',
            name: 'ban',
            guards: [requirePermissions(PermissionFlagsBits.BanMembers), nsfwOnly()],
            execute() {
              ran += 1;
            },
          },
        ],
      }),
    );

    // Member has guild-wide BanMembers, but channel overwrite denies it
    const { message } = createMockMessage('!ban @user', {
      memberPermissions: [PermissionFlagsBits.BanMembers],
    });
    (message as unknown as { channel: unknown }).channel = {
      nsfw: false,
      parent: { nsfw: true },
      permissionsFor: () => new PermissionsBitField(),
    };
    await lumen.handleMessage(message);
    expect(ran).toBe(0);

    // Channel overwrite allows it + thread parent is NSFW -> succeeds
    (message as unknown as { channel: unknown }).channel = {
      nsfw: false,
      parent: { nsfw: true },
      permissionsFor: () => new PermissionsBitField([PermissionFlagsBits.BanMembers]),
    };
    await lumen.handleMessage(message);
    expect(ran).toBe(1);
  });

  it('P1-4 & P1-5: reload rolls back when v2 onLoad throws and rejects breaking dependent semver', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    const coreV1 = definePlugin({
      name: 'core',
      version: '1.0.0',
      commands: [{ kind: 'slash', name: 'core', description: 'v1', async execute({ interaction }) { await interaction.reply('v1'); } }],
    });
    const addon = definePlugin({
      name: 'addon',
      version: '1.0.0',
      dependencies: { core: '^1.0.0' },
    });

    await lumen.register(coreV1);
    await lumen.register(addon);

    // Reloading core to 9.0.0 violates addon's ^1.0.0 requirement
    await expect(
      lumen.reload('core', definePlugin({ name: 'core', version: '9.0.0' })),
    ).rejects.toSatisfy((e: unknown) => isLumenError(e, 'PLUGIN_DEPENDENCY_VERSION_MISMATCH'));

    // Reloading core to 1.1.0 with throwing onLoad rolls back to v1
    await expect(
      lumen.reload(
        'core',
        definePlugin({
          name: 'core',
          version: '1.1.0',
          onLoad() {
            throw new Error('init fail');
          },
        }),
      ),
    ).rejects.toSatisfy((e: unknown) => isLumenError(e, 'PLUGIN_INITIALIZATION_FAILED'));

    const { interaction, replies } = createMockSlashInteraction('core');
    await lumen.handleInteraction(interaction);
    expect(replies[0]?.payload).toBe('v1');
  });

  it('P1-6: handles prereleases, compound AND/OR ranges, X-ranges, and throws on invalid ranges', () => {
    expect(satisfiesSemver('1.0.0-alpha', '^1.0.0')).toBe(false);
    expect(satisfiesSemver('1.5.0', '>=1.0.0 <2.0.0')).toBe(true);
    expect(satisfiesSemver('2.0.0', '>=1.0.0 <2.0.0')).toBe(false);
    expect(satisfiesSemver('1.5.0', '1.x')).toBe(true);
    expect(satisfiesSemver('1.5.0', '^1.0.0 || ^2.0.0')).toBe(true);
    expect(satisfiesSemver('2.3.0', '^1.0.0 || ^2.0.0')).toBe(true);
    expect(() => satisfiesSemver('1.5.0', 'not-a-range')).toThrow();
  });

  it('P1-7 & P1-8: rejects duplicate component matchers and resets /g regex lastIndex', async () => {
    const schema = { code: { type: 'string', pattern: /ab/g } } as const;
    expect(resolveConfig('p', schema, { code: 'ab' }).code).toBe('ab');
    expect(resolveConfig('p', schema, { code: 'ab' }).code).toBe('ab');
    expect(resolveConfig('p', schema, { code: 'ab' }).code).toBe('ab');

    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    await lumen.register(
      definePlugin({
        name: 'p1',
        components: [{ kind: 'button', customId: 'confirm', execute() {} }],
      }),
    );

    await expect(
      lumen.register(
        definePlugin({
          name: 'p2',
          components: [{ kind: 'button', customId: 'confirm', execute() {} }],
        }),
      ),
    ).rejects.toSatisfy((e: unknown) => isLumenError(e, 'COMPONENT_COLLISION'));
  });

  it('P1-9: CachedConfigStore drops stale in-flight get() fills when set() occurs concurrently', async () => {
    const backing = new MemoryConfigStore();
    await backing.set('p', 'g1', { v: 'old' });

    let releaseSlowGet!: () => void;
    const slowStore = {
      async get(p: string, g: string) {
        const val = backing.get(p, g);
        await new Promise<void>((r) => {
          releaseSlowGet = r;
        });
        return val;
      },
      set: (p: string, g: string, v: Record<string, unknown>) => backing.set(p, g, v),
      delete: (p: string, g: string) => backing.delete(p, g),
    };

    const cached = new CachedConfigStore({ store: slowStore, ttlMs: 60_000 });
    const inflightGet = cached.get('p', 'g1');
    await cached.set('p', 'g1', { v: 'new' });
    releaseSlowGet();
    await inflightGet;

    expect(await cached.get('p', 'g1')).toEqual({ v: 'new' });
  });

  it('P1-10: HotReloader survives repeated atomic rename-style editor saves', async () => {
    const dir = await makeTempDir('lumenkit-atomic-');
    const pluginFile = join(dir, 'mod.mjs');

    const atomicSave = async (version: string) => {
      const tmp = join(dir, `mod.${Date.now()}.${Math.random()}.tmp`);
      await writeFile(
        tmp,
        `export default {
          [Symbol.for('lumenkit.plugin')]: true,
          name: 'atomic',
          version: '${version}',
        };\n`,
        'utf8',
      );
      await rename(tmp, pluginFile);
    };

    await atomicSave('1.0.0');
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    const reloads: string[] = [];

    const reloader = createHotReloader(lumen, {
      debounceMs: 25,
      onReload(name) {
        reloads.push(`${name}@${lumen.inspect()[0]?.version}`);
      },
    });

    try {
      await reloader.watchFile(pluginFile);
      await atomicSave('1.1.0');
      await vi.waitFor(() => expect(reloads).toContain('atomic@1.1.0'), { timeout: 3000 });
      await atomicSave('1.2.0');
      await vi.waitFor(() => expect(reloads).toContain('atomic@1.2.0'), { timeout: 3000 });
    } finally {
      reloader.close();
    }
  });

  it('P1-11, P1-12 & P2: validates slash builder name, re-attaches detached manager, types register(), handles deferAndRun throw, and works with real discord.js Client', async () => {
    expect(() =>
      definePlugin({
        name: 'mismatch',
        commands: [
          {
            kind: 'slash',
            name: 'foo',
            description: 'foo',
            builder: new SlashCommandBuilder().setName('bar').setDescription('bar'),
            execute() {},
          },
        ],
      }),
    ).toThrow(/does not match builder name/);

    // Real discord.js Client smoke test + detach/re-attach
    const realClient = new Client({ intents: [GatewayIntentBits.Guilds] });
    try {
      const m1 = getLumenManager(realClient, { logger: createSilentLogger() });
      const ctx = await m1.register(
        definePlugin({
          name: 'typed-reg',
          config: { limit: { type: 'number', default: 7 } },
        }),
      );
      expectTypeOf(ctx.config.limit).toEqualTypeOf<number>();
      expect(ctx.config.limit).toBe(7);

      await m1.detach();
      expect(m1.isAttached).toBe(false);

      const m2 = getLumenManager(realClient, { logger: createSilentLogger() });
      expect(m2.isAttached).toBe(true);
      await m2.detach();
    } finally {
      await realClient.destroy();
    }

    // deferAndRun sends fallback reply when work() throws
    const { interaction, replies } = createMockSlashInteraction('boom');
    await expect(
      deferAndRun(
        interaction,
        async () => {
          throw new Error('work failed');
        },
        { errorMessage: 'Custom oops' },
      ),
    ).rejects.toThrow('work failed');
    expect(replies.at(-1)).toEqual({ method: 'editReply', payload: 'Custom oops' });
  });
});
