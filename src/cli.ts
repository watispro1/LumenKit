#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Options for {@link scaffoldPlugin}.
 */
export interface ScaffoldPluginOptions {
  /** Kebab-case plugin name (e.g. `'welcome'`, `'mod-tools'`). */
  readonly name: string;
  /** Directory where the plugin files should be created. */
  readonly targetDir: string;
}

/** Result returned by {@link scaffoldPlugin}. */
export interface ScaffoldPluginResult {
  readonly pluginFile: string;
  readonly testFile: string;
}

function toCamelCase(kebab: string): string {
  return kebab.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

/**
 * Scaffolds a typed LumenKit plugin file and matching offline Vitest test file.
 */
export async function scaffoldPlugin(options: ScaffoldPluginOptions): Promise<ScaffoldPluginResult> {
  const sanitized = options.name.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(sanitized)) {
    throw new Error(
      `Invalid plugin name "${options.name}". Use lowercase kebab-case starting with a letter (e.g. "my-plugin").`,
    );
  }

  const varName = `${toCamelCase(sanitized)}Plugin`;
  const dir = resolve(options.targetDir);
  await mkdir(dir, { recursive: true });

  const pluginFile = join(dir, `${sanitized}.plugin.ts`);
  const testFile = join(dir, `${sanitized}.plugin.test.ts`);

  const pluginSource = `import { SlashCommandBuilder } from 'discord.js';
import { cooldown, definePlugin, guildOnly } from '@watispro1/lumenkit';

export const ${varName} = definePlugin({
  name: '${sanitized}',
  version: '0.1.0',
  description: 'LumenKit plugin: ${sanitized}',

  config: {
    enabled: {
      type: 'boolean',
      default: true,
      description: 'Enable or disable this plugin per guild.',
    },
  },

  commands: [
    {
      kind: 'slash',
      name: '${sanitized}',
      description: 'Run the ${sanitized} command',
      builder: new SlashCommandBuilder()
        .setName('${sanitized}')
        .setDescription('Run the ${sanitized} command'),
      guards: [guildOnly(), cooldown({ durationMs: 3_000 })],
      async execute({ interaction, plugin }) {
        const cfg = interaction.guildId
          ? await plugin.getGuildConfig(interaction.guildId)
          : plugin.config;

        if (!cfg.enabled) {
          await interaction.reply({ content: 'This plugin is disabled in this server.', ephemeral: true });
          return;
        }

        await interaction.reply(\`Hello from ${sanitized}, \${interaction.user.username}!\`);
      },
    },
  ],

  onLoad(ctx) {
    ctx.logger.info('${sanitized} plugin loaded.');
  },
});
`;

  const testSource = `import { describe, expect, it } from 'vitest';
import { createLumen } from '@watispro1/lumenkit';
import { createMockClient, createMockSlashInteraction, createSilentLogger } from '@watispro1/lumenkit/testing';
import { ${varName} } from './${sanitized}.plugin.js';

describe('${sanitized} plugin', () => {
  it('responds to /${sanitized}', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });
    await lumen.register(${varName});

    const { interaction, replies } = createMockSlashInteraction('${sanitized}');
    expect(await lumen.handleInteraction(interaction)).toBe(true);
    expect(replies[0]?.payload).toBe('Hello from ${sanitized}, TestUser!');
  });
});
`;

  await writeFile(pluginFile, pluginSource, 'utf8');
  await writeFile(testFile, testSource, 'utf8');

  return { pluginFile, testFile };
}

function printHelp(): void {
  console.log(`LumenKit CLI

Usage:
  lumenkit create-plugin <name> [--dir <path>]

Examples:
  npx lumenkit create-plugin welcome
  npx lumenkit create-plugin mod-tools --dir ./src/plugins
`);
}

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;

  if (!command || command === '-h' || command === '--help') {
    printHelp();
    return;
  }

  if (command === 'create-plugin') {
    const name = rest[0];
    if (!name || name.startsWith('-')) {
      console.error('Error: missing <name> argument.');
      printHelp();
      process.exitCode = 1;
      return;
    }

    let targetDir = process.cwd();
    const dirFlagIdx = rest.indexOf('--dir');
    if (dirFlagIdx !== -1 && rest[dirFlagIdx + 1]) {
      targetDir = rest[dirFlagIdx + 1]!;
    }

    const result = await scaffoldPlugin({ name, targetDir });
    console.log(`Created LumenKit plugin:
  - ${result.pluginFile}
  - ${result.testFile}`);
    return;
  }

  console.error(`Unknown command: "${command}"`);
  printHelp();
  process.exitCode = 1;
}

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
