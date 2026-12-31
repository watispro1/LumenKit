import type { Interaction } from 'discord.js';
import { buildGuardContextFromInteraction, runGuards } from '../guards/permissions.js';
import { runInErrorBoundary } from '../utils/context.js';
import type {
  ComponentDefinition,
  ComponentInteractionMap,
  ComponentKind,
  ComponentMatcher,
  CustomIdCodec,
  Guard,
  GuardContext,
  GuardResult,
  LumenLogger,
  PluginContext,
  PluginErrorContext,
} from '../types.js';

interface RegisteredComponentEntry {
  readonly pluginName: string;
  readonly definition: ComponentDefinition<ComponentKind, Record<string, string | number | boolean>>;
  readonly pluginContext: PluginContext;
  readonly pluginGuards: readonly Guard[];
  readonly onPluginError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
}

/**
 * Options for {@link ComponentLoader}.
 */
export interface ComponentLoaderOptions {
  readonly logger: LumenLogger;
  readonly onGuardDenied?: (
    result: Extract<GuardResult, { readonly ok: false }>,
    ctx: GuardContext,
  ) => Promise<void> | void;
  readonly onManagerError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
}

function isCustomIdCodec(
  matcher: ComponentMatcher<Record<string, string | number | boolean>>,
): matcher is CustomIdCodec<Record<string, string | number | boolean>> {
  return (
    typeof matcher === 'object' &&
    matcher !== null &&
    !(matcher instanceof RegExp) &&
    typeof matcher.parse === 'function' &&
    typeof matcher.build === 'function'
  );
}

function resolveComponentKind(interaction: Interaction): {
  kind: ComponentKind;
  interaction: ComponentInteractionMap[ComponentKind];
} | null {
  if (interaction.isButton()) return { kind: 'button', interaction };
  if (interaction.isStringSelectMenu()) return { kind: 'stringSelect', interaction };
  if (interaction.isUserSelectMenu()) return { kind: 'userSelect', interaction };
  if (interaction.isRoleSelectMenu()) return { kind: 'roleSelect', interaction };
  if (interaction.isChannelSelectMenu()) return { kind: 'channelSelect', interaction };
  if (interaction.isMentionableSelectMenu()) return { kind: 'mentionableSelect', interaction };
  if (interaction.isModalSubmit()) return { kind: 'modal', interaction };
  return null;
}

/**
 * Routes Discord button, select menu, and modal interactions to registered
 * plugin handlers using string prefixes, regular expressions, or typed
 * {@link CustomIdCodec} parsers.
 */
export class ComponentLoader {
  private readonly entries: RegisteredComponentEntry[] = [];

  constructor(private readonly options: ComponentLoaderOptions) {}

  /** Registers all component handlers belonging to a plugin. */
  registerPluginComponents(
    pluginName: string,
    components: readonly ComponentDefinition<ComponentKind, Record<string, string | number | boolean>>[],
    pluginContext: PluginContext,
    pluginGuards: readonly Guard[],
    onPluginError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void,
  ): void {
    for (const definition of components) {
      this.entries.push({
        pluginName,
        definition,
        pluginContext,
        pluginGuards,
        onPluginError,
      });
    }
  }

  /** Unregisters all component handlers owned by `pluginName`. */
  unregisterPluginComponents(pluginName: string): void {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.entries[i]?.pluginName === pluginName) {
        this.entries.splice(i, 1);
      }
    }
  }

  /** Dispatches an incoming component or modal interaction. Returns `true` if matched. */
  async handleInteraction(interaction: Interaction): Promise<boolean> {
    const resolved = resolveComponentKind(interaction);
    if (!resolved) return false;

    const customId = resolved.interaction.customId;

    for (const entry of this.entries) {
      if (entry.definition.kind !== resolved.kind) continue;

      const matcher = entry.definition.customId;
      let params: Record<string, string | number | boolean> = {};
      let match: RegExpExecArray | undefined;
      let matched = false;

      if (typeof matcher === 'string') {
        matched = customId === matcher || customId.startsWith(`${matcher}:`);
      } else if (matcher instanceof RegExp) {
        const execResult = matcher.exec(customId);
        if (execResult) {
          matched = true;
          match = execResult;
        }
      } else if (isCustomIdCodec(matcher)) {
        const parsed = matcher.parse(customId);
        if (parsed !== null) {
          matched = true;
          params = parsed;
        }
      }

      if (!matched) continue;

      const targetName = entry.definition.name ?? customId;
      const guardCtx = buildGuardContextFromInteraction(
        resolved.interaction,
        entry.pluginContext,
        targetName,
        'component',
      );
      const allGuards = [
        ...(entry.definition.skipPluginGuards ? [] : entry.pluginGuards),
        ...(entry.definition.guards ?? []),
      ];

      const guardRun = await runInErrorBoundary(() => runGuards(allGuards, guardCtx), {
        info: { pluginName: entry.pluginName, phase: 'guard', target: targetName },
        logger: entry.pluginContext.logger,
        onPluginError: entry.onPluginError,
        onManagerError: this.options.onManagerError,
      });

      if (!guardRun.ok) return true;
      if (!guardRun.value.ok) {
        await this.notifyGuardDenied(guardRun.value, guardCtx);
        return true;
      }

      await runInErrorBoundary(
        () =>
          entry.definition.execute({
            interaction: resolved.interaction,
            params,
            match,
            plugin: entry.pluginContext,
            t: (key, tParams) => entry.pluginContext.i18n.t(key, tParams, resolved.interaction.locale),
          }),
        {
          info: { pluginName: entry.pluginName, phase: 'component', target: targetName },
          logger: entry.pluginContext.logger,
          onPluginError: entry.onPluginError,
          onManagerError: this.options.onManagerError,
        },
      );

      return true;
    }

    return false;
  }

  private async notifyGuardDenied(
    result: Extract<GuardResult, { readonly ok: false }>,
    ctx: GuardContext,
  ): Promise<void> {
    if (result.silent) {
      return;
    }

    if (this.options.onGuardDenied) {
      await this.options.onGuardDenied(result, ctx);
      return;
    }

    if (ctx.interaction && ctx.interaction.isRepliable()) {
      const payload = { content: result.reason, ephemeral: result.ephemeral ?? true };
      if (ctx.interaction.replied || ctx.interaction.deferred) {
        await ctx.interaction.followUp(payload);
      } else {
        await ctx.interaction.reply(payload);
      }
    }
  }
}
