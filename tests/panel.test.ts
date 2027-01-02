import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { describe, expect, it } from 'vitest';
import { createLumen, definePanel, definePlugin, safeUpdate } from '../src/index.js';
import {
  createMockButtonInteraction,
  createMockClient,
  createMockModalInteraction,
  createMockSelectInteraction,
  createMockSlashInteraction,
  createSilentLogger,
} from '../src/testing.js';

interface CounterState {
  count: number;
  selected: string;
}

describe('definePanel', () => {
  it('opens ephemerally, updates in place across tabs/actions/selects/modals, enforces owner lock, and reloads live state', async () => {
    const db = new Map<string, CounterState>();
    const getState = (userId: string): CounterState => {
      let s = db.get(userId);
      if (!s) {
        s = { count: 0, selected: 'alpha' };
        db.set(userId, s);
      }
      return { ...s };
    };

    const panel = definePanel<CounterState, 'main' | 'settings', { ok: boolean; msg: string }>({
      id: 'demo',
      commandName: 'panel',
      description: 'Open demo panel',
      tabs: [
        { id: 'main', label: 'Main' },
        { id: 'settings', label: 'Settings' },
      ],
      loadState: ({ userId }) => getState(userId),
      onAction({ action, userId, ids }) {
        if (action === 'inc') {
          const s = getState(userId);
          db.set(userId, { ...s, count: s.count + 1 });
          return { notice: { ok: true, msg: 'Incremented' } };
        }
        if (action === 'open_modal') {
          const modal = new ModalBuilder()
            .setCustomId(ids.modal('set_count'))
            .setTitle('Set Count')
            .addComponents(
              new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                  .setCustomId('val')
                  .setLabel('Value')
                  .setStyle(TextInputStyle.Short),
              ),
            );
          return { modal };
        }
        return undefined;
      },
      onSelect({ values, userId }) {
        const picked = values[0] ?? 'alpha';
        const s = getState(userId);
        db.set(userId, { ...s, selected: picked });
        return { selection: picked, notice: { ok: true, msg: `Selected ${picked}` } };
      },
      onModal({ interaction, userId }) {
        const raw = Number.parseInt(interaction.fields.getTextInputValue('val'), 10);
        const s = getState(userId);
        db.set(userId, { ...s, count: raw });
        return { notice: { ok: true, msg: `Set to ${raw}` } };
      },
      render({ state, tab, selection, notice, tabRow, ids }) {
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(ids.action('inc'))
            .setLabel('+1')
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(ids.action('open_modal'))
            .setLabel('Set...')
            .setStyle(ButtonStyle.Primary),
        );
        const selectRow = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(ids.select('mode'))
            .addOptions({ label: 'Alpha', value: 'alpha' }, { label: 'Beta', value: 'beta' }),
        );
        return {
          embeds: [
            {
              title: `Panel (${tab})`,
              description: `count=${state.count} selected=${selection ?? state.selected} notice=${notice?.msg ?? 'none'}`,
            },
          ],
          components: [tabRow, row, selectRow],
        };
      },
    });

    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    await lumen.register(
      definePlugin({
        name: 'demo-panel',
        commands: [panel.command],
        components: [...panel.components],
      }),
    );

    // 1. Open /panel -> ephemeral reply on default tab
    const open = createMockSlashInteraction('panel', { userId: 'alice', guildId: 'g1' });
    await lumen.handleInteraction(open.interaction);
    expect(open.replies).toHaveLength(1);
    expect(open.replies[0]?.method).toBe('reply');
    expect((open.replies[0]?.payload as { flags?: number }).flags).toBe(MessageFlags.Ephemeral);
    expect(
      (open.replies[0]?.payload as { embeds?: Array<{ title?: string; description?: string }> })
        .embeds?.[0]?.title,
    ).toBe('Panel (main)');

    // 2. Non-owner click rejected ephemerally; DB untouched
    const bobClick = createMockButtonInteraction(panel.createIds('alice', 'main').action('inc'), {
      userId: 'bob',
      guildId: 'g1',
    });
    await lumen.handleInteraction(bobClick.interaction);
    expect(bobClick.replies).toHaveLength(1);
    expect(bobClick.replies[0]?.method).toBe('reply');
    expect((bobClick.replies[0]?.payload as { flags?: number }).flags).toBe(MessageFlags.Ephemeral);
    expect(getState('alice').count).toBe(0);

    // 3. Owner clicks action -> updates in place
    const incClick = createMockButtonInteraction(panel.createIds('alice', 'main').action('inc'), {
      userId: 'alice',
      guildId: 'g1',
    });
    await lumen.handleInteraction(incClick.interaction);
    expect(incClick.replies).toHaveLength(1);
    expect(incClick.replies[0]?.method).toBe('update');
    expect(
      (incClick.replies[0]?.payload as { embeds?: Array<{ description?: string }> }).embeds?.[0]
        ?.description,
    ).toContain('count=1');

    // 4. Owner selects dropdown -> updates in place
    const select = createMockSelectInteraction(
      panel.createIds('alice', 'main').select('mode'),
      ['beta'],
      { userId: 'alice', guildId: 'g1' },
    );
    await lumen.handleInteraction(select.interaction);
    expect(select.replies).toHaveLength(1);
    expect(select.replies[0]?.method).toBe('update');
    expect(
      (select.replies[0]?.payload as { embeds?: Array<{ description?: string }> }).embeds?.[0]
        ?.description,
    ).toContain('selected=beta');

    // 5. Owner opens modal -> showModal called, then submits modal -> updates in place
    const openModal = createMockButtonInteraction(
      panel.createIds('alice', 'main').action('open_modal'),
      { userId: 'alice', guildId: 'g1' },
    );
    await lumen.handleInteraction(openModal.interaction);
    expect(openModal.replies).toHaveLength(1);
    expect(openModal.replies[0]?.method).toBe('showModal');
    const modalCustomId = (openModal.replies[0]?.payload as ModalBuilder).toJSON().custom_id;

    const submit = createMockModalInteraction(
      modalCustomId,
      { val: '42' },
      { userId: 'alice', guildId: 'g1' },
    );
    await lumen.handleInteraction(submit.interaction);
    expect(submit.replies).toHaveLength(1);
    expect(submit.replies[0]?.method).toBe('update');
    expect(
      (submit.replies[0]?.payload as { embeds?: Array<{ description?: string }> }).embeds?.[0]
        ?.description,
    ).toContain('count=42');

    // 6. External DB mutation + tab switch reloads live state
    db.set('alice', { count: 99, selected: 'beta' });
    const tabSwitch = createMockButtonInteraction(panel.createIds('alice', 'main').tab('settings'), {
      userId: 'alice',
      guildId: 'g1',
    });
    await lumen.handleInteraction(tabSwitch.interaction);
    expect(tabSwitch.replies).toHaveLength(1);
    expect(tabSwitch.replies[0]?.method).toBe('update');
    expect(
      (tabSwitch.replies[0]?.payload as { embeds?: Array<{ title?: string; description?: string }> })
        .embeds?.[0]?.title,
    ).toBe('Panel (settings)');
    expect(
      (tabSwitch.replies[0]?.payload as { embeds?: Array<{ description?: string }> }).embeds?.[0]
        ?.description,
    ).toContain('count=99');

    await lumen.detach();
  });

  it('safeUpdate returns false on expired interaction (10062) without throwing', async () => {
    const expired = {
      async update() {
        const err = new Error('Unknown interaction') as Error & { code: number };
        err.code = 10062;
        throw err;
      },
      async reply() {},
    };
    await expect(safeUpdate(expired, { content: 'hi' })).resolves.toBe(false);
  });

  it('sends attachments: [] on panel updates so replaced image files never pile up', async () => {
    const panel = definePanel<number, 'a' | 'b'>({
      id: 'img',
      commandName: 'imgpanel',
      description: 'Panel with images',
      tabs: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      loadState: () => 1,
      render({ tab, tabRow }) {
        return {
          embeds: [{ title: `Tab ${tab}` }],
          components: [tabRow],
          files: [{ attachment: Buffer.from('img'), name: `${tab}.png` }],
        };
      },
    });

    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    await lumen.register(
      definePlugin({
        name: 'img-panel',
        commands: [panel.command],
        components: [...panel.components],
      }),
    );

    const switchTab = createMockButtonInteraction(panel.createIds('alice', 'a').tab('b'), {
      userId: 'alice',
      guildId: 'g1',
    });
    await lumen.handleInteraction(switchTab.interaction);
    expect(switchTab.replies).toHaveLength(1);
    expect(switchTab.replies[0]?.method).toBe('update');
    expect((switchTab.replies[0]?.payload as { attachments?: unknown[] }).attachments).toEqual([]);

    await lumen.detach();
  });

  it('supports defer: true for slow panels while skipping deferral for modalActions', async () => {
    const panel = definePanel<string, 'main' | 'extra'>({
      id: 'slow',
      commandName: 'slowpanel',
      description: 'Slow panel with defer',
      defer: true,
      modalActions: ['open_modal'],
      tabs: [
        { id: 'main', label: 'Main' },
        { id: 'extra', label: 'Extra' },
      ],
      loadState: async ({ tab }) => `loaded-${tab}`,
      onAction({ action, ids }) {
        if (action === 'open_modal') {
          return {
            modal: new ModalBuilder().setCustomId(ids.modal('m1')).setTitle('Quick Modal'),
          };
        }
        return undefined;
      },
      render({ state, tabRow }) {
        return {
          embeds: [{ title: state }],
          components: [tabRow],
        };
      },
    });

    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    await lumen.register(
      definePlugin({
        name: 'slow-panel',
        commands: [panel.command],
        components: [...panel.components],
      }),
    );

    // 1. Slash command defers ephemerally then edits reply
    const open = createMockSlashInteraction('slowpanel', { userId: 'alice', guildId: 'g1' });
    await lumen.handleInteraction(open.interaction);
    expect(open.replies.map((r) => r.method)).toEqual(['deferReply', 'editReply']);
    expect((open.replies[0]?.payload as { flags?: number }).flags).toBe(MessageFlags.Ephemeral);

    // 2. Tab switch calls deferUpdate then editReply with attachments: []
    const tabClick = createMockButtonInteraction(panel.createIds('alice', 'main').tab('extra'), {
      userId: 'alice',
      guildId: 'g1',
    });
    await lumen.handleInteraction(tabClick.interaction);
    expect(tabClick.replies.map((r) => r.method)).toEqual(['deferUpdate', 'editReply']);
    expect((tabClick.replies[1]?.payload as { attachments?: unknown[] }).attachments).toEqual([]);

    // 3. Action in modalActions does NOT defer and calls showModal directly
    const modalBtn = createMockButtonInteraction(
      panel.createIds('alice', 'main').action('open_modal'),
      { userId: 'alice', guildId: 'g1' },
    );
    await lumen.handleInteraction(modalBtn.interaction);
    expect(modalBtn.replies.map((r) => r.method)).toEqual(['showModal']);

    await lumen.detach();
  });
});
