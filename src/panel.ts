import {
  ActionRowBuilder,
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type APIEmbed,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalBuilder,
  type ModalSubmitInteraction,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
  type StringSelectMenuBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { defineComponent } from './definePlugin.js';
import type {
  AnyComponentDefinition,
  CustomIdCodec,
  Guard,
  PluginContext,
  SlashCommandBuilderLike,
  SlashCommandDefinition,
} from './types.js';
import { createCustomIdCodec } from './utils/customId.js';
import { safeUpdate, type UpdatableInteractionLike } from './utils/interaction.js';

/** Tab descriptor for {@link definePanel}. */
export interface PanelTabDefinition<TTab extends string = string> {
  /** Stable tab identifier encoded into button `customId`s. */
  readonly id: TTab;
  /** Button label shown in the tab navigation bar (and slash command choice name). */
  readonly label: string;
}

/** Bound `customId` builders passed to a panel's `render` function. */
export interface PanelIdHelpers<TTab extends string = string> {
  /** Build a tab switch button `customId` locked to the panel owner. */
  tab(tab: TTab): string;
  /** Build an action button `customId` locked to the panel owner. */
  action(action: string, arg?: string, tab?: TTab): string;
  /** Build a string select menu `customId` locked to the panel owner. */
  select(selectId: string, tab?: TTab): string;
  /** Build a modal `customId` locked to the panel owner. */
  modal(modalId: string, arg?: string, tab?: TTab): string;
}

/** Base context shared by panel state loaders and handlers. */
export interface PanelInteractionMeta<
  TTab extends string = string,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly guildId: string;
  readonly userId: string;
  readonly ownerId: string;
  readonly tab: TTab;
  readonly plugin: PluginContext<TConfig>;
  /** Owner-locked `customId` builders for buttons, selects, and modals. */
  readonly ids: PanelIdHelpers<TTab>;
}

/** Context passed to `loadState` on every panel open and interaction. */
export interface PanelLoadStateContext<
  TTab extends string = string,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> extends PanelInteractionMeta<TTab, TConfig> {
  readonly interaction:
    | ChatInputCommandInteraction
    | ButtonInteraction
    | StringSelectMenuInteraction
    | ModalSubmitInteraction;
}

/** Context passed to `render` to produce the panel's Discord message payload. */
export interface PanelRenderContext<
  TState,
  TTab extends string = string,
  TNotice = unknown,
> {
  readonly state: TState;
  readonly tab: TTab;
  readonly ownerId: string;
  readonly selection: string | undefined;
  readonly notice: TNotice | undefined;
  /** Prebuilt tab navigation row with the active tab highlighted (`ButtonStyle.Primary`). */
  readonly tabRow: ActionRowBuilder<ButtonBuilder>;
  /** Owner-locked `customId` builders for buttons, selects, and modals. */
  readonly ids: PanelIdHelpers<TTab>;
}

/** Message payload returned by a panel's `render` function. */
export interface PanelRenderOutput {
  readonly content?: string;
  readonly embeds?: readonly APIEmbed[];
  readonly components?: ReadonlyArray<
    ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>
  >;
  readonly files?: readonly unknown[];
  /**
   * Existing attachments to retain on update. Defaults to `[]` on panel updates
   * so replaced images never pile up across clicks.
   */
  readonly attachments?: readonly unknown[];
}

/** Result returned by `onAction`, `onSelect`, or `onModal` handlers. */
export interface PanelTransitionResult<TTab extends string = string, TNotice = unknown> {
  /** Optional modal to open instead of immediately updating the panel (buttons only). */
  readonly modal?: ModalBuilder;
  /** Optional tab to switch to after reloading state. */
  readonly tab?: TTab;
  /** Optional selection value (e.g. chosen dropdown option) passed into `render`. */
  readonly selection?: string;
  /** Optional feedback banner / notice passed into `render`. */
  readonly notice?: TNotice;
}

/** Context passed to `onAction` when an action button is clicked. */
export interface PanelActionContext<
  TTab extends string = string,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> extends PanelInteractionMeta<TTab, TConfig> {
  readonly action: string;
  readonly arg: string;
  readonly interaction: ButtonInteraction;
}

/** Context passed to `onSelect` when a string select menu changes. */
export interface PanelSelectContext<
  TTab extends string = string,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> extends PanelInteractionMeta<TTab, TConfig> {
  readonly selectId: string;
  readonly values: readonly string[];
  readonly interaction: StringSelectMenuInteraction;
}

/** Context passed to `onModal` when a panel modal is submitted. */
export interface PanelModalContext<
  TTab extends string = string,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> extends PanelInteractionMeta<TTab, TConfig> {
  readonly modalId: string;
  readonly arg: string;
  readonly interaction: ModalSubmitInteraction;
}

/** Options for {@link definePanel}. */
export interface DefinePanelOptions<
  TState,
  TTab extends string = string,
  TNotice = unknown,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Short unique prefix for this panel's `customId` codecs (e.g. `'cl-p'`). */
  readonly id: string;
  /** Slash command name to open the panel (defaults to `'panel'`). */
  readonly commandName?: string;
  /** Slash command description. */
  readonly description: string;
  /** Ordered list of tabs rendered in the panel's top navigation bar (1–5 tabs). */
  readonly tabs: readonly PanelTabDefinition<TTab>[];
  /** Default tab opened when the user omits the `tab` option (defaults to `tabs[0].id`). */
  readonly defaultTab?: TTab;
  /** Whether the initial slash command reply is ephemeral (defaults to `true`). */
  readonly ephemeral?: boolean;
  /**
   * Immediately defer interactions (`deferReply` on `/panel`, `deferUpdate` on tabs,
   * selects, modals, and non-modal actions) before running `loadState()` or handlers.
   * Enable this if state loads or mutations can exceed Discord's 3-second window.
   */
  readonly defer?: boolean;
  /**
   * Action names that return `{ modal }` when `defer: true` is enabled.
   * Discord forbids calling `showModal()` after `deferUpdate()`, so these actions
   * skip deferral automatically.
   */
  readonly modalActions?: readonly string[];
  /** Message sent ephemerally when another user clicks someone else's panel. */
  readonly nonOwnerMessage?: string;
  /** Message sent ephemerally when the panel is used outside a guild. */
  readonly guildOnlyMessage?: string;
  /** Optional guards applied to the slash command. */
  readonly guards?: readonly Guard<TConfig>[];
  /**
   * Reloads fresh state (e.g. from SQLite/database) on every panel open, tab switch,
   * action click, select change, or modal submission.
   */
  readonly loadState: (
    ctx: PanelLoadStateContext<TTab, TConfig>,
  ) => Promise<TState> | TState;
  /** Renders the panel message from freshly loaded state. */
  readonly render: (ctx: PanelRenderContext<TState, TTab, TNotice>) => PanelRenderOutput;
  /** Handles action button clicks (may open a modal or mutate state and return a notice). */
  readonly onAction?: (
    ctx: PanelActionContext<TTab, TConfig>,
  ) => Promise<PanelTransitionResult<TTab, TNotice> | void> | PanelTransitionResult<TTab, TNotice> | void;
  /** Handles string select menu selections. */
  readonly onSelect?: (
    ctx: PanelSelectContext<TTab, TConfig>,
  ) => Promise<PanelTransitionResult<TTab, TNotice> | void> | PanelTransitionResult<TTab, TNotice> | void;
  /** Handles modal submissions opened from the panel. */
  readonly onModal?: (
    ctx: PanelModalContext<TTab, TConfig>,
  ) => Promise<PanelTransitionResult<TTab, TNotice> | void> | PanelTransitionResult<TTab, TNotice> | void;
}

/** Codecs created by {@link definePanel}, exposed for tests and custom builders. */
export interface PanelCodecs {
  readonly tab: CustomIdCodec<{ readonly ownerId: string; readonly tab: string }>;
  readonly action: CustomIdCodec<{
    readonly ownerId: string;
    readonly tab: string;
    readonly action: string;
    readonly arg: string;
  }>;
  readonly select: CustomIdCodec<{
    readonly ownerId: string;
    readonly tab: string;
    readonly selectId: string;
  }>;
  readonly modal: CustomIdCodec<{
    readonly ownerId: string;
    readonly tab: string;
    readonly modalId: string;
    readonly arg: string;
  }>;
}

/** Result returned by {@link definePanel}, ready to mount in `definePlugin`. */
export interface DefinedPanel<
  TTab extends string = string,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Slash command definition to include in `plugin.commands`. */
  readonly command: SlashCommandDefinition<TConfig>;
  /** Component handlers (tab buttons, action buttons, select menu, modal) to include in `plugin.components`. */
  readonly components: readonly AnyComponentDefinition<TConfig>[];
  /** Raw Discord slash command JSON payload (for standalone registration scripts). */
  readonly commandDefinition: RESTPostAPIChatInputApplicationCommandsJSONBody;
  /** Typed `customId` codecs used by this panel. */
  readonly codecs: PanelCodecs;
  /** Helper to construct the tab navigation row for a given owner and active tab. */
  buildTabRow(ownerId: string, activeTab: TTab): ActionRowBuilder<ButtonBuilder>;
  /** Helper to construct owner-locked `customId` builders for a given owner and tab. */
  createIds(ownerId: string, currentTab: TTab): PanelIdHelpers<TTab>;
}

/**
 * Defines a stateful, owner-locked, in-place updating Discord panel backed by
 * LumenKit's typed `customId` codecs.
 *
 * Guarantees built in:
 * 1. **In-place updates**: tabs, action buttons, select menus, and modals update the
 *    existing panel message (`interaction.update`) instead of spamming new replies.
 * 2. **Owner locking**: every button, select menu, and modal embeds `ownerId` in its
 *    `customId` and rejects other users ephemerally before running any handler or state load.
 * 3. **Fresh state reload**: calls `loadState` on every interaction so stale panels
 *    cannot act on outdated numbers.
 */
export function definePanel<
  TState,
  TTab extends string = string,
  TNotice = unknown,
  TConfig extends Record<string, unknown> = Record<string, unknown>,
>(
  options: DefinePanelOptions<TState, TTab, TNotice, TConfig>,
): DefinedPanel<TTab, TConfig> {
  if (options.tabs.length === 0 || options.tabs.length > 5) {
    throw new Error(`definePanel("${options.id}") requires between 1 and 5 tabs.`);
  }

  const commandName = options.commandName ?? 'panel';
  const defaultTab: TTab = options.defaultTab ?? options.tabs[0]!.id;
  const ephemeral = options.ephemeral ?? true;
  const nonOwnerMessage =
    options.nonOwnerMessage ?? `This panel belongs to another user. Run \`/${commandName}\` to open your own.`;
  const guildOnlyMessage =
    options.guildOnlyMessage ?? 'This panel can only be used inside a server.';

  const tabSet = new Set<string>(options.tabs.map((t) => t.id));
  const resolveTab = (raw: string | null | undefined): TTab =>
    raw && tabSet.has(raw) ? (raw as TTab) : defaultTab;

  const codecs: PanelCodecs = {
    tab: createCustomIdCodec(`${options.id}-t`, {
      ownerId: 'string',
      tab: 'string',
    }),
    action: createCustomIdCodec(`${options.id}-a`, {
      ownerId: 'string',
      tab: 'string',
      action: 'string',
      arg: 'string',
    }),
    select: createCustomIdCodec(`${options.id}-s`, {
      ownerId: 'string',
      tab: 'string',
      selectId: 'string',
    }),
    modal: createCustomIdCodec(`${options.id}-m`, {
      ownerId: 'string',
      tab: 'string',
      modalId: 'string',
      arg: 'string',
    }),
  };

  const buildTabRow = (ownerId: string, activeTab: TTab): ActionRowBuilder<ButtonBuilder> =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...options.tabs.map((tab) =>
        new ButtonBuilder()
          .setCustomId(codecs.tab.build({ ownerId, tab: tab.id }))
          .setLabel(tab.label)
          .setStyle(tab.id === activeTab ? ButtonStyle.Primary : ButtonStyle.Secondary),
      ),
    );

  const createIds = (ownerId: string, currentTab: TTab): PanelIdHelpers<TTab> => ({
    tab: (tab: TTab) => codecs.tab.build({ ownerId, tab }),
    action: (action: string, arg = '0', tab: TTab = currentTab) =>
      codecs.action.build({ ownerId, tab, action, arg }),
    select: (selectId: string, tab: TTab = currentTab) =>
      codecs.select.build({ ownerId, tab, selectId }),
    modal: (modalId: string, arg = '0', tab: TTab = currentTab) =>
      codecs.modal.build({ ownerId, tab, modalId, arg }),
  });

  const shouldDefer = options.defer === true;
  const modalActionSet = new Set<string>(options.modalActions ?? []);

  const deferComponentUpdate = async (interaction: {
    readonly deferred?: boolean;
    readonly replied?: boolean;
    deferUpdate?(): Promise<unknown>;
  }): Promise<void> => {
    if (
      shouldDefer &&
      !interaction.deferred &&
      !interaction.replied &&
      typeof interaction.deferUpdate === 'function'
    ) {
      await interaction.deferUpdate();
    }
  };

  const toMessagePayload = (
    output: PanelRenderOutput,
    isUpdate: boolean,
  ): Record<string, unknown> => {
    const payload: Record<string, unknown> = {};
    if (output.content !== undefined) payload['content'] = output.content;
    if (output.embeds !== undefined) payload['embeds'] = output.embeds;
    if (output.components !== undefined) payload['components'] = output.components;
    if (output.files !== undefined) payload['files'] = output.files;
    if (isUpdate) {
      // Clear stale attachments on message updates so replaced images never pile up.
      payload['attachments'] = output.attachments ?? [];
    } else if (output.attachments !== undefined) {
      payload['attachments'] = output.attachments;
    }
    return payload;
  };

  const commandDefinition: RESTPostAPIChatInputApplicationCommandsJSONBody = {
    name: commandName,
    type: ApplicationCommandType.ChatInput,
    description: options.description,
    options: [
      {
        name: 'tab',
        type: ApplicationCommandOptionType.String,
        description: `Starting tab to open (default: ${options.tabs.find((t) => t.id === defaultTab)?.label ?? defaultTab}).`,
        required: false,
        choices: options.tabs.map((t) => ({ name: t.label, value: t.id })),
      },
    ],
  };

  const command: SlashCommandDefinition<TConfig> = {
    kind: 'slash',
    name: commandName,
    description: options.description,
    builder: {
      toJSON: () => commandDefinition,
    } as unknown as SlashCommandBuilderLike,
    ...(options.guards ? { guards: options.guards } : {}),
    async execute({ interaction, plugin }) {
      if (!interaction.guildId) {
        await interaction.reply({ content: guildOnlyMessage, flags: MessageFlags.Ephemeral });
        return;
      }

      if (shouldDefer && !interaction.deferred && !interaction.replied) {
        await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : undefined);
      }

      const rawTab =
        typeof interaction.options?.getString === 'function'
          ? interaction.options.getString('tab')
          : null;
      const tab = resolveTab(rawTab);
      const ownerId = interaction.user.id;
      const ids = createIds(ownerId, tab);
      const state = await options.loadState({
        guildId: interaction.guildId,
        userId: ownerId,
        ownerId,
        tab,
        interaction,
        plugin,
        ids,
      });

      const rendered = options.render({
        state,
        tab,
        ownerId,
        selection: undefined,
        notice: undefined,
        tabRow: buildTabRow(ownerId, tab),
        ids,
      });

      if (interaction.deferred && !interaction.replied) {
        await interaction.editReply(toMessagePayload(rendered, false));
      } else {
        await interaction.reply({
          ...toMessagePayload(rendered, false),
          ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}),
        });
      }
    },
  };

  const tabButton = defineComponent({
    kind: 'button',
    customId: codecs.tab,
    async execute({ interaction, params, plugin }) {
      if (interaction.user.id !== params.ownerId) {
        await interaction.reply({ content: nonOwnerMessage, flags: MessageFlags.Ephemeral });
        return;
      }
      if (!interaction.guildId) {
        await interaction.reply({ content: guildOnlyMessage, flags: MessageFlags.Ephemeral });
        return;
      }

      await deferComponentUpdate(interaction);

      const tab = resolveTab(params.tab);
      const ids = createIds(params.ownerId, tab);
      const state = await options.loadState({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        ownerId: params.ownerId,
        tab,
        interaction,
        plugin: plugin as unknown as PluginContext<TConfig>,
        ids,
      });

      const rendered = options.render({
        state,
        tab,
        ownerId: params.ownerId,
        selection: undefined,
        notice: undefined,
        tabRow: buildTabRow(params.ownerId, tab),
        ids,
      });

      await safeUpdate(
        interaction as unknown as UpdatableInteractionLike,
        toMessagePayload(rendered, true),
      );
    },
  });

  const actionButton = defineComponent({
    kind: 'button',
    customId: codecs.action,
    async execute({ interaction, params, plugin }) {
      if (interaction.user.id !== params.ownerId) {
        await interaction.reply({ content: nonOwnerMessage, flags: MessageFlags.Ephemeral });
        return;
      }
      if (!interaction.guildId) {
        await interaction.reply({ content: guildOnlyMessage, flags: MessageFlags.Ephemeral });
        return;
      }

      if (!modalActionSet.has(params.action)) {
        await deferComponentUpdate(interaction);
      }

      const initialTab = resolveTab(params.tab);
      const typedPlugin = plugin as unknown as PluginContext<TConfig>;
      const result = options.onAction
        ? await options.onAction({
            guildId: interaction.guildId,
            userId: interaction.user.id,
            ownerId: params.ownerId,
            tab: initialTab,
            action: params.action,
            arg: params.arg,
            interaction,
            plugin: typedPlugin,
            ids: createIds(params.ownerId, initialTab),
          })
        : undefined;

      if (result?.modal) {
        await interaction.showModal(result.modal);
        return;
      }

      const nextTab = result?.tab ? resolveTab(result.tab) : initialTab;
      const nextIds = createIds(params.ownerId, nextTab);
      const state = await options.loadState({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        ownerId: params.ownerId,
        tab: nextTab,
        interaction,
        plugin: typedPlugin,
        ids: nextIds,
      });

      const rendered = options.render({
        state,
        tab: nextTab,
        ownerId: params.ownerId,
        selection: result?.selection,
        notice: result?.notice,
        tabRow: buildTabRow(params.ownerId, nextTab),
        ids: nextIds,
      });

      await safeUpdate(
        interaction as unknown as UpdatableInteractionLike,
        toMessagePayload(rendered, true),
      );
    },
  });

  const selectMenu = defineComponent({
    kind: 'stringSelect',
    customId: codecs.select,
    async execute({ interaction, params, plugin }) {
      if (interaction.user.id !== params.ownerId) {
        await interaction.reply({ content: nonOwnerMessage, flags: MessageFlags.Ephemeral });
        return;
      }
      if (!interaction.guildId) {
        await interaction.reply({ content: guildOnlyMessage, flags: MessageFlags.Ephemeral });
        return;
      }

      await deferComponentUpdate(interaction);

      const initialTab = resolveTab(params.tab);
      const typedPlugin = plugin as unknown as PluginContext<TConfig>;
      const result = options.onSelect
        ? await options.onSelect({
            guildId: interaction.guildId,
            userId: interaction.user.id,
            ownerId: params.ownerId,
            tab: initialTab,
            selectId: params.selectId,
            values: interaction.values,
            interaction,
            plugin: typedPlugin,
            ids: createIds(params.ownerId, initialTab),
          })
        : { selection: interaction.values[0] };

      const nextTab = result?.tab ? resolveTab(result.tab) : initialTab;
      const nextIds = createIds(params.ownerId, nextTab);
      const state = await options.loadState({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        ownerId: params.ownerId,
        tab: nextTab,
        interaction,
        plugin: typedPlugin,
        ids: nextIds,
      });

      const rendered = options.render({
        state,
        tab: nextTab,
        ownerId: params.ownerId,
        selection: result?.selection ?? interaction.values[0],
        notice: result?.notice,
        tabRow: buildTabRow(params.ownerId, nextTab),
        ids: nextIds,
      });

      await safeUpdate(
        interaction as unknown as UpdatableInteractionLike,
        toMessagePayload(rendered, true),
      );
    },
  });

  const modalSubmit = defineComponent({
    kind: 'modal',
    customId: codecs.modal,
    async execute({ interaction, params, plugin }) {
      if (interaction.user.id !== params.ownerId) {
        await interaction.reply({ content: nonOwnerMessage, flags: MessageFlags.Ephemeral });
        return;
      }
      if (!interaction.guildId) {
        await interaction.reply({ content: guildOnlyMessage, flags: MessageFlags.Ephemeral });
        return;
      }

      await deferComponentUpdate(
        interaction as unknown as {
          readonly deferred?: boolean;
          readonly replied?: boolean;
          deferUpdate?(): Promise<unknown>;
        },
      );

      const initialTab = resolveTab(params.tab);
      const typedPlugin = plugin as unknown as PluginContext<TConfig>;
      const result = options.onModal
        ? await options.onModal({
            guildId: interaction.guildId,
            userId: interaction.user.id,
            ownerId: params.ownerId,
            tab: initialTab,
            modalId: params.modalId,
            arg: params.arg,
            interaction,
            plugin: typedPlugin,
            ids: createIds(params.ownerId, initialTab),
          })
        : undefined;

      const nextTab = result?.tab ? resolveTab(result.tab) : initialTab;
      const nextIds = createIds(params.ownerId, nextTab);
      const state = await options.loadState({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        ownerId: params.ownerId,
        tab: nextTab,
        interaction,
        plugin: typedPlugin,
        ids: nextIds,
      });

      const rendered = options.render({
        state,
        tab: nextTab,
        ownerId: params.ownerId,
        selection: result?.selection,
        notice: result?.notice,
        tabRow: buildTabRow(params.ownerId, nextTab),
        ids: nextIds,
      });

      await safeUpdate(
        interaction as unknown as UpdatableInteractionLike,
        toMessagePayload(rendered, true),
      );
    },
  });

  return {
    command,
    components: [
      tabButton as unknown as AnyComponentDefinition<TConfig>,
      actionButton as unknown as AnyComponentDefinition<TConfig>,
      selectMenu as unknown as AnyComponentDefinition<TConfig>,
      modalSubmit as unknown as AnyComponentDefinition<TConfig>,
    ],
    commandDefinition,
    codecs,
    buildTabRow,
    createIds,
  };
}
