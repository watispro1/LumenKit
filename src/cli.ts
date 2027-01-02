import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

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

  const pluginSource = `import { MessageFlags, SlashCommandBuilder } from 'discord.js';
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
          await interaction.reply({
            content: 'This plugin is disabled in this server.',
            flags: MessageFlags.Ephemeral,
          });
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

/** Options for {@link scaffoldApp}. */
export interface ScaffoldAppOptions {
  /** Kebab-case bot application name (e.g. `'my-bot'`). */
  readonly name: string;
  /** Parent directory where `<name>/` should be created. */
  readonly targetDir: string;
}

/** Result returned by {@link scaffoldApp}. */
export interface ScaffoldAppResult {
  readonly appDir: string;
  readonly files: readonly string[];
}

/**
 * Scaffolds a complete standalone LumenKit Discord bot application using `createBot()`.
 */
export async function scaffoldApp(options: ScaffoldAppOptions): Promise<ScaffoldAppResult> {
  const sanitized = options.name.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]*$/.test(sanitized)) {
    throw new Error(
      `Invalid app name "${options.name}". Use lowercase kebab-case starting with a letter (e.g. "my-bot").`,
    );
  }

  const appDir = join(resolve(options.targetDir), sanitized);
  const srcDir = join(appDir, 'src');
  const pluginsDir = join(srcDir, 'plugins');
  await mkdir(pluginsDir, { recursive: true });

  const pkgJsonPath = join(appDir, 'package.json');
  const tsconfigPath = join(appDir, 'tsconfig.json');
  const envExamplePath = join(appDir, '.env.example');
  const entryPath = join(srcDir, 'index.ts');

  const pkgJson = JSON.stringify(
    {
      name: sanitized,
      version: '0.1.0',
      private: true,
      type: 'module',
      scripts: {
        build: 'tsc',
        start: 'node dist/index.js',
        typecheck: 'tsc --noEmit',
        test: 'vitest run',
      },
      dependencies: {
        '@watispro1/lumenkit': '^0.5.0',
        'discord.js': '^14.18.0',
      },
      devDependencies: {
        '@types/node': '^22.10.0',
        typescript: '^5.8.0',
        vitest: '^3.0.0',
      },
    },
    null,
    2,
  );

  const tsconfig = JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        outDir: 'dist',
        rootDir: 'src',
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
      },
      include: ['src'],
    },
    null,
    2,
  );

  const envExample = `DISCORD_BOT_TOKEN=your-bot-token-here
# Optional: set for instant guild command sync during development
DISCORD_DEV_GUILD_ID=
`;

  const entrySource = `import { GatewayIntentBits } from 'discord.js';
import { createBot } from '@watispro1/lumenkit';
import { helloPlugin } from './plugins/hello.plugin.js';

const bot = createBot({
  env: true,
  token: process.env['DISCORD_BOT_TOKEN'],
  intents: [GatewayIntentBits.Guilds],
  plugins: [helloPlugin],
  deploy: {
    enabled: process.env['AUTO_REGISTER_COMMANDS'] !== 'false',
    guildId: process.env['DISCORD_DEV_GUILD_ID']?.trim() || undefined,
  },
  onReady(readyClient) {
    console.log(\`${sanitized} online as \${readyClient.user?.tag}\`);
  },
});

await bot.start();
`;

  await writeFile(pkgJsonPath, `${pkgJson}\n`, 'utf8');
  await writeFile(tsconfigPath, `${tsconfig}\n`, 'utf8');
  await writeFile(envExamplePath, envExample, 'utf8');
  await writeFile(entryPath, entrySource, 'utf8');

  const starter = await scaffoldPlugin({ name: 'hello', targetDir: pluginsDir });

  return {
    appDir,
    files: [
      pkgJsonPath,
      tsconfigPath,
      envExamplePath,
      entryPath,
      starter.pluginFile,
      starter.testFile,
    ],
  };
}

function printHelp(): void {
  console.log(`LumenKit Framework CLI (@watispro1/lumenkit)

Usage:
  npx @watispro1/lumenkit create-app <name> [--dir <path>]
  npx @watispro1/lumenkit create-plugin <name> [--dir <path>]

Examples:
  npx @watispro1/lumenkit create-app my-discord-bot
  npx @watispro1/lumenkit create-plugin welcome --dir ./src/plugins
`);
}

/**
 * Executes the LumenKit CLI with the provided argument list.
 */
export async function runCli(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;

  if (!command || command === '-h' || command === '--help') {
    printHelp();
    return;
  }

  if (command === 'create-app') {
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

    const result = await scaffoldApp({ name, targetDir });
    console.log(`Created LumenKit bot app in ${result.appDir}:`);
    for (const file of result.files) {
      console.log(`  - ${file}`);
    }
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
