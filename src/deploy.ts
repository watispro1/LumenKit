import { REST, Routes, type RESTPostAPIApplicationCommandsJSONBody } from 'discord.js';
import type { LumenManagerLike } from './types.js';

/** Minimal REST client interface accepted by {@link deployCommands} for testing. */
export interface RestClientLike {
  put(route: `/${string}`, options: { body: unknown }): Promise<unknown>;
}

/**
 * Options for {@link deployCommands}.
 */
export interface DeployCommandsOptions {
  /** Bot token used to authenticate with Discord REST (ignored if `rest` is provided). */
  readonly token?: string;
  /** Discord Application (client) ID. */
  readonly applicationId: string;
  /**
   * Optional guild ID for instant guild-scoped command deployment (recommended in dev).
   * When omitted, deploys globally across all guilds.
   */
  readonly guildId?: string;
  /** Optional custom payload list; defaults to `manager.getSlashCommandPayloads()`. */
  readonly payloads?: readonly RESTPostAPIApplicationCommandsJSONBody[];
  /**
   * Additional host-bot command payloads merged with LumenKit's payloads before
   * bulk-PUT deployment so host commands are not overwritten.
   */
  readonly extraPayloads?: readonly RESTPostAPIApplicationCommandsJSONBody[];
  /** Optional pre-configured `REST` instance (useful for custom retry/rate-limit config or tests). */
  readonly rest?: RestClientLike;
}

/**
 * Result returned by {@link deployCommands}.
 */
export interface DeployCommandsResult {
  readonly scope: 'global' | 'guild';
  readonly guildId?: string;
  readonly count: number;
  readonly route: `/${string}`;
  readonly response: unknown;
}

/**
 * Deploys slash and context menu command payloads registered in a `LumenManager`
 * to Discord's REST API (globally or to a single guild).
 *
 * **Warning:** Discord's bulk `PUT` endpoint replaces **all** application commands
 * in the target scope. If your host bot registers its own commands outside
 * LumenKit, pass them via `extraPayloads` (or deploy `manager.getSlashCommandPayloads()`
 * through your host framework's own registration pipeline).
 */
export async function deployCommands(
  manager: LumenManagerLike,
  options: DeployCommandsOptions,
): Promise<DeployCommandsResult> {
  const basePayloads = options.payloads ?? manager.getSlashCommandPayloads();
  const payloads = options.extraPayloads
    ? [...basePayloads, ...options.extraPayloads]
    : [...basePayloads];
  let rest = options.rest;

  if (!rest) {
    if (!options.token) {
      throw new Error('LumenKit: deployCommands() requires either "token" or a custom "rest" client.');
    }
    rest = new REST({ version: '10' }).setToken(options.token);
  }

  const route = options.guildId
    ? Routes.applicationGuildCommands(options.applicationId, options.guildId)
    : Routes.applicationCommands(options.applicationId);

  const response = await rest.put(route, { body: payloads });

  return {
    scope: options.guildId ? 'guild' : 'global',
    guildId: options.guildId,
    count: payloads.length,
    route,
    response,
  };
}
