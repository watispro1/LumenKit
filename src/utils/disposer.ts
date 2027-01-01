/**
 * Cleanup callback registered with a {@link PluginDisposer}.
 */
export type DisposeCallback = () => Promise<void> | void;

/**
 * Standardized resource disposal registry attached to every {@link PluginContext}.
 * Ensures timers, listeners, watchers, and connections are cleaned up reliably
 * in LIFO order when a plugin unloads, reloads, or fails initialization.
 */
export interface PluginDisposer {
  /**
   * Registers a cleanup callback. Returns a function that unregisters the
   * callback if it has already been cleaned up manually.
   */
  add(dispose: DisposeCallback): () => void;
  /** Number of currently registered cleanup callbacks. */
  readonly size: number;
  /**
   * Runs every registered cleanup callback in reverse (LIFO) order.
   * All callbacks are attempted even if one throws; returns an array of any
   * errors thrown during disposal.
   */
  disposeAll(): Promise<readonly unknown[]>;
}

/**
 * Creates a fresh {@link PluginDisposer} instance.
 */
export function createPluginDisposer(): PluginDisposer {
  const callbacks: DisposeCallback[] = [];

  return {
    add(dispose: DisposeCallback): () => void {
      callbacks.push(dispose);
      let removed = false;
      return () => {
        if (removed) return;
        removed = true;
        const idx = callbacks.indexOf(dispose);
        if (idx !== -1) callbacks.splice(idx, 1);
      };
    },

    get size(): number {
      return callbacks.length;
    },

    async disposeAll(): Promise<readonly unknown[]> {
      const toRun = callbacks.splice(0, callbacks.length).reverse();
      const errors: unknown[] = [];

      for (const fn of toRun) {
        try {
          await fn();
        } catch (error) {
          errors.push(error);
        }
      }

      return errors;
    },
  };
}
