# Changelog

All notable changes to **LumenKit** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Durable Config Stores** (`lumenkit/stores`):
  - `JsonFileConfigStore` with atomic writes, bulk read/write, and schema version migration hooks.
  - `CachedConfigStore` with configurable TTL and bounded cache size.
- **Command Deployment Helper**: `deployCommands()` for deploying slash and context menu payloads globally or per-guild via Discord REST.
- **Guards & Middleware Enhancements**:
  - `requireRole` and `requireChannel` built-in guards.
  - Silent guard denial support (`silent: true` on `GuardResult`).
  - Injectable `CooldownStore` / `RateLimitStore` for shared sharded/multi-process state.
  - `skipPluginGuards` option on individual commands and components.
- **Prefix Command Mention Support**: `allowMentionPrefix` option on `LumenManagerOptions`.
- **Necord Lifecycle Support**: `createNecordProvider` participates in NestJS `onModuleDestroy` cleanup.
- **Offline Testing Mocks** (`lumenkit/testing`): added `createMockAutocompleteInteraction`, `createMockMessageContextInteraction`, and role/channel helpers.
- **CLI Scaffolder**: `npx lumenkit create-plugin <name>` to scaffold a typed plugin + Vitest test file.
- **Examples**: self-contained `examples/basic-plugin` and a new `examples/moderation-plugin` covering autocomplete, context menus, modals, and config validation.
- **CI & Docs**: GitHub Actions CI workflow (`typecheck`, `test`, `build`), repository hygiene docs, and a dedicated GitHub Pages documentation site under `docs/`.

## [0.1.0] - 2026-12-30

### Added
- Initial release of LumenKit (`definePlugin`, `createLumen`, `LumenManager`).
- Command, event, and component loaders (slash, context menu, prefix, buttons, selects, modals).
- Typed `createCustomIdCodec` with versioning and Discord 100-character enforcement.
- Built-in guards (`guildOnly`, `nsfwOnly`, `ownerOnly`, `requirePermissions`, `requireBotPermissions`, `cooldown`, `rateLimit`).
- Validated configuration schemas with per-guild overrides (`MemoryConfigStore`).
- Zero-dependency i18n translator with `LocalizationMap` export.
- Isolated per-phase error boundaries, sharding metadata, and dev-mode `HotReloader`.
- Host adapters (`lumenkit/adapters`) for vanilla `discord.js`, Sapphire, discordx, Necord, and custom hosts.
- Offline testing harness (`lumenkit/testing`).
