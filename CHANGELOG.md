# Changelog

All notable changes to **LumenKit** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.1] - 2027-01-02

### Fixed
- **`.env` Startup Crash**: `createBot({ env: true, deploy: true })` now resolves `DISCORD_BOT_TOKEN`, `DISCORD_APP_ID`, `DISCORD_DEV_GUILD_ID`, and `AUTO_REGISTER_COMMANDS` internally *after* `loadDotEnv()` runs. Removed pre-`.env` `process.env` reads from the `create-app` template, `examples/panel-bot/bot.ts`, `README.md`, and docs.
- **Panel Attachment Pile-Up**: `definePanel()` updates now send `attachments: []` by default (unless `attachments` is explicitly returned by `render`), preventing replaced image files from accumulating on every click.
- **Slow Panel Timeouts**: added `defer: true` and `modalActions` options to `definePanel()` so slow DB/API work defers immediately (`deferReply` / `deferUpdate`) without breaking modal-opening buttons.
- **Retrying a Failed `start()`**: `LumenBot.start()` now rolls back partial state (detaching and removing signal handlers) and leaves `started = false` on failure so callers can safely retry `bot.start()`.
- **Clean Generated Builds & Dev Audit**: excluded `**/*.test.ts` and `**/*.spec.ts` from the generated `create-app` `tsconfig.json`, added an end-to-end `.env`-only generated app boot check to `npm run verify:pack`, and upgraded `vitest` to `^5.1.2` to clear critical dev-dependency audit alerts.

## [0.5.0] - 2027-01-02

### Added
- **Standalone Bot Framework Runtime (`createBot` / `LumenBot`)**: manages the `discord.js` `Client` (least-privilege `GatewayIntentBits.Guilds` default), static `plugins` registration, `pluginsDir` directory auto-discovery, slash command auto-deployment on `ClientReady`, `onReady`/`onShutdown` hooks, and graceful `SIGTERM`/`SIGINT` shutdown.
- **Directory Plugin Auto-Loader**: `loadPluginsFromDirectory(dir)` discovers and loads `LumenPlugin` exports alphabetically while ignoring `.d.ts`, `.map`, and test files.
- **Zero-Dependency `.env` Loader**: `loadDotEnv(filePath?)` loads unset environment variables without overriding existing `process.env` values.
- **CLI App Scaffolder**: `npx @watispro1/lumenkit create-app <name>` (`scaffoldApp`) generates a complete standalone LumenKit bot (`package.json`, `tsconfig.json`, `.env.example`, `src/index.ts` using `createBot()`, and a starter plugin + Vitest test).
- **Framework Rebrand**: updated README, package metadata, and GitHub Pages documentation site to reflect LumenKit as a full TypeScript-first Discord.js v14 bot framework.

## [0.4.0] - 2027-01-02

### Added
- **Interactive Panels (`definePanel`)**: declarative builder for private, tabbed Discord control panels with built-in owner-ID locking in every `customId`, live `loadState()` reload on every click, prebuilt tab bars, select menus, modals (`return { modal }`), and in-place updates.
- **In-Place Update Helper (`safeUpdate`)**: updates buttons, select menus, and modals opened from message components via `interaction.update()` with graceful handling of expired (`10062`) interactions.
- **Panel Testing Mocks**: added native `update`, `deferUpdate`, `showModal`, and `isFromMessage` support to `createMockButtonInteraction`, `createMockSelectInteraction`, and `createMockModalInteraction` in `@watispro1/lumenkit/testing`.

## [0.3.0] - 2026-12-31

### Breaking Changes
- **Atomic Cooldown & Rate-Limit Stores**: replaced `CooldownStore` and `RateLimitStore` `get`/`set` methods with atomic `tryAcquire(...)` to eliminate async race conditions on sharded bots. Added `createMemoryCooldownStore()` and `createMemoryRateLimitStore()`.
- **Strict `onLoad` Failure Rollback**: a throwing `onLoad()` now unregisters the plugin (cleaning up commands, components, events, disposers, and owned services) and rejects `register()` with `PLUGIN_INITIALIZATION_FAILED` so failed `reload()` calls automatically roll back to the previous plugin.

### Fixed
- **CLI Symlink Bug**: split `src/bin.ts` from `src/cli.ts` so `npx @watispro1/lumenkit create-plugin <name>` works when invoked through npm's `node_modules/.bin` symlink.
- **Scoped Package Docs**: replaced all unscoped `npx lumenkit` and `lumenkit/*` references with `@watispro1/lumenkit`.
- **Unhandled Rejection Crash Paths**: attached `.catch()` handlers to client listeners and `emitCustomEvent()`, and wrapped async `prefix()` resolvers and guard denial replies inside `runInErrorBoundary()`.
- **Button Cooldown Bypass**: derived stable component cooldown bucket keys at registration time instead of using dynamic runtime `customId` strings.
- **JSON Store Data Loss & Durability**: deduplicated concurrent initial disk loads (`loadPromise`), refused to overwrite unrelated JSON files, added `fsync` before atomic `rename` with temp-file cleanup, and added per-key generation counters in `CachedConfigStore` to prevent stale cache fills.
- **Per-Guild Config Races & Schema Upgrades**: serialized `setGuildConfig`/`resetGuildConfig` per `plugin+guild`, and made `getGuildConfig` warn and fall back on removed/invalid stored keys instead of crashing reads.
- **Autocomplete & Permission Guards**: autocomplete now evaluates non-deferred guards (returning `[]` on denial without burning cooldowns); deferred guards (`cooldown`/`rateLimit`) run after all other guards pass; permission guards now use channel-resolved `appPermissions` / `channel.permissionsFor(...)` and thread parent NSFW flags.
- **Semver, Collisions, Hot Reload & Builder Validation**: fixed prerelease handling and added compound AND/OR + X-range support in `satisfiesSemver()` (throwing on invalid ranges); rejected duplicate component matchers and reset `/g` regex `lastIndex`; watched parent directory in `createHotReloader()` for atomic editor saves; validated slash builder name matches `command.name`; re-attached detached managers in `getLumenManager()`; added `extraPayloads` to `deployCommands()`; switched internal ephemeral replies to `MessageFlags.Ephemeral`; returned typed `PluginContext<InferConfig<TSchema>>` from `register()` and `reload()`; sent fallback error replies when `deferAndRun()` throws.

## [0.2.0] - 2026-12-31

### Added
- **Explicit Plugin Lifecycle States**: `PluginState` (`'registering' | 'loaded' | 'ready' | 'failed' | 'unloading' | 'unloaded'`) exposed via `manager.getPluginState(name)` and `manager.inspect()` (with `lastError` on initialization failure).
- **Per-Plugin Operation Locking**: serialized lifecycle queue preventing concurrent `register()`, `unregister()`, and `reload()` conflicts.
- **Staged Transactional Reload**: pre-validates replacement plugin, dependencies, and config before unloading the healthy plugin; surfaces `PLUGIN_ROLLBACK_FAILED` if rollback itself fails.
- **Resource Disposal Registry**: `ctx.disposer` (`PluginDisposer`) executes registered cleanup callbacks in LIFO order on unload/reload/detach without aborting on individual failures.
- **Service Ownership**: services registered via `ctx.registerService()` are automatically removed when their owning plugin unloads (while `manager.registerService()` remains manager-scoped, with optional `onDuplicate: 'throw'`).
- **Structured Error System**: `LumenError` and `LumenErrorCode` across lifecycle, dependency, service, and config migration errors.
- **Config Schema Safety**: `JsonFileConfigStore` rejects future schema versions (`CONFIG_FUTURE_SCHEMA_VERSION`) and wraps migration errors/invalid outputs (`CONFIG_MIGRATION_FAILED`).
- **Verification**: lifecycle stress tests, store failure tests, compile-time TypeScript inference tests, and packed npm artifact smoke testing (`npm run verify:pack`) wired into CI.
- **Security Policy**: documented non-sandboxing boundaries, plugin trust model, secret-handling, and storage concurrency guarantees in `SECURITY.md`.

## [0.1.0] - 2026-12-31

### Added
- Published as `@watispro1/lumenkit` on npm with dual ESM/CJS builds and zero runtime dependencies.
- **Plugin Dependencies & Introspection**: semver `dependencies` validation on `register()`, reverse-dependency protection on `unregister()`, and `manager.inspect()`.
- **Typed Service Tokens**: `createServiceToken<T>(name)` for compile-time type-safe cross-plugin service sharing.
- **Interaction Safety Helpers**: `safeReply()` and `deferAndRun()` for handling Discord's 3-second acknowledgement window and expired (`10062`) interactions cleanly.
- **Durable Config Stores** (`@watispro1/lumenkit/stores`):
  - `JsonFileConfigStore` with atomic writes, bulk read/write, and schema version migration hooks.
  - `CachedConfigStore` with configurable TTL and bounded cache size.
- **Command Deployment Helper**: `deployCommands()` for deploying slash and context menu payloads globally or per-guild via Discord REST.
- **Guards & Middleware**: `guildOnly`, `nsfwOnly`, `ownerOnly`, `requirePermissions`, `requireBotPermissions`, `requireRole`, `requireChannel`, `cooldown`, and sliding-window `rateLimit` with silent deny, `skipPluginGuards`, and injectable stores.
- **Prefix Command Mention Support**: `allowMentionPrefix` option on `LumenManagerOptions`.
- **Host Adapters** (`@watispro1/lumenkit/adapters`): vanilla `discord.js`, Sapphire, discordx, Necord (with `onModuleDestroy`), and custom hosts.
- **Offline Testing Mocks** (`@watispro1/lumenkit/testing`): mock client, slash, autocomplete, user/message context menus, buttons, select menus, modals, and prefix messages.
- **CLI Scaffolder**: `npx lumenkit create-plugin <name>` to scaffold a typed plugin + Vitest test file.
- **CI, Release & Docs**: GitHub Actions CI (`typecheck`, `test`, `build`), automated npm release workflow, and mobile-first GitHub Pages documentation site under `docs/`.
