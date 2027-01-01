import type {
  Client,
  Interaction,
  Message,
  RESTPostAPIApplicationCommandsJSONBody,
} from 'discord.js';
import { MemoryConfigStore, resolveConfig } from './config.js';
import { isLumenPlugin } from './definePlugin.js';
import { LumenError } from './errors.js';
import { CommandLoader } from './loaders/commands.js';
import { ComponentLoader } from './loaders/components.js';
import { EventLoader } from './loaders/events.js';
import { createConsoleLogger, createPluginContext, runInErrorBoundary } from './utils/context.js';
import { createPluginDisposer, type PluginDisposer } from './utils/disposer.js';
import { createI18n } from './utils/i18n.js';
import { satisfiesSemver } from './utils/semver.js';
import { resolveServiceKey, type ServiceToken } from './utils/services.js';
import type {
  CommandDefinition,
  ComponentDefinition,
  ComponentKind,
  ConfigSchema,
  ConfigStore,
  EventDefinition,
  Guard,
  LumenLogger,
  LumenManagerLike,
  LumenManagerOptions,
  LumenPlugin,
  PluginContext,
  PluginErrorContext,
  PluginInspection,
  PluginState,
  RegisterPluginOptions,
} from './types.js';

interface LoadedPluginRecord {
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly commands: {
    readonly slash: readonly string[];
    readonly user: readonly string[];
    readonly message: readonly string[];
    readonly prefix: readonly string[];
  };
  readonly componentCount: number;
  readonly eventCount: number;
  readonly context: PluginContext;
  readonly disposer: PluginDisposer;
  readonly initialConfig: Record<string, unknown> | undefined;
  readonly runReady?: () => Promise<void> | void;
  readonly runUnload?: () => Promise<void> | void;
  readonly onPluginError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
  readonly rollback: () => Promise<PluginContext<Record<string, unknown>>>;
  state: PluginState;
  lastError?: unknown;
  readyFired: boolean;
}

/**
 * Central orchestrator that manages LumenKit plugin lifecycles, commands,
 * events, components, configuration, shared services, resource disposal, and
 * error boundaries.
 *
 * Creating a `LumenManager` does **not** attach listeners to the Discord.js
 * client until {@link attach} is called explicitly (or `createLumen` is used).
 */
export class LumenManager implements LumenManagerLike {
  readonly client: Client;
  readonly ownerIds: readonly string[];

  private readonly logger: LumenLogger;
  private readonly configStore: ConfigStore;
  private readonly defaultLocale: string;
  private readonly onManagerError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;

  private readonly commands: CommandLoader;
  private readonly components: ComponentLoader;
  private readonly events: EventLoader;

  private readonly plugins = new Map<string, LoadedPluginRecord>();
  private readonly pluginStates = new Map<string, PluginState>();
  private readonly operationLocks = new Map<string, Promise<void>>();
  private readonly services = new Map<string, unknown>();
  /** Maps service key -> owning plugin name, or `null` when manager-scoped. */
  private readonly serviceOwners = new Map<string, string | null>();

  private attached = false;
  private readyTriggered = false;

  private readonly interactionListener: (interaction: Interaction) => void;
  private readonly messageListener: (message: Message) => void;
  private readonly readyListener: () => void;

  constructor(client: Client, options: LumenManagerOptions = {}) {
    this.client = client;
    this.ownerIds = Object.freeze([...(options.ownerIds ?? [])]);
    this.logger = options.logger ?? createConsoleLogger('LumenKit');
    this.configStore = options.configStore ?? new MemoryConfigStore();
    this.defaultLocale = options.defaultLocale ?? 'en-US';
    this.onManagerError = options.onError;

    this.commands = new CommandLoader({
      prefix: options.prefix ?? '!',
      allowMentionPrefix: options.allowMentionPrefix ?? false,
      getBotUserId: () => this.client.user?.id,
      logger: this.logger,
      onGuardDenied: options.onGuardDenied,
      onManagerError: this.onManagerError,
    });

    this.components = new ComponentLoader({
      logger: this.logger,
      onGuardDenied: options.onGuardDenied,
      onManagerError: this.onManagerError,
    });

    this.events = new EventLoader({
      client: this.client,
      onManagerError: this.onManagerError,
    });

    this.interactionListener = (interaction: Interaction) => {
      this.handleInteraction(interaction).catch((error: unknown) => {
        this.logger.error('Unhandled error in interaction dispatch', error);
      });
    };

    this.messageListener = (message: Message) => {
      this.handleMessage(message).catch((error: unknown) => {
        this.logger.error('Unhandled error in message dispatch', error);
      });
    };

    this.readyListener = () => {
      this.notifyReady().catch((error: unknown) => {
        this.logger.error('Unhandled error in ready dispatch', error);
      });
    };
  }

  /** Whether this manager is currently attached to the Discord.js client. */
  get isAttached(): boolean {
    return this.attached;
  }

  /**
   * Serializes conflicting lifecycle operations (`register`, `unregister`, `reload`)
   * targeting the same plugin name so concurrent calls cannot interleave.
   */
  private async withPluginLock<T>(pluginName: string, work: () => Promise<T>): Promise<T> {
    const previous = this.operationLocks.get(pluginName) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current, () => current);
    this.operationLocks.set(pluginName, tail);

    await previous.catch(() => {});
    try {
      return await work();
    } finally {
      release();
      if (this.operationLocks.get(pluginName) === tail) {
        this.operationLocks.delete(pluginName);
      }
    }
  }

  /**
   * Explicitly attaches LumenKit's interaction, message, and ready listeners
   * to the Discord.js client. Idempotent if already attached.
   */
  attach(): this {
    if (this.attached) return this;
    this.attached = true;

    this.client.on('interactionCreate', this.interactionListener);
    this.client.on('messageCreate', this.messageListener);

    if (typeof this.client.isReady === 'function' && this.client.isReady()) {
      this.notifyReady().catch((error: unknown) => {
        this.logger.error('Unhandled error in ready dispatch', error);
      });
    } else {
      this.client.once('ready', this.readyListener);
    }

    return this;
  }

  /**
   * Detaches all LumenKit listeners from the Discord.js client and unloads all
   * registered plugins cleanly (in reverse registration order).
   */
  async detach(): Promise<void> {
    if (this.attached) {
      this.client.off('interactionCreate', this.interactionListener);
      this.client.off('messageCreate', this.messageListener);
      this.client.off('ready', this.readyListener);
      this.attached = false;
    }

    for (const name of [...this.plugins.keys()].reverse()) {
      await this.unregister(name, { force: true });
    }
    this.events.clear();
  }

  /**
   * Registers and loads a {@link LumenPlugin} with optional configuration overrides.
   * Serialized per plugin name; validates sibling `dependencies` and config schema.
   * If `onLoad` throws, the plugin is unregistered, marked `'failed'`, and this
   * method rejects with a `PLUGIN_INITIALIZATION_FAILED` {@link LumenError}.
   */
  async register<TSchema extends ConfigSchema>(
    plugin: LumenPlugin<TSchema>,
    options?: RegisterPluginOptions<TSchema>,
  ): Promise<PluginContext<import('./types.js').InferConfig<TSchema>>> {
    if (!isLumenPlugin(plugin)) {
      throw new LumenError({
        code: 'PLUGIN_INVALID',
        message: 'LumenKit: register() requires a plugin created with definePlugin().',
        recoverable: false,
      });
    }

    return this.withPluginLock(plugin.name, () => this.registerUnlocked(plugin, options));
  }

  private validateDependencies(
    pluginName: string,
    dependencies: Readonly<Record<string, string>> | undefined,
    excludePlugin?: string,
  ): void {
    if (!dependencies) return;
    for (const [depName, range] of Object.entries(dependencies)) {
      if (depName === excludePlugin) continue;
      const depRecord = this.plugins.get(depName);
      if (!depRecord) {
        throw new LumenError({
          code: 'PLUGIN_DEPENDENCY_MISSING',
          pluginName,
          phase: 'load',
          target: depName,
          message: `LumenKit: plugin "${pluginName}" requires dependency "${depName}" (${range}), which is not registered.`,
        });
      }
      if (!satisfiesSemver(depRecord.version, range)) {
        throw new LumenError({
          code: 'PLUGIN_DEPENDENCY_VERSION_MISMATCH',
          pluginName,
          phase: 'load',
          target: depName,
          message: `LumenKit: plugin "${pluginName}" requires "${depName}" satisfying "${range}", but found v${depRecord.version}.`,
        });
      }
    }
  }

  private validateDependentsCompatibility(pluginName: string, nextVersion: string): void {
    for (const other of this.plugins.values()) {
      if (other.name === pluginName) continue;
      const requiredRange = other.dependencies[pluginName];
      if (requiredRange !== undefined && !satisfiesSemver(nextVersion, requiredRange)) {
        throw new LumenError({
          code: 'PLUGIN_DEPENDENCY_VERSION_MISMATCH',
          pluginName,
          phase: 'load',
          target: other.name,
          message: `LumenKit: cannot reload "${pluginName}" to v${nextVersion} because plugin "${other.name}" requires "${requiredRange}".`,
        });
      }
    }
  }

  private async registerUnlocked<TSchema extends ConfigSchema>(
    plugin: LumenPlugin<TSchema>,
    options?: RegisterPluginOptions<TSchema>,
  ): Promise<PluginContext<import('./types.js').InferConfig<TSchema>>> {
    if (this.plugins.has(plugin.name)) {
      throw new LumenError({
        code: 'PLUGIN_ALREADY_REGISTERED',
        pluginName: plugin.name,
        phase: 'load',
        message: `LumenKit: plugin "${plugin.name}" is already registered.`,
      });
    }

    this.pluginStates.set(plugin.name, 'registering');

    try {
      this.validateDependencies(plugin.name, plugin.dependencies);

      const globalConfig = resolveConfig(
        plugin.name,
        plugin.config,
        options?.config as Record<string, unknown> | undefined,
      );

      const i18n = createI18n(plugin.i18n, plugin.defaultLocale ?? this.defaultLocale);
      const disposer = createPluginDisposer();

      const context = createPluginContext({
        pluginName: plugin.name,
        client: this.client,
        manager: this,
        schema: plugin.config,
        globalConfig,
        configStore: this.configStore,
        i18n,
        logger: this.logger,
        disposer,
        registerOwnedService: (key, service) => {
          const resolvedKey = resolveServiceKey(key);
          this.services.set(resolvedKey, service);
          this.serviceOwners.set(resolvedKey, plugin.name);
        },
      });

      const typedContext = context as unknown as PluginContext;
      const onPluginError = plugin.onError
        ? (error: unknown, info: PluginErrorContext) => plugin.onError!(error, info, context)
        : undefined;

      const pluginGuards = (plugin.guards ?? []) as unknown as readonly Guard[];

      // Register commands, components, and events; roll back on collision/error.
      try {
        if (plugin.commands?.length) {
          this.commands.registerPluginCommands(
            plugin.name,
            plugin.commands as unknown as readonly CommandDefinition[],
            typedContext,
            pluginGuards,
            onPluginError,
          );
        }

        if (plugin.components?.length) {
          this.components.registerPluginComponents(
            plugin.name,
            plugin.components as unknown as readonly ComponentDefinition<
              ComponentKind,
              Record<string, string | number | boolean>
            >[],
            typedContext,
            pluginGuards,
            onPluginError,
          );
        }

        if (plugin.events?.length) {
          this.events.registerPluginEvents(
            plugin.name,
            plugin.events as unknown as readonly EventDefinition[],
            typedContext,
            onPluginError,
          );
        }
      } catch (registrationError) {
        this.commands.unregisterPluginCommands(plugin.name);
        this.components.unregisterPluginComponents(plugin.name);
        this.events.unregisterPluginEvents(plugin.name);
        throw registrationError;
      }

      const cmds = (plugin.commands ?? []) as unknown as readonly CommandDefinition[];
      const record: LoadedPluginRecord = {
        name: plugin.name,
        version: plugin.version,
        description: plugin.description,
        dependencies: Object.freeze({ ...(plugin.dependencies ?? {}) }),
        commands: Object.freeze({
          slash: Object.freeze(cmds.filter((c) => c.kind === 'slash').map((c) => c.name)),
          user: Object.freeze(cmds.filter((c) => c.kind === 'user').map((c) => c.name)),
          message: Object.freeze(cmds.filter((c) => c.kind === 'message').map((c) => c.name)),
          prefix: Object.freeze(cmds.filter((c) => c.kind === 'prefix').map((c) => c.name)),
        }),
        componentCount: plugin.components?.length ?? 0,
        eventCount: plugin.events?.length ?? 0,
        context: typedContext,
        disposer,
        initialConfig: options?.config as Record<string, unknown> | undefined,
        runReady: plugin.onReady ? () => plugin.onReady!(context) : undefined,
        runUnload: plugin.onUnload ? () => plugin.onUnload!(context) : undefined,
        onPluginError,
        rollback: () => this.registerUnlocked(plugin, options) as Promise<PluginContext<Record<string, unknown>>>,
        state: 'registering',
        readyFired: false,
      };

      this.plugins.set(plugin.name, record);

      if (plugin.onLoad) {
        const loadResult = await runInErrorBoundary(() => plugin.onLoad!(context), {
          info: { pluginName: plugin.name, phase: 'load' },
          logger: typedContext.logger,
          onPluginError,
          onManagerError: this.onManagerError,
        });

        if (!loadResult.ok) {
          // Clean up commands/components/events/disposer/services so failed plugins do not stay live
          await this.cleanupFailedPlugin(record);
          this.pluginStates.set(plugin.name, 'failed');
          throw new LumenError({
            code: 'PLUGIN_INITIALIZATION_FAILED',
            pluginName: plugin.name,
            phase: 'load',
            cause: loadResult.error,
            message: `LumenKit: plugin "${plugin.name}" failed during onLoad().`,
          });
        }
      }

      record.state = 'loaded';
      this.pluginStates.set(plugin.name, 'loaded');

      if (this.readyTriggered || (typeof this.client.isReady === 'function' && this.client.isReady())) {
        this.readyTriggered = true;
        await this.firePluginReady(record);
      }

      this.logger.info(`Registered plugin "${plugin.name}" v${plugin.version}`);
      return context;
    } catch (error) {
      if (!this.plugins.has(plugin.name) && this.pluginStates.get(plugin.name) !== 'failed') {
        this.pluginStates.set(plugin.name, 'unloaded');
      }
      throw error;
    }
  }

  private async cleanupFailedPlugin(record: LoadedPluginRecord): Promise<void> {
    const pluginName = record.name;
    await record.disposer.disposeAll();
    for (const [serviceKey, owner] of this.serviceOwners) {
      if (owner === pluginName) {
        this.services.delete(serviceKey);
        this.serviceOwners.delete(serviceKey);
      }
    }
    this.commands.unregisterPluginCommands(pluginName);
    this.components.unregisterPluginComponents(pluginName);
    this.events.unregisterPluginEvents(pluginName);
    this.plugins.delete(pluginName);
    record.state = 'failed';
  }

  /**
   * Unregisters a plugin by name, invoking `onUnload`, running all registered
   * `ctx.disposer` callbacks, removing plugin-owned services, and cleaning up
   * commands, components, and event listeners.
   *
   * Throws a `PLUGIN_DEPENDENT_ACTIVE` {@link LumenError} if another loaded
   * plugin depends on `pluginName` unless `{ force: true }` is passed.
   */
  async unregister(pluginName: string, options?: { readonly force?: boolean }): Promise<boolean> {
    return this.withPluginLock(pluginName, () => this.unregisterUnlocked(pluginName, options));
  }

  private async unregisterUnlocked(
    pluginName: string,
    options?: { readonly force?: boolean },
  ): Promise<boolean> {
    const record = this.plugins.get(pluginName);
    if (!record) return false;

    if (!options?.force) {
      const dependents = [...this.plugins.values()]
        .filter((other) => other.name !== pluginName && pluginName in other.dependencies)
        .map((other) => other.name);
      if (dependents.length > 0) {
        throw new LumenError({
          code: 'PLUGIN_DEPENDENT_ACTIVE',
          pluginName,
          phase: 'unload',
          message: `LumenKit: cannot unregister plugin "${pluginName}" because it is required by: ${dependents.join(', ')}.`,
        });
      }
    }

    record.state = 'unloading';
    this.pluginStates.set(pluginName, 'unloading');

    if (record.runUnload) {
      await runInErrorBoundary(() => record.runUnload!(), {
        info: { pluginName, phase: 'unload' },
        logger: record.context.logger,
        onPluginError: record.onPluginError,
        onManagerError: this.onManagerError,
      });
    }

    // Run every registered disposer callback; report failures without skipping cleanup
    const disposalErrors = await record.disposer.disposeAll();
    for (const err of disposalErrors) {
      await runInErrorBoundary(
        () => {
          throw err;
        },
        {
          info: { pluginName, phase: 'disposal' },
          logger: record.context.logger,
          onPluginError: record.onPluginError,
          onManagerError: this.onManagerError,
        },
      );
    }

    // Remove services owned by this plugin (preserve manager-scoped services)
    for (const [serviceKey, owner] of this.serviceOwners) {
      if (owner === pluginName) {
        this.services.delete(serviceKey);
        this.serviceOwners.delete(serviceKey);
      }
    }

    this.commands.unregisterPluginCommands(pluginName);
    this.components.unregisterPluginComponents(pluginName);
    this.events.unregisterPluginEvents(pluginName);
    this.plugins.delete(pluginName);
    record.state = 'unloaded';
    this.pluginStates.set(pluginName, 'unloaded');

    this.logger.info(`Unregistered plugin "${pluginName}"`);
    return true;
  }

  /**
   * Staged hot-reload of an existing plugin:
   * 1. Pre-validates replacement plugin, dependencies, dependents' semver ranges, and config BEFORE unloading.
   * 2. Unloads the previous plugin and registers `nextPlugin`.
   * 3. If registration or `onLoad()` fails, restores the previous plugin; if rollback fails, throws `PLUGIN_ROLLBACK_FAILED`.
   */
  async reload<TSchema extends ConfigSchema>(
    pluginName: string,
    nextPlugin: LumenPlugin<TSchema>,
    options?: RegisterPluginOptions<TSchema>,
  ): Promise<PluginContext<import('./types.js').InferConfig<TSchema>>> {
    if (!isLumenPlugin(nextPlugin)) {
      throw new LumenError({
        code: 'PLUGIN_INVALID',
        pluginName,
        phase: 'load',
        message: 'LumenKit: reload() requires a plugin created with definePlugin().',
        recoverable: false,
      });
    }

    return this.withPluginLock(pluginName, async () => {
      const previous = this.plugins.get(pluginName);
      const nextOptions =
        options ??
        (previous?.initialConfig
          ? ({ config: previous.initialConfig } as RegisterPluginOptions<TSchema>)
          : undefined);

      // Stage 1: pre-validate before touching the currently running plugin
      this.validateDependencies(nextPlugin.name, nextPlugin.dependencies, pluginName);
      this.validateDependentsCompatibility(pluginName, nextPlugin.version);
      resolveConfig(
        nextPlugin.name,
        nextPlugin.config,
        nextOptions?.config as Record<string, unknown> | undefined,
      );

      // Stage 2: unload old plugin and register replacement
      if (previous) {
        await this.unregisterUnlocked(pluginName, { force: true });
      }

      try {
        return await this.registerUnlocked(nextPlugin, nextOptions);
      } catch (error) {
        if (previous) {
          this.logger.warn(`Reload failed for "${pluginName}"; rolling back to previous version.`);
          try {
            await previous.rollback();
          } catch (rollbackError) {
            throw new LumenError({
              code: 'PLUGIN_ROLLBACK_FAILED',
              pluginName,
              phase: 'load',
              recoverable: false,
              cause: rollbackError,
              message: `LumenKit: reload failed for "${pluginName}" and rollback also failed.`,
            });
          }
        }
        throw error;
      }
    });
  }

  /** Returns `true` if a plugin with `name` is currently registered. */
  hasPlugin(name: string): boolean {
    return this.plugins.has(name);
  }

  /** Returns the current lifecycle {@link PluginState} for `name` (defaults to `'unloaded'`). */
  getPluginState(name: string): PluginState {
    return this.plugins.get(name)?.state ?? this.pluginStates.get(name) ?? 'unloaded';
  }

  /** Returns the names of all currently registered plugins. */
  listPlugins(): readonly string[] {
    return [...this.plugins.keys()];
  }

  /**
   * Returns a structured metadata snapshot of all currently registered plugins,
   * including explicit lifecycle `state` and `lastError` if initialization failed.
   */
  inspect(): readonly PluginInspection[] {
    return [...this.plugins.values()].map((record) =>
      Object.freeze({
        name: record.name,
        version: record.version,
        description: record.description,
        state: record.state,
        ready: record.readyFired,
        ...(record.lastError !== undefined ? { lastError: record.lastError } : {}),
        dependencies: record.dependencies,
        commands: record.commands,
        componentCount: record.componentCount,
        eventCount: record.eventCount,
      }),
    );
  }

  /** Retrieves the runtime {@link PluginContext} for a registered plugin. */
  getPluginContext(name: string): PluginContext | undefined {
    return this.plugins.get(name)?.context;
  }

  /** Registers a manager-scoped shared service accessible to all plugins via `ctx.getService(key)`. */
  registerService<TService>(
    key: string | ServiceToken<TService>,
    service: TService,
    options?: { readonly onDuplicate?: 'overwrite' | 'throw' },
  ): void {
    const resolvedKey = resolveServiceKey(key);
    if (options?.onDuplicate === 'throw' && this.services.has(resolvedKey)) {
      throw new LumenError({
        code: 'SERVICE_ALREADY_REGISTERED',
        target: resolvedKey,
        message: `LumenKit: service "${resolvedKey}" is already registered.`,
      });
    }
    this.services.set(resolvedKey, service);
    this.serviceOwners.set(resolvedKey, null);
  }

  /** Retrieves a previously registered shared service. */
  getService<TService>(key: string | ServiceToken<TService>): TService | undefined {
    return this.services.get(resolveServiceKey(key)) as TService | undefined;
  }

  /** Emits a custom event on the LumenKit plugin bus. */
  emitCustomEvent(event: string, payload?: unknown): void {
    this.events.emitCustomEvent(event, payload).catch((error: unknown) => {
      this.logger.error(`Unhandled error emitting custom event "${event}"`, error);
    });
  }

  /** Emits a custom event and awaits all listeners (useful in tests and workflows). */
  async emitCustomEventAsync(event: string, payload?: unknown): Promise<void> {
    await this.events.emitCustomEvent(event, payload);
  }

  /**
   * Returns Discord REST JSON payloads for all slash and context menu commands
   * across all registered plugins.
   */
  getSlashCommandPayloads(): RESTPostAPIApplicationCommandsJSONBody[] {
    return this.commands.getApplicationCommandPayloads();
  }

  /**
   * Dispatches a Discord.js `Interaction` through LumenKit's command and
   * component loaders. Useful for custom host integrations and unit tests.
   */
  async handleInteraction(interaction: Interaction): Promise<boolean> {
    const handledCommand = await this.commands.handleInteraction(interaction);
    if (handledCommand) return true;
    return this.components.handleInteraction(interaction);
  }

  /**
   * Dispatches a Discord.js `Message` through LumenKit's prefix command loader.
   */
  async handleMessage(message: Message): Promise<boolean> {
    return this.commands.handleMessage(message);
  }

  /**
   * Triggers `onReady` hooks for all registered plugins that are healthy and have
   * not yet run `onReady`.
   */
  async notifyReady(): Promise<void> {
    this.readyTriggered = true;
    for (const record of this.plugins.values()) {
      await this.firePluginReady(record);
    }
  }

  private async firePluginReady(record: LoadedPluginRecord): Promise<void> {
    if (record.readyFired || record.state === 'failed') return;
    record.readyFired = true;

    if (record.runReady) {
      const readyRes = await runInErrorBoundary(() => record.runReady!(), {
        info: { pluginName: record.name, phase: 'ready' },
        logger: record.context.logger,
        onPluginError: record.onPluginError,
        onManagerError: this.onManagerError,
      });

      if (!readyRes.ok) {
        record.state = 'failed';
        record.lastError = readyRes.error;
        this.pluginStates.set(record.name, 'failed');
        return;
      }
    }

    record.state = 'ready';
    this.pluginStates.set(record.name, 'ready');
  }
}

/**
 * Convenience factory that creates a {@link LumenManager} and attaches it to
 * the given Discord.js `Client`.
 */
export function createLumen(client: Client, options?: LumenManagerOptions): LumenManager {
  return new LumenManager(client, options).attach();
}
