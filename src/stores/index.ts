import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { LumenError } from '../errors.js';
import type { ConfigStore } from '../types.js';

/**
 * Persisted envelope format for a single plugin+guild config entry.
 */
interface StoredGuildEnvelope {
  readonly version: number;
  readonly values: Record<string, unknown>;
}

/**
 * Disk format for {@link JsonFileConfigStore}.
 */
interface JsonStoreFile {
  readonly formatVersion: 1;
  readonly plugins: Record<string, Record<string, StoredGuildEnvelope>>;
}

/**
 * Migration callback invoked when a stored guild config has an older `version`
 * than the store's configured `schemaVersion`.
 */
export type ConfigMigrationFn = (
  pluginName: string,
  guildId: string,
  values: Record<string, unknown>,
  fromVersion: number,
) => Promise<Record<string, unknown>> | Record<string, unknown>;

/**
 * Options for {@link JsonFileConfigStore}.
 */
export interface JsonFileConfigStoreOptions {
  /** Absolute or relative path to the JSON file used for persistence. */
  readonly filePath: string;
  /** Pretty-print JSON with 2-space indentation (defaults to `true`). */
  readonly pretty?: boolean;
  /** Current schema version stamped onto written records (defaults to `1`). */
  readonly schemaVersion?: number;
  /** Optional migration hook run when reading records from an older `schemaVersion`. */
  readonly migrate?: ConfigMigrationFn;
}

/**
 * Zero-dependency, durable JSON-file {@link ConfigStore} with atomic writes
 * (temp-file + rename), serialized write queueing, bulk helpers, and schema
 * version migration support.
 */
export class JsonFileConfigStore implements ConfigStore {
  private readonly filePath: string;
  private readonly pretty: boolean;
  private readonly schemaVersion: number;
  private readonly migrate?: ConfigMigrationFn;

  private loaded = false;
  private data: JsonStoreFile = { formatVersion: 1, plugins: {} };
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: JsonFileConfigStoreOptions) {
    this.filePath = options.filePath;
    this.pretty = options.pretty ?? true;
    this.schemaVersion = options.schemaVersion ?? 1;
    this.migrate = options.migrate;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<JsonStoreFile>;
      if (parsed && typeof parsed === 'object' && parsed.plugins && typeof parsed.plugins === 'object') {
        this.data = { formatVersion: 1, plugins: parsed.plugins };
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT') {
        throw error;
      }
    }
    this.loaded = true;
  }

  private persist(): Promise<void> {
    const serialized = JSON.stringify(this.data, null, this.pretty ? 2 : undefined);
    const run = async (): Promise<void> => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      await writeFile(tmpPath, serialized, 'utf8');
      await rename(tmpPath, this.filePath);
    };

    this.writeQueue = this.writeQueue.then(run, run);
    return this.writeQueue;
  }

  async get(pluginName: string, guildId: string): Promise<Record<string, unknown> | undefined> {
    await this.ensureLoaded();
    const entry = this.data.plugins[pluginName]?.[guildId];
    if (!entry) return undefined;

    if (entry.version > this.schemaVersion) {
      throw new LumenError({
        code: 'CONFIG_FUTURE_SCHEMA_VERSION',
        pluginName,
        target: guildId,
        recoverable: false,
        message: `LumenKit: stored config for "${pluginName}" (guild ${guildId}) has schema version ${entry.version}, which is newer than supported version ${this.schemaVersion}.`,
      });
    }

    if (entry.version < this.schemaVersion && this.migrate) {
      let migrated: Record<string, unknown>;
      try {
        migrated = await this.migrate(pluginName, guildId, { ...entry.values }, entry.version);
      } catch (error) {
        throw new LumenError({
          code: 'CONFIG_MIGRATION_FAILED',
          pluginName,
          target: guildId,
          cause: error,
          message: `LumenKit: config migration failed for "${pluginName}" (guild ${guildId}) from v${entry.version} to v${this.schemaVersion}.`,
        });
      }

      if (typeof migrated !== 'object' || migrated === null || Array.isArray(migrated)) {
        throw new LumenError({
          code: 'CONFIG_MIGRATION_FAILED',
          pluginName,
          target: guildId,
          message: `LumenKit: config migration for "${pluginName}" (guild ${guildId}) returned a non-object value.`,
        });
      }

      await this.set(pluginName, guildId, migrated);
      return { ...migrated };
    }

    return { ...entry.values };
  }

  async set(pluginName: string, guildId: string, values: Record<string, unknown>): Promise<void> {
    await this.ensureLoaded();
    let pluginBucket = this.data.plugins[pluginName];
    if (!pluginBucket) {
      pluginBucket = {};
      this.data.plugins[pluginName] = pluginBucket;
    }
    pluginBucket[guildId] = {
      version: this.schemaVersion,
      values: { ...values },
    };
    await this.persist();
  }

  async delete(pluginName: string, guildId: string): Promise<void> {
    await this.ensureLoaded();
    const pluginBucket = this.data.plugins[pluginName];
    if (!pluginBucket || !(guildId in pluginBucket)) return;
    delete pluginBucket[guildId];
    if (Object.keys(pluginBucket).length === 0) {
      delete this.data.plugins[pluginName];
    }
    await this.persist();
  }

  /**
   * Bulk reads all stored guild overrides for a plugin.
   */
  async getAll(pluginName: string): Promise<ReadonlyMap<string, Record<string, unknown>>> {
    await this.ensureLoaded();
    const pluginBucket = this.data.plugins[pluginName];
    const result = new Map<string, Record<string, unknown>>();
    if (!pluginBucket) return result;

    for (const guildId of Object.keys(pluginBucket)) {
      const values = await this.get(pluginName, guildId);
      if (values) result.set(guildId, values);
    }
    return result;
  }

  /**
   * Bulk writes multiple guild overrides for a plugin in a single atomic disk flush.
   */
  async setMany(
    pluginName: string,
    entries: ReadonlyArray<readonly [guildId: string, values: Record<string, unknown>]>,
  ): Promise<void> {
    await this.ensureLoaded();
    let pluginBucket = this.data.plugins[pluginName];
    if (!pluginBucket) {
      pluginBucket = {};
      this.data.plugins[pluginName] = pluginBucket;
    }
    for (const [guildId, values] of entries) {
      pluginBucket[guildId] = {
        version: this.schemaVersion,
        values: { ...values },
      };
    }
    await this.persist();
  }
}

/**
 * Options for {@link CachedConfigStore}.
 */
export interface CachedConfigStoreOptions {
  /** Underlying durable {@link ConfigStore} to wrap. */
  readonly store: ConfigStore;
  /** Time-to-live for cached entries in milliseconds (defaults to `60_000` = 1 minute). */
  readonly ttlMs?: number;
  /** Maximum number of cached entries before oldest entries are evicted (defaults to `5000`). */
  readonly maxEntries?: number;
  /** Injectable clock function for deterministic unit testing (defaults to `Date.now`). */
  readonly now?: () => number;
}

interface CacheEntry {
  readonly value: Record<string, unknown> | undefined;
  readonly expiresAt: number;
}

/**
 * In-memory TTL caching decorator around any {@link ConfigStore} so high-traffic
 * bots avoid hitting disk or a database on every command invocation.
 */
export class CachedConfigStore implements ConfigStore {
  private readonly store: ConfigStore;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: CachedConfigStoreOptions) {
    this.store = options.store;
    this.ttlMs = options.ttlMs ?? 60_000;
    this.maxEntries = options.maxEntries ?? 5_000;
    this.now = options.now ?? Date.now;
  }

  private key(pluginName: string, guildId: string): string {
    return `${pluginName}::${guildId}`;
  }

  async get(pluginName: string, guildId: string): Promise<Record<string, unknown> | undefined> {
    const k = this.key(pluginName, guildId);
    const currentTime = this.now();
    const hit = this.cache.get(k);

    if (hit && hit.expiresAt > currentTime) {
      return hit.value ? { ...hit.value } : undefined;
    }

    const fresh = await this.store.get(pluginName, guildId);
    this.putCache(k, fresh, currentTime);
    return fresh ? { ...fresh } : undefined;
  }

  async set(pluginName: string, guildId: string, values: Record<string, unknown>): Promise<void> {
    await this.store.set(pluginName, guildId, values);
    this.putCache(this.key(pluginName, guildId), { ...values }, this.now());
  }

  async delete(pluginName: string, guildId: string): Promise<void> {
    await this.store.delete(pluginName, guildId);
    this.putCache(this.key(pluginName, guildId), undefined, this.now());
  }

  /** Invalidates a single cached entry so the next read fetches from the backing store. */
  invalidate(pluginName: string, guildId: string): void {
    this.cache.delete(this.key(pluginName, guildId));
  }

  /** Clears all cached entries. */
  clearCache(): void {
    this.cache.clear();
  }

  private putCache(key: string, value: Record<string, unknown> | undefined, currentTime: number): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, {
      value: value ? { ...value } : undefined,
      expiresAt: currentTime + this.ttlMs,
    });
  }
}
