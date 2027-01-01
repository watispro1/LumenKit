import type {
  Client,
  Interaction,
  Message,
  RESTPostAPIApplicationCommandsJSONBody,
} from 'discord.js';
import { MemoryConfigStore, resolveConfig } from './config.js';
import { isLumenPlugin } from './definePlugin.js';
import { CommandLoader } from './loaders/commands.js';
import { ComponentLoader } from './loaders/components.js';
import { EventLoader } from './loaders/events.js';
import { createConsoleLogger, createPluginContext, runInErrorBoundary } from './utils/context.js';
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
  readonly initialConfig: Record<string, unknown> | undefined;
  readonly runReady?: () => Promise<void> | void;
  readonly runUnload?: () => Promise<void> | void;
  readonly onPluginError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
  readonly rollback: () => Promise<PluginContext<Record<string, unknown>>>;
  readyFired: boolean;
}

/**
 * Central orchestrator that manages LumenKit plugin lifecycles, commands,
 * events, components, configuration, shared services, and error boundaries.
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
  private readonly services = new Map<string, unknown>();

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
      void this.handleInteraction(interaction);
    };

    this.messageListener = (message: Message) => {
      void this.handleMessage(message);
    };

    this.readyListener = () => {
      void this.notifyReady();
    };
  }

  /** Whether this manager is currently attached to the Discord.js client. */
  get isAttached(): boolean {
    return this.attached;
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
      void this.notifyReady();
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
   * Validates any declared sibling plugin `dependencies` against loaded versions.
   */
  async register<TSchema extends ConfigSchema>(
    plugin: LumenPlugin<TSchema>,
    options?: RegisterPluginOptions<TSchema>,
  ): Promise<PluginContext<Record<string, unknown>>> {
    if (!isLumenPlugin(plugin)) {
      throw new Error('LumenKit: register() requires a plugin created with definePlugin().');
    }
    if (this.plugins.has(plugin.name)) {
      throw new Error(`LumenKit: plugin "${plugin.name}" is already registered.`);
    }

    // Validate sibling plugin dependencies + semver ranges
    if (plugin.dependencies) {
      for (const [depName, range] of Object.entries(plugin.dependencies)) {
        const depRecord = this.plugins.get(depName);
        if (!depRecord) {
          throw new Error(
            `LumenKit: plugin "${plugin.name}" requires dependency "${depName}" (${range}), which is not registered.`,
          );
        }
        if (!satisfiesSemver(depRecord.version, range)) {
          throw new Error(
            `LumenKit: plugin "${plugin.name}" requires "${depName}" satisfying "${range}", but found v${depRecord.version}.`,
          );
        }
      }
    }

    const globalConfig = resolveConfig(
      plugin.name,
      plugin.config,
      options?.config as Record<string, unknown> | undefined,
    );

    const i18n = createI18n(plugin.i18n, plugin.defaultLocale ?? this.defaultLocale);

    const context = createPluginContext({
      pluginName: plugin.name,
      client: this.client,
      manager: this,
      schema: plugin.config,
      globalConfig,
      configStore: this.configStore,
      i18n,
      logger: this.logger,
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
      initialConfig: options?.config as Record<string, unknown> | undefined,
      runReady: plugin.onReady ? () => plugin.onReady!(context) : undefined,
      runUnload: plugin.onUnload ? () => plugin.onUnload!(context) : undefined,
      onPluginError,
      rollback: () => this.register(plugin, options),
      readyFired: false,
    };

    this.plugins.set(plugin.name, record);

    if (plugin.onLoad) {
      await runInErrorBoundary(() => plugin.onLoad!(context), {
        info: { pluginName: plugin.name, phase: 'load' },
        logger: typedContext.logger,
        onPluginError,
        onManagerError: this.onManagerError,
      });
    }

    if (this.readyTriggered || (typeof this.client.isReady === 'function' && this.client.isReady())) {
      this.readyTriggered = true;
      await this.firePluginReady(record);
    }

    this.logger.info(`Registered plugin "${plugin.name}" v${plugin.version}`);
    return typedContext;
  }

  /**
   * Unregisters a plugin by name, invoking its `onUnload` hook and cleaning up
   * all its commands, components, and event listeners.
   *
   * Throws if another loaded plugin depends on `pluginName` unless `{ force: true }` is passed.
   */
  async unregister(pluginName: string, options?: { readonly force?: boolean }): Promise<boolean> {
    const record = this.plugins.get(pluginName);
    if (!record) return false;

    if (!options?.force) {
      const dependents = [...this.plugins.values()]
        .filter((other) => other.name !== pluginName && pluginName in other.dependencies)
        .map((other) => other.name);
      if (dependents.length > 0) {
        throw new Error(
          `LumenKit: cannot unregister plugin "${pluginName}" because it is required by: ${dependents.join(', ')}.`,
        );
      }
    }

    if (record.runUnload) {
      await runInErrorBoundary(() => record.runUnload!(), {
        info: { pluginName, phase: 'unload' },
        logger: record.context.logger,
        onPluginError: record.onPluginError,
        onManagerError: this.onManagerError,
      });
    }

    this.commands.unregisterPluginCommands(pluginName);
    this.components.unregisterPluginComponents(pluginName);
    this.events.unregisterPluginEvents(pluginName);
    this.plugins.delete(pluginName);

    this.logger.info(`Unregistered plugin "${pluginName}"`);
    return true;
  }

  /**
   * Hot-reloads an existing plugin by unloading the old definition and loading
   * `nextPlugin`. If loading `nextPlugin` fails, the previous plugin is restored.
   */
  async reload<TSchema extends ConfigSchema>(
    pluginName: string,
    nextPlugin: LumenPlugin<TSchema>,
    options?: RegisterPluginOptions<TSchema>,
  ): Promise<PluginContext<Record<string, unknown>>> {
    const previous = this.plugins.get(pluginName);
    if (previous) {
      await this.unregister(pluginName, { force: true });
    }

    try {
      const nextOptions =
        options ??
        (previous?.initialConfig
          ? ({ config: previous.initialConfig } as RegisterPluginOptions<TSchema>)
          : undefined);
      return await this.register(nextPlugin, nextOptions);
    } catch (error) {
      if (previous) {
        this.logger.warn(`Reload failed for "${pluginName}"; rolling back to previous version.`);
        await previous.rollback();
      }
      throw error;
    }
  }

  /** Returns `true` if a plugin with `name` is currently registered. */
  hasPlugin(name: string): boolean {
    return this.plugins.has(name);
  }

  /** Returns the names of all currently registered plugins. */
  listPlugins(): readonly string[] {
    return [...this.plugins.keys()];
  }

  /**
   * Returns a structured metadata snapshot of all currently registered plugins.
   * Useful for `/help` commands, admin dashboards, and startup diagnostics.
   */
  inspect(): readonly PluginInspection[] {
    return [...this.plugins.values()].map((record) =>
      Object.freeze({
        name: record.name,
        version: record.version,
        description: record.description,
        ready: record.readyFired,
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

  /** Registers a shared service accessible to all plugins via `ctx.getService(key)`. */
  registerService<TService>(key: string | ServiceToken<TService>, service: TService): void {
    this.services.set(resolveServiceKey(key), service);
  }

  /** Retrieves a previously registered shared service. */
  getService<TService>(key: string | ServiceToken<TService>): TService | undefined {
    return this.services.get(resolveServiceKey(key)) as TService | undefined;
  }

  /** Emits a custom event on the LumenKit plugin bus. */
  emitCustomEvent(event: string, payload?: unknown): void {
    void this.events.emitCustomEvent(event, payload);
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
   * Triggers `onReady` hooks for all registered plugins that have not yet run `onReady`.
   */
  async notifyReady(): Promise<void> {
    this.readyTriggered = true;
    for (const record of this.plugins.values()) {
      await this.firePluginReady(record);
    }
  }

  private async firePluginReady(record: LoadedPluginRecord): Promise<void> {
    if (record.readyFired || !record.runReady) return;
    record.readyFired = true;

    await runInErrorBoundary(() => record.runReady!(), {
      info: { pluginName: record.name, phase: 'ready' },
      logger: record.context.logger,
      onPluginError: record.onPluginError,
      onManagerError: this.onManagerError,
    });
  }
}

/**
 * Convenience factory that creates a {@link LumenManager} and attaches it to
 * the given Discord.js `Client`.
 */
export function createLumen(client: Client, options?: LumenManagerOptions): LumenManager {
  return new LumenManager(client, options).attach();
}
