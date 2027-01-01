import type { Guard, GuardContext } from '../types.js';

/** Scope granularity for cooldowns and rate limits. */
export type CooldownScope = 'user' | 'guild' | 'channel' | 'global';

/**
 * Atomic persistence store for {@link cooldown} (e.g. Redis `SET key 1 NX PX durationMs`).
 *
 * `tryAcquire` MUST be atomic so concurrent calls across shards or async I/O
 * cannot both succeed.
 */
export interface CooldownStore {
  /**
   * Attempts to acquire the cooldown lock for `key` for `durationMs`.
   * Returns `0` if acquired, or the remaining cooldown time in milliseconds (> 0) if active.
   */
  tryAcquire(key: string, durationMs: number): Promise<number> | number;
}

/**
 * Atomic persistence store for {@link rateLimit} sliding windows.
 */
export interface RateLimitStore {
  /**
   * Attempts to consume one slot in a sliding window of `maxRequests` per `windowMs`.
   * Returns `0` if allowed, or the retry delay in milliseconds (> 0) if rate-limited.
   */
  tryAcquire(key: string, maxRequests: number, windowMs: number): Promise<number> | number;
}

/**
 * Creates a synchronous, race-free in-memory {@link CooldownStore}.
 */
export function createMemoryCooldownStore(now: () => number = Date.now): CooldownStore {
  const expirations = new Map<string, number>();

  return {
    tryAcquire(key: string, durationMs: number): number {
      const currentTime = now();
      const expiresAt = expirations.get(key);
      if (expiresAt !== undefined && expiresAt > currentTime) {
        return expiresAt - currentTime;
      }

      expirations.set(key, currentTime + durationMs);
      if (expirations.size > 1000) {
        for (const [k, val] of expirations) {
          if (val <= currentTime) expirations.delete(k);
        }
      }
      return 0;
    },
  };
}

/**
 * Creates a synchronous, race-free in-memory {@link RateLimitStore}.
 */
export function createMemoryRateLimitStore(now: () => number = Date.now): RateLimitStore {
  const buckets = new Map<string, number[]>();

  return {
    tryAcquire(key: string, maxRequests: number, windowMs: number): number {
      const currentTime = now();
      const cutoff = currentTime - windowMs;
      const existing = buckets.get(key) ?? [];
      const active = existing.filter((ts) => ts > cutoff);

      if (active.length >= maxRequests) {
        buckets.set(key, active);
        const oldest = active[0] ?? currentTime;
        return Math.max(1, oldest + windowMs - currentTime);
      }

      active.push(currentTime);
      buckets.set(key, active);

      if (buckets.size > 1000) {
        for (const [k, list] of buckets) {
          if (list.length === 0 || (list[list.length - 1] ?? 0) <= cutoff) {
            buckets.delete(k);
          }
        }
      }
      return 0;
    },
  };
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
  /** Optional atomic store for sharing cooldown state across shards/processes. */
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
  /** Optional atomic store for sharing rate-limit state across shards/processes. */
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
 *
 * Marked `deferred: true` so it only consumes a cooldown after all non-deferred
 * guards (permissions, roles, channels, etc.) pass, and never burns on autocomplete.
 */
export function cooldown<TConfig extends Record<string, unknown> = Record<string, unknown>>(
  options: CooldownOptions,
): Guard<TConfig> {
  if (options.durationMs <= 0) {
    throw new Error('LumenKit: cooldown durationMs must be greater than 0.');
  }

  const scope = options.scope ?? 'user';
  const bypassOwners = options.bypassOwners ?? false;
  const store = options.store ?? createMemoryCooldownStore(options.now ?? Date.now);

  return {
    name: `cooldown(${options.durationMs}ms/${scope})`,
    deferred: true,
    async check(ctx) {
      if (bypassOwners && ctx.plugin.manager.ownerIds.includes(ctx.userId)) {
        return { ok: true };
      }

      const key = resolveBucketKey(ctx, scope);
      const retryAfterMs = await store.tryAcquire(key, options.durationMs);

      if (retryAfterMs > 0) {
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

      return { ok: true };
    },
  };
}

/**
 * Creates a sliding-window rate-limit guard allowing at most `maxRequests`
 * executions per `windowMs`.
 *
 * Marked `deferred: true` so it only consumes a slot after all non-deferred
 * guards pass, and never burns on autocomplete.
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
  const store = options.store ?? createMemoryRateLimitStore(options.now ?? Date.now);

  return {
    name: `rateLimit(${options.maxRequests}/${options.windowMs}ms/${scope})`,
    deferred: true,
    async check(ctx) {
      if (bypassOwners && ctx.plugin.manager.ownerIds.includes(ctx.userId)) {
        return { ok: true };
      }

      const key = resolveBucketKey(ctx, scope);
      const retryAfterMs = await store.tryAcquire(key, options.maxRequests, options.windowMs);

      if (retryAfterMs > 0) {
        const seconds = Math.ceil(retryAfterMs / 1000);
        const reason = options.message
          ? options.message(retryAfterMs)
          : `Rate limit exceeded. Try again in ${seconds}s.`;
        return {
          ok: false,
          reason,
          code: 'RATE_LIMITED',
          retryAfterMs,
          ephemeral: true,
        };
      }

      return { ok: true };
    },
  };
}
