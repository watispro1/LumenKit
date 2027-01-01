import type { Client } from 'discord.js';
import { resolveStoredConfig, validatePartialConfig } from '../config.js';
import type {
  ConfigSchema,
  ConfigStore,
  I18nTranslator,
  InferConfig,
  LumenLogger,
  LumenManagerLike,
  PluginContext,
  PluginErrorContext,
  ShardInfo,
} from '../types.js';

/**
 * Creates a default console-backed {@link LumenLogger} with child scoping.
 */
export function createConsoleLogger(scope = 'LumenKit'): LumenLogger {
  const prefix = `[${scope}]`;
  return {
    debug(message, meta) {
      if (meta) console.debug(prefix, message, meta);
      else console.debug(prefix, message);
    },
    info(message, meta) {
      if (meta) console.info(prefix, message, meta);
      else console.info(prefix, message);
    },
    warn(message, meta) {
      if (meta) console.warn(prefix, message, meta);
      else console.warn(prefix, message);
    },
    error(message, error, meta) {
      if (error !== undefined && meta) console.error(prefix, message, error, meta);
      else if (error !== undefined) console.error(prefix, message, error);
      else if (meta) console.error(prefix, message, meta);
      else console.error(prefix, message);
    },
    child(childScope) {
      return createConsoleLogger(`${scope}:${childScope}`);
    },
  };
}

/**
 * Extracts sharding metadata from a Discord.js `Client`.
 * Safe to call on unsharded clients and mock clients in unit tests.
 */
export function getShardInfo(client: Client): ShardInfo {
  const shard = client.shard;
  const isSharded = shard !== null && shard !== undefined;
  const shardIds: readonly number[] = isSharded ? Object.freeze([...shard.ids]) : Object.freeze([]);
  const shardCount = isSharded ? shard.count : 1;

  return Object.freeze({
    isSharded,
    shardIds,
    shardCount,
    shardIdForGuild(guildId: string): number {
      if (shardCount <= 1) return 0;
      try {
        // Discord's official shard formula: (guild_id >> 22) % num_shards
        const id = BigInt(guildId);
        return Number((id >> 22n) % BigInt(shardCount));
      } catch {
        return 0;
      }
    },
  });
}

/**
 * Error boundary callback options.
 */
export interface ErrorBoundaryOptions {
  readonly info: PluginErrorContext;
  readonly logger: LumenLogger;
  readonly onPluginError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
  readonly onManagerError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
}

/**
 * Executes `fn` inside an isolated error boundary so a single plugin failure
 * never crashes the host bot or other plugins.
 */
export async function runInErrorBoundary<T>(
  fn: () => Promise<T> | T,
  options: ErrorBoundaryOptions,
): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown }> {
  try {
    const value = await fn();
    return { ok: true, value };
  } catch (error) {
    const { info, logger, onPluginError, onManagerError } = options;
    logger.error(
      `Unhandled error in plugin "${info.pluginName}" during ${info.phase}${info.target ? ` (${info.target})` : ''}`,
      error,
    );

    if (onPluginError) {
      try {
        await onPluginError(error, info);
      } catch (hookError) {
        logger.error(`Plugin "${info.pluginName}" onError hook threw an error`, hookError);
      }
    }

    if (onManagerError) {
      try {
        await onManagerError(error, info);
      } catch (managerHookError) {
        logger.error('Manager onError handler threw an error', managerHookError);
      }
    }

    return { ok: false, error };
  }
}

/**
 * Parameters for constructing a {@link PluginContext}.
 */
export interface CreatePluginContextParams<TSchema extends ConfigSchema> {
  readonly pluginName: string;
  readonly client: Client;
  readonly manager: LumenManagerLike;
  readonly schema: TSchema | undefined;
  readonly globalConfig: Readonly<InferConfig<TSchema>>;
  readonly configStore: ConfigStore;
  readonly i18n: I18nTranslator;
  readonly logger: LumenLogger;
  readonly disposer: import('./disposer.js').PluginDisposer;
  readonly registerOwnedService?: <TService>(
    key: string | import('./services.js').ServiceToken<TService>,
    service: TService,
  ) => void;
}

/**
 * Creates the runtime {@link PluginContext} injected into a plugin's hooks and handlers.
 */
export function createPluginContext<TSchema extends ConfigSchema>(
  params: CreatePluginContextParams<TSchema>,
): PluginContext<InferConfig<TSchema>> {
  const {
    pluginName,
    client,
    manager,
    schema,
    globalConfig,
    configStore,
    i18n,
    logger,
    disposer,
    registerOwnedService,
  } = params;
  const scopedLogger = logger.child ? logger.child(pluginName) : logger;
  const shard = getShardInfo(client);
  const guildLocks = new Map<string, Promise<void>>();

  async function withGuildLock<T>(guildId: string, work: () => Promise<T>): Promise<T> {
    const prev = guildLocks.get(guildId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => current, () => current);
    guildLocks.set(guildId, tail);

    await prev.catch(() => {});
    try {
      return await work();
    } finally {
      release();
      if (guildLocks.get(guildId) === tail) {
        guildLocks.delete(guildId);
      }
    }
  }

  return Object.freeze({
    pluginName,
    client,
    manager,
    config: globalConfig,
    i18n,
    logger: scopedLogger,
    shard,
    disposer,

    async getGuildConfig(guildId: string): Promise<Readonly<InferConfig<TSchema>>> {
      const overrides = await configStore.get(pluginName, guildId);
      if (!overrides) {
        return globalConfig;
      }
      return resolveStoredConfig(pluginName, schema, globalConfig, overrides, (msg) =>
        scopedLogger.warn(msg),
      );
    },

    async setGuildConfig(
      guildId: string,
      overrides: Partial<InferConfig<TSchema>>,
    ): Promise<Readonly<InferConfig<TSchema>>> {
      const validated = validatePartialConfig(pluginName, schema, overrides as Record<string, unknown>);
      return withGuildLock(guildId, async () => {
        const existing = (await configStore.get(pluginName, guildId)) ?? {};
        const merged = { ...existing, ...validated };
        const resolved = resolveStoredConfig(pluginName, schema, globalConfig, merged, (msg) =>
          scopedLogger.warn(msg),
        );
        await configStore.set(pluginName, guildId, merged);
        return resolved;
      });
    },

    async resetGuildConfig(guildId: string): Promise<void> {
      await withGuildLock(guildId, async () => {
        await configStore.delete(pluginName, guildId);
      });
    },

    getService<TService>(key: string | import('./services.js').ServiceToken<TService>): TService | undefined {
      return manager.getService<TService>(key);
    },

    registerService<TService>(key: string | import('./services.js').ServiceToken<TService>, service: TService): void {
      if (registerOwnedService) {
        registerOwnedService(key, service);
      } else {
        manager.registerService(key, service);
      }
    },

    emit(event: string, payload?: unknown): void {
      manager.emitCustomEvent(event, payload);
    },
  });
}
