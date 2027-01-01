import {
  ApplicationCommandType,
  ContextMenuCommandBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type Message,
  type MessageContextMenuCommandInteraction,
  type RESTPostAPIApplicationCommandsJSONBody,
  type UserContextMenuCommandInteraction,
} from 'discord.js';
import { LumenError } from '../errors.js';
import {
  buildGuardContextFromAutocomplete,
  buildGuardContextFromInteraction,
  buildGuardContextFromMessage,
  runGuards,
} from '../guards/permissions.js';
import { runInErrorBoundary } from '../utils/context.js';
import type {
  CommandDefinition,
  Guard,
  GuardContext,
  GuardResult,
  LumenLogger,
  MessageContextCommandDefinition,
  PluginContext,
  PluginErrorContext,
  PrefixCommandDefinition,
  SlashCommandDefinition,
  UserContextCommandDefinition,
} from '../types.js';

interface RegisteredCommandEntry<TDef extends CommandDefinition = CommandDefinition> {
  readonly pluginName: string;
  readonly definition: TDef;
  readonly pluginContext: PluginContext;
  readonly pluginGuards: readonly Guard[];
  readonly onPluginError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
}

/**
 * Options for {@link CommandLoader}.
 */
export interface CommandLoaderOptions {
  readonly prefix: string | ((message: Message) => Promise<string | null> | string | null);
  /** When true, mentioning the bot (`@BotName cmd`) also triggers prefix commands. */
  readonly allowMentionPrefix?: boolean;
  /** Optional getter returning the bot's user ID for mention-as-prefix matching. */
  readonly getBotUserId?: () => string | undefined;
  readonly logger: LumenLogger;
  readonly onGuardDenied?: (
    result: Extract<GuardResult, { readonly ok: false }>,
    ctx: GuardContext,
  ) => Promise<void> | void;
  readonly onManagerError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
}

/**
 * Manages registration, dispatch, guard evaluation, error boundaries, and REST
 * payload generation for slash, context menu, and prefix commands.
 */
export class CommandLoader {
  private readonly slashCommands = new Map<string, RegisteredCommandEntry<SlashCommandDefinition>>();
  private readonly userCommands = new Map<string, RegisteredCommandEntry<UserContextCommandDefinition>>();
  private readonly messageCommands = new Map<string, RegisteredCommandEntry<MessageContextCommandDefinition>>();
  private readonly prefixCommands = new Map<string, RegisteredCommandEntry<PrefixCommandDefinition>>();
  private readonly prefixAliases = new Map<string, string>();

  constructor(private readonly options: CommandLoaderOptions) {}

  /** Registers all commands belonging to a plugin. */
  registerPluginCommands(
    pluginName: string,
    commands: readonly CommandDefinition[],
    pluginContext: PluginContext,
    pluginGuards: readonly Guard[],
    onPluginError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void,
  ): void {
    for (const command of commands) {
      switch (command.kind) {
        case 'slash': {
          if (this.slashCommands.has(command.name)) {
            throw new LumenError({
              code: 'COMMAND_COLLISION',
              pluginName,
              phase: 'load',
              target: command.name,
              message: `LumenKit: slash command "/${command.name}" is already registered by plugin "${this.slashCommands.get(command.name)?.pluginName}".`,
            });
          }
          this.slashCommands.set(command.name, {
            pluginName,
            definition: command,
            pluginContext,
            pluginGuards,
            onPluginError,
          });
          break;
        }
        case 'user': {
          if (this.userCommands.has(command.name)) {
            throw new LumenError({
              code: 'COMMAND_COLLISION',
              pluginName,
              phase: 'load',
              target: command.name,
              message: `LumenKit: user context command "${command.name}" is already registered by plugin "${this.userCommands.get(command.name)?.pluginName}".`,
            });
          }
          this.userCommands.set(command.name, {
            pluginName,
            definition: command,
            pluginContext,
            pluginGuards,
            onPluginError,
          });
          break;
        }
        case 'message': {
          if (this.messageCommands.has(command.name)) {
            throw new LumenError({
              code: 'COMMAND_COLLISION',
              pluginName,
              phase: 'load',
              target: command.name,
              message: `LumenKit: message context command "${command.name}" is already registered by plugin "${this.messageCommands.get(command.name)?.pluginName}".`,
            });
          }
          this.messageCommands.set(command.name, {
            pluginName,
            definition: command,
            pluginContext,
            pluginGuards,
            onPluginError,
          });
          break;
        }
        case 'prefix': {
          const lowerName = command.name.toLowerCase();
          if (this.prefixCommands.has(lowerName) || this.prefixAliases.has(lowerName)) {
            throw new LumenError({
              code: 'COMMAND_COLLISION',
              pluginName,
              phase: 'load',
              target: command.name,
              message: `LumenKit: prefix command "${command.name}" is already registered.`,
            });
          }
          this.prefixCommands.set(lowerName, {
            pluginName,
            definition: command,
            pluginContext,
            pluginGuards,
            onPluginError,
          });
          for (const alias of command.aliases ?? []) {
            const lowerAlias = alias.toLowerCase();
            if (this.prefixCommands.has(lowerAlias) || this.prefixAliases.has(lowerAlias)) {
              throw new LumenError({
                code: 'COMMAND_COLLISION',
                pluginName,
                phase: 'load',
                target: alias,
                message: `LumenKit: prefix command alias "${alias}" is already registered.`,
              });
            }
            this.prefixAliases.set(lowerAlias, lowerName);
          }
          break;
        }
      }
    }
  }

  /** Unregisters all commands owned by `pluginName`. */
  unregisterPluginCommands(pluginName: string): void {
    for (const [name, entry] of this.slashCommands) {
      if (entry.pluginName === pluginName) this.slashCommands.delete(name);
    }
    for (const [name, entry] of this.userCommands) {
      if (entry.pluginName === pluginName) this.userCommands.delete(name);
    }
    for (const [name, entry] of this.messageCommands) {
      if (entry.pluginName === pluginName) this.messageCommands.delete(name);
    }
    for (const [name, entry] of this.prefixCommands) {
      if (entry.pluginName === pluginName) {
        this.prefixCommands.delete(name);
        for (const [alias, target] of this.prefixAliases) {
          if (target === name) this.prefixAliases.delete(alias);
        }
      }
    }
  }

  /**
   * Builds Discord REST JSON payloads for all registered slash and context menu commands.
   */
  getApplicationCommandPayloads(): RESTPostAPIApplicationCommandsJSONBody[] {
    const payloads: RESTPostAPIApplicationCommandsJSONBody[] = [];

    for (const entry of this.slashCommands.values()) {
      const def = entry.definition;
      if (def.builder) {
        const json = def.builder.toJSON();
        if (def.nameLocalizations) {
          json.name_localizations = { ...json.name_localizations, ...def.nameLocalizations };
        }
        if (def.descriptionLocalizations) {
          json.description_localizations = {
            ...json.description_localizations,
            ...def.descriptionLocalizations,
          };
        }
        payloads.push(json);
      } else {
        const builder = new SlashCommandBuilder()
          .setName(def.name)
          .setDescription(def.description);
        if (def.nameLocalizations) {
          builder.setNameLocalizations(def.nameLocalizations);
        }
        if (def.descriptionLocalizations) {
          builder.setDescriptionLocalizations(def.descriptionLocalizations);
        }
        payloads.push(builder.toJSON());
      }
    }

    for (const entry of this.userCommands.values()) {
      const builder = new ContextMenuCommandBuilder()
        .setName(entry.definition.name)
        .setType(ApplicationCommandType.User);
      if (entry.definition.nameLocalizations) {
        builder.setNameLocalizations(entry.definition.nameLocalizations);
      }
      payloads.push(builder.toJSON());
    }

    for (const entry of this.messageCommands.values()) {
      const builder = new ContextMenuCommandBuilder()
        .setName(entry.definition.name)
        .setType(ApplicationCommandType.Message);
      if (entry.definition.nameLocalizations) {
        builder.setNameLocalizations(entry.definition.nameLocalizations);
      }
      payloads.push(builder.toJSON());
    }

    return payloads;
  }

  /** Dispatches an incoming Discord.js command or autocomplete interaction. Returns `true` if handled. */
  async handleInteraction(interaction: Interaction): Promise<boolean> {
    if (interaction.isChatInputCommand()) {
      return this.handleSlash(interaction);
    }
    if (interaction.isAutocomplete()) {
      return this.handleAutocomplete(interaction);
    }
    if (interaction.isUserContextMenuCommand()) {
      return this.handleUserContext(interaction);
    }
    if (interaction.isMessageContextMenuCommand()) {
      return this.handleMessageContext(interaction);
    }
    return false;
  }

  /** Dispatches a Discord.js `Message` to matching prefix commands. Returns `true` if handled. */
  async handleMessage(message: Message): Promise<boolean> {
    if (message.author.bot) return false;

    let configuredPrefix: string | null = null;
    if (typeof this.options.prefix === 'function') {
      const prefixRun = await runInErrorBoundary(() => (this.options.prefix as (m: Message) => Promise<string | null> | string | null)(message), {
        info: { pluginName: 'LumenKit', phase: 'command', target: 'prefix-resolver' },
        logger: this.options.logger,
        onManagerError: this.options.onManagerError,
      });
      if (!prefixRun.ok) return false;
      configuredPrefix = prefixRun.value;
    } else {
      configuredPrefix = this.options.prefix;
    }

    let matchedPrefix: string | null = null;
    if (configuredPrefix && message.content.startsWith(configuredPrefix)) {
      matchedPrefix = configuredPrefix;
    } else if (this.options.allowMentionPrefix) {
      const botId = this.options.getBotUserId?.();
      if (botId) {
        const mentionMatch = new RegExp(`^<@!?${botId}>\\s*`).exec(message.content);
        if (mentionMatch) {
          matchedPrefix = mentionMatch[0];
        }
      }
    }

    if (!matchedPrefix) {
      return false;
    }

    const body = message.content.slice(matchedPrefix.length).trim();
    if (body.length === 0) return false;

    const tokens = body.split(/\s+/);
    const invokedAs = tokens[0];
    if (!invokedAs) return false;

    const lower = invokedAs.toLowerCase();
    const resolvedName = this.prefixAliases.get(lower) ?? lower;
    const entry = this.prefixCommands.get(resolvedName);
    if (!entry) return false;

    const args = tokens.slice(1);
    const guardCtx = buildGuardContextFromMessage(message, entry.pluginContext, entry.definition.name);
    const allGuards = [
      ...(entry.definition.skipPluginGuards ? [] : entry.pluginGuards),
      ...(entry.definition.guards ?? []),
    ];

    const guardRun = await runInErrorBoundary(() => runGuards(allGuards, guardCtx), {
      info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
      logger: entry.pluginContext.logger,
      onPluginError: entry.onPluginError,
      onManagerError: this.options.onManagerError,
    });

    if (!guardRun.ok) return true;
    if (!guardRun.value.ok) {
      await runInErrorBoundary(
        () => this.notifyGuardDenied(guardRun.value as Extract<GuardResult, { readonly ok: false }>, guardCtx),
        {
          info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
          logger: entry.pluginContext.logger,
          onPluginError: entry.onPluginError,
          onManagerError: this.options.onManagerError,
        },
      );
      return true;
    }

    const locale = message.guild?.preferredLocale ?? entry.pluginContext.i18n.defaultLocale;
    await runInErrorBoundary(
      () =>
        entry.definition.execute({
          message,
          args,
          invokedAs,
          prefix: matchedPrefix,
          plugin: entry.pluginContext,
          t: (key, params) => entry.pluginContext.i18n.t(key, params, locale),
        }),
      {
        info: { pluginName: entry.pluginName, phase: 'command', target: entry.definition.name },
        logger: entry.pluginContext.logger,
        onPluginError: entry.onPluginError,
        onManagerError: this.options.onManagerError,
      },
    );

    return true;
  }

  private async handleSlash(interaction: ChatInputCommandInteraction): Promise<boolean> {
    const entry = this.slashCommands.get(interaction.commandName);
    if (!entry) return false;

    const guardCtx = buildGuardContextFromInteraction(
      interaction,
      entry.pluginContext,
      entry.definition.name,
      'command',
    );
    const allGuards = [
      ...(entry.definition.skipPluginGuards ? [] : entry.pluginGuards),
      ...(entry.definition.guards ?? []),
    ];

    const guardRun = await runInErrorBoundary(() => runGuards(allGuards, guardCtx), {
      info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
      logger: entry.pluginContext.logger,
      onPluginError: entry.onPluginError,
      onManagerError: this.options.onManagerError,
    });

    if (!guardRun.ok) return true;
    if (!guardRun.value.ok) {
      await runInErrorBoundary(
        () => this.notifyGuardDenied(guardRun.value as Extract<GuardResult, { readonly ok: false }>, guardCtx),
        {
          info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
          logger: entry.pluginContext.logger,
          onPluginError: entry.onPluginError,
          onManagerError: this.options.onManagerError,
        },
      );
      return true;
    }

    await runInErrorBoundary(
      () =>
        entry.definition.execute({
          interaction,
          plugin: entry.pluginContext,
          t: (key, params) => entry.pluginContext.i18n.t(key, params, interaction.locale),
        }),
      {
        info: { pluginName: entry.pluginName, phase: 'command', target: entry.definition.name },
        logger: entry.pluginContext.logger,
        onPluginError: entry.onPluginError,
        onManagerError: this.options.onManagerError,
      },
    );

    return true;
  }

  private async handleAutocomplete(interaction: AutocompleteInteraction): Promise<boolean> {
    const entry = this.slashCommands.get(interaction.commandName);
    if (!entry?.definition.autocomplete) return false;

    // Evaluate non-deferred guards (permissions, ownerOnly, guildOnly, roles, channels)
    // without consuming cooldowns or rate limits.
    const guardCtx = buildGuardContextFromAutocomplete(
      interaction,
      entry.pluginContext,
      entry.definition.name,
    );
    const allGuards = [
      ...(entry.definition.skipPluginGuards ? [] : entry.pluginGuards),
      ...(entry.definition.guards ?? []),
    ].filter((g) => !g.deferred);

    if (allGuards.length > 0) {
      const guardRun = await runInErrorBoundary(() => runGuards(allGuards, guardCtx), {
        info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
        logger: entry.pluginContext.logger,
        onPluginError: entry.onPluginError,
        onManagerError: this.options.onManagerError,
      });

      if (!guardRun.ok || !guardRun.value.ok) {
        await runInErrorBoundary(() => interaction.respond([]), {
          info: { pluginName: entry.pluginName, phase: 'autocomplete', target: entry.definition.name },
          logger: entry.pluginContext.logger,
          onPluginError: entry.onPluginError,
          onManagerError: this.options.onManagerError,
        });
        return true;
      }
    }

    const autocomplete = entry.definition.autocomplete;
    await runInErrorBoundary(
      () => autocomplete({ interaction, plugin: entry.pluginContext }),
      {
        info: { pluginName: entry.pluginName, phase: 'autocomplete', target: entry.definition.name },
        logger: entry.pluginContext.logger,
        onPluginError: entry.onPluginError,
        onManagerError: this.options.onManagerError,
      },
    );

    return true;
  }

  private async handleUserContext(interaction: UserContextMenuCommandInteraction): Promise<boolean> {
    const entry = this.userCommands.get(interaction.commandName);
    if (!entry) return false;

    const guardCtx = buildGuardContextFromInteraction(
      interaction,
      entry.pluginContext,
      entry.definition.name,
      'command',
    );
    const allGuards = [
      ...(entry.definition.skipPluginGuards ? [] : entry.pluginGuards),
      ...(entry.definition.guards ?? []),
    ];

    const guardRun = await runInErrorBoundary(() => runGuards(allGuards, guardCtx), {
      info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
      logger: entry.pluginContext.logger,
      onPluginError: entry.onPluginError,
      onManagerError: this.options.onManagerError,
    });

    if (!guardRun.ok) return true;
    if (!guardRun.value.ok) {
      await runInErrorBoundary(
        () => this.notifyGuardDenied(guardRun.value as Extract<GuardResult, { readonly ok: false }>, guardCtx),
        {
          info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
          logger: entry.pluginContext.logger,
          onPluginError: entry.onPluginError,
          onManagerError: this.options.onManagerError,
        },
      );
      return true;
    }

    await runInErrorBoundary(
      () =>
        entry.definition.execute({
          interaction,
          plugin: entry.pluginContext,
          t: (key, params) => entry.pluginContext.i18n.t(key, params, interaction.locale),
        }),
      {
        info: { pluginName: entry.pluginName, phase: 'command', target: entry.definition.name },
        logger: entry.pluginContext.logger,
        onPluginError: entry.onPluginError,
        onManagerError: this.options.onManagerError,
      },
    );

    return true;
  }

  private async handleMessageContext(interaction: MessageContextMenuCommandInteraction): Promise<boolean> {
    const entry = this.messageCommands.get(interaction.commandName);
    if (!entry) return false;

    const guardCtx = buildGuardContextFromInteraction(
      interaction,
      entry.pluginContext,
      entry.definition.name,
      'command',
    );
    const allGuards = [
      ...(entry.definition.skipPluginGuards ? [] : entry.pluginGuards),
      ...(entry.definition.guards ?? []),
    ];

    const guardRun = await runInErrorBoundary(() => runGuards(allGuards, guardCtx), {
      info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
      logger: entry.pluginContext.logger,
      onPluginError: entry.onPluginError,
      onManagerError: this.options.onManagerError,
    });

    if (!guardRun.ok) return true;
    if (!guardRun.value.ok) {
      await runInErrorBoundary(
        () => this.notifyGuardDenied(guardRun.value as Extract<GuardResult, { readonly ok: false }>, guardCtx),
        {
          info: { pluginName: entry.pluginName, phase: 'guard', target: entry.definition.name },
          logger: entry.pluginContext.logger,
          onPluginError: entry.onPluginError,
          onManagerError: this.options.onManagerError,
        },
      );
      return true;
    }

    await runInErrorBoundary(
      () =>
        entry.definition.execute({
          interaction,
          plugin: entry.pluginContext,
          t: (key, params) => entry.pluginContext.i18n.t(key, params, interaction.locale),
        }),
      {
        info: { pluginName: entry.pluginName, phase: 'command', target: entry.definition.name },
        logger: entry.pluginContext.logger,
        onPluginError: entry.onPluginError,
        onManagerError: this.options.onManagerError,
      },
    );

    return true;
  }

  private async notifyGuardDenied(
    result: Extract<GuardResult, { readonly ok: false }>,
    ctx: GuardContext,
  ): Promise<void> {
    if (result.silent) {
      return;
    }

    if (this.options.onGuardDenied) {
      await this.options.onGuardDenied(result, ctx);
      return;
    }

    if (ctx.interaction && ctx.interaction.isRepliable()) {
      const ephemeral = result.ephemeral ?? true;
      const payload = ephemeral
        ? { content: result.reason, flags: MessageFlags.Ephemeral as const }
        : { content: result.reason };
      if (ctx.interaction.replied || ctx.interaction.deferred) {
        await ctx.interaction.followUp(payload);
      } else {
        await ctx.interaction.reply(payload);
      }
      return;
    }

    if (ctx.message) {
      await ctx.message.reply(result.reason);
    }
  }
}
