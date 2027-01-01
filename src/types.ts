import type {
  AutocompleteInteraction,
  ButtonInteraction,
  ChannelSelectMenuInteraction,
  ChatInputCommandInteraction,
  Client,
  ClientEvents,
  LocalizationMap,
  MentionableSelectMenuInteraction,
  Message,
  MessageContextMenuCommandInteraction,
  ModalSubmitInteraction,
  PermissionResolvable,
  RESTPostAPIApplicationCommandsJSONBody,
  RoleSelectMenuInteraction,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
  StringSelectMenuInteraction,
  UserContextMenuCommandInteraction,
  UserSelectMenuInteraction,
} from 'discord.js';
import type { PluginDisposer } from './utils/disposer.js';
import type { ServiceToken } from './utils/services.js';

// ---------------------------------------------------------------------------
// Configuration Schema & Inference
// ---------------------------------------------------------------------------

/**
 * Primitive string configuration field.
 */
export interface StringConfigField {
  readonly type: 'string';
  /** Default value when not supplied by the host or guild override. */
  readonly default?: string;
  /** Whether the field must be provided if no default exists. */
  readonly required?: boolean;
  /** Human-readable description for docs and dashboards. */
  readonly description?: string;
  /** Minimum string length. */
  readonly minLength?: number;
  /** Maximum string length. */
  readonly maxLength?: number;
  /** Optional regex pattern the value must match. */
  readonly pattern?: RegExp;
  /** Optional custom validation predicate returning an error message or `true`. */
  readonly validate?: (value: string) => boolean | string;
}

/**
 * Numeric configuration field.
 */
export interface NumberConfigField {
  readonly type: 'number';
  readonly default?: number;
  readonly required?: boolean;
  readonly description?: string;
  /** Minimum allowed value (inclusive). */
  readonly min?: number;
  /** Maximum allowed value (inclusive). */
  readonly max?: number;
  /** When true, only integer values are accepted. */
  readonly integer?: boolean;
  readonly validate?: (value: number) => boolean | string;
}

/**
 * Boolean configuration field.
 */
export interface BooleanConfigField {
  readonly type: 'boolean';
  readonly default?: boolean;
  readonly required?: boolean;
  readonly description?: string;
  readonly validate?: (value: boolean) => boolean | string;
}

/**
 * Enumerated string choice configuration field.
 */
export interface EnumConfigField<TValues extends readonly [string, ...string[]] = readonly [string, ...string[]]> {
  readonly type: 'enum';
  /** Allowed string values. */
  readonly choices: TValues;
  readonly default?: TValues[number];
  readonly required?: boolean;
  readonly description?: string;
  readonly validate?: (value: TValues[number]) => boolean | string;
}

/**
 * Array configuration field holding homogeneous primitive items.
 */
export interface ArrayConfigField<TItem extends 'string' | 'number' | 'boolean' = 'string' | 'number' | 'boolean'> {
  readonly type: 'array';
  /** Element primitive type. */
  readonly items: TItem;
  readonly default?: ReadonlyArray<InferPrimitive<TItem>>;
  readonly required?: boolean;
  readonly description?: string;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly validate?: (value: ReadonlyArray<InferPrimitive<TItem>>) => boolean | string;
}

/** Maps a primitive type tag to its TypeScript type. */
export type InferPrimitive<T extends 'string' | 'number' | 'boolean'> = T extends 'string'
  ? string
  : T extends 'number'
    ? number
    : boolean;

/**
 * Union of all supported configuration field definitions.
 */
export type ConfigField =
  | StringConfigField
  | NumberConfigField
  | BooleanConfigField
  | EnumConfigField<readonly [string, ...string[]]>
  | ArrayConfigField<'string'>
  | ArrayConfigField<'number'>
  | ArrayConfigField<'boolean'>;

/**
 * A record mapping configuration keys to their {@link ConfigField} descriptors.
 */
export type ConfigSchema = Readonly<Record<string, ConfigField>>;

/** Infers the resolved runtime value type of a single {@link ConfigField}. */
export type InferConfigFieldValue<F extends ConfigField> = F extends StringConfigField
  ? string
  : F extends NumberConfigField
    ? number
    : F extends BooleanConfigField
      ? boolean
      : F extends EnumConfigField<infer TValues>
        ? TValues[number]
        : F extends ArrayConfigField<infer TItem>
          ? ReadonlyArray<InferPrimitive<TItem>>
          : never;

/** Determines whether a field is always defined after defaults/validation. */
type IsRequiredField<F extends ConfigField> = F extends { readonly default: infer D }
  ? D extends undefined
    ? F extends { readonly required: true }
      ? true
      : false
    : true
  : F extends { readonly required: true }
    ? true
    : false;

/**
 * Infers the strongly typed configuration object from a {@link ConfigSchema}.
 */
export type InferConfig<TSchema extends ConfigSchema> = {
  readonly [K in keyof TSchema as IsRequiredField<TSchema[K]> extends true ? K : never]: InferConfigFieldValue<
    TSchema[K]
  >;
} & {
  readonly [K in keyof TSchema as IsRequiredField<TSchema[K]> extends true ? never : K]?: InferConfigFieldValue<
    TSchema[K]
  >;
};

/**
 * Pluggable persistence backend for per-guild configuration overrides.
 */
export interface ConfigStore {
  /** Retrieves stored overrides for a given plugin and guild. */
  get(pluginName: string, guildId: string): Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined;
  /** Saves overrides for a given plugin and guild. */
  set(pluginName: string, guildId: string, values: Record<string, unknown>): Promise<void> | void;
  /** Deletes overrides for a given plugin and guild. */
  delete(pluginName: string, guildId: string): Promise<void> | void;
}

// ---------------------------------------------------------------------------
// Logger & Sharding
// ---------------------------------------------------------------------------

/** Log severity levels used by {@link LumenLogger}. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Structured logger interface injected into plugins and manager internals.
 */
export interface LumenLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, error?: unknown, meta?: Record<string, unknown>): void;
  /** Creates a child logger scoped to a plugin or subsystem name. */
  child?(scope: string): LumenLogger;
}

/**
 * Sharding metadata and helpers exposed on {@link PluginContext}.
 */
export interface ShardInfo {
  /** True when the Discord.js client is running under a ShardClientUtil. */
  readonly isSharded: boolean;
  /** IDs of shards owned by this process (empty when unsharded). */
  readonly shardIds: readonly number[];
  /** Total shard count across the bot (1 when unsharded). */
  readonly shardCount: number;
  /** Computes the shard ID responsible for a given guild snowflake. */
  shardIdForGuild(guildId: string): number;
}

// ---------------------------------------------------------------------------
// i18n
// ---------------------------------------------------------------------------

/** Flat dictionary mapping translation keys to localized templates. */
export type TranslationBundle = Readonly<Record<string, string>>;

/** Map of BCP-47 / Discord locale codes to translation bundles. */
export type LocaleDictionaries = Readonly<Record<string, TranslationBundle>>;

/**
 * Translation helper bound to a plugin's i18n dictionaries.
 */
export interface I18nTranslator {
  /** Default fallback locale code (e.g. `'en-US'`). */
  readonly defaultLocale: string;
  /** Translates `key` for `locale`, interpolating `{{var}}` placeholders. */
  t(key: string, params?: Readonly<Record<string, string | number | boolean>>, locale?: string): string;
  /** Builds a Discord `LocalizationMap` for a given translation key across all loaded locales. */
  toLocalizationMap(key: string): LocalizationMap;
  /** Returns all registered locale codes. */
  locales(): readonly string[];
}

// ---------------------------------------------------------------------------
// CustomId Codec
// ---------------------------------------------------------------------------

/** Supported parameter field types in a typed {@link CustomIdCodec}. */
export type CustomIdParamType = 'string' | 'number' | 'boolean';

/** Schema describing ordered positional parameters encoded into a Discord `customId`. */
export type CustomIdParamSchema = Readonly<Record<string, CustomIdParamType>>;

/** Infers the decoded parameter object from a {@link CustomIdParamSchema}. */
export type InferCustomIdParams<T extends CustomIdParamSchema> = {
  readonly [K in keyof T]: InferPrimitive<T[K]>;
};

/**
 * Typed encoder/decoder for Discord component and modal `customId` strings.
 */
export interface CustomIdCodec<TParams extends Record<string, string | number | boolean> = Record<string, never>> {
  /** Namespace prefix (e.g. `'poll:vote'`). */
  readonly prefix: string;
  /** Schema version included in the serialized ID. */
  readonly version: number;
  /** Encodes typed parameters into a Discord-safe `customId` (<= 100 chars). */
  build(params: TParams): string;
  /** Parses a `customId`, returning typed parameters or `null` if it does not match. */
  parse(customId: string): TParams | null;
  /** Type-safe match check without throwing. */
  matches(customId: string): boolean;
}

// ---------------------------------------------------------------------------
// Guards / Preconditions
// ---------------------------------------------------------------------------

/** Result returned by a {@link Guard}. */
export type GuardResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      /** Human-readable denial message. */
      readonly reason: string;
      /** Machine-readable failure code (e.g. `'COOLDOWN'`, `'MISSING_PERMISSIONS'`). */
      readonly code?: string;
      /** Optional retry delay in milliseconds (e.g. for cooldowns / rate limits). */
      readonly retryAfterMs?: number;
      /** Hint for whether command/component replies should be ephemeral. */
      readonly ephemeral?: boolean;
      /** When true, LumenKit suppresses the default denial reply (silent deny). */
      readonly silent?: boolean;
    };

/**
 * Normalized context passed into every {@link Guard}.
 * Works uniformly across slash commands, context menus, prefix commands, and components.
 */
export interface GuardContext<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  /** The triggering plugin context. */
  readonly plugin: PluginContext<TConfig>;
  /** Name of the command or component being guarded. */
  readonly targetName: string;
  /** Kind of target being executed. */
  readonly targetKind: 'command' | 'component';
  /** Discord user ID of the actor. */
  readonly userId: string;
  /** Guild ID if executed inside a guild, or `null` in DMs. */
  readonly guildId: string | null;
  /** Channel ID if available. */
  readonly channelId: string | null;
  /** Whether the channel is marked NSFW. */
  readonly isNsfwChannel: boolean;
  /** Role IDs held by the guild member (empty outside guilds). */
  readonly memberRoleIds: readonly string[];
  /** Member permissions bitfield helper when in a guild. */
  readonly memberHasPermissions: (permissions: PermissionResolvable) => boolean;
  /** Bot member permissions bitfield helper when in a guild. */
  readonly botHasPermissions: (permissions: PermissionResolvable) => boolean;
  /** Underlying Discord.js interaction, when triggered by an interaction. */
  readonly interaction?:
    | ChatInputCommandInteraction
    | UserContextMenuCommandInteraction
    | MessageContextMenuCommandInteraction
    | ButtonInteraction
    | StringSelectMenuInteraction
    | UserSelectMenuInteraction
    | RoleSelectMenuInteraction
    | ChannelSelectMenuInteraction
    | MentionableSelectMenuInteraction
    | ModalSubmitInteraction;
  /** Underlying Discord.js message, when triggered by a prefix command. */
  readonly message?: Message;
}

/**
 * Middleware-style precondition that can allow or deny execution.
 */
export interface Guard<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  /** Descriptive guard name used in diagnostics and error logs. */
  readonly name: string;
  /**
   * When true, this guard runs after all non-deferred guards pass and is skipped
   * on autocomplete interactions (used by `cooldown` and `rateLimit`).
   */
  readonly deferred?: boolean;
  /** Evaluates whether execution may proceed. */
  check(ctx: GuardContext<TConfig>): Promise<GuardResult> | GuardResult;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** Builder types accepted for slash command definitions. */
export type SlashCommandBuilderLike =
  | SlashCommandBuilder
  | SlashCommandOptionsOnlyBuilder
  | SlashCommandSubcommandsOnlyBuilder
  | Omit<SlashCommandBuilder, 'addSubcommand' | 'addSubcommandGroup'>;

/** Context passed to a slash command's `execute` handler. */
export interface SlashCommandContext<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly interaction: ChatInputCommandInteraction;
  readonly plugin: PluginContext<TConfig>;
  /** Shorthand translator pre-bound to `interaction.locale`. */
  readonly t: (key: string, params?: Readonly<Record<string, string | number | boolean>>) => string;
}

/** Context passed to a slash command's `autocomplete` handler. */
export interface AutocompleteContext<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly interaction: AutocompleteInteraction;
  readonly plugin: PluginContext<TConfig>;
}

/** Slash (`ChatInput`) command definition. */
export interface SlashCommandDefinition<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly kind: 'slash';
  /** Command name (must match builder name if a builder is provided). */
  readonly name: string;
  /** Command description (required when not supplying a `builder`). */
  readonly description: string;
  /** Optional discord.js `SlashCommandBuilder` for rich options/subcommands. */
  readonly builder?: SlashCommandBuilderLike;
  /** Optional name localizations (or auto-populated from i18n keys). */
  readonly nameLocalizations?: LocalizationMap;
  /** Optional description localizations (or auto-populated from i18n keys). */
  readonly descriptionLocalizations?: LocalizationMap;
  /** Preconditions evaluated before `execute`. */
  readonly guards?: readonly Guard<TConfig>[];
  /** When true, skips plugin-level default guards for this command. */
  readonly skipPluginGuards?: boolean;
  /** Executes the slash command. */
  execute(ctx: SlashCommandContext<TConfig>): Promise<void> | void;
  /** Optional autocomplete handler for options with autocomplete enabled. */
  autocomplete?(ctx: AutocompleteContext<TConfig>): Promise<void> | void;
}

/** Context passed to a User Context Menu command. */
export interface UserContextCommandContext<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly interaction: UserContextMenuCommandInteraction;
  readonly plugin: PluginContext<TConfig>;
  readonly t: (key: string, params?: Readonly<Record<string, string | number | boolean>>) => string;
}

/** User Context Menu command definition. */
export interface UserContextCommandDefinition<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly kind: 'user';
  readonly name: string;
  readonly nameLocalizations?: LocalizationMap;
  readonly guards?: readonly Guard<TConfig>[];
  /** When true, skips plugin-level default guards for this command. */
  readonly skipPluginGuards?: boolean;
  execute(ctx: UserContextCommandContext<TConfig>): Promise<void> | void;
}

/** Context passed to a Message Context Menu command. */
export interface MessageContextCommandContext<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly interaction: MessageContextMenuCommandInteraction;
  readonly plugin: PluginContext<TConfig>;
  readonly t: (key: string, params?: Readonly<Record<string, string | number | boolean>>) => string;
}

/** Message Context Menu command definition. */
export interface MessageContextCommandDefinition<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly kind: 'message';
  readonly name: string;
  readonly nameLocalizations?: LocalizationMap;
  readonly guards?: readonly Guard<TConfig>[];
  /** When true, skips plugin-level default guards for this command. */
  readonly skipPluginGuards?: boolean;
  execute(ctx: MessageContextCommandContext<TConfig>): Promise<void> | void;
}

/** Context passed to a prefix (message-based) command. */
export interface PrefixCommandContext<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly message: Message;
  /** Whitespace-split arguments following the command name. */
  readonly args: readonly string[];
  /** Matched command name or alias. */
  readonly invokedAs: string;
  /** Resolved prefix that triggered the command. */
  readonly prefix: string;
  readonly plugin: PluginContext<TConfig>;
  readonly t: (key: string, params?: Readonly<Record<string, string | number | boolean>>) => string;
}

/** Prefix (text message) command definition. */
export interface PrefixCommandDefinition<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  readonly kind: 'prefix';
  readonly name: string;
  readonly description?: string;
  readonly aliases?: readonly string[];
  readonly guards?: readonly Guard<TConfig>[];
  /** When true, skips plugin-level default guards for this command. */
  readonly skipPluginGuards?: boolean;
  execute(ctx: PrefixCommandContext<TConfig>): Promise<void> | void;
}

/**
 * Union of all command types supported by LumenKit.
 */
export type CommandDefinition<TConfig extends Record<string, unknown> = Record<string, unknown>> =
  | SlashCommandDefinition<TConfig>
  | UserContextCommandDefinition<TConfig>
  | MessageContextCommandDefinition<TConfig>
  | PrefixCommandDefinition<TConfig>;

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** Discord.js `ClientEvents` listener definition. */
export interface ClientEventDefinition<
  K extends keyof ClientEvents = keyof ClientEvents,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly source?: 'client';
  readonly event: K;
  readonly once?: boolean;
  execute(ctx: PluginContext<TConfig>, ...args: ClientEvents[K]): Promise<void> | void;
}

/** Custom plugin-to-plugin event bus listener definition. */
export interface CustomEventDefinition<
  TPayload = unknown,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly source: 'custom';
  readonly event: string;
  readonly once?: boolean;
  execute(ctx: PluginContext<TConfig>, payload: TPayload): Promise<void> | void;
}

/**
 * Union of client and custom event definitions.
 */
export type EventDefinition<TConfig extends Record<string, unknown> = Record<string, unknown>> =
  | ClientEventDefinition<keyof ClientEvents, TConfig>
  | CustomEventDefinition<unknown, TConfig>;

// ---------------------------------------------------------------------------
// Components (Buttons, Selects, Modals)
// ---------------------------------------------------------------------------

/** Maps component kind to its corresponding Discord.js interaction type. */
export interface ComponentInteractionMap {
  readonly button: ButtonInteraction;
  readonly stringSelect: StringSelectMenuInteraction;
  readonly userSelect: UserSelectMenuInteraction;
  readonly roleSelect: RoleSelectMenuInteraction;
  readonly channelSelect: ChannelSelectMenuInteraction;
  readonly mentionableSelect: MentionableSelectMenuInteraction;
  readonly modal: ModalSubmitInteraction;
}

/** Supported interactive component kinds. */
export type ComponentKind = keyof ComponentInteractionMap;

/**
 * Matcher used to route an incoming component or modal `customId`.
 */
export type ComponentMatcher<TParams extends Record<string, string | number | boolean> = Record<string, never>> =
  | string
  | RegExp
  | CustomIdCodec<TParams>;

/** Context passed to a component's `execute` handler. */
export interface ComponentContext<
  TKind extends ComponentKind = ComponentKind,
  TParams extends Record<string, string | number | boolean> = Record<string, never>,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly interaction: ComponentInteractionMap[TKind];
  /** Typed parameters decoded from `customId` (or `{}` for string/RegExp matchers). */
  readonly params: TParams;
  /** RegExp match groups when matched via a `RegExp`. */
  readonly match?: RegExpExecArray;
  readonly plugin: PluginContext<TConfig>;
  readonly t: (key: string, params?: Readonly<Record<string, string | number | boolean>>) => string;
}

/**
 * Interactive component or modal handler definition.
 */
export interface ComponentDefinition<
  TKind extends ComponentKind = ComponentKind,
  TParams extends Record<string, string | number | boolean> = Record<string, string | number | boolean>,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Component interaction kind. */
  readonly kind: TKind;
  /** Exact prefix string, `RegExp`, or typed {@link CustomIdCodec}. */
  readonly customId: ComponentMatcher<TParams>;
  /** Optional descriptive name for logging and diagnostics. */
  readonly name?: string;
  /** Preconditions evaluated before `execute`. */
  readonly guards?: readonly Guard<TConfig>[];
  /** When true, skips plugin-level default guards for this component. */
  readonly skipPluginGuards?: boolean;
  /** Executes when a matching component interaction arrives. */
  execute(ctx: ComponentContext<TKind, TParams, TConfig>): Promise<void> | void;
}

/**
 * Discriminated union of all component definitions for automatic interaction
 * narrowing inside `definePlugin({ components: [...] })`.
 */
export type AnyComponentDefinition<TConfig extends Record<string, unknown> = Record<string, unknown>> =
  | ComponentDefinition<'button', Record<string, string | number | boolean>, TConfig>
  | ComponentDefinition<'stringSelect', Record<string, string | number | boolean>, TConfig>
  | ComponentDefinition<'userSelect', Record<string, string | number | boolean>, TConfig>
  | ComponentDefinition<'roleSelect', Record<string, string | number | boolean>, TConfig>
  | ComponentDefinition<'channelSelect', Record<string, string | number | boolean>, TConfig>
  | ComponentDefinition<'mentionableSelect', Record<string, string | number | boolean>, TConfig>
  | ComponentDefinition<'modal', Record<string, string | number | boolean>, TConfig>;

// ---------------------------------------------------------------------------
// Plugin & Context
// ---------------------------------------------------------------------------

/**
 * Explicit runtime lifecycle state of a plugin managed by `LumenManager`.
 */
export type PluginState = 'registering' | 'loaded' | 'ready' | 'failed' | 'unloading' | 'unloaded';

/** Error context passed to `onError` hooks and error boundaries. */
export interface PluginErrorContext {
  /** Name of the plugin where the error originated. */
  readonly pluginName: string;
  /** Lifecycle or execution phase where the error occurred. */
  readonly phase: 'load' | 'ready' | 'unload' | 'disposal' | 'command' | 'autocomplete' | 'event' | 'component' | 'guard';
  /** Optional target identifier (command name, event name, customId, etc.). */
  readonly target?: string;
}

/**
 * Runtime context injected into plugin hooks, commands, events, components, and guards.
 */
export interface PluginContext<TConfig extends Record<string, unknown> = Record<string, unknown>> {
  /** Unique plugin name. */
  readonly pluginName: string;
  /** Attached Discord.js client. */
  readonly client: Client;
  /** Owning {@link LumenManagerLike} instance. */
  readonly manager: LumenManagerLike;
  /** Validated global plugin configuration. */
  readonly config: Readonly<TConfig>;
  /** Resolves the merged (global + guild override) configuration for a guild. */
  getGuildConfig(guildId: string): Promise<Readonly<TConfig>>;
  /** Updates per-guild configuration overrides (validated against the plugin schema). */
  setGuildConfig(guildId: string, overrides: Partial<TConfig>): Promise<Readonly<TConfig>>;
  /** Clears per-guild configuration overrides. */
  resetGuildConfig(guildId: string): Promise<void>;
  /** Plugin-scoped i18n translator. */
  readonly i18n: I18nTranslator;
  /** Plugin-scoped structured logger. */
  readonly logger: LumenLogger;
  /** Sharding metadata for the attached client. */
  readonly shard: ShardInfo;
  /** Standardized LIFO resource disposal registry cleaned up automatically on unload. */
  readonly disposer: PluginDisposer;
  /** Retrieves a shared service registered by any plugin or the host. */
  getService<TService>(key: string | ServiceToken<TService>): TService | undefined;
  /** Registers a plugin-owned shared service (automatically removed when the plugin unloads). */
  registerService<TService>(key: string | ServiceToken<TService>, service: TService): void;
  /** Emits a custom event on the LumenKit event bus. */
  emit(event: string, payload?: unknown): void;
}

/**
 * Structured metadata snapshot for a registered plugin returned by `manager.inspect()`.
 */
export interface PluginInspection {
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  /** Explicit runtime lifecycle state (`'loaded'`, `'ready'`, `'failed'`, etc.). */
  readonly state: PluginState;
  readonly ready: boolean;
  /** Present when the plugin entered the `'failed'` state during initialization. */
  readonly lastError?: unknown;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly commands: {
    readonly slash: readonly string[];
    readonly user: readonly string[];
    readonly message: readonly string[];
    readonly prefix: readonly string[];
  };
  readonly componentCount: number;
  readonly eventCount: number;
}

/**
 * Minimal interface of `LumenManager` exposed on {@link PluginContext} to avoid circular imports.
 */
export interface LumenManagerLike {
  readonly client: Client;
  readonly ownerIds: readonly string[];
  hasPlugin(name: string): boolean;
  getPluginState(name: string): PluginState;
  listPlugins(): readonly string[];
  inspect(): readonly PluginInspection[];
  getService<TService>(key: string | ServiceToken<TService>): TService | undefined;
  registerService<TService>(key: string | ServiceToken<TService>, service: TService): void;
  emitCustomEvent(event: string, payload?: unknown): void;
  getSlashCommandPayloads(): RESTPostAPIApplicationCommandsJSONBody[];
}

/**
 * Input options accepted by {@link definePlugin}.
 */
export interface LumenPluginOptions<TSchema extends ConfigSchema = Record<string, never>> {
  /** Unique plugin identifier (lowercase kebab-case recommended, e.g. `'moderation'`). */
  readonly name: string;
  /** Semantic version string (e.g. `'1.0.0'`). */
  readonly version?: string;
  /** Human-readable summary of what the plugin provides. */
  readonly description?: string;
  /** Optional sibling plugin dependencies mapped to semver ranges (e.g. `{ core: '^1.0.0' }`). */
  readonly dependencies?: Readonly<Record<string, string>>;
  /** Typed configuration schema with defaults and validation rules. */
  readonly config?: TSchema;
  /** Commands registered by this plugin (slash, context menu, prefix). */
  readonly commands?: readonly CommandDefinition<InferConfig<TSchema>>[];
  /** Client and custom event listeners registered by this plugin. */
  readonly events?: readonly EventDefinition<InferConfig<TSchema>>[];
  /** Interactive component and modal handlers registered by this plugin. */
  readonly components?: readonly AnyComponentDefinition<InferConfig<TSchema>>[];
  /** Plugin-wide guards applied to all commands and components in this plugin. */
  readonly guards?: readonly Guard<InferConfig<TSchema>>[];
  /** Optional i18n dictionaries keyed by locale (e.g. `{ 'en-US': { ... }, 'es-ES': { ... } }`). */
  readonly i18n?: LocaleDictionaries;
  /** Default locale for this plugin's i18n dictionaries (defaults to `'en-US'`). */
  readonly defaultLocale?: string;
  /** Invoked when the plugin is registered and loaded. */
  onLoad?(ctx: PluginContext<InferConfig<TSchema>>): Promise<void> | void;
  /** Invoked when the Discord.js client is ready (or immediately if already ready). */
  onReady?(ctx: PluginContext<InferConfig<TSchema>>): Promise<void> | void;
  /** Invoked when the plugin is unregistered or reloaded. */
  onUnload?(ctx: PluginContext<InferConfig<TSchema>>): Promise<void> | void;
  /** Optional plugin-level error boundary handler. */
  onError?(error: unknown, info: PluginErrorContext, ctx: PluginContext<InferConfig<TSchema>>): Promise<void> | void;
}

/** Brand symbol used to identify validated LumenKit plugin instances at runtime. */
export const LUMEN_PLUGIN_SYMBOL: unique symbol = Symbol.for('lumenkit.plugin');

/**
 * Immutable, typed plugin definition produced by {@link definePlugin}.
 */
export interface LumenPlugin<TSchema extends ConfigSchema = ConfigSchema> extends LumenPluginOptions<TSchema> {
  readonly [LUMEN_PLUGIN_SYMBOL]: true;
  readonly version: string;
}

/**
 * Options for configuring a `LumenManager` instance.
 */
export interface LumenManagerOptions {
  /** Prefix (or async resolver) for text-based prefix commands. Defaults to `'!'`. */
  readonly prefix?: string | ((message: Message) => Promise<string | null> | string | null);
  /** When true, mentioning the bot (`@BotName cmd`) also triggers prefix commands. Defaults to `false`. */
  readonly allowMentionPrefix?: boolean;
  /** Bot owner Discord user IDs used by the `ownerOnly` guard. */
  readonly ownerIds?: readonly string[];
  /** Persistence store for per-guild config overrides. Defaults to in-memory store. */
  readonly configStore?: ConfigStore;
  /** Custom logger implementation. Defaults to a console-backed logger. */
  readonly logger?: LumenLogger;
  /** Default locale fallback across plugins. Defaults to `'en-US'`. */
  readonly defaultLocale?: string;
  /**
   * Custom handler invoked when a guard denies execution.
   * When omitted, LumenKit replies ephemerally on interactions or replies to prefix messages.
   */
  readonly onGuardDenied?: (
    result: Extract<GuardResult, { readonly ok: false }>,
    ctx: GuardContext,
  ) => Promise<void> | void;
  /**
   * Global fallback error handler when a plugin error occurs (called after plugin's `onError`).
   */
  readonly onError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
}

/**
 * Registration options passed when calling `manager.register(plugin, options)`.
 */
export interface RegisterPluginOptions<TSchema extends ConfigSchema = ConfigSchema> {
  /** Initial global configuration values overriding schema defaults. */
  readonly config?: Partial<InferConfig<TSchema>>;
}
