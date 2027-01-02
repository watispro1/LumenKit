import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { definePanel, definePlugin, guildOnly } from '../../src/index.js';

interface CounterRecord {
  count: number;
  step: number;
}

const counters = new Map<string, CounterRecord>();

function getCounter(key: string): CounterRecord {
  let rec = counters.get(key);
  if (!rec) {
    rec = { count: 0, step: 1 };
    counters.set(key, rec);
  }
  return { ...rec };
}

const counterPanel = definePanel<CounterRecord, 'counter' | 'settings', string>({
  id: 'ex-cnt',
  commandName: 'panel',
  description: 'Open an interactive tabbed counter panel.',
  tabs: [
    { id: 'counter', label: 'Counter' },
    { id: 'settings', label: 'Settings' },
  ],
  loadState: ({ guildId, userId }) => getCounter(`${guildId}:${userId}`),

  onAction({ action, guildId, userId, ids }) {
    const key = `${guildId}:${userId}`;
    const cur = getCounter(key);

    if (action === 'inc') {
      counters.set(key, { ...cur, count: cur.count + cur.step });
      return { notice: `Added +${cur.step}.` };
    }
    if (action === 'reset') {
      counters.set(key, { ...cur, count: 0 });
      return { notice: 'Counter reset to 0.' };
    }
    if (action === 'set_modal') {
      const modal = new ModalBuilder()
        .setCustomId(ids.modal('set_value'))
        .setTitle('Set Counter Value')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
              .setCustomId('value')
              .setLabel('New integer value')
              .setPlaceholder('e.g. 42')
              .setStyle(TextInputStyle.Short)
              .setRequired(true),
          ),
        );
      return { modal };
    }
    return undefined;
  },

  onSelect({ values, guildId, userId }) {
    const step = Number.parseInt(values[0] ?? '1', 10);
    if (Number.isFinite(step) && step > 0) {
      const key = `${guildId}:${userId}`;
      const cur = getCounter(key);
      counters.set(key, { ...cur, step });
      return { notice: `Step size updated to ${step}.` };
    }
    return undefined;
  },

  onModal({ interaction, guildId, userId }) {
    const parsed = Number.parseInt(interaction.fields.getTextInputValue('value').trim(), 10);
    if (!Number.isFinite(parsed)) {
      return { notice: 'Please enter a valid whole number.' };
    }
    const key = `${guildId}:${userId}`;
    const cur = getCounter(key);
    counters.set(key, { ...cur, count: parsed });
    return { tab: 'counter', notice: `Counter set to ${parsed}.` };
  },

  render({ state, tab, notice, tabRow, ids }) {
    const banner = notice ? `**${notice}**\n\n` : '';

    if (tab === 'settings') {
      const selectRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(ids.select('step'))
          .setPlaceholder('Choose step size')
          .addOptions(
            ...[1, 5, 10].map((n) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(`Step +${n}`)
                .setValue(String(n))
                .setDefault(state.step === n),
            ),
          ),
      );
      return {
        embeds: [
          {
            title: 'Counter Panel — Settings',
            description: `${banner}Current step size: **+${state.step}**`,
          },
        ],
        components: [tabRow, selectRow],
      };
    }

    const actions = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(ids.action('inc'))
        .setLabel(`+${state.step}`)
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(ids.action('set_modal'))
        .setLabel('Set Value...')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(ids.action('reset'))
        .setLabel('Reset')
        .setStyle(ButtonStyle.Danger),
    );

    return {
      embeds: [
        {
          title: 'Counter Panel',
          description: `${banner}Current value: **${state.count}** (step: +${state.step})`,
        },
      ],
      components: [tabRow, actions],
    };
  },
});

export const panelBotPlugin = definePlugin({
  name: 'panel-bot',
  version: '0.1.0',
  guards: [guildOnly()],
  commands: [counterPanel.command],
  components: [...counterPanel.components],
});
