import type { ClientEvents } from 'discord.js';
import {
  LUMEN_PLUGIN_SYMBOL,
  type ClientEventDefinition,
  type CommandDefinition,
  type ComponentDefinition,
  type ComponentKind,
  type ConfigSchema,
  type CustomEventDefinition,
  type Guard,
  type InferConfig,
  type LumenPlugin,
  type LumenPluginOptions,
  type MessageContextCommandDefinition,
  type PrefixCommandDefinition,
  type SlashCommandDefinition,
  type UserContextCommandDefinition,
} from './types.js';

/**
 * Defines a type-safe LumenKit plugin with full TypeScript inference for
 * configuration, commands, events, components, guards, and lifecycle hooks.
 *
 * Has zero side-effects: the returned plugin object is inert until explicitly
 * registered with a {@link LumenManager} or host adapter.
 *
 * @example
 * ```ts
 * export const helloPlugin = definePlugin({
 *   name: 'hello',
 *   version: '1.0.0',
 *   config: {
 *     greeting: { type: 'string', default: 'Hello' },
 *   },
 *   commands: [
 *     {
 *       kind: 'slash',
 *       name: 'hello',
 *       description: 'Say hello',
 *       async execute({ interaction, plugin }) {
 *         await interaction.reply(`${plugin.config.greeting}, ${interaction.user.username}!`);
 *       },
 *     },
 *   ],
 * });
 * ```
 */
export function definePlugin<const TSchema extends ConfigSchema = Record<string, never>>(
  options: LumenPluginOptions<TSchema>,
): LumenPlugin<TSchema> {
  if (!options.name || options.name.trim().length === 0) {
    throw new Error('LumenKit: plugin "name" must be a non-empty string.');
  }
  if (options.name.includes('::')) {
    throw new Error(`LumenKit: plugin name "${options.name}" must not contain "::".`);
  }

  for (const cmd of options.commands ?? []) {
    if (cmd.kind === 'slash' && cmd.builder) {
      const builderJson = cmd.builder.toJSON();
      if (builderJson.name !== cmd.name) {
        throw new Error(
          `LumenKit: slash command "${cmd.name}" in plugin "${options.name}" does not match builder name "${builderJson.name}".`,
        );
      }
    }
  }

  return Object.freeze({
    ...options,
    version: options.version ?? '0.0.0',
    [LUMEN_PLUGIN_SYMBOL]: true as const,
  });
}

/**
 * Type guard that checks whether an unknown value is a {@link LumenPlugin}
 * created by {@link definePlugin}.
 */
export function isLumenPlugin(value: unknown): value is LumenPlugin {
  return (
    typeof value === 'object' &&
    value !== null &&
    LUMEN_PLUGIN_SYMBOL in value &&
    (value as Record<PropertyKey, unknown>)[LUMEN_PLUGIN_SYMBOL] === true
  );
}

/**
 * Helper for defining a standalone slash command with full type inference.
 */
export function defineSlashCommand<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  command: Omit<SlashCommandDefinition<TConfig>, 'kind'>,
): SlashCommandDefinition<TConfig> {
  return { ...command, kind: 'slash' };
}

/**
 * Helper for defining a standalone User Context Menu command.
 */
export function defineUserCommand<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  command: Omit<UserContextCommandDefinition<TConfig>, 'kind'>,
): UserContextCommandDefinition<TConfig> {
  return { ...command, kind: 'user' };
}

/**
 * Helper for defining a standalone Message Context Menu command.
 */
export function defineMessageCommand<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  command: Omit<MessageContextCommandDefinition<TConfig>, 'kind'>,
): MessageContextCommandDefinition<TConfig> {
  return { ...command, kind: 'message' };
}

/**
 * Helper for defining a standalone prefix (text message) command.
 */
export function definePrefixCommand<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  command: Omit<PrefixCommandDefinition<TConfig>, 'kind'>,
): PrefixCommandDefinition<TConfig> {
  return { ...command, kind: 'prefix' };
}

/**
 * Generic helper for defining any command kind.
 */
export function defineCommand<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  command: CommandDefinition<TConfig>,
): CommandDefinition<TConfig> {
  return command;
}

/**
 * Helper for defining a strongly typed Discord.js `ClientEvents` listener.
 */
export function defineEvent<
  K extends keyof ClientEvents,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
>(definition: Omit<ClientEventDefinition<K, TConfig>, 'source'>): ClientEventDefinition<K, TConfig> {
  return { ...definition, source: 'client' };
}

/**
 * Helper for defining a custom LumenKit event bus listener.
 */
export function defineCustomEvent<
  TPayload = unknown,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
>(definition: Omit<CustomEventDefinition<TPayload, TConfig>, 'source'>): CustomEventDefinition<TPayload, TConfig> {
  return { ...definition, source: 'custom' };
}

/**
 * Helper for defining an interactive component or modal handler with typed `customId` params.
 */
export function defineComponent<
  TKind extends ComponentKind,
  TParams extends Record<string, string | number | boolean> = Record<string, never>,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
>(
  definition: ComponentDefinition<TKind, TParams, TConfig>,
): ComponentDefinition<TKind, TParams, TConfig> {
  return definition;
}

/**
 * Helper for defining a reusable guard / precondition.
 */
export function defineGuard<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  guard: Guard<TConfig>,
): Guard<TConfig> {
  return guard;
}

/**
 * Convenience type alias to extract a plugin's inferred config type from a schema.
 */
export type PluginConfigOf<TSchema extends ConfigSchema> = InferConfig<TSchema>;
