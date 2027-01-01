import type { Client } from 'discord.js';
import { LumenManager } from '../manager.js';
import type {
  ConfigSchema,
  LumenManagerOptions,
  LumenPlugin,
  PluginContext,
  RegisterPluginOptions,
} from '../types.js';

const clientManagers = new WeakMap<Client, LumenManager>();

/**
 * Retrieves an existing {@link LumenManager} attached to a Discord.js `Client`,
 * or creates and attaches one using `options`.
 */
export function getLumenManager(client: Client, options?: LumenManagerOptions): LumenManager {
  let manager = clientManagers.get(client);
  if (!manager || !manager.isAttached) {
    manager = new LumenManager(client, options).attach();
    clientManagers.set(client, manager);
  }
  return manager;
}

/**
 * Minimal duck-typed host contract for custom bots, discordx, TSCord, or Spraxium.
 */
export type LumenHostTarget =
  | LumenManager
  | Client
  | { readonly client: Client }
  | { registerPlugin<TSchema extends ConfigSchema>(plugin: LumenPlugin<TSchema>, options?: RegisterPluginOptions<TSchema>): Promise<unknown> | unknown };

function isCustomPluginHost(
  host: LumenHostTarget,
): host is {
  registerPlugin<TSchema extends ConfigSchema>(
    plugin: LumenPlugin<TSchema>,
    options?: RegisterPluginOptions<TSchema>,
  ): Promise<unknown> | unknown;
} {
  return 'registerPlugin' in host && typeof host.registerPlugin === 'function';
}

/**
 * Universal drop-in registration helper that works with:
 * - a {@link LumenManager}
 * - a vanilla `discord.js` `Client`
 * - any host exposing `{ client: Client }` (discordx, TSCord, Spraxium, etc.)
 * - any custom bot exposing `registerPlugin(plugin)`
 */
export async function registerPlugin<TSchema extends ConfigSchema>(
  host: LumenHostTarget,
  plugin: LumenPlugin<TSchema>,
  options?: RegisterPluginOptions<TSchema> & { readonly managerOptions?: LumenManagerOptions },
): Promise<PluginContext<Record<string, unknown>> | unknown> {
  if (host instanceof LumenManager) {
    return host.register(plugin, options);
  }

  if (isCustomPluginHost(host)) {
    return host.registerPlugin(plugin, options);
  }

  const client = 'client' in host ? host.client : host;
  const manager = getLumenManager(client, options?.managerOptions);
  return manager.register(plugin, options);
}

// ---------------------------------------------------------------------------
// Sapphire Framework Adapter (zero runtime dependency on @sapphire/framework)
// ---------------------------------------------------------------------------

/** Minimal duck-typed shape of a `@sapphire/framework` `SapphireClient`. */
export interface SapphireClientLike extends Client {
  readonly stores?: unknown;
}

/** Minimal Sapphire Plugin descriptor compatible with `SapphireClient.plugins.use(...)`. */
export interface SapphireLumenPluginDescriptor {
  readonly name: string;
  readonly preLogin: (this: SapphireClientLike) => Promise<void>;
  readonly postLogin: (this: SapphireClientLike) => Promise<void>;
}

/**
 * Creates a `@sapphire/framework` compatible plugin object without requiring
 * `@sapphire/framework` as a runtime dependency.
 *
 * @example
 * ```ts
 * import { SapphireClient } from '@sapphire/framework';
 * import { createSapphirePlugin } from '@watispro1/lumenkit/adapters';
 *
 * const lumenSapphire = createSapphirePlugin([myPlugin], { prefix: '!' });
 * // Call lumenSapphire.preLogin.call(client) before client.login(token)
 * // or wire into Sapphire's PluginHook.PreLogin / PostLogin.
 * ```
 */
export function createSapphirePlugin(
  plugins: readonly LumenPlugin[],
  options?: LumenManagerOptions,
): SapphireLumenPluginDescriptor {
  return {
    name: 'LumenKitSapphirePlugin',
    async preLogin(this: SapphireClientLike): Promise<void> {
      const manager = getLumenManager(this, options);
      for (const plugin of plugins) {
        if (!manager.hasPlugin(plugin.name)) {
          await manager.register(plugin);
        }
      }
    },
    async postLogin(this: SapphireClientLike): Promise<void> {
      const manager = getLumenManager(this, options);
      await manager.notifyReady();
    },
  };
}

// ---------------------------------------------------------------------------
// discordx Adapter (zero runtime dependency on discordx)
// ---------------------------------------------------------------------------

/** Minimal duck-typed shape of a `discordx` `Client`. */
export interface DiscordxClientLike extends Client {
  readonly botId?: string;
}

/**
 * Attaches LumenKit to a `discordx` `Client` and registers the supplied plugins.
 * LumenKit coexists peacefully with discordx's `@Slash` / `@On` decorators:
 * interactions not owned by LumenKit fall through untouched.
 */
export async function attachToDiscordx(
  client: DiscordxClientLike,
  plugins: readonly LumenPlugin[],
  options?: LumenManagerOptions,
): Promise<LumenManager> {
  const manager = getLumenManager(client, options);
  for (const plugin of plugins) {
    await manager.register(plugin);
  }
  return manager;
}

// ---------------------------------------------------------------------------
// Necord / NestJS Adapter (zero runtime dependency on necord / @nestjs/common)
// ---------------------------------------------------------------------------

/** Injection token for retrieving the `LumenManager` in NestJS / Necord modules. */
export const LUMEN_MANAGER_TOKEN = 'LUMENKIT_MANAGER';

/**
 * NestJS / Necord-compatible factory provider descriptor.
 */
export interface NecordProviderDescriptor {
  readonly provide: string;
  readonly inject: readonly unknown[];
  useFactory(client: Client): Promise<LumenManager>;
}

/**
 * Creates a NestJS / Necord factory provider that binds a {@link LumenManager}
 * to the injected Discord.js `Client`, registers the provided plugins, and
 * implements NestJS's `onModuleDestroy()` lifecycle hook so plugins unload
 * cleanly on shutdown.
 *
 * @example
 * ```ts
 * import { Client } from 'discord.js';
 * import { createNecordProvider } from '@watispro1/lumenkit/adapters';
 *
 * @Module({
 *   providers: [createNecordProvider(Client, [myPlugin], { prefix: '!' })],
 * })
 * export class AppModule {}
 * ```
 */
export function createNecordProvider(
  clientToken: unknown,
  plugins: readonly LumenPlugin[],
  options?: LumenManagerOptions,
): NecordProviderDescriptor {
  return {
    provide: LUMEN_MANAGER_TOKEN,
    inject: [clientToken],
    async useFactory(client: Client): Promise<LumenManager & { onModuleDestroy(): Promise<void> }> {
      const manager = getLumenManager(client, options);
      for (const plugin of plugins) {
        if (!manager.hasPlugin(plugin.name)) {
          await manager.register(plugin);
        }
      }
      return Object.assign(manager, {
        async onModuleDestroy(): Promise<void> {
          await manager.detach();
        },
      });
    },
  };
}
