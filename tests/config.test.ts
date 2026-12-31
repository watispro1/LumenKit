import { describe, expect, it } from 'vitest';
import {
  ConfigValidationError,
  MemoryConfigStore,
  createLumen,
  definePlugin,
  resolveConfig,
} from '../src/index.js';
import { createMockClient, createSilentLogger } from '../src/testing.js';

describe('config system', () => {
  const schema = {
    greeting: { type: 'string', default: 'Hello', minLength: 2, maxLength: 20 },
    maxRetries: { type: 'number', default: 3, integer: true, min: 1, max: 10 },
    enabled: { type: 'boolean', default: true },
    mode: { type: 'enum', choices: ['strict', 'relaxed'] as const, default: 'strict' },
    tags: { type: 'array', items: 'string', default: ['core'], maxItems: 3 },
    apiKey: { type: 'string', required: true },
  } as const;

  it('merges defaults with provided values and freezes output', () => {
    const resolved = resolveConfig('demo', schema, { apiKey: 'secret-123' });
    expect(resolved.greeting).toBe('Hello');
    expect(resolved.maxRetries).toBe(3);
    expect(resolved.enabled).toBe(true);
    expect(resolved.mode).toBe('strict');
    expect(resolved.tags).toEqual(['core']);
    expect(resolved.apiKey).toBe('secret-123');
    expect(Object.isFrozen(resolved)).toBe(true);
  });

  it('throws ConfigValidationError on missing required fields, bad types, or unknown keys', () => {
    expect(() => resolveConfig('demo', schema, {})).toThrow(ConfigValidationError);
    expect(() =>
      resolveConfig('demo', schema, { apiKey: 'ok', maxRetries: 2.5 }),
    ).toThrow(/integer/);
    expect(() =>
      resolveConfig('demo', schema, { apiKey: 'ok', mode: 'invalid' }),
    ).toThrow(/one of/);
    expect(() =>
      resolveConfig('demo', schema, { apiKey: 'ok', unknownKey: 123 }),
    ).toThrow(/Unknown configuration field/);
  });

  it('supports per-guild overrides and reset via PluginContext', async () => {
    const client = createMockClient({ ready: true });
    const store = new MemoryConfigStore();
    const lumen = createLumen(client, { configStore: store, logger: createSilentLogger() });

    const plugin = definePlugin({
      name: 'cfg-test',
      config: {
        prefix: { type: 'string', default: '!' },
        limit: { type: 'number', default: 5, min: 1, max: 100 },
      },
    });

    const ctx = await lumen.register(plugin, { config: { prefix: '?' } });
    expect(ctx.config.prefix).toBe('?');

    // Unconfigured guild inherits global config
    const g1Initial = await ctx.getGuildConfig('guild-1');
    expect(g1Initial.prefix).toBe('?');
    expect(g1Initial.limit).toBe(5);

    // Per-guild override merges cleanly
    const g1Updated = await ctx.setGuildConfig('guild-1', { prefix: '$', limit: 25 });
    expect(g1Updated.prefix).toBe('$');
    expect(g1Updated.limit).toBe(25);

    // Other guild remains unaffected
    const g2 = await ctx.getGuildConfig('guild-2');
    expect(g2.prefix).toBe('?');

    // Invalid override rejects
    await expect(ctx.setGuildConfig('guild-1', { limit: 999 })).rejects.toThrow(ConfigValidationError);

    // Reset restores global defaults
    await ctx.resetGuildConfig('guild-1');
    const g1Reset = await ctx.getGuildConfig('guild-1');
    expect(g1Reset.prefix).toBe('?');
    expect(g1Reset.limit).toBe(5);
  });
});
