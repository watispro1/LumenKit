# LumenKit

> **Status: v0.5.1 — Discord.js v14 Bot Framework**  
> **Docs:** https://watispro1.github.io/LumenKit/

**LumenKit** is a TypeScript-first, modular **Discord.js v14 bot framework**. Boot a complete bot in one call with `createBot()`—with plugin auto-discovery, slash command auto-deployment, graceful shutdown, interactive tabbed panels (`definePanel`), composable guards, validated per-guild configuration, durable stores, i18n, hot reload, and isolated error boundaries. Every plugin you build can also drop into existing vanilla `discord.js`, Sapphire, discordx, or Necord bots.

## Why LumenKit?

- **Standalone Bot Framework** — `createBot()` manages your `discord.js` `Client`, least-privilege intents, `.env` loading, directory plugin auto-discovery (`pluginsDir`), slash command deployment on ready, and `SIGTERM`/`SIGINT` graceful shutdown.
- **Modular Plugin Architecture** — Organize features as isolated plugins (`definePlugin`) with strict TypeScript inference (`strict: true`, zero `any`), explicit lifecycle states, semver dependencies, service tokens, and resource disposers.
- **Interactive Panels (`definePanel` & `safeUpdate`)** — Build ephemeral, owner-locked tabbed control panels with in-place message updates, dropdowns, modals, and live state reloads on every click.
- **Commands, Events & Components** — Slash commands (with `autocomplete`), User & Message Context Menus, prefix commands (with aliases and optional mention-as-prefix), `ClientEvents` + custom plugin event bus, and buttons / select menus / modals.
- **Typed `customId` Codecs** — Versioned, Discord-safe (≤ 100 chars) parameter encoding and parsing via `createCustomIdCodec`.
- **Middleware Guards** — Composable preconditions (`guildOnly`, `nsfwOnly`, `ownerOnly`, `requirePermissions`, `requireBotPermissions`, `requireRole`, `requireChannel`, `cooldown`, `rateLimit`) with silent deny, plugin-level defaults (`skipPluginGuards` opt-out), and atomic injectable stores for sharded bots.
- **Validated Config & Durable Stores** — Declarative schema with defaults, constraints, custom validators, per-guild overrides, plus `MemoryConfigStore`, atomic `JsonFileConfigStore` (with schema version migrations & bulk ops), and TTL `CachedConfigStore` (`@watispro1/lumenkit/stores`).
- **Isolated Error Boundaries & Resource Disposal** — Explicit lifecycle states, `PluginDisposer` cleanup, and per-phase error isolation without crashing the bot.
- **CLI Scaffolder & Dev-Mode Hot Reload** — `npx @watispro1/lumenkit create-app <name>`, `npx @watispro1/lumenkit create-plugin <name>`, and `createHotReloader()` with automatic rollback.
- **Zero Runtime Dependencies** — `discord.js` is the only required peer dependency. Dual ESM + CJS build.
- **Offline Unit Testing** — Built-in `@watispro1/lumenkit/testing` mocks (including `update`, `deferUpdate`, `showModal`, and `isFromMessage`) to test bots, plugins, and panels with zero Discord connection.

## Installation

```bash
npm install @watispro1/lumenkit discord.js
```

Requires **Node.js ≥ 20** (22+ recommended) and **discord.js ≥ 14.16.0**.

## Quick Start

### 1. Scaffold a Bot App (or a Plugin)

```bash
# Scaffold a complete standalone LumenKit bot
npx @watispro1/lumenkit create-app my-bot

# Or add a new typed plugin + test inside an existing project
npx @watispro1/lumenkit create-plugin welcome --dir ./src/plugins
```

### 2. Boot Your Bot with `createBot()`

```ts
import { GatewayIntentBits } from 'discord.js';
import { createBot } from '@watispro1/lumenkit';
import { helloPlugin } from './plugins/hello.plugin.js';

// Loads .env and reads DISCORD_BOT_TOKEN, DISCORD_DEV_GUILD_ID,
// DISCORD_APP_ID, and AUTO_REGISTER_COMMANDS automatically.
const bot = createBot({
  env: true,
  intents: [GatewayIntentBits.Guilds],
  plugins: [helloPlugin],
  // Or auto-discover every plugin module from a folder:
  // pluginsDir: './dist/plugins',
  deploy: true,
  onReady(client) {
    console.log(`Online as ${client.user?.tag}`);
  },
});

await bot.start();
```

Or define a plugin directly:

```ts
import {
  cooldown,
  createCustomIdCodec,
  defineComponent,
  definePlugin,
  guildOnly,
} from '@watispro1/lumenkit';

const greetButton = createCustomIdCodec('hello/wave', {
  count: 'number',
});

export const helloPlugin = definePlugin({
  name: 'hello',
  version: '1.0.0',
  config: {
    greeting: { type: 'string', default: 'Hello' },
  },
  guards: [guildOnly()],
  commands: [
    {
      kind: 'slash',
      name: 'hello',
      description: 'Greet the user',
      guards: [cooldown({ durationMs: 3_000 })],
      async execute({ interaction, plugin }) {
        const cfg = interaction.guildId
          ? await plugin.getGuildConfig(interaction.guildId)
          : plugin.config;
        await interaction.reply(`${cfg.greeting}, ${interaction.user.username}!`);
      },
    },
  ],
  components: [
    defineComponent({
      kind: 'button',
      customId: greetButton,
      async execute({ interaction, params }) {
        await interaction.reply({
          content: `Wave #${params.count}!`,
          flags: MessageFlags.Ephemeral,
        });
      },
    }),
  ],
  onLoad(ctx) {
    ctx.logger.info('Plugin loaded');
  },
});
```

### 2. Attach to Your Host & Deploy Commands

```ts
import { Client, GatewayIntentBits } from 'discord.js';
import {
  CachedConfigStore,
  JsonFileConfigStore,
  createLumen,
  deployCommands,
} from '@watispro1/lumenkit';
import { helloPlugin } from './helloPlugin.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const configStore = new CachedConfigStore({
  store: new JsonFileConfigStore({ filePath: './data/guild-config.json' }),
  ttlMs: 60_000,
});

const lumen = createLumen(client, {
  prefix: '!',
  allowMentionPrefix: true,
  ownerIds: ['123456789012345678'],
  configStore,
});

await lumen.register(helloPlugin, { config: { greeting: 'Howdy' } });

await deployCommands(lumen, {
  token: process.env.DISCORD_TOKEN!,
  applicationId: process.env.DISCORD_APP_ID!,
  guildId: process.env.DEV_GUILD_ID, // omit for global deployment
});

await client.login(process.env.DISCORD_TOKEN);
```

## Core Guides

### Plugin Lifecycle
1. **`onLoad(ctx)`** — Runs immediately after registration succeeds and commands/events/components are bound.
2. **`onReady(ctx)`** — Runs once when the Discord.js client emits `ready` (or immediately if `client.isReady()` is already `true`).
3. **`onUnload(ctx)`** — Runs during `unregister(name)`, `reload(name, next)`, or `detach()`.
4. **`onError(error, info, ctx)`** — Invoked when any phase (`load`, `ready`, `unload`, `command`, `autocomplete`, `event`, `component`, `guard`) throws, isolating failures to that plugin.

### Guards & Silent vs Reply Denials
Guards return `{ ok: true }` or `{ ok: false, reason, code?, retryAfterMs?, ephemeral?, silent? }`:
- **Reply deny (default):** LumenKit replies ephemerally on interactions (or replies to prefix messages) unless `onGuardDenied` is customized.
- **Silent deny (`silent: true`):** Execution stops without sending any reply (ideal for passive filters or prefix-only guards).
- **Plugin-level default guards:** Declare `guards: [...]` on `definePlugin(...)` to protect every command/component; opt out individually with `skipPluginGuards: true`.
- **Sharded cooldowns/rate limits:** Pass a custom `CooldownStore` or `RateLimitStore` (e.g., Redis) to `cooldown({ store })` / `rateLimit({ store })`.

### `customId` Codec Rules
`createCustomIdCodec(prefix, schema, { version })` produces `lk:<prefix>:v<version>[:<p1>:<p2>...]`:
- `prefix` must be non-empty and must not contain `:`.
- `version` must be a positive integer (defaults to `1`); mismatched versions cleanly return `null` on `parse()`.
- String values are URI-encoded; booleans serialize as `1`/`0`.
- Throws immediately if the built ID exceeds Discord's **100-character** `customId` limit.

### Context Shapes
- **`PluginContext<TConfig>`**: `pluginName`, `client`, `manager`, `config`, `getGuildConfig`, `setGuildConfig`, `resetGuildConfig`, `i18n`, `logger`, `shard`, `getService`, `registerService`, `emit`.
- **`SlashCommandContext<TConfig>`**: `interaction`, `plugin`, `t(key, params?)`.
- **`PrefixCommandContext<TConfig>`**: `message`, `args`, `invokedAs`, `prefix`, `plugin`, `t(key, params?)`.
- **`ComponentContext<TKind, TParams, TConfig>`**: `interaction`, `params`, `match?`, `plugin`, `t(key, params?)`.

## Host Adapters (`@watispro1/lumenkit/adapters`)

- **Vanilla `discord.js`:** `createLumen(client, options)` or `registerPlugin(client, plugin)`
- **Sapphire (`@sapphire/framework`):** `createSapphirePlugin([plugin], options)` (`preLogin` / `postLogin`)
- **discordx:** `await attachToDiscordx(discordxClient, [plugin], options)`
- **Necord / NestJS:** `createNecordProvider(Client, [plugin], options)` (includes `onModuleDestroy()` cleanup)
- **Custom Host:** Call `manager.attach()`, `manager.register(plugin)`, or forward events directly to `manager.handleInteraction(i)` / `manager.handleMessage(m)`.

## Examples

- [examples/basic-plugin](./examples/basic-plugin) — Starter greeting plugin with slash + prefix commands, typed button, i18n, and guards.
- [examples/moderation-plugin](./examples/moderation-plugin) — Realistic moderation plugin with autocomplete, message context menu, typed modal, permission guards, and custom events.

## Offline Unit Testing (`@watispro1/lumenkit/testing`)

```ts
import { createLumen } from '@watispro1/lumenkit';
import {
  createMockAutocompleteInteraction,
  createMockClient,
  createMockSlashInteraction,
  createSilentLogger,
} from '@watispro1/lumenkit/testing';
import { helloPlugin } from './helloPlugin.js';

const client = createMockClient({ ready: true });
const lumen = createLumen(client, { logger: createSilentLogger() });
await lumen.register(helloPlugin);

const { interaction, replies } = createMockSlashInteraction('hello');
await lumen.handleInteraction(interaction);
```

## Scripts

```bash
npm run typecheck      # Strict TypeScript check
npm test               # Run Vitest unit suite
npm run build          # Dual ESM/CJS + .d.ts build via tsup
npm run prepublishOnly # clean -> typecheck -> test -> build
```

## License

MIT
