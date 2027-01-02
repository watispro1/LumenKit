import { EventEmitter } from 'node:events';
import {
  PermissionsBitField,
  type ApplicationCommandOptionChoiceData,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Interaction,
  type Message,
  type MessageContextMenuCommandInteraction,
  type ModalSubmitInteraction,
  type PermissionResolvable,
  type StringSelectMenuInteraction,
  type UserContextMenuCommandInteraction,
} from 'discord.js';
import type { LumenLogger } from './types.js';

/**
 * A no-op {@link LumenLogger} for keeping unit test output clean.
 */
export function createSilentLogger(): LumenLogger {
  const logger: LumenLogger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
    child() {
      return logger;
    },
  };
  return logger;
}

/**
 * Options for {@link createMockClient}.
 */
export interface MockClientOptions {
  /** Whether `client.isReady()` initially returns `true` (defaults to `false`). */
  readonly ready?: boolean;
  /** Optional bot user ID exposed as `client.user.id`. */
  readonly botUserId?: string;
  /** Optional sharding info to simulate a sharded bot. */
  readonly shard?: { readonly ids: number[]; readonly count: number } | null;
}

/**
 * Creates a lightweight EventEmitter-backed mock Discord.js `Client` for
 * offline unit testing without any network connection.
 */
export function createMockClient(options: MockClientOptions = {}): Client & EventEmitter {
  const emitter = new EventEmitter();
  let readyState = options.ready ?? false;

  const mock = Object.assign(emitter, {
    user: { id: options.botUserId ?? 'bot-0', username: 'LumenBot', bot: true },
    shard: options.shard ?? null,
    isReady: () => readyState,
    markReady: () => {
      readyState = true;
      emitter.emit('ready', mock);
    },
  });

  return mock as unknown as Client & EventEmitter;
}

/** Recorded reply payload captured by mock interactions and messages. */
export interface RecordedReply {
  readonly method:
    | 'reply'
    | 'editReply'
    | 'followUp'
    | 'deferReply'
    | 'update'
    | 'deferUpdate'
    | 'showModal';
  readonly payload: unknown;
}

/** Common options for mock interactions. */
export interface MockInteractionBaseOptions {
  readonly userId?: string;
  readonly username?: string;
  readonly guildId?: string | null;
  readonly channelId?: string | null;
  readonly isNsfw?: boolean;
  readonly locale?: string;
  readonly memberRoleIds?: readonly string[];
  readonly memberPermissions?: PermissionResolvable;
  readonly botPermissions?: PermissionResolvable;
}

function buildBaseInteraction(options: MockInteractionBaseOptions) {
  const replies: RecordedReply[] = [];
  let replied = false;
  let deferred = false;

  const memberPermBitfield =
    options.memberPermissions !== undefined
      ? new PermissionsBitField(options.memberPermissions)
      : new PermissionsBitField();

  const botPermBitfield =
    options.botPermissions !== undefined
      ? new PermissionsBitField(options.botPermissions)
      : new PermissionsBitField();

  const guildId = options.guildId === undefined ? 'guild-1' : options.guildId;
  const roleIds = options.memberRoleIds ? [...options.memberRoleIds] : [];

  return {
    replies,
    markReplied: () => {
      replied = true;
    },
    markDeferred: () => {
      deferred = true;
    },
    base: {
      user: {
        id: options.userId ?? 'user-1',
        username: options.username ?? 'TestUser',
        bot: false,
      },
      guildId,
      channelId: options.channelId === undefined ? 'channel-1' : options.channelId,
      locale: options.locale ?? 'en-US',
      channel: { nsfw: options.isNsfw ?? false },
      member: guildId
        ? {
            roles: roleIds,
            permissions: memberPermBitfield,
          }
        : null,
      memberPermissions: guildId ? memberPermBitfield : null,
      guild: guildId
        ? {
            id: guildId,
            preferredLocale: options.locale ?? 'en-US',
            members: {
              me: { permissions: botPermBitfield },
            },
          }
        : null,
      get replied() {
        return replied;
      },
      get deferred() {
        return deferred;
      },
      isRepliable: () => true,
      isChatInputCommand: () => false,
      isAutocomplete: () => false,
      isUserContextMenuCommand: () => false,
      isMessageContextMenuCommand: () => false,
      isButton: () => false,
      isStringSelectMenu: () => false,
      isUserSelectMenu: () => false,
      isRoleSelectMenu: () => false,
      isChannelSelectMenu: () => false,
      isMentionableSelectMenu: () => false,
      isModalSubmit: () => false,
      async reply(payload: unknown) {
        replied = true;
        replies.push({ method: 'reply', payload });
        return payload;
      },
      async editReply(payload: unknown) {
        replied = true;
        replies.push({ method: 'editReply', payload });
        return payload;
      },
      async followUp(payload: unknown) {
        replies.push({ method: 'followUp', payload });
        return payload;
      },
      async deferReply(payload?: unknown) {
        deferred = true;
        replies.push({ method: 'deferReply', payload });
        return payload;
      },
    },
  };
}

/**
 * Creates a mock slash command (`ChatInputCommandInteraction`) for offline tests.
 */
export function createMockSlashInteraction(
  commandName: string,
  options: MockInteractionBaseOptions & { readonly optionValues?: Record<string, unknown> } = {},
): { readonly interaction: ChatInputCommandInteraction; readonly replies: readonly RecordedReply[] } {
  const { base, replies } = buildBaseInteraction(options);
  const values = options.optionValues ?? {};

  const interaction = Object.assign(base, {
    commandName,
    isChatInputCommand: () => true,
    options: {
      getString: (name: string) => (typeof values[name] === 'string' ? values[name] : null),
      getNumber: (name: string) => (typeof values[name] === 'number' ? values[name] : null),
      getInteger: (name: string) => (typeof values[name] === 'number' ? values[name] : null),
      getBoolean: (name: string) => (typeof values[name] === 'boolean' ? values[name] : null),
    },
  });

  return { interaction: interaction as unknown as ChatInputCommandInteraction, replies };
}

/**
 * Creates a mock user context menu interaction for offline tests.
 */
export function createMockUserContextInteraction(
  commandName: string,
  targetUserId: string,
  options: MockInteractionBaseOptions = {},
): { readonly interaction: UserContextMenuCommandInteraction; readonly replies: readonly RecordedReply[] } {
  const { base, replies } = buildBaseInteraction(options);
  const interaction = Object.assign(base, {
    commandName,
    targetId: targetUserId,
    targetUser: { id: targetUserId, username: 'TargetUser' },
    isUserContextMenuCommand: () => true,
  });
  return { interaction: interaction as unknown as UserContextMenuCommandInteraction, replies };
}

/**
 * Creates a mock button interaction for offline tests.
 */
export function createMockButtonInteraction(
  customId: string,
  options: MockInteractionBaseOptions = {},
): { readonly interaction: ButtonInteraction; readonly replies: readonly RecordedReply[] } {
  const { base, replies, markDeferred, markReplied } = buildBaseInteraction(options);
  const interaction = Object.assign(base, {
    customId,
    isButton: () => true,
    async update(payload: unknown) {
      markReplied();
      replies.push({ method: 'update', payload });
      return payload;
    },
    async deferUpdate(payload?: unknown) {
      markDeferred();
      replies.push({ method: 'deferUpdate', payload });
      return payload;
    },
    async showModal(modal: unknown) {
      markReplied();
      replies.push({ method: 'showModal', payload: modal });
      return modal;
    },
  });
  return { interaction: interaction as unknown as ButtonInteraction, replies };
}

/**
 * Creates a mock string select menu interaction for offline tests.
 */
export function createMockSelectInteraction(
  customId: string,
  selectedValues: readonly string[],
  options: MockInteractionBaseOptions = {},
): { readonly interaction: StringSelectMenuInteraction; readonly replies: readonly RecordedReply[] } {
  const { base, replies, markDeferred, markReplied } = buildBaseInteraction(options);
  const interaction = Object.assign(base, {
    customId,
    values: [...selectedValues],
    isStringSelectMenu: () => true,
    async update(payload: unknown) {
      markReplied();
      replies.push({ method: 'update', payload });
      return payload;
    },
    async deferUpdate(payload?: unknown) {
      markDeferred();
      replies.push({ method: 'deferUpdate', payload });
      return payload;
    },
    async showModal(modal: unknown) {
      markReplied();
      replies.push({ method: 'showModal', payload: modal });
      return modal;
    },
  });
  return { interaction: interaction as unknown as StringSelectMenuInteraction, replies };
}

/**
 * Creates a mock modal submit interaction for offline tests.
 */
export function createMockModalInteraction(
  customId: string,
  fields: Record<string, string> = {},
  options: MockInteractionBaseOptions & { readonly fromMessage?: boolean } = {},
): { readonly interaction: ModalSubmitInteraction; readonly replies: readonly RecordedReply[] } {
  const { base, replies, markDeferred, markReplied } = buildBaseInteraction(options);
  const fromMessage = options.fromMessage ?? true;
  const interaction = Object.assign(base, {
    customId,
    fields: {
      getTextInputValue: (id: string) => {
        const val = fields[id];
        if (val === undefined) throw new Error(`Modal field "${id}" not found.`);
        return val;
      },
    },
    isModalSubmit: () => true,
    isFromMessage: () => fromMessage,
    ...(fromMessage
      ? {
          async update(payload: unknown) {
            markReplied();
            replies.push({ method: 'update', payload });
            return payload;
          },
          async deferUpdate(payload?: unknown) {
            markDeferred();
            replies.push({ method: 'deferUpdate', payload });
            return payload;
          },
        }
      : {}),
  });
  return { interaction: interaction as unknown as ModalSubmitInteraction, replies };
}

/**
 * Creates a mock autocomplete interaction for offline tests.
 */
export function createMockAutocompleteInteraction(
  commandName: string,
  focusedName: string,
  focusedValue: string,
  options: MockInteractionBaseOptions = {},
): {
  readonly interaction: AutocompleteInteraction;
  readonly responses: ReadonlyArray<readonly ApplicationCommandOptionChoiceData[]>;
} {
  const { base } = buildBaseInteraction(options);
  const responses: Array<readonly ApplicationCommandOptionChoiceData[]> = [];

  const interaction = Object.assign(base, {
    commandName,
    isRepliable: () => false,
    isAutocomplete: () => true,
    options: {
      getFocused: (getFull?: boolean) =>
        getFull ? { name: focusedName, value: focusedValue, focused: true } : focusedValue,
    },
    async respond(choices: readonly ApplicationCommandOptionChoiceData[]) {
      responses.push([...choices]);
    },
  });

  return { interaction: interaction as unknown as AutocompleteInteraction, responses };
}

/**
 * Creates a mock message context menu interaction for offline tests.
 */
export function createMockMessageContextInteraction(
  commandName: string,
  targetMessageContent: string,
  options: MockInteractionBaseOptions & { readonly targetMessageId?: string } = {},
): { readonly interaction: MessageContextMenuCommandInteraction; readonly replies: readonly RecordedReply[] } {
  const { base, replies } = buildBaseInteraction(options);
  const targetId = options.targetMessageId ?? 'msg-1';
  const interaction = Object.assign(base, {
    commandName,
    targetId,
    targetMessage: {
      id: targetId,
      content: targetMessageContent,
      author: { id: 'author-1', username: 'AuthorUser' },
    },
    isMessageContextMenuCommand: () => true,
  });
  return { interaction: interaction as unknown as MessageContextMenuCommandInteraction, replies };
}

/**
 * Creates a mock `Message` for testing prefix commands offline.
 */
export function createMockMessage(
  content: string,
  options: MockInteractionBaseOptions & { readonly isBot?: boolean } = {},
): { readonly message: Message; readonly replies: readonly unknown[] } {
  const replies: unknown[] = [];
  const guildId = options.guildId === undefined ? 'guild-1' : options.guildId;
  const roleIds = options.memberRoleIds ? [...options.memberRoleIds] : [];
  const memberPermBitfield =
    options.memberPermissions !== undefined
      ? new PermissionsBitField(options.memberPermissions)
      : new PermissionsBitField();
  const botPermBitfield =
    options.botPermissions !== undefined
      ? new PermissionsBitField(options.botPermissions)
      : new PermissionsBitField();

  const message = {
    content,
    author: {
      id: options.userId ?? 'user-1',
      username: options.username ?? 'TestUser',
      bot: options.isBot ?? false,
    },
    guildId,
    channelId: options.channelId === undefined ? 'channel-1' : options.channelId,
    channel: { nsfw: options.isNsfw ?? false },
    member: guildId ? { roles: roleIds, permissions: memberPermBitfield } : null,
    guild: guildId
      ? {
          id: guildId,
          preferredLocale: options.locale ?? 'en-US',
          members: { me: { permissions: botPermBitfield } },
        }
      : null,
    async reply(payload: unknown) {
      replies.push(payload);
      return payload;
    },
  };

  return { message: message as unknown as Message, replies };
}

/** Re-export for convenience in custom mock helpers. */
export type { Interaction };
