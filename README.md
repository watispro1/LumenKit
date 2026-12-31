# LumenKit

**LumenKit** is a TypeScript-first, modular plugin system for `discord.js` v14 bots. Build drop-in, strongly typed plugins with commands, events, interactive components, guards, validated per-guild configuration, i18n, hot reload, and isolated error boundaries—registering cleanly into vanilla `discord.js`, Sapphire, discordx, Necord, or custom bot hosts.

## Features

- **Type-Safe `definePlugin` API** — Full TypeScript inference for config schemas, commands, events, components, guards, and lifecycle hooks (`strict: true`, zero `any`).
- **Auto Registration** — Slash commands (with autocomplete), User & Message Context Menus, prefix commands with aliases, `ClientEvents` + custom plugin event bus, and buttons / select menus / modals.
- **Typed `customId` Codecs** — Versioned, Discord-safe (≤ 100 chars) parameter encoding and parsing via `createCustomIdCodec`.
- **Middleware Guards** — Composable preconditions: `requirePermissions`, `requireBotPermissions`, `ownerOnly`, `guildOnly`, `nsfwOnly`, `cooldown`, and sliding-window `rateLimit`.
- **Validated Config + Per-Guild Overrides** — Declarative schema with defaults, constraints, custom validators, and pluggable `ConfigStore`.
- **Isolated Error Boundaries** — Plugin failures are caught per-phase (`load`, `ready`, `unload`, `command`, `component`, `event`, `guard`) without crashing the host bot.
- **i18n Ready** — Zero-dependency translator with `{{var}}` interpolation, fallback locales, and Discord `LocalizationMap` generation.
- **Dev-Mode Hot Reload** — Watch plugin files with cache-busted ESM reloads and automatic rollback on failure.
- **Sharding-Aware** — Exposes `ctx.shard` (`isSharded`, `shardIds`, `shardCount`, `shardIdForGuild`).
- **Zero Side-Effects on Import** — Explicit attachment and registration only; dual ESM + CJS build; `discord.js` as the only peer dependency.
- **Offline Unit Testing** — Built-in `lumenkit/testing` mocks to test plugins without a live Discord connection.

## Installation

```bash
npm install lumenkit discord.js
```

## Quick Start

### 1. Define a Plugin

```ts
import {
  cooldown,
  createCustomIdCodec,
  definePlugin,
  guildOnly,
} from 'lumenkit';

const greetButton = createCustomIdCodec('hello/wave', {
  count: 'number',
});

export const helloPlugin = definePlugin({
  name: 'hello',
  version: '1.0.0',
  config: {
    greeting: { type: 'string', default: 'Hello' },
  },
  commands: [
    {
      kind: 'slash',
      name: 'hello',
      description: 'Greet the user',
      guards: [guildOnly(), cooldown({ durationMs: 3000 })],
      async execute({ interaction, plugin }) {
        const cfg = interaction.guildId
          ? await plugin.getGuildConfig(interaction.guildId)
          : plugin.config;
        await interaction.reply(`${cfg.greeting}, ${interaction.user.username}!`);
      },
    },
  ],
  components: [
    {
      kind: 'button',
      customId: greetButton,
      async execute({ interaction, params }) {
        await interaction.reply({ content: `Wave #${params.count}!`, ephemeral: true });
      },
    },
  ],
  onLoad(ctx) {
    ctx.logger.info('Plugin loaded');
  },
});
```

### 2. Register with Your Host Bot

#### Vanilla `discord.js`

```ts
import { Client, GatewayIntentBits } from 'discord.js';
import { createLumen } from 'lumenkit';
import { helloPlugin } from './helloPlugin.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const lumen = createLumen(client, { prefix: '!', ownerIds: ['123456789012345678'] });

await lumen.register(helloPlugin, { config: { greeting: 'Howdy' } });

// Deploy slash & context menu commands via Discord REST:
const commandPayloads = lumen.getSlashCommandPayloads();
```

#### Sapphire (`@sapphire/framework`)

```ts
import { createSapphirePlugin } from 'lumenkit/adapters';

const lumenSapphire = createSapphirePlugin([helloPlugin], { prefix: '!' });
// Invoke lumenSapphire.preLogin.call(sapphireClient) before login
// and lumenSapphire.postLogin.call(sapphireClient) after login.
```

#### discordx

```ts
import { attachToDiscordx } from 'lumenkit/adapters';

await attachToDiscordx(discordxClient, [helloPlugin], { prefix: '!' });
```

#### Necord / NestJS

```ts
import { Client } from 'discord.js';
import { createNecordProvider } from 'lumenkit/adapters';

@Module({
  providers: [createNecordProvider(Client, [helloPlugin], { prefix: '!' })],
})
export class AppModule {}
```

#### Custom Host (`registerPlugin`)

```ts
import { registerPlugin } from 'lumenkit/adapters';

await registerPlugin(clientOrHost, helloPlugin);
```

## Offline Unit Testing

Test plugins in Vitest/Jest with zero Discord network connections:

```ts
import { createLumen } from 'lumenkit';
import { createMockClient, createMockSlashInteraction, createSilentLogger } from 'lumenkit/testing';
import { helloPlugin } from './helloPlugin.js';

const client = createMockClient({ ready: true });
const lumen = createLumen(client, { logger: createSilentLogger() });
await lumen.register(helloPlugin);

const { interaction, replies } = createMockSlashInteraction('hello');
await lumen.handleInteraction(interaction);
// replies[0].payload => "Hello, TestUser!"
```

## Scripts

```bash
npm run typecheck   # Strict TypeScript check
npm run test        # Run Vitest unit suite
npm run build       # Dual ESM/CJS + .d.ts build via tsup
```

## License

MIT
