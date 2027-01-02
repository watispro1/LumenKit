// Core plugin factory & helpers
export {
  defineCommand,
  defineComponent,
  defineCustomEvent,
  defineEvent,
  defineGuard,
  defineMessageCommand,
  definePlugin,
  definePrefixCommand,
  defineSlashCommand,
  defineUserCommand,
  isLumenPlugin,
  type PluginConfigOf,
} from './definePlugin.js';

// Standalone bot framework runtime & manager
export {
  createBot,
  loadDotEnv,
  loadPluginsFromDirectory,
  LumenBot,
  type BotDeployOptions,
  type BotStartOptions,
  type CreateBotOptions,
} from './bot.js';
export { createLumen, LumenManager } from './manager.js';

// Config system & durable stores
export {
  ConfigValidationError,
  MemoryConfigStore,
  resolveConfig,
  resolveStoredConfig,
  validatePartialConfig,
} from './config.js';
export {
  CachedConfigStore,
  JsonFileConfigStore,
  type CachedConfigStoreOptions,
  type ConfigMigrationFn,
  type JsonFileConfigStoreOptions,
} from './stores/index.js';

// Command deployment helper
export {
  deployCommands,
  type DeployCommandsOptions,
  type DeployCommandsResult,
  type RestClientLike,
} from './deploy.js';

// Loaders
export { CommandLoader, type CommandLoaderOptions } from './loaders/commands.js';
export { ComponentLoader, type ComponentLoaderOptions } from './loaders/components.js';
export { EventLoader, type EventLoaderOptions } from './loaders/events.js';

// Guards / Preconditions
export {
  buildGuardContextFromAutocomplete,
  buildGuardContextFromInteraction,
  buildGuardContextFromMessage,
  composeGuards,
  guildOnly,
  nsfwOnly,
  ownerOnly,
  requireBotPermissions,
  requireChannel,
  requirePermissions,
  requireRole,
  runGuards,
} from './guards/permissions.js';
export {
  cooldown,
  createMemoryCooldownStore,
  createMemoryRateLimitStore,
  rateLimit,
  type CooldownOptions,
  type CooldownScope,
  type CooldownStore,
  type RateLimitOptions,
  type RateLimitStore,
} from './guards/cooldown.js';

// Utilities
export {
  buildCustomId,
  createCustomIdCodec,
  MAX_CUSTOM_ID_LENGTH,
  parseCustomId,
  type CreateCustomIdCodecOptions,
} from './utils/customId.js';
export {
  createConsoleLogger,
  createPluginContext,
  getShardInfo,
  runInErrorBoundary,
  type CreatePluginContextParams,
  type ErrorBoundaryOptions,
} from './utils/context.js';
export { createI18n } from './utils/i18n.js';
export {
  createPluginDisposer,
  type DisposeCallback,
  type PluginDisposer,
} from './utils/disposer.js';
export {
  isLumenError,
  LumenError,
  type LumenErrorCode,
  type LumenErrorOptions,
} from './errors.js';
export {
  createServiceToken,
  resolveServiceKey,
  SERVICE_TOKEN_SYMBOL,
  type ServiceToken,
} from './utils/services.js';
export {
  compareSemver,
  parseSemver,
  satisfiesSemver,
  type ParsedSemver,
} from './utils/semver.js';
export {
  deferAndRun,
  safeReply,
  safeUpdate,
  type DeferAndRunOptions,
  type SafeReplyPayload,
  type UpdatableInteractionLike,
} from './utils/interaction.js';
export {
  definePanel,
  type DefinedPanel,
  type DefinePanelOptions,
  type PanelActionContext,
  type PanelCodecs,
  type PanelIdHelpers,
  type PanelInteractionMeta,
  type PanelLoadStateContext,
  type PanelModalContext,
  type PanelRenderContext,
  type PanelRenderOutput,
  type PanelSelectContext,
  type PanelTabDefinition,
  type PanelTransitionResult,
} from './panel.js';

// Dev-mode hot reload
export {
  createHotReloader,
  type HotReloader,
  type HotReloaderOptions,
} from './hotReload.js';

// Host adapters
export {
  attachToDiscordx,
  createNecordProvider,
  createSapphirePlugin,
  getLumenManager,
  LUMEN_MANAGER_TOKEN,
  registerPlugin,
  type DiscordxClientLike,
  type LumenHostTarget,
  type NecordProviderDescriptor,
  type SapphireClientLike,
  type SapphireLumenPluginDescriptor,
} from './adapters/index.js';

// Shared types & brand symbol
export {
  LUMEN_PLUGIN_SYMBOL,
  type AnyComponentDefinition,
  type ArrayConfigField,
  type AutocompleteContext,
  type BooleanConfigField,
  type ClientEventDefinition,
  type CommandDefinition,
  type ComponentContext,
  type ComponentDefinition,
  type ComponentInteractionMap,
  type ComponentKind,
  type ComponentMatcher,
  type ConfigField,
  type ConfigSchema,
  type ConfigStore,
  type CustomEventDefinition,
  type CustomIdCodec,
  type CustomIdParamSchema,
  type CustomIdParamType,
  type EnumConfigField,
  type EventDefinition,
  type Guard,
  type GuardContext,
  type GuardResult,
  type I18nTranslator,
  type InferConfig,
  type InferConfigFieldValue,
  type InferCustomIdParams,
  type InferPrimitive,
  type LocaleDictionaries,
  type LogLevel,
  type LumenLogger,
  type LumenManagerLike,
  type LumenManagerOptions,
  type LumenPlugin,
  type LumenPluginOptions,
  type MessageContextCommandContext,
  type MessageContextCommandDefinition,
  type NumberConfigField,
  type PluginContext,
  type PluginErrorContext,
  type PluginInspection,
  type PluginState,
  type PrefixCommandContext,
  type PrefixCommandDefinition,
  type RegisterPluginOptions,
  type ShardInfo,
  type SlashCommandBuilderLike,
  type SlashCommandContext,
  type SlashCommandDefinition,
  type StringConfigField,
  type TranslationBundle,
  type UserContextCommandContext,
  type UserContextCommandDefinition,
} from './types.js';
