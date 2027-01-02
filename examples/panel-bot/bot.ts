import { GatewayIntentBits } from 'discord.js';
import { createBot } from '../../src/index.js';
import { panelBotPlugin } from './panel.plugin.js';

const bot = createBot({
  env: true,
  intents: [GatewayIntentBits.Guilds],
  plugins: [panelBotPlugin],
  deploy: true,
  onReady(client) {
    console.log(`Panel bot online as ${client.user?.tag}`);
  },
});

await bot.start();
