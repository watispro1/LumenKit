import type { Guard, GuardContext } from '../types.js';

/** Scope granularity for cooldowns and rate limits. */
export type CooldownScope = 'user' | 'guild' | 'channel' | 'global';

/**
 * Pluggable persistence store for {@link cooldown} expirations (e.g. Redis for sharded bots).
 */
export interface CooldownStore {
  /** Returns the expiration timestamp (ms since epoch) for `key`, or `undefined`. */
  get(key: string): Promise<number | undefined> | number | undefined;
  /** Sets the expiration timestamp (ms since epoch) for `key`. */
  set(key: string, expiresAt: number): Promise<void> | void;
}

/**
 * Pluggable persistence store for {@link rateLimit} sliding-window timestamps.
 */
export interface RateLimitStore {
  /** Returns recorded request timestamps (ms since epoch) for `key`. */
  get(key: string): Promise<readonly number[] | undefined> | readonly number[] | undefined;
  /** Saves updated request timestamps for `key`. */
  set(key: string, timestamps: readonly number[]): Promise<void> | void;
}

/**
 * Options for the {@link cooldown} guard.
 */
export interface CooldownOptions {
  /** Cooldown duration in milliseconds. */
  readonly durationMs: number;
  /** Bucket scope (defaults to `'user'`). */
  readonly scope?: CooldownScope;
  /** When true, bot owners bypass the cooldown (defaults to `false`). */
  readonly bypassOwners?: boolean;
  /** Optional custom denial message formatter. */
  readonly message?: (retryAfterMs: number) => string;
  /** Optional external store for sharing cooldown state across shards/processes. */
  readonly store?: CooldownStore;
  /** Injectable clock function for deterministic unit testing (defaults to `Date.now`). */
  readonly now?: () => number;
}

/**
 * Options for the {@link rateLimit} sliding-window guard.
 */
export interface RateLimitOptions {
  /** Maximum number of allowed executions within `windowMs`. */
  readonly maxRequests: number;
  /** Sliding window duration in milliseconds. */
  readonly windowMs: number;
  /** Bucket scope (defaults to `'user'`). */
  readonly scope?: CooldownScope;
  /** When true, bot owners bypass the rate limit (defaults to `false`). */
  readonly bypassOwners?: boolean;
  /** Optional custom denial message formatter. */
  readonly message?: (retryAfterMs: number) => string;
  /** Optional external store for sharing rate-limit state across shards/processes. */
  readonly store?: RateLimitStore;
  /** Injectable clock function for deterministic unit testing (defaults to `Date.now`). */
  readonly now?: () => number;
}

function resolveBucketKey(ctx: GuardContext, scope: CooldownScope): string {
  const base = `${ctx.plugin.pluginName}:${ctx.targetKind}:${ctx.targetName}`;
  switch (scope) {
    case 'user':
      return `${base}:u:${ctx.userId}`;
    case 'guild':
      return `${base}:g:${ctx.guildId ?? ctx.userId}`;
    case 'channel':
      return `${base}:c:${ctx.channelId ?? ctx.userId}`;
    case 'global':
      return `${base}:global`;
  }
}

/**
 * Creates a cooldown guard that prevents repeated execution for `durationMs`
 * per user, guild, channel, or globally.
 */
export function cooldown<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  options: CooldownOptions,
): Guard<TConfig> {
  if (options.durationMs <= 0) {
    throw new Error('LumenKit: cooldown durationMs must be greater than 0.');
  }

  const scope = options.scope ?? 'user';
  const bypassOwners = options.bypassOwners ?? false;
  const now = options.now ?? Date.now;
  const memoryMap = new Map<string, number>();
  const store: CooldownStore = options.store ?? {
    get: (k) => memoryMap.get(k),
    set: (k, exp) => {
      memoryMap.set(k, exp);
      if (memoryMap.size > 1000) {
        const current = now();
        for (const [key, val] of memoryMap) {
          if (val <= current) memoryMap.delete(key);
        }
      }
    },
  };

  return {
    name: `cooldown(${options.durationMs}ms/${scope})`,
    async check(ctx) {
      if (bypassOwners && ctx.plugin.manager.ownerIds.includes(ctx.userId)) {
        return { ok: true };
      }

      const currentTime = now();
      const key = resolveBucketKey(ctx, scope);
      const expiresAt = await store.get(key);

      if (expiresAt !== undefined && expiresAt > currentTime) {
        const retryAfterMs = expiresAt - currentTime;
        const seconds = Math.ceil(retryAfterMs / 1000);
        const reason = options.message
          ? options.message(retryAfterMs)
          : `Please wait ${seconds}s before using this again.`;
        return {
          ok: false,
          reason,
          code: 'COOLDOWN',
          retryAfterMs,
          ephemeral: true,
        };
      }

      await store.set(key, currentTime + options.durationMs);
      return { ok: true };
    },
  };
}

/**
 * Creates a sliding-window rate-limit guard allowing at most `maxRequests`
 * executions per `windowMs`.
 */
export function rateLimit<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  options: RateLimitOptions,
): Guard<TConfig> {
  if (options.maxRequests < 1 || !Number.isInteger(options.maxRequests)) {
    throw new Error('LumenKit: rateLimit maxRequests must be a positive integer.');
  }
  if (options.windowMs <= 0) {
    throw new Error('LumenKit: rateLimit windowMs must be greater than 0.');
  }

  const scope = options.scope ?? 'user';
  const bypassOwners = options.bypassOwners ?? false;
  const now = options.now ?? Date.now;
  const memoryMap = new Map<string, readonly number[]>();
  const store: RateLimitStore = options.store ?? {
    get: (k) => memoryMap.get(k),
    set: (k, list) => {
      memoryMap.set(k, list);
      if (memoryMap.size > 1000) {
        const cutoff = now() - options.windowMs;
        for (const [key, val] of memoryMap) {
          if (val.length === 0 || (val[val.length - 1] ?? 0) <= cutoff) {
            memoryMap.delete(key);
          }
        }
      }
    },
  };

  return {
    name: `rateLimit(${options.maxRequests}/${options.windowMs}ms/${scope})`,
    async check(ctx) {
      if (bypassOwners && ctx.plugin.manager.ownerIds.includes(ctx.userId)) {
        return { ok: true };
      }

      const currentTime = now();
      const cutoff = currentTime - options.windowMs;
      const key = resolveBucketKey(ctx, scope);
      const existing = (await store.get(key)) ?? [];
      const timestamps = existing.filter((ts) => ts > cutoff);

      if (timestamps.length >= options.maxRequests) {
        const oldest = timestamps[0] ?? currentTime;
        const retryAfterMs = Math.max(1, oldest + options.windowMs - currentTime);
        const seconds = Math.ceil(retryAfterMs / 1000);
        const reason = options.message
          ? options.message(retryAfterMs)
          : `Rate limit exceeded. Try again in ${seconds}s.`;
        await store.set(key, timestamps);
        return {
          ok: false,
          reason,
          code: 'RATE_LIMITED',
          retryAfterMs,
          ephemeral: true,
        };
      }

      await store.set(key, [...timestamps, currentTime]);
      return { ok: true };
    },
  };
}
