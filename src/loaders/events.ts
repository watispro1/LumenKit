import type { Client, ClientEvents } from 'discord.js';
import { runInErrorBoundary } from '../utils/context.js';
import type { EventDefinition, PluginContext, PluginErrorContext } from '../types.js';

interface BoundClientListener {
  readonly event: keyof ClientEvents;
  readonly listener: (...args: unknown[]) => void;
}

interface BoundCustomListener {
  readonly event: string;
  readonly once: boolean;
  readonly listener: (payload: unknown) => Promise<void>;
}

/**
 * Options for {@link EventLoader}.
 */
export interface EventLoaderOptions {
  readonly client: Client;
  readonly onManagerError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void;
}

/**
 * Manages binding and unbinding of Discord.js client events and LumenKit custom
 * plugin bus events with isolated error boundaries.
 */
export class EventLoader {
  private readonly clientListeners = new Map<string, BoundClientListener[]>();
  private readonly customListeners = new Map<string, BoundCustomListener[]>();

  constructor(private readonly options: EventLoaderOptions) {}

  /** Registers all client and custom event listeners declared by a plugin. */
  registerPluginEvents(
    pluginName: string,
    events: readonly EventDefinition[],
    pluginContext: PluginContext,
    onPluginError?: (error: unknown, info: PluginErrorContext) => Promise<void> | void,
  ): void {
    const boundClient: BoundClientListener[] = [];
    const boundCustom: BoundCustomListener[] = [];

    for (const def of events) {
      if (def.source === 'custom') {
        const listener = async (payload: unknown): Promise<void> => {
          await runInErrorBoundary(() => def.execute(pluginContext, payload), {
            info: { pluginName, phase: 'event', target: `custom:${def.event}` },
            logger: pluginContext.logger,
            onPluginError,
            onManagerError: this.options.onManagerError,
          });
        };
        boundCustom.push({
          event: def.event,
          once: def.once ?? false,
          listener,
        });
      } else {
        const listener = (...args: unknown[]): void => {
          void runInErrorBoundary(
            () =>
              (def.execute as (ctx: PluginContext, ...a: unknown[]) => Promise<void> | void)(
                pluginContext,
                ...args,
              ),
            {
              info: { pluginName, phase: 'event', target: String(def.event) },
              logger: pluginContext.logger,
              onPluginError,
              onManagerError: this.options.onManagerError,
            },
          );
        };

        const emitter = this.options.client as unknown as {
          on(event: string, fn: (...a: unknown[]) => void): void;
          once(event: string, fn: (...a: unknown[]) => void): void;
          off(event: string, fn: (...a: unknown[]) => void): void;
        };

        if (def.once) {
          emitter.once(String(def.event), listener);
        } else {
          emitter.on(String(def.event), listener);
        }

        boundClient.push({ event: def.event, listener });
      }
    }

    if (boundClient.length > 0) {
      this.clientListeners.set(pluginName, boundClient);
    }
    if (boundCustom.length > 0) {
      this.customListeners.set(pluginName, boundCustom);
    }
  }

  /** Unbinds all client and custom event listeners owned by `pluginName`. */
  unregisterPluginEvents(pluginName: string): void {
    const boundClient = this.clientListeners.get(pluginName);
    if (boundClient) {
      const emitter = this.options.client as unknown as {
        off(event: string, fn: (...a: unknown[]) => void): void;
      };
      for (const { event, listener } of boundClient) {
        emitter.off(String(event), listener);
      }
      this.clientListeners.delete(pluginName);
    }
    this.customListeners.delete(pluginName);
  }

  /** Emits a custom event on the plugin bus, invoking all matching listeners. */
  async emitCustomEvent(event: string, payload?: unknown): Promise<void> {
    const tasks: Promise<void>[] = [];

    for (const [pluginName, listeners] of this.customListeners) {
      const remaining: BoundCustomListener[] = [];
      for (const entry of listeners) {
        if (entry.event === event) {
          tasks.push(entry.listener(payload));
          if (!entry.once) {
            remaining.push(entry);
          }
        } else {
          remaining.push(entry);
        }
      }
      if (remaining.length === 0) {
        this.customListeners.delete(pluginName);
      } else {
        this.customListeners.set(pluginName, remaining);
      }
    }

    await Promise.all(tasks);
  }

  /** Removes all listeners across all plugins. */
  clear(): void {
    for (const pluginName of [...this.clientListeners.keys()]) {
      this.unregisterPluginEvents(pluginName);
    }
    this.customListeners.clear();
  }
}
