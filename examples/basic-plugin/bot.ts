import { Client, GatewayIntentBits } from 'discord.js';
import { createLumen } from '../../src/index.js';
import { helloPlugin } from './plugin.js';

/**
 * Example host bot wiring up LumenKit with a vanilla discord.js Client.
 */
export async function startBot(token: string): Promise<void> {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  const lumen = createLumen(client, {
    prefix: '!',
    ownerIds: ['123456789012345678'],
  });

  await lumen.register(helloPlugin, {
    config: {
      defaultGreeting: 'Welcome',
    },
  });

  // Deploy slash/context commands with Discord REST using:
  // const payloads = lumen.getSlashCommandPayloads();

  await client.login(token);
}
