import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import {
  cooldown,
  createCustomIdCodec,
  defineComponent,
  definePlugin,
  guildOnly,
} from '../../src/index.js';

/**
 * Typed customId codec for the "Greet Back" button.
 */
export const greetButtonId = createCustomIdCodec('hello/greet', {
  fromUserId: 'string',
  count: 'number',
});

/**
 * Example LumenKit plugin demonstrating:
 * - Typed configuration with defaults and per-guild overrides
 * - Slash command + prefix command
 * - Typed message component (`Button`) using `createCustomIdCodec`
 * - Built-in guards (`guildOnly`, `cooldown`)
 * - i18n dictionaries with interpolation
 * - Lifecycle hooks (`onLoad`, `onReady`, `onUnload`)
 */
export const helloPlugin = definePlugin({
  name: 'hello',
  version: '1.0.0',
  description: 'A starter greeting plugin built with LumenKit.',

  config: {
    defaultGreeting: {
      type: 'string',
      default: 'Hello',
      minLength: 1,
      maxLength: 50,
      description: 'Greeting word used when welcoming users.',
    },
    maxClicks: {
      type: 'number',
      default: 5,
      integer: true,
      min: 1,
      max: 20,
    },
  },

  i18n: {
    'en-US': {
      'cmd.hello.desc': 'Send a friendly greeting with an interactive button.',
      'reply.hello': '{{greeting}}, {{user}}! Click the button below to say hi back.',
      'reply.clicked': '{{user}} waved back! (Wave #{{count}})',
    },
    'es-ES': {
      'cmd.hello.desc': 'Envía un saludo amistoso con un botón interactivo.',
      'reply.hello': '¡{{greeting}}, {{user}}! Pulsa el botón de abajo para saludar.',
      'reply.clicked': '¡{{user}} devolvió el saludo! (Saludo #{{count}})',
    },
  },

  commands: [
    {
      kind: 'slash',
      name: 'hello',
      description: 'Send a friendly greeting with an interactive button.',
      builder: new SlashCommandBuilder()
        .setName('hello')
        .setDescription('Send a friendly greeting with an interactive button.'),
      guards: [guildOnly(), cooldown({ durationMs: 3_000, scope: 'user' })],
      async execute({ interaction, plugin, t }) {
        const guildCfg = interaction.guildId
          ? await plugin.getGuildConfig(interaction.guildId)
          : plugin.config;

        const button = new ButtonBuilder()
          .setCustomId(greetButtonId.build({ fromUserId: interaction.user.id, count: 1 }))
          .setLabel('Wave Back')
          .setStyle(ButtonStyle.Primary);

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(button);

        await interaction.reply({
          content: t('reply.hello', {
            greeting: guildCfg.defaultGreeting,
            user: interaction.user.username,
          }),
          components: [row],
        });
      },
    },
    {
      kind: 'prefix',
      name: 'hello',
      aliases: ['hi', 'hey'],
      description: 'Prefix greeting command.',
      async execute({ message, plugin, t }) {
        const guildCfg = message.guildId
          ? await plugin.getGuildConfig(message.guildId)
          : plugin.config;

        await message.reply(
          t('reply.hello', {
            greeting: guildCfg.defaultGreeting,
            user: message.author.username,
          }),
        );
      },
    },
  ],

  components: [
    defineComponent({
      kind: 'button',
      name: 'hello-wave-back',
      customId: greetButtonId,
      async execute({ interaction, params, plugin, t }) {
        const nextCount = Math.min(params.count + 1, Number(plugin.config['maxClicks'] ?? 5));
        await interaction.reply({
          content: t('reply.clicked', {
            user: interaction.user.username,
            count: nextCount,
          }),
          flags: MessageFlags.Ephemeral,
        });
      },
    }),
  ],

  onLoad(ctx) {
    ctx.logger.info('Hello plugin loaded!', { greeting: ctx.config.defaultGreeting });
  },

  onReady(ctx) {
    ctx.logger.info('Hello plugin ready on shard', { shardCount: ctx.shard.shardCount });
  },

  onUnload(ctx) {
    ctx.logger.info('Hello plugin unloaded.');
  },
});
