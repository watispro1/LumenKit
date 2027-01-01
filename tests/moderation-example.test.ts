import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionFlagsBits } from 'discord.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createLumen, definePlugin } from '../src/index.js';
import { scaffoldPlugin } from '../src/cli.js';
import {
  createMockAutocompleteInteraction,
  createMockClient,
  createMockMessageContextInteraction,
  createMockModalInteraction,
  createMockSlashInteraction,
  createSilentLogger,
} from '../src/testing.js';
import {
  moderationPlugin,
  warnModalId,
  type WarningRecord,
} from '../examples/moderation-plugin/plugin.js';

describe('moderation example plugin & CLI scaffolder', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('exercises autocomplete, slash /warn, message context report, modal submit, and custom events', async () => {
    const client = createMockClient({ ready: true });
    const lumen = createLumen(client, { logger: createSilentLogger() });

    const warnedEvents: WarningRecord[] = [];
    const listenerPlugin = definePlugin({
      name: 'audit-listener',
      events: [
        {
          source: 'custom',
          event: 'moderation:warned',
          execute(_ctx, payload) {
            warnedEvents.push(payload as WarningRecord);
          },
        },
      ],
    });

    await lumen.register(moderationPlugin);
    await lumen.register(listenerPlugin);

    // Autocomplete filters preset reasons for authorized moderators
    const auto = createMockAutocompleteInteraction('warn', 'reason', 'spam', {
      memberPermissions: [PermissionFlagsBits.ModerateMembers],
    });
    await lumen.handleInteraction(auto.interaction);
    expect(auto.responses[0]?.[0]?.value).toBe('Spamming or flooding chat');

    // /warn denied without ModerateMembers
    const denied = createMockSlashInteraction('warn', {
      optionValues: { target: 'u-2', reason: 'Spam' },
    });
    await lumen.handleInteraction(denied.interaction);
    expect(denied.replies[0]?.payload).toMatchObject({ flags: 64 });
    expect(warnedEvents).toHaveLength(0);

    // /warn succeeds with ModerateMembers
    const ok = createMockSlashInteraction('warn', {
      memberPermissions: [PermissionFlagsBits.ModerateMembers],
      optionValues: { target: 'u-2', reason: 'Spam' },
    });
    await lumen.handleInteraction(ok.interaction);
    expect(ok.replies[0]?.payload).toMatchObject({
      content: 'Warned <@u-2>: Spam (threshold: 3)',
      ephemeral: true,
    });

    // Report Message context menu
    const report = createMockMessageContextInteraction('Report Message', 'bad link', {
      targetMessageId: 'm-42',
    });
    await lumen.handleInteraction(report.interaction);
    expect(report.replies[0]?.payload).toMatchObject({
      content: 'Message m-42 has been reported to moderators.',
    });

    // Modal submit with typed CustomIdCodec
    const modal = createMockModalInteraction(
      warnModalId.build({ targetUserId: 'u-9', severity: 3 }),
      { reason: 'Repeated offenses' },
      { memberPermissions: [PermissionFlagsBits.ModerateMembers] },
    );
    await lumen.handleInteraction(modal.interaction);
    expect(modal.replies[0]?.payload).toMatchObject({
      content: 'Recorded severity-3 warning for <@u-9>: Repeated offenses',
    });
  });

  it('scaffolds a typed plugin and Vitest test via scaffoldPlugin()', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lumenkit-cli-'));
    tempDirs.push(dir);

    const { pluginFile, testFile } = await scaffoldPlugin({
      name: 'welcome-bot',
      targetDir: dir,
    });

    const pluginSrc = await readFile(pluginFile, 'utf8');
    const testSrc = await readFile(testFile, 'utf8');

    expect(pluginSrc).toContain('export const welcomeBotPlugin = definePlugin(');
    expect(testSrc).toContain("import { welcomeBotPlugin } from './welcome-bot.plugin.js';");

    await expect(scaffoldPlugin({ name: 'Bad Name!', targetDir: dir })).rejects.toThrow(
      /lowercase kebab-case/,
    );
  });
});
