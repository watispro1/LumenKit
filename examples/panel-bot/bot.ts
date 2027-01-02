import { GatewayIntentBits } from 'discord.js';
import { createBot } from '../../src/index.js';
import { panelBotPlugin } from './panel.plugin.js';

const bot = createBot({
  env: true,
  token: process.env['DISCORD_BOT_TOKEN'],
  intents: [GatewayIntentBits.Guilds],
  plugins: [panelBotPlugin],
  deploy: {
    enabled: true,
    ...(process.env['DISCORD_DEV_GUILD_ID'] ? { guildId: process.env['DISCORD_DEV_GUILD_ID'] } : {}),
  },
  onReady(client) {
    console.log(`Panel bot online as ${client.user?.tag}`);
  },
});

await bot.start();
