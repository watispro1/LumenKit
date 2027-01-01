import { describe, expect, it, vi } from 'vitest';
import {
  LumenManager,
  createLumen,
  createServiceToken,
  definePlugin,
  isLumenError,
} from '../src/index.js';
import {
  createMockClient,
  createMockSlashInteraction,
  createSilentLogger,
} from '../src/testing.js';

describe('lifecycle stress, concurrency, disposal, and staged reload', () => {
  it('serializes concurrent duplicate register() calls so only one succeeds', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    let loadCount = 0;
    const slowPlugin = definePlugin({
      name: 'slow',
      async onLoad() {
        loadCount += 1;
        await new Promise((r) => setTimeout(r, 25));
      },
    });

    const [first, second] = await Promise.allSettled([
      lumen.register(slowPlugin),
      lumen.register(slowPlugin),
    ]);

    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    if (second.status === 'rejected') {
      expect(isLumenError(second.reason, 'PLUGIN_ALREADY_REGISTERED')).toBe(true);
    }
    expect(loadCount).toBe(1);
    expect(lumen.getPluginState('slow')).toBe('ready');
  });

  it('rejects register(), unregisters plugin, and marks state "failed" when onLoad throws', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    const readySpy = vi.fn();

    const broken = definePlugin({
      name: 'broken-init',
      commands: [{ kind: 'slash', name: 'ghost', description: 'should not stay', execute() {} }],
      onLoad() {
        throw new Error('db unreachable');
      },
      onReady: readySpy,
    });

    await expect(lumen.register(broken)).rejects.toSatisfy((err: unknown) =>
      isLumenError(err, 'PLUGIN_INITIALIZATION_FAILED'),
    );

    expect(lumen.hasPlugin('broken-init')).toBe(false);
    expect(lumen.getPluginState('broken-init')).toBe('failed');
    expect(readySpy).not.toHaveBeenCalled();

    // Command was cleaned up and does not dispatch
    const { interaction } = createMockSlashInteraction('ghost');
    expect(await lumen.handleInteraction(interaction)).toBe(false);
  });

  it('runs all ctx.disposer callbacks in LIFO order even when one throws, and cleans up plugin-owned services', async () => {
    const client = createMockClient({ ready: true });
    const managerErrors: string[] = [];
    const lumen = createLumen(client, {
      logger: createSilentLogger(),
      onError(_err, info) {
        managerErrors.push(`${info.pluginName}:${info.phase}`);
      },
    });

    const HostToken = createServiceToken<string>('host-svc');
    const PluginToken = createServiceToken<string>('plugin-svc');
    lumen.registerService(HostToken, 'stays-alive');

    const cleanupOrder: string[] = [];
    const plugin = definePlugin({
      name: 'disposable',
      onLoad(ctx) {
        ctx.registerService(PluginToken, 'owned-by-plugin');
        ctx.disposer.add(() => {
          cleanupOrder.push('first-registered');
        });
        ctx.disposer.add(() => {
          cleanupOrder.push('throws-in-middle');
          throw new Error('cleanup failure');
        });
        ctx.disposer.add(() => {
          cleanupOrder.push('last-registered');
        });
      },
    });

    await lumen.register(plugin);
    expect(lumen.getService(PluginToken)).toBe('owned-by-plugin');

    await lumen.unregister('disposable');

    // LIFO order and all callbacks attempted despite middle error
    expect(cleanupOrder).toEqual(['last-registered', 'throws-in-middle', 'first-registered']);
    expect(managerErrors).toContain('disposable:disposal');

    // Plugin-owned service removed, manager-scoped service preserved
    expect(lumen.getService(PluginToken)).toBeUndefined();
    expect(lumen.getService(HostToken)).toBe('stays-alive');
    expect(lumen.getPluginState('disposable')).toBe('unloaded');
  });

  it('pre-validates replacement in staged reload() without calling onUnload on the healthy plugin', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    const unloadSpy = vi.fn();

    const healthy = definePlugin({
      name: 'staged',
      version: '1.0.0',
      commands: [
        {
          kind: 'slash',
          name: 'ok',
          description: 'works',
          async execute({ interaction }) {
            await interaction.reply('still-v1');
          },
        },
      ],
      onUnload: unloadSpy,
    });

    const invalidReplacement = definePlugin({
      name: 'staged',
      version: '2.0.0',
      config: {
        apiKey: { type: 'string', required: true },
      },
    });

    await lumen.register(healthy);

    await expect(lumen.reload('staged', invalidReplacement)).rejects.toThrow(/apiKey/);

    // Healthy v1 was NEVER unloaded because stage-1 validation rejected invalidReplacement first
    expect(unloadSpy).not.toHaveBeenCalled();
    expect(lumen.getPluginState('staged')).toBe('ready');

    const { interaction, replies } = createMockSlashInteraction('ok');
    await lumen.handleInteraction(interaction);
    expect(replies[0]?.payload).toBe('still-v1');
  });

  it('prevents duplicate listeners across repeated attach/detach cycles and fires onReady once', async () => {
    const client = createMockClient({ ready: false });
    const manager = new LumenManager(client, { logger: createSilentLogger() });
    const readySpy = vi.fn();

    manager.attach();
    manager.attach(); // idempotent

    await manager.register(
      definePlugin({
        name: 'once-ready',
        onReady: readySpy,
      }),
    );

    client.emit('ready', client);
    client.emit('ready', client);
    await vi.waitFor(() => expect(readySpy).toHaveBeenCalledTimes(1));

    await manager.detach();
    expect(manager.isAttached).toBe(false);
    expect(manager.listPlugins()).toEqual([]);

    // Re-attaching works cleanly
    manager.attach();
    expect(manager.isAttached).toBe(true);
    await manager.detach();
  });

  it('supports duplicate service registration policy on manager.registerService', () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    const token = createServiceToken<number>('port');

    lumen.registerService(token, 3000);
    expect(() => lumen.registerService(token, 4000, { onDuplicate: 'throw' })).toThrow();
    expect(lumen.getService(token)).toBe(3000);
  });
});
