import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import {
  createCustomIdCodec,
  defineComponent,
  definePlugin,
  guildOnly,
  requirePermissions,
} from '../../src/index.js';

/**
 * Typed customId codec for the moderation warning modal.
 */
export const warnModalId = createCustomIdCodec('mod/warn-modal', {
  targetUserId: 'string',
  severity: 'number',
});

const PRESET_REASONS = [
  'Spamming or flooding chat',
  'Harassment or disrespectful behavior',
  'Off-topic content in restricted channel',
  'Unsolicited advertising or self-promotion',
  'NSFW content outside NSFW channels',
] as const;

export interface WarningRecord {
  readonly guildId: string;
  readonly targetUserId: string;
  readonly moderatorId: string;
  readonly reason: string;
  readonly severity: number;
  readonly timestamp: number;
}

/**
 * Realistic moderation example plugin exercising:
 * - Validated per-guild configuration (`maxWarnings`, `logChannelId`)
 * - Slash command with live `autocomplete`
 * - Message context menu (`Report Message`)
 * - Modal submission routed via typed `CustomIdCodec`
 * - Permission & guild guards
 * - Custom event bus (`moderation:warned`)
 */
export const moderationPlugin = definePlugin({
  name: 'moderation',
  version: '1.0.0',
  description: 'Drop-in moderation plugin with warnings, autocomplete, context menus, and modals.',

  config: {
    maxWarnings: {
      type: 'number',
      default: 3,
      integer: true,
      min: 1,
      max: 25,
      description: 'Warning threshold before escalation.',
    },
    logChannelId: {
      type: 'string',
      description: 'Optional channel ID for moderation logs.',
    },
  },

  guards: [guildOnly()],

  commands: [
    {
      kind: 'slash',
      name: 'warn',
      description: 'Issue a warning to a member with autocomplete reason presets.',
      builder: new SlashCommandBuilder()
        .setName('warn')
        .setDescription('Issue a warning to a member with autocomplete reason presets.')
        .addStringOption((opt) =>
          opt
            .setName('target')
            .setDescription('Target user ID')
            .setRequired(true),
        )
        .addStringOption((opt) =>
          opt
            .setName('reason')
            .setDescription('Warning reason')
            .setAutocomplete(true)
            .setRequired(true),
        ),
      guards: [requirePermissions(PermissionFlagsBits.ModerateMembers)],
      async autocomplete({ interaction }) {
        const focused = interaction.options.getFocused().toLowerCase();
        const matches = PRESET_REASONS.filter((r) => r.toLowerCase().includes(focused)).slice(0, 5);
        await interaction.respond(matches.map((r) => ({ name: r, value: r })));
      },
      async execute({ interaction, plugin }) {
        const targetUserId = interaction.options.getString('target') ?? 'unknown';
        const reason = interaction.options.getString('reason') ?? 'No reason provided';
        const guildId = interaction.guildId ?? 'unknown';
        const cfg = await plugin.getGuildConfig(guildId);

        const record: WarningRecord = {
          guildId,
          targetUserId,
          moderatorId: interaction.user.id,
          reason,
          severity: 1,
          timestamp: Date.now(),
        };

        plugin.emit('moderation:warned', record);

        await interaction.reply({
          content: `Warned <@${targetUserId}>: ${reason} (threshold: ${cfg.maxWarnings})`,
          flags: MessageFlags.Ephemeral,
        });
      },
    },
    {
      kind: 'message',
      name: 'Report Message',
      async execute({ interaction, plugin }) {
        plugin.emit('moderation:reported', {
          messageId: interaction.targetId,
          content: interaction.targetMessage.content,
          reporterId: interaction.user.id,
        });
        await interaction.reply({
          content: `Message ${interaction.targetId} has been reported to moderators.`,
          flags: MessageFlags.Ephemeral,
        });
      },
    },
  ],

  components: [
    defineComponent({
      kind: 'modal',
      name: 'mod-warn-modal',
      customId: warnModalId,
      guards: [requirePermissions(PermissionFlagsBits.ModerateMembers)],
      async execute({ interaction, params, plugin }) {
        const reason = interaction.fields.getTextInputValue('reason');
        plugin.emit('moderation:warned', {
          guildId: interaction.guildId ?? 'unknown',
          targetUserId: params.targetUserId,
          moderatorId: interaction.user.id,
          reason,
          severity: params.severity,
          timestamp: Date.now(),
        } satisfies WarningRecord);

        await interaction.reply({
          content: `Recorded severity-${params.severity} warning for <@${params.targetUserId}>: ${reason}`,
          flags: MessageFlags.Ephemeral,
        });
      },
    }),
  ],
});
