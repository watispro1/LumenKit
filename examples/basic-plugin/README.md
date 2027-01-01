# Basic Plugin Example

A minimal LumenKit plugin demonstrating typed configuration, slash + prefix commands, a typed `customId` button, i18n, cooldown/guild guards, and lifecycle hooks.

## Running Standalone

1. Copy this folder into your project (or install dependencies inside it):
   ```bash
   npm install
   ```
2. Replace `'../../src/index.js'` imports in `plugin.ts` and `bot.ts` with `'@watispro1/lumenkit'`.
3. Provide a Discord bot token and call `startBot(process.env.DISCORD_TOKEN!)`.
