import { existsSync, readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  Client,
  Events,
  GatewayIntentBits,
  type ClientOptions,
  type RESTPostAPIApplicationCommandsJSONBody,
} from 'discord.js';
import { isLumenPlugin } from './definePlugin.js';
import { deployCommands, type DeployCommandsResult, type RestClientLike } from './deploy.js';
import { LumenManager } from './manager.js';
import type {
  ConfigSchema,
  LumenLogger,
  LumenManagerOptions,
  LumenPlugin,
  RegisterPluginOptions,
} from './types.js';
import { createConsoleLogger } from './utils/context.js';

/**
 * Loads `KEY=VALUE` pairs from a `.env` file into `process.env` without overriding
 * variables that are already defined and non-empty in the environment.
 *
 * Returns the number of variables loaded (`0` if the file does not exist).
 */
export function loadDotEnv(filePath = '.env'): number {
  const fullPath = resolve(filePath);
  if (!existsSync(fullPath)) {
    return 0;
  }
  const content = readFileSync(fullPath, 'utf8');
  let loaded = 0;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === '') {
      process.env[key] = value;
      loaded += 1;
    }
  }
  return loaded;
}

/** Auto-deployment configuration for {@link CreateBotOptions.deploy}. */
export interface BotDeployOptions {
  /** Enable or disable auto-deployment on ClientReady (defaults to `true` when `deploy` is provided). */
  readonly enabled?: boolean;
  /** Discord application ID. Defaults to `readyClient.application.id` when omitted. */
  readonly applicationId?: string;
  /** Optional guild ID for instant guild-scoped deployment during development. */
  readonly guildId?: string;
  /** Optional custom REST client (for offline testing). */
  readonly rest?: RestClientLike;
  /** Optional extra command payloads merged alongside LumenKit plugin commands. */
  readonly extraPayloads?: readonly RESTPostAPIApplicationCommandsJSONBody[];
  /** Callback invoked after successful auto-deployment. */
  readonly onDeployed?: (result: DeployCommandsResult) => void | Promise<void>;
}

/** Options for {@link createBot}. */
export interface CreateBotOptions extends LumenManagerOptions {
  /** Discord bot token. May also be passed to `bot.start(token)`. */
  readonly token?: string;
  /**
   * Gateway intents for the managed `discord.js` Client.
   * Defaults to least-privilege `[GatewayIntentBits.Guilds]`.
   */
  readonly intents?: ClientOptions['intents'];
  /** Optional extra `discord.js` ClientOptions (ignored if `client` is provided). */
  readonly clientOptions?: Omit<ClientOptions, 'intents'>;
  /** Optional pre-created `discord.js` Client (useful for offline tests or custom setups). */
  readonly client?: Client;
  /** Plugins to register automatically when `bot.start()` runs. */
  readonly plugins?: ReadonlyArray<LumenPlugin<ConfigSchema>>;
  /** Optional directory to scan and auto-load plugin modules from on `bot.start()`. */
  readonly pluginsDir?: string;
  /** Optional slash command auto-deployment configuration on `ClientReady`. */
  readonly deploy?: BotDeployOptions;
  /**
   * Attach `SIGTERM` and `SIGINT` handlers that call `bot.stop()` gracefully.
   * Defaults to `true`.
   */
  readonly gracefulShutdown?: boolean;
  /**
   * Automatically call `loadDotEnv()` before reading tokens if set to `true` or a file path.
   * Defaults to `false`.
   */
  readonly env?: boolean | string;
  /** Hook invoked after the client is ready and auto-deployment finishes. */
  readonly onReady?: (client: Client, bot: LumenBot) => void | Promise<void>;
  /** Hook invoked during `bot.stop()` after plugins detach and the client destroys (e.g. close DB). */
  readonly onShutdown?: () => void | Promise<void>;
}

/** Options for {@link LumenBot.start}. */
export interface BotStartOptions {
  /** Optional token override for `client.login(token)`. */
  readonly token?: string;
  /** Skip calling `client.login()` (useful for offline testing with a mock client). */
  readonly skipLogin?: boolean;
}

const LOADABLE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts']);

function isLoadablePluginFile(filename: string): boolean {
  if (
    filename.endsWith('.d.ts') ||
    filename.endsWith('.d.mts') ||
    filename.endsWith('.d.cts') ||
    filename.endsWith('.map') ||
    /\.test\.[^.]+$/i.test(filename) ||
    /\.spec\.[^.]+$/i.test(filename)
  ) {
    return false;
  }
  return LOADABLE_EXTENSIONS.has(extname(filename).toLowerCase());
}

/**
 * Discovers and dynamically imports all {@link LumenPlugin} exports from a directory
 * (sorted alphabetically for deterministic registration order).
 */
export async function loadPluginsFromDirectory(
  directory: string,
): Promise<Array<LumenPlugin<ConfigSchema>>> {
  const absDir = resolve(directory);
  const entries = await readdir(absDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && isLoadablePluginFile(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const found: Array<LumenPlugin<ConfigSchema>> = [];
  const seen = new Set<LumenPlugin<ConfigSchema>>();

  for (const file of files) {
    const modUrl = pathToFileURL(join(absDir, file)).href;
    const mod = (await import(modUrl)) as Record<string, unknown>;

    const candidates: unknown[] = [];
    if ('default' in mod) {
      candidates.push(mod['default']);
    }
    for (const [key, value] of Object.entries(mod)) {
      if (key !== 'default') {
        candidates.push(value);
      }
    }

    for (const candidate of candidates) {
      if (isLumenPlugin(candidate) && !seen.has(candidate)) {
        seen.add(candidate);
        found.push(candidate);
      }
    }
  }

  return found;
}

interface QueuedPluginEntry {
  readonly plugin: LumenPlugin<ConfigSchema>;
  readonly options?: RegisterPluginOptions<ConfigSchema>;
}

/**
 * Full standalone Discord.js v14 bot runtime built on {@link LumenManager}.
 *
 * Manages the `discord.js` `Client`, plugin registration & directory auto-loading,
 * slash command auto-deployment, and graceful `SIGTERM`/`SIGINT` shutdown.
 */
export class LumenBot {
  public readonly client: Client;
  public readonly manager: LumenManager;

  private readonly logger: LumenLogger;
  private readonly options: CreateBotOptions;
  private readonly queuedPlugins: QueuedPluginEntry[] = [];
  private started = false;
  private stopping = false;
  private signalHandlers: Array<{ signal: NodeJS.Signals; handler: () => void }> = [];

  public constructor(options: CreateBotOptions = {}) {
    if (options.env) {
      loadDotEnv(typeof options.env === 'string' ? options.env : '.env');
    }

    this.options = options;
    this.client =
      options.client ??
      new Client({
        ...options.clientOptions,
        intents: options.intents ?? [GatewayIntentBits.Guilds],
      });

    this.logger = options.logger ?? createConsoleLogger();
    this.manager = new LumenManager(this.client, {
      ...options,
      logger: this.logger,
    });

    if (options.plugins) {
      for (const plugin of options.plugins) {
        this.queuedPlugins.push({ plugin });
      }
    }
  }

  /**
   * Queues a plugin to be registered on `start()`, or registers it immediately if
   * the bot has already started.
   */
  public use<TSchema extends ConfigSchema>(
    plugin: LumenPlugin<TSchema>,
    options?: RegisterPluginOptions<TSchema>,
  ): this {
    if (this.started) {
      void this.manager.register(plugin, options).catch((error: unknown) => {
        this.logger.error(`Failed to register plugin "${plugin.name}"`, error);
      });
    } else {
      this.queuedPlugins.push({
        plugin: plugin as unknown as LumenPlugin<ConfigSchema>,
        ...(options ? { options: options as unknown as RegisterPluginOptions<ConfigSchema> } : {}),
      });
    }
    return this;
  }

  /**
   * Loads and registers every {@link LumenPlugin} exported by files in `directory`.
   */
  public async loadPlugins(directory: string): Promise<string[]> {
    const plugins = await loadPluginsFromDirectory(directory);
    const names: string[] = [];
    for (const plugin of plugins) {
      await this.manager.register(plugin);
      names.push(plugin.name);
    }
    return names;
  }

  /**
   * Deploys all registered slash commands to Discord's REST API.
   */
  public async deployCommands(
    overrides?: Partial<BotDeployOptions> & { readonly token?: string },
  ): Promise<DeployCommandsResult> {
    const token = overrides?.token ?? this.options.token ?? process.env['DISCORD_BOT_TOKEN'];
    if (!token) {
      throw new Error('Cannot deploy commands: missing Discord bot token.');
    }
    const applicationId =
      overrides?.applicationId ??
      this.options.deploy?.applicationId ??
      this.client.application?.id;
    if (!applicationId) {
      throw new Error('Cannot deploy commands: missing Discord applicationId.');
    }
    const guildId = overrides?.guildId ?? this.options.deploy?.guildId;
    const rest = overrides?.rest ?? this.options.deploy?.rest;
    const extraPayloads = overrides?.extraPayloads ?? this.options.deploy?.extraPayloads;

    return deployCommands(this.manager, {
      token,
      applicationId,
      ...(guildId ? { guildId } : {}),
      ...(rest ? { rest } : {}),
      ...(extraPayloads ? { extraPayloads } : {}),
    });
  }

  /**
   * Registers all configured plugins, attaches `LumenManager`, wires `ClientReady`
   * auto-deployment and graceful shutdown signals, and logs into Discord.
   */
  public async start(startOptions: BotStartOptions = {}): Promise<this> {
    if (this.started) {
      return this;
    }
    this.started = true;
    this.stopping = false;

    // 1. Register static plugins + directory auto-loaded plugins
    for (const entry of this.queuedPlugins) {
      await this.manager.register(entry.plugin, entry.options);
    }
    this.queuedPlugins.length = 0;

    if (this.options.pluginsDir) {
      await this.loadPlugins(this.options.pluginsDir);
    }

    // 2. Attach LumenManager to the client
    this.manager.attach();

    const token = startOptions.token ?? this.options.token;

    // 3. Handle ready hook + optional auto-deployment
    const handleReady = async (readyClient: Client): Promise<void> => {
      try {
        const deployCfg = this.options.deploy;
        if (deployCfg && deployCfg.enabled !== false) {
          const appId = deployCfg.applicationId ?? readyClient.application?.id;
          if (!token && !deployCfg.rest) {
            this.logger.warn('Skipping auto-deploy: missing bot token.');
          } else if (!appId) {
            this.logger.warn('Skipping auto-deploy: missing applicationId.');
          } else {
            const res = await deployCommands(this.manager, {
              token: token ?? 'mock-token',
              applicationId: appId,
              ...(deployCfg.guildId ? { guildId: deployCfg.guildId } : {}),
              ...(deployCfg.rest ? { rest: deployCfg.rest } : {}),
              ...(deployCfg.extraPayloads ? { extraPayloads: deployCfg.extraPayloads } : {}),
            });
            this.logger.info(
              `Deployed ${res.count} slash commands (${res.scope}${res.guildId ? ` ${res.guildId}` : ''}).`,
            );
            if (deployCfg.onDeployed) {
              await deployCfg.onDeployed(res);
            }
          }
        }

        if (this.options.onReady) {
          await this.options.onReady(readyClient, this);
        }
      } catch (error) {
        this.logger.error('Error during bot ready lifecycle', error);
      }
    };

    if (typeof this.client.isReady === 'function' && this.client.isReady()) {
      await handleReady(this.client);
    } else {
      const readyEvent = Events?.ClientReady ?? 'ready';
      this.client.once(readyEvent, (readyClient: Client) => {
        void handleReady(readyClient);
      });
    }

    // 4. Install graceful shutdown handlers (unless disabled)
    if (this.options.gracefulShutdown !== false) {
      const signals: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];
      for (const signal of signals) {
        const handler = () => {
          this.logger.info(`Received ${signal}, shutting down gracefully...`);
          void this.stop().finally(() => {
            process.exit(0);
          });
        };
        process.on(signal, handler);
        this.signalHandlers.push({ signal, handler });
      }
    }

    // 5. Log in to Discord unless explicitly skipped
    if (!startOptions.skipLogin) {
      if (!token) {
        throw new Error(
          'Missing Discord bot token. Pass `token` to createBot() or bot.start(token), or pass `{ skipLogin: true }` for offline testing.',
        );
      }
      await this.client.login(token);
    }

    return this;
  }

  /**
   * Gracefully shuts down the bot: removes signal handlers, unloads all plugins
   * and disposers, destroys the Discord client, and runs `onShutdown`.
   */
  public async stop(): Promise<void> {
    if (this.stopping) {
      return;
    }
    this.stopping = true;

    for (const { signal, handler } of this.signalHandlers) {
      process.off(signal, handler);
    }
    this.signalHandlers = [];

    try {
      await this.manager.detach();
    } catch (error) {
      this.logger.error('Error while detaching LumenManager', error);
    }

    try {
      if (typeof this.client.destroy === 'function') {
        await this.client.destroy();
      }
    } catch (error) {
      this.logger.error('Error while destroying Discord client', error);
    }

    try {
      if (this.options.onShutdown) {
        await this.options.onShutdown();
      }
    } catch (error) {
      this.logger.error('Error during onShutdown hook', error);
    } finally {
      this.started = false;
    }
  }
}

/**
 * Creates a standalone {@link LumenBot} framework application.
 *
 * Owns the `discord.js` `Client`, plugin registration and directory auto-loading,
 * slash command auto-deployment, and graceful `SIGTERM`/`SIGINT` shutdown.
 */
export function createBot(options?: CreateBotOptions): LumenBot {
  return new LumenBot(options);
}
