import { describe, expect, it } from 'vitest';
import {
  createLumen,
  createServiceToken,
  deferAndRun,
  definePlugin,
  parseSemver,
  safeReply,
  satisfiesSemver,
} from '../src/index.js';
import {
  createMockClient,
  createMockSlashInteraction,
  createSilentLogger,
} from '../src/testing.js';

describe('plugin dependencies, service tokens, safeReply, and introspection', () => {
  it('evaluates semver ranges accurately', () => {
    expect(parseSemver('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: null });
    expect(parseSemver('invalid')).toBeNull();

    expect(satisfiesSemver('1.4.0', '^1.2.0')).toBe(true);
    expect(satisfiesSemver('2.0.0', '^1.2.0')).toBe(false);
    expect(satisfiesSemver('0.2.5', '^0.2.1')).toBe(true);
    expect(satisfiesSemver('0.3.0', '^0.2.1')).toBe(false);
    expect(satisfiesSemver('1.2.9', '~1.2.3')).toBe(true);
    expect(satisfiesSemver('1.3.0', '~1.2.3')).toBe(false);
    expect(satisfiesSemver('2.0.0', '>=1.5.0')).toBe(true);
    expect(satisfiesSemver('1.0.0', '*')).toBe(true);
  });

  it('enforces plugin dependencies on register and protects dependents on unregister', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    const core = definePlugin({ name: 'core', version: '1.2.0' });
    const addon = definePlugin({
      name: 'addon',
      version: '1.0.0',
      dependencies: { core: '^1.0.0' },
    });
    const incompatible = definePlugin({
      name: 'future',
      version: '1.0.0',
      dependencies: { core: '^2.0.0' },
    });

    // Missing dependency fails
    await expect(lumen.register(addon)).rejects.toThrow(/requires dependency "core"/);

    // Satisfied dependency succeeds
    await lumen.register(core);
    await lumen.register(addon);

    // Incompatible version fails
    await expect(lumen.register(incompatible)).rejects.toThrow(/satisfying "\^2\.0\.0"/);

    // Unregistering core while addon depends on it throws
    await expect(lumen.unregister('core')).rejects.toThrow(/required by: addon/);

    // Force unregister or unregistering addon first works
    await lumen.unregister('addon');
    expect(await lumen.unregister('core')).toBe(true);
  });

  it('shares services with full compile-time typing via createServiceToken', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    const CounterToken = createServiceToken<{ increment(): number }>('counter');
    let count = 0;

    const producer = definePlugin({
      name: 'producer',
      onLoad(ctx) {
        ctx.registerService(CounterToken, { increment: () => ++count });
      },
    });

    let observed = 0;
    const consumer = definePlugin({
      name: 'consumer',
      dependencies: { producer: '*' },
      onLoad(ctx) {
        const counter = ctx.getService(CounterToken);
        observed = counter?.increment() ?? -1;
      },
    });

    await lumen.register(producer);
    await lumen.register(consumer);
    expect(observed).toBe(1);
    expect(lumen.getService(CounterToken)?.increment()).toBe(2);
  });

  it('routes safeReply and deferAndRun across fresh, deferred, replied, and expired interactions', async () => {
    // Fresh -> reply, then already replied -> followUp
    const fresh = createMockSlashInteraction('cmd');
    expect(await safeReply(fresh.interaction, 'first')).toBe(true);
    expect(await safeReply(fresh.interaction, 'second')).toBe(true);
    expect(fresh.replies).toEqual([
      { method: 'reply', payload: 'first' },
      { method: 'followUp', payload: 'second' },
    ]);

    // deferAndRun -> deferReply then editReply
    const slow = createMockSlashInteraction('slow');
    expect(
      await deferAndRun(
        slow.interaction,
        async () => 'done!',
        { ephemeral: true },
      ),
    ).toBe(true);
    expect(slow.replies).toEqual([
      { method: 'deferReply', payload: { flags: 64 } },
      { method: 'editReply', payload: 'done!' },
    ]);

    // Expired interaction (Discord error 10062) returns false without throwing
    const expired = createMockSlashInteraction('old');
    (expired.interaction as unknown as { reply: () => Promise<never> }).reply = async () => {
      throw Object.assign(new Error('Unknown interaction'), { code: 10062 });
    };
    expect(await safeReply(expired.interaction, 'too late')).toBe(false);
  });

  it('returns structured plugin metadata from manager.inspect()', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    await lumen.register(
      definePlugin({
        name: 'utility',
        version: '1.3.0',
        description: 'Utility commands',
        commands: [
          { kind: 'slash', name: 'ping', description: 'Ping', execute() {} },
          { kind: 'prefix', name: 'info', execute() {} },
        ],
        components: [
          { kind: 'button', customId: 'util:ok', execute() {} },
        ],
        events: [
          { source: 'custom', event: 'util:tick', execute() {} },
        ],
      }),
    );

    const snapshot = lumen.inspect();
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0]).toEqual({
      name: 'utility',
      version: '1.3.0',
      description: 'Utility commands',
      state: 'ready',
      ready: true,
      dependencies: {},
      commands: {
        slash: ['ping'],
        user: [],
        message: [],
        prefix: ['info'],
      },
      componentCount: 1,
      eventCount: 1,
    });
  });
});
