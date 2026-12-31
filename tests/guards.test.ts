import { PermissionFlagsBits } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
  buildGuardContextFromInteraction,
  composeGuards,
  cooldown,
  createLumen,
  definePlugin,
  guildOnly,
  nsfwOnly,
  ownerOnly,
  rateLimit,
  requireBotPermissions,
  requirePermissions,
  runGuards,
} from '../src/index.js';
import {
  createMockClient,
  createMockSlashInteraction,
  createSilentLogger,
} from '../src/testing.js';

describe('guards & preconditions', () => {
  async function setupPluginContext(ownerIds: string[] = ['owner-1']) {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { ownerIds, logger: createSilentLogger() });
    const plugin = definePlugin({ name: 'guard-test' });
    return lumen.register(plugin);
  }

  it('enforces guildOnly, nsfwOnly, ownerOnly, and permission guards', async () => {
    const pluginCtx = await setupPluginContext(['owner-1']);

    const dm = createMockSlashInteraction('cmd', { guildId: null, userId: 'user-2' });
    const dmGuardCtx = buildGuardContextFromInteraction(dm.interaction, pluginCtx, 'cmd', 'command');

    expect((await guildOnly().check(dmGuardCtx)).ok).toBe(false);
    expect((await nsfwOnly().check(dmGuardCtx)).ok).toBe(false);
    expect((await ownerOnly().check(dmGuardCtx)).ok).toBe(false);

    const allowed = createMockSlashInteraction('cmd', {
      guildId: 'guild-1',
      userId: 'owner-1',
      isNsfw: true,
      memberPermissions: [PermissionFlagsBits.ManageMessages],
      botPermissions: [PermissionFlagsBits.ManageMessages],
    });
    const allowedCtx = buildGuardContextFromInteraction(allowed.interaction, pluginCtx, 'cmd', 'command');

    const chain = composeGuards('full-check', [
      guildOnly(),
      nsfwOnly(),
      ownerOnly(),
      requirePermissions(PermissionFlagsBits.ManageMessages),
      requireBotPermissions(PermissionFlagsBits.ManageMessages),
    ]);

    expect((await runGuards([chain], allowedCtx)).ok).toBe(true);
  });

  it('enforces cooldown with deterministic clock and owner bypass', async () => {
    const pluginCtx = await setupPluginContext(['owner-1']);
    let currentTime = 1_000;
    const guard = cooldown({
      durationMs: 5_000,
      scope: 'user',
      bypassOwners: true,
      now: () => currentTime,
    });

    const userInt = createMockSlashInteraction('ping', { userId: 'user-9' });
    const userCtx = buildGuardContextFromInteraction(userInt.interaction, pluginCtx, 'ping', 'command');

    expect((await guard.check(userCtx)).ok).toBe(true);

    currentTime = 3_000;
    const denied = await guard.check(userCtx);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.code).toBe('COOLDOWN');
      expect(denied.retryAfterMs).toBe(3_000);
    }

    currentTime = 6_000;
    expect((await guard.check(userCtx)).ok).toBe(true);

    // Owner bypasses cooldown
    const ownerInt = createMockSlashInteraction('ping', { userId: 'owner-1' });
    const ownerCtx = buildGuardContextFromInteraction(ownerInt.interaction, pluginCtx, 'ping', 'command');
    expect((await guard.check(ownerCtx)).ok).toBe(true);
    expect((await guard.check(ownerCtx)).ok).toBe(true);
  });

  it('enforces sliding-window rateLimit', async () => {
    const pluginCtx = await setupPluginContext();
    let currentTime = 10_000;
    const guard = rateLimit({
      maxRequests: 2,
      windowMs: 10_000,
      now: () => currentTime,
    });

    const req = createMockSlashInteraction('search', { userId: 'u-1' });
    const ctx = buildGuardContextFromInteraction(req.interaction, pluginCtx, 'search', 'command');

    expect((await guard.check(ctx)).ok).toBe(true);
    currentTime = 12_000;
    expect((await guard.check(ctx)).ok).toBe(true);
    currentTime = 14_000;
    const limited = await guard.check(ctx);
    expect(limited.ok).toBe(false);
    if (!limited.ok) {
      expect(limited.code).toBe('RATE_LIMITED');
      expect(limited.retryAfterMs).toBe(6_000);
    }

    // Oldest request expires at t = 20_000
    currentTime = 20_001;
    expect((await guard.check(ctx)).ok).toBe(true);
  });
});
