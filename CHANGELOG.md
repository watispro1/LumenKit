# Changelog

All notable changes to **LumenKit** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
