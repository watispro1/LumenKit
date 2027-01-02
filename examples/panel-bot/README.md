# LumenKit Panel Bot Example

Demonstrates a complete standalone Discord bot powered by `@watispro1/lumenkit`:

- `createBot()` with `.env` loading (`env: true`), slash command auto-deployment, and graceful `SIGTERM`/`SIGINT` shutdown
- `definePanel()` with tabbed navigation (`Counter`, `Settings`), owner-locked buttons, a `StringSelectMenu` dropdown, a `ModalBuilder` popup, and in-place `safeUpdate()` refreshes

## Running

1. Set `DISCORD_BOT_TOKEN` (and optionally `DISCORD_DEV_GUILD_ID` for instant guild sync) in `.env`.
2. In your own project, replace `../../src/index.js` imports with `'@watispro1/lumenkit'`.
3. Run with Node + `tsx` or compile with `tsc`.
