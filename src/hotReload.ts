import { watch, type FSWatcher } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isLumenPlugin } from './definePlugin.js';
import type { LumenManager } from './manager.js';
import type { LumenPlugin } from './types.js';

/**
 * Options for {@link createHotReloader}.
 */
export interface HotReloaderOptions {
  /** Debounce interval in milliseconds to coalesce rapid file saves (defaults to `150`). */
  readonly debounceMs?: number;
  /** Optional callback invoked after a successful reload. */
  readonly onReload?: (pluginName: string, filePath: string) => void;
  /** Optional callback invoked if a reload fails. */
  readonly onError?: (error: unknown, filePath: string) => void;
}

/**
 * Dev-mode file watcher that hot-reloads LumenKit plugins from disk using
 * cache-busted ESM dynamic imports.
 *
 * Watches the parent directory (filtering by filename) so atomic rename-style
 * editor saves continue triggering reloads reliably.
 *
 * **Note:** Watching `.ts` files requires a TypeScript-capable Node loader
 * (e.g. `tsx`, `ts-node`, or Node 22+ `--experimental-strip-types`). Helper
 * modules imported by the plugin remain in Node's ESM module cache.
 */
export interface HotReloader {
  /** Starts watching a plugin module file and registers it if not yet loaded. */
  watchFile(filePath: string, exportName?: string): Promise<string>;
  /** Stops watching a specific file. */
  unwatchFile(filePath: string): void;
  /** Stops all active file watchers. */
  close(): void;
}

async function importFreshPlugin(absolutePath: string, exportName?: string): Promise<LumenPlugin> {
  const fileUrl = pathToFileURL(absolutePath);
  fileUrl.searchParams.set('lumen_reload', `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const mod = (await import(fileUrl.href)) as Record<string, unknown>;
  const candidate = exportName ? mod[exportName] : (mod['default'] ?? Object.values(mod).find(isLumenPlugin));

  if (!isLumenPlugin(candidate)) {
    throw new Error(
      `LumenKit HotReloader: module "${absolutePath}" did not export a valid LumenPlugin${exportName ? ` named "${exportName}"` : ''}.`,
    );
  }

  return candidate;
}

/**
 * Creates a dev-mode {@link HotReloader} bound to a {@link LumenManager}.
 *
 * Only activates when `watchFile(...)` is called explicitly—zero side effects on import.
 */
export function createHotReloader(
  manager: LumenManager,
  options: HotReloaderOptions = {},
): HotReloader {
  const debounceMs = options.debounceMs ?? 150;
  const watchers = new Map<
    string,
    { watcher: FSWatcher; timer?: ReturnType<typeof setTimeout>; pluginName: string }
  >();

  return {
    async watchFile(filePath: string, exportName?: string): Promise<string> {
      const absolutePath = resolve(filePath);
      const dir = dirname(absolutePath);
      const targetName = basename(absolutePath);

      const initialPlugin = await importFreshPlugin(absolutePath, exportName);

      if (manager.hasPlugin(initialPlugin.name)) {
        await manager.reload(initialPlugin.name, initialPlugin);
      } else {
        await manager.register(initialPlugin);
      }

      const existing = watchers.get(absolutePath);
      if (existing) {
        existing.watcher.close();
        if (existing.timer) clearTimeout(existing.timer);
      }

      const state: { watcher: FSWatcher; timer?: ReturnType<typeof setTimeout>; pluginName: string } = {
        pluginName: initialPlugin.name,
        // Watch parent directory so atomic rename-style editor saves don't sever the watcher
        watcher: watch(dir, (_eventType, filename) => {
          if (filename !== null && filename !== targetName) {
            return;
          }
          if (state.timer) clearTimeout(state.timer);
          state.timer = setTimeout(() => {
            void (async () => {
              try {
                const updated = await importFreshPlugin(absolutePath, exportName);
                await manager.reload(state.pluginName, updated);
                state.pluginName = updated.name;
                options.onReload?.(updated.name, absolutePath);
              } catch (error) {
                options.onError?.(error, absolutePath);
              }
            })();
          }, debounceMs);
        }),
      };

      watchers.set(absolutePath, state);
      return initialPlugin.name;
    },

    unwatchFile(filePath: string): void {
      const absolutePath = resolve(filePath);
      const entry = watchers.get(absolutePath);
      if (!entry) return;
      if (entry.timer) clearTimeout(entry.timer);
      entry.watcher.close();
      watchers.delete(absolutePath);
    },

    close(): void {
      for (const entry of watchers.values()) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.watcher.close();
      }
      watchers.clear();
    },
  };
}
