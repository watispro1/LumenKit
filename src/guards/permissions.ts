import type {
  ButtonInteraction,
  ChannelSelectMenuInteraction,
  ChatInputCommandInteraction,
  MentionableSelectMenuInteraction,
  Message,
  MessageContextMenuCommandInteraction,
  ModalSubmitInteraction,
  PermissionResolvable,
  RoleSelectMenuInteraction,
  StringSelectMenuInteraction,
  UserContextMenuCommandInteraction,
  UserSelectMenuInteraction,
} from 'discord.js';
import type { Guard, GuardContext, GuardResult, PluginContext } from '../types.js';

/**
 * Evaluates a middleware-style chain of guards in order, short-circuiting on
 * the first denial.
 */
export async function runGuards<TConfig extends Record<string, unknown>>(
  guards: readonly Guard<TConfig>[],
  ctx: GuardContext<TConfig>,
): Promise<GuardResult> {
  for (const guard of guards) {
    const result = await guard.check(ctx);
    if (!result.ok) {
      return result;
    }
  }
  return { ok: true };
}

/**
 * Composes multiple guards into a single reusable {@link Guard}.
 */
export function composeGuards<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  name: string,
  guards: readonly Guard<TConfig>[],
): Guard<TConfig> {
  return {
    name,
    check(ctx) {
      return runGuards(guards, ctx);
    },
  };
}

/**
 * Restricts execution to guild channels (denies direct messages).
 */
export function guildOnly<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  reason = 'This command can only be used inside a server.',
): Guard<TConfig> {
  return {
    name: 'guildOnly',
    check(ctx) {
      if (!ctx.guildId) {
        return { ok: false, reason, code: 'GUILD_ONLY', ephemeral: true };
      }
      return { ok: true };
    },
  };
}

/**
 * Restricts execution to NSFW-marked channels.
 */
export function nsfwOnly<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  reason = 'This command can only be used in an NSFW channel.',
): Guard<TConfig> {
  return {
    name: 'nsfwOnly',
    check(ctx) {
      if (!ctx.isNsfwChannel) {
        return { ok: false, reason, code: 'NSFW_ONLY', ephemeral: true };
      }
      return { ok: true };
    },
  };
}

/**
 * Restricts execution to bot owners configured on `LumenManagerOptions.ownerIds`
 * or an explicit override list.
 */
export function ownerOnly<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  options?: { readonly ownerIds?: readonly string[]; readonly reason?: string },
): Guard<TConfig> {
  const reason = options?.reason ?? 'This command is restricted to bot owners.';
  return {
    name: 'ownerOnly',
    check(ctx) {
      const owners = options?.ownerIds ?? ctx.plugin.manager.ownerIds;
      if (!owners.includes(ctx.userId)) {
        return { ok: false, reason, code: 'OWNER_ONLY', ephemeral: true };
      }
      return { ok: true };
    },
  };
}

/**
 * Requires the invoking guild member to possess all specified Discord permissions.
 */
export function requirePermissions<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  permissions: PermissionResolvable,
  reason = 'You do not have the required permissions to use this.',
): Guard<TConfig> {
  return {
    name: 'requirePermissions',
    check(ctx) {
      if (!ctx.guildId) {
        return { ok: false, reason: 'This command requires a server context.', code: 'GUILD_ONLY', ephemeral: true };
      }
      if (!ctx.memberHasPermissions(permissions)) {
        return { ok: false, reason, code: 'MISSING_PERMISSIONS', ephemeral: true };
      }
      return { ok: true };
    },
  };
}

/**
 * Requires the bot itself to possess all specified Discord permissions in the guild.
 */
export function requireBotPermissions<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  permissions: PermissionResolvable,
  reason = 'I am missing required permissions to perform this action.',
): Guard<TConfig> {
  return {
    name: 'requireBotPermissions',
    check(ctx) {
      if (!ctx.guildId) {
        return { ok: false, reason: 'This command requires a server context.', code: 'GUILD_ONLY', ephemeral: true };
      }
      if (!ctx.botHasPermissions(permissions)) {
        return { ok: false, reason, code: 'BOT_MISSING_PERMISSIONS', ephemeral: true };
      }
      return { ok: true };
    },
  };
}

/**
 * Requires the invoking guild member to hold at least one (or all, when `mode: 'all'`)
 * of the specified role IDs.
 */
export function requireRole<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  roleIds: string | readonly string[],
  options?: { readonly mode?: 'any' | 'all'; readonly reason?: string; readonly silent?: boolean },
): Guard<TConfig> {
  const required = typeof roleIds === 'string' ? [roleIds] : roleIds;
  const mode = options?.mode ?? 'any';
  const reason = options?.reason ?? 'You do not have the required role to use this.';

  return {
    name: 'requireRole',
    check(ctx) {
      if (!ctx.guildId) {
        return { ok: false, reason: 'This command requires a server context.', code: 'GUILD_ONLY', ephemeral: true, silent: options?.silent };
      }
      const matched =
        mode === 'all'
          ? required.every((id) => ctx.memberRoleIds.includes(id))
          : required.some((id) => ctx.memberRoleIds.includes(id));

      if (!matched) {
        return { ok: false, reason, code: 'MISSING_ROLE', ephemeral: true, silent: options?.silent };
      }
      return { ok: true };
    },
  };
}

/**
 * Restricts execution to one or more allowed channel IDs.
 */
export function requireChannel<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  channelIds: string | readonly string[],
  options?: { readonly reason?: string; readonly silent?: boolean },
): Guard<TConfig> {
  const allowed = typeof channelIds === 'string' ? [channelIds] : channelIds;
  const reason = options?.reason ?? 'This command cannot be used in this channel.';

  return {
    name: 'requireChannel',
    check(ctx) {
      if (!ctx.channelId || !allowed.includes(ctx.channelId)) {
        return { ok: false, reason, code: 'INVALID_CHANNEL', ephemeral: true, silent: options?.silent };
      }
      return { ok: true };
    },
  };
}

type GuardableInteraction =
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

function hasNsfwFlag(channel: unknown): boolean {
  return (
    typeof channel === 'object' &&
    channel !== null &&
    'nsfw' in channel &&
    (channel as { nsfw?: unknown }).nsfw === true
  );
}

function extractRoleIds(member: unknown): readonly string[] {
  if (typeof member !== 'object' || member === null || !('roles' in member)) {
    return [];
  }
  const roles = (member as { roles?: unknown }).roles;
  if (Array.isArray(roles)) {
    return roles.filter((r): r is string => typeof r === 'string');
  }
  if (typeof roles === 'object' && roles !== null && 'cache' in roles) {
    const cache = (roles as { cache?: unknown }).cache;
    if (cache instanceof Map) {
      return [...cache.keys()].filter((k): k is string => typeof k === 'string');
    }
  }
  return [];
}

/**
 * Builds a normalized {@link GuardContext} from a Discord.js interaction.
 */
export function buildGuardContextFromInteraction<TConfig extends Record<string, unknown>>(
  interaction: GuardableInteraction,
  plugin: PluginContext<TConfig>,
  targetName: string,
  targetKind: 'command' | 'component',
): GuardContext<TConfig> {
  return {
    plugin,
    targetName,
    targetKind,
    userId: interaction.user.id,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    isNsfwChannel: hasNsfwFlag(interaction.channel),
    memberRoleIds: extractRoleIds(interaction.member),
    memberHasPermissions(permissions) {
      if (!interaction.memberPermissions) return false;
      return interaction.memberPermissions.has(permissions);
    },
    botHasPermissions(permissions) {
      const me = interaction.guild?.members.me;
      if (!me) return false;
      return me.permissions.has(permissions);
    },
    interaction,
  };
}

/**
 * Builds a normalized {@link GuardContext} from a Discord.js prefix `Message`.
 */
export function buildGuardContextFromMessage<TConfig extends Record<string, unknown>>(
  message: Message,
  plugin: PluginContext<TConfig>,
  targetName: string,
): GuardContext<TConfig> {
  return {
    plugin,
    targetName,
    targetKind: 'command',
    userId: message.author.id,
    guildId: message.guildId,
    channelId: message.channelId,
    isNsfwChannel: hasNsfwFlag(message.channel),
    memberRoleIds: extractRoleIds(message.member),
    memberHasPermissions(permissions) {
      if (!message.member) return false;
      return message.member.permissions.has(permissions);
    },
    botHasPermissions(permissions) {
      const me = message.guild?.members.me;
      if (!me) return false;
      return me.permissions.has(permissions);
    },
    message,
  };
}
