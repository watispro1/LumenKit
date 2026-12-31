import { describe, expect, it, vi } from 'vitest';
import {
  attachToDiscordx,
  createCustomIdCodec,
  createI18n,
  createLumen,
  createNecordProvider,
  createSapphirePlugin,
  definePlugin,
  registerPlugin,
} from '../src/index.js';
import {
  createMockButtonInteraction,
  createMockClient,
  createMockMessage,
  createMockModalInteraction,
  createMockSelectInteraction,
  createMockSlashInteraction,
  createMockUserContextInteraction,
  createSilentLogger,
} from '../src/testing.js';
import { greetButtonId, helloPlugin } from '../examples/basic-plugin/plugin.js';

describe('LumenManager & full plugin lifecycle', () => {
  it('runs lifecycle hooks, commands, components, i18n, and REST payloads', async () => {
    const client = createMockClient({ ready: false, shard: { ids: [0], count: 4 } });
    const lumen = createLumen(client, { prefix: '!', logger: createSilentLogger() });

    const order: string[] = [];
    const customBtn = createCustomIdCodec('demo/btn', { step: 'number' });
    const i18n = createI18n({
      'en-US': { 'cmd.desc': 'Ping pong', 'msg.pong': 'Pong {{ms}}ms' },
      'fr': { 'cmd.desc': 'Ping pong FR', 'msg.pong': 'Pong FR {{ms}}ms' },
    });

    const plugin = definePlugin({
      name: 'demo',
      version: '1.2.3',
      i18n: {
        'en-US': { 'msg.pong': 'Pong {{ms}}ms' },
        'fr': { 'msg.pong': 'Pong FR {{ms}}ms' },
      },
      commands: [
        {
          kind: 'slash',
          name: 'ping',
          description: 'Ping pong',
          descriptionLocalizations: i18n.toLocalizationMap('cmd.desc'),
          async execute({ interaction, t }) {
            await interaction.reply(t('msg.pong', { ms: 42 }));
          },
        },
        {
          kind: 'user',
          name: 'Inspect User',
          async execute({ interaction }) {
            await interaction.reply(`User:${interaction.targetId}`);
          },
        },
        {
          kind: 'prefix',
          name: 'echo',
          aliases: ['say'],
          async execute({ message, args }) {
            await message.reply(args.join(' '));
          },
        },
      ],
      components: [
        {
          kind: 'button',
          customId: customBtn,
          async execute({ interaction, params }) {
            await interaction.reply(`step=${params.step}`);
          },
        },
        {
          kind: 'stringSelect',
          customId: 'color',
          async execute({ interaction }) {
            await interaction.reply(`picked=${interaction.values.join(',')}`);
          },
        },
        {
          kind: 'modal',
          customId: /^feedback:(\d+)$/,
          async execute({ interaction, match }) {
            await interaction.reply(`id=${match?.[1]}:${interaction.fields.getTextInputValue('body')}`);
          },
        },
      ],
      events: [
        {
          source: 'custom',
          event: 'demo:pinged',
          execute(_ctx, payload) {
            order.push(`custom:${String(payload)}`);
          },
        },
      ],
      onLoad(ctx) {
        order.push(`load:${ctx.shard.shardCount}`);
        ctx.registerService('math', { add: (a: number, b: number) => a + b });
      },
      onReady() {
        order.push('ready');
      },
      onUnload() {
        order.push('unload');
      },
    });

    const ctx = await lumen.register(plugin);
    expect(order).toEqual(['load:4']);
    expect(ctx.shard.isSharded).toBe(true);
    expect(ctx.shard.shardIdForGuild('175928847299117063')).toBeGreaterThanOrEqual(0);
    expect(ctx.getService<{ add(a: number, b: number): number }>('math')?.add(2, 3)).toBe(5);

    // Fire ready
    client.emit('ready', client);
    await vi.waitFor(() => expect(order).toContain('ready'));

    // Slash command + i18n
    const slash = createMockSlashInteraction('ping', { locale: 'fr' });
    expect(await lumen.handleInteraction(slash.interaction)).toBe(true);
    expect(slash.replies[0]?.payload).toBe('Pong FR 42ms');

    // User context menu command
    const userCmd = createMockUserContextInteraction('Inspect User', 'user-77');
    expect(await lumen.handleInteraction(userCmd.interaction)).toBe(true);
    expect(userCmd.replies[0]?.payload).toBe('User:user-77');

    // Prefix command via alias
    const msg = createMockMessage('!say hello world');
    expect(await lumen.handleMessage(msg.message)).toBe(true);
    expect(msg.replies[0]).toBe('hello world');

    // Typed button
    const btn = createMockButtonInteraction(customBtn.build({ step: 9 }));
    expect(await lumen.handleInteraction(btn.interaction)).toBe(true);
    expect(btn.replies[0]?.payload).toBe('step=9');

    // String select menu
    const select = createMockSelectInteraction('color:primary', ['red', 'blue']);
    expect(await lumen.handleInteraction(select.interaction)).toBe(true);
    expect(select.replies[0]?.payload).toBe('picked=red,blue');

    // Regex modal
    const modal = createMockModalInteraction('feedback:55', { body: 'great!' });
    expect(await lumen.handleInteraction(modal.interaction)).toBe(true);
    expect(modal.replies[0]?.payload).toBe('id=55:great!');

    // Custom event bus
    await lumen.emitCustomEventAsync('demo:pinged', 'ok');
    expect(order).toContain('custom:ok');

    // REST payloads
    const payloads = lumen.getSlashCommandPayloads();
    expect(payloads).toHaveLength(2);
    expect(payloads[0]?.name).toBe('ping');

    // Unregister cleans up
    await lumen.unregister('demo');
    expect(order).toContain('unload');
    expect(lumen.hasPlugin('demo')).toBe(false);
  });

  it('isolates plugin errors via error boundaries without crashing the manager', async () => {
    const client = createMockClient({ ready: true });
    const managerErrors: string[] = [];
    const pluginErrors: string[] = [];

    const lumen = createLumen(client, {
      logger: createSilentLogger(),
      onError(_err, info) {
        managerErrors.push(`${info.pluginName}:${info.phase}:${info.target ?? ''}`);
      },
    });

    const broken = definePlugin({
      name: 'broken',
      commands: [
        {
          kind: 'slash',
          name: 'boom',
          description: 'Always throws',
          execute() {
            throw new Error('kaboom');
          },
        },
      ],
      onError(_err, info) {
        pluginErrors.push(`${info.phase}:${info.target ?? ''}`);
      },
    });

    await lumen.register(broken);
    const { interaction } = createMockSlashInteraction('boom');

    // Must NOT reject
    await expect(lumen.handleInteraction(interaction)).resolves.toBe(true);
    expect(pluginErrors).toEqual(['command:boom']);
    expect(managerErrors).toEqual(['broken:command:boom']);
  });

  it('reloads a plugin and rolls back if the replacement fails validation', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    const v1 = definePlugin({
      name: 'hot',
      version: '1.0.0',
      commands: [
        {
          kind: 'slash',
          name: 'ver',
          description: 'version',
          async execute({ interaction }) {
            await interaction.reply('v1');
          },
        },
      ],
    });

    const v2 = definePlugin({
      name: 'hot',
      version: '2.0.0',
      commands: [
        {
          kind: 'slash',
          name: 'ver',
          description: 'version',
          async execute({ interaction }) {
            await interaction.reply('v2');
          },
        },
      ],
    });

    const invalidV3 = definePlugin({
      name: 'hot',
      version: '3.0.0',
      config: {
        requiredField: { type: 'string', required: true },
      },
    });

    await lumen.register(v1);
    await lumen.reload('hot', v2);

    const res2 = createMockSlashInteraction('ver');
    await lumen.handleInteraction(res2.interaction);
    expect(res2.replies[0]?.payload).toBe('v2');

    // Failed reload should roll back to v2
    await expect(lumen.reload('hot', invalidV3)).rejects.toThrow(/requiredField/);
    expect(lumen.hasPlugin('hot')).toBe(true);
    const resAfterRollback = createMockSlashInteraction('ver');
    await lumen.handleInteraction(resAfterRollback.interaction);
    expect(resAfterRollback.replies[0]?.payload).toBe('v2');
  });

  it('integrates with vanilla, Sapphire, discordx, and Necord host adapters', async () => {
    const vanillaClient = createMockClient({ ready: true });
    await registerPlugin(vanillaClient, helloPlugin, {
      managerOptions: { logger: createSilentLogger() },
    });

    const sapphireClient = createMockClient({ ready: true });
    const sapphirePlugin = createSapphirePlugin([helloPlugin], { logger: createSilentLogger() });
    await sapphirePlugin.preLogin.call(sapphireClient);
    await sapphirePlugin.postLogin.call(sapphireClient);

    const discordxClient = createMockClient({ ready: true });
    const dxManager = await attachToDiscordx(discordxClient, [helloPlugin], {
      logger: createSilentLogger(),
    });
    expect(dxManager.hasPlugin('hello')).toBe(true);

    const necordClient = createMockClient({ ready: true });
    const provider = createNecordProvider('DISCORD_CLIENT', [helloPlugin], {
      logger: createSilentLogger(),
    });
    const necordManager = await provider.useFactory(necordClient);
    expect(necordManager.hasPlugin('hello')).toBe(true);

    // Exercise the example plugin's slash command + typed button
    const slash = createMockSlashInteraction('hello', { locale: 'es-ES' });
    await necordManager.handleInteraction(slash.interaction);
    expect(slash.replies).toHaveLength(1);

    const btn = createMockButtonInteraction(
      greetButtonId.build({ fromUserId: 'user-1', count: 2 }),
      { locale: 'en-US' },
    );
    await necordManager.handleInteraction(btn.interaction);
    expect(btn.replies[0]?.payload).toEqual({
      content: 'TestUser waved back! (Wave #3)',
      ephemeral: true,
    });
  });
});
