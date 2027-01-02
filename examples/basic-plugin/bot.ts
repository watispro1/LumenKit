import { GatewayIntentBits } from 'discord.js';
import { createBot } from '../../src/index.js';
import { helloPlugin } from './plugin.js';

/**
 * Example standalone LumenKit bot using `createBot()`.
 */
export async function startBot(token: string, devGuildId?: string): Promise<void> {
  const bot = createBot({
    token,
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    prefix: '!',
    ownerIds: ['123456789012345678'],
    deploy: {
      enabled: true,
      ...(devGuildId ? { guildId: devGuildId } : {}),
    },
    onReady(readyClient) {
      console.log(`Logged in as ${readyClient.user?.tag}`);
    },
  });

  bot.use(helloPlugin, {
    config: {
      defaultGreeting: 'Welcome',
    },
  });

  await bot.start();
}
