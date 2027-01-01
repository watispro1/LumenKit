/** Brand symbol for typed service tokens. */
export const SERVICE_TOKEN_SYMBOL: unique symbol = Symbol.for('lumenkit.serviceToken');

/**
 * Strongly typed token used to register and retrieve shared services without
 * manual generic casts.
 */
export interface ServiceToken<TService> {
  readonly [SERVICE_TOKEN_SYMBOL]: true;
  /** Unique string key under which the service is stored. */
  readonly name: string;
  /** Phantom type marker preserving `TService` at compile time. */
  readonly __type?: (value: TService) => TService;
}

/**
 * Creates a typed {@link ServiceToken} for registering and resolving shared
 * services across plugins with full TypeScript inference.
 *
 * @example
 * ```ts
 * export const CacheToken = createServiceToken<{ get(k: string): string | undefined }>('cache');
 *
 * // Producer plugin
 * ctx.registerService(CacheToken, myCache);
 *
 * // Consumer plugin (inferred automatically, no manual generic needed)
 * const cache = ctx.getService(CacheToken);
 * ```
 */
export function createServiceToken<TService>(name: string): ServiceToken<TService> {
  if (!name || name.trim().length === 0) {
    throw new Error('LumenKit: service token name must be a non-empty string.');
  }
  return Object.freeze({
    [SERVICE_TOKEN_SYMBOL]: true as const,
    name,
  });
}

/**
 * Resolves either a raw service name or a {@link ServiceToken} to its string key.
 */
export function resolveServiceKey<TService>(key: string | ServiceToken<TService>): string {
  return typeof key === 'string' ? key : key.name;
}
