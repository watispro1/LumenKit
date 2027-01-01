import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CachedConfigStore, JsonFileConfigStore, MemoryConfigStore } from '../src/index.js';

describe('durable & cached config stores', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  async function makeTempFile(name = 'config.json'): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'lumenkit-store-'));
    tempDirs.push(dir);
    return join(dir, name);
  }

  it('persists guild overrides atomically across JsonFileConfigStore instances', async () => {
    const filePath = await makeTempFile();

    const store1 = new JsonFileConfigStore({ filePath });
    expect(await store1.get('mod', 'g1')).toBeUndefined();

    await store1.set('mod', 'g1', { logChannel: '123', maxWarns: 5 });
    await store1.setMany('mod', [
      ['g2', { logChannel: '456', maxWarns: 3 }],
      ['g3', { logChannel: '789', maxWarns: 10 }],
    ]);

    // Fresh instance reads persisted data from disk
    const store2 = new JsonFileConfigStore({ filePath });
    expect(await store2.get('mod', 'g1')).toEqual({ logChannel: '123', maxWarns: 5 });

    const all = await store2.getAll('mod');
    expect(all.size).toBe(3);
    expect(all.get('g2')).toEqual({ logChannel: '456', maxWarns: 3 });

    await store2.delete('mod', 'g2');
    const store3 = new JsonFileConfigStore({ filePath });
    expect(await store3.get('mod', 'g2')).toBeUndefined();
    expect((await store3.getAll('mod')).size).toBe(2);
  });

  it('runs schema version migrations when reading older persisted records', async () => {
    const filePath = await makeTempFile();

    const v1Store = new JsonFileConfigStore({ filePath, schemaVersion: 1 });
    await v1Store.set('mod', 'g1', { channel: 'old-id' });

    const v2Store = new JsonFileConfigStore({
      filePath,
      schemaVersion: 2,
      migrate(_plugin, _guild, values, fromVersion) {
        if (fromVersion === 1) {
          return { logChannelId: values['channel'], upgraded: true };
        }
        return values;
      },
    });

    const migrated = await v2Store.get('mod', 'g1');
    expect(migrated).toEqual({ logChannelId: 'old-id', upgraded: true });

    // Confirm migrated value was persisted back at v2
    const v2Reload = new JsonFileConfigStore({ filePath, schemaVersion: 2 });
    expect(await v2Reload.get('mod', 'g1')).toEqual({ logChannelId: 'old-id', upgraded: true });
  });

  it('caches reads with TTL and invalidates on write/delete in CachedConfigStore', async () => {
    const backing = new MemoryConfigStore();
    const getSpy = vi.spyOn(backing, 'get');
    let now = 1_000;

    const cached = new CachedConfigStore({
      store: backing,
      ttlMs: 5_000,
      maxEntries: 2,
      now: () => now,
    });

    await backing.set('p', 'g1', { enabled: true });

    // First read misses cache
    expect(await cached.get('p', 'g1')).toEqual({ enabled: true });
    expect(getSpy).toHaveBeenCalledTimes(1);

    // Second read within TTL hits cache
    now = 3_000;
    expect(await cached.get('p', 'g1')).toEqual({ enabled: true });
    expect(getSpy).toHaveBeenCalledTimes(1);

    // Write updates cache immediately
    await cached.set('p', 'g1', { enabled: false });
    expect(await cached.get('p', 'g1')).toEqual({ enabled: false });
    expect(getSpy).toHaveBeenCalledTimes(1);

    // After TTL expires, fetches fresh from backing store
    now = 10_000;
    expect(await cached.get('p', 'g1')).toEqual({ enabled: false });
    expect(getSpy).toHaveBeenCalledTimes(2);

    // Delete caches undefined
    await cached.delete('p', 'g1');
    expect(await cached.get('p', 'g1')).toBeUndefined();
    expect(getSpy).toHaveBeenCalledTimes(2);
  });

  it('rejects future schema versions, wraps migration errors, surfaces corrupted JSON, and serializes concurrent writes', async () => {
    const { writeFile } = await import('node:fs/promises');
    const { isLumenError } = await import('../src/index.js');

    // Future schema version rejected without overwriting
    const futureFile = await makeTempFile('future.json');
    const v3Store = new JsonFileConfigStore({ filePath: futureFile, schemaVersion: 3 });
    await v3Store.set('mod', 'g1', { v3Field: true });

    const v1Reader = new JsonFileConfigStore({ filePath: futureFile, schemaVersion: 1 });
    await expect(v1Reader.get('mod', 'g1')).rejects.toSatisfy((err: unknown) =>
      isLumenError(err, 'CONFIG_FUTURE_SCHEMA_VERSION'),
    );

    // Migration failure wrapped in CONFIG_MIGRATION_FAILED
    const migFile = await makeTempFile('mig.json');
    const oldStore = new JsonFileConfigStore({ filePath: migFile, schemaVersion: 1 });
    await oldStore.set('mod', 'g1', { old: 1 });

    const failingMigStore = new JsonFileConfigStore({
      filePath: migFile,
      schemaVersion: 2,
      migrate() {
        throw new Error('boom');
      },
    });
    await expect(failingMigStore.get('mod', 'g1')).rejects.toSatisfy((err: unknown) =>
      isLumenError(err, 'CONFIG_MIGRATION_FAILED'),
    );

    // Corrupted JSON surfaces error
    const corruptFile = await makeTempFile('corrupt.json');
    await writeFile(corruptFile, '{ not valid json', 'utf8');
    const corruptStore = new JsonFileConfigStore({ filePath: corruptFile });
    await expect(corruptStore.get('mod', 'g1')).rejects.toThrow();

    // Concurrent writes serialize cleanly
    const concurrentFile = await makeTempFile('concurrent.json');
    const writer = new JsonFileConfigStore({ filePath: concurrentFile });
    await Promise.all(
      Array.from({ length: 15 }, (_, i) => writer.set('mod', `g${i}`, { index: i })),
    );
    const reader = new JsonFileConfigStore({ filePath: concurrentFile });
    const all = await reader.getAll('mod');
    expect(all.size).toBe(15);
    expect(all.get('g14')).toEqual({ index: 14 });
  });
});
