import type { CustomIdCodec, CustomIdParamSchema, InferCustomIdParams } from '../types.js';

/** Discord's maximum allowed length for a component or modal `customId`. */
export const MAX_CUSTOM_ID_LENGTH = 100;

const SEPARATOR = ':';

function encodeSegment(value: string | number | boolean): string {
  if (typeof value === 'boolean') {
    return value ? '1' : '0';
  }
  return encodeURIComponent(String(value));
}

function decodeSegment(raw: string, type: 'string' | 'number' | 'boolean'): string | number | boolean | null {
  if (type === 'boolean') {
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    return null;
  }

  if (type === 'number') {
    if (raw.length === 0) return null;
    const num = Number(raw);
    return Number.isFinite(num) ? num : null;
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * Options for {@link createCustomIdCodec}.
 */
export interface CreateCustomIdCodecOptions {
  /** Schema version encoded in the ID (defaults to `1`). */
  readonly version?: number;
}

/**
 * Creates a strongly typed, versioned `customId` encoder/decoder for Discord
 * buttons, select menus, and modals.
 *
 * Format: `lk:<prefix>:v<version>[:<param1>:<param2>...]`
 *
 * @example
 * ```ts
 * const pollVoteId = createCustomIdCodec('poll/vote', {
 *   pollId: 'string',
 *   option: 'number',
 *   anonymous: 'boolean',
 * });
 *
 * const id = pollVoteId.build({ pollId: 'abc', option: 2, anonymous: true });
 * // => "lk:poll/vote:v1:abc:2:1"
 *
 * const parsed = pollVoteId.parse(id);
 * // => { pollId: 'abc', option: 2, anonymous: true }
 * ```
 */
export function createCustomIdCodec<const TSchema extends CustomIdParamSchema = Record<string, never>>(
  prefix: string,
  schema?: TSchema,
  options?: CreateCustomIdCodecOptions,
): CustomIdCodec<InferCustomIdParams<TSchema>> {
  if (!prefix || prefix.includes(SEPARATOR)) {
    throw new Error(
      `LumenKit: customId prefix "${prefix}" must be non-empty and must not contain "${SEPARATOR}".`,
    );
  }

  const version = options?.version ?? 1;
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`LumenKit: customId version must be a positive integer, received ${version}.`);
  }

  const entries = Object.entries(schema ?? {}) as Array<[keyof TSchema & string, 'string' | 'number' | 'boolean']>;
  const header = `lk${SEPARATOR}${prefix}${SEPARATOR}v${version}`;

  const codec: CustomIdCodec<InferCustomIdParams<TSchema>> = {
    prefix,
    version,

    build(params: InferCustomIdParams<TSchema>): string {
      const segments: string[] = [header];
      for (const [key] of entries) {
        const value = params[key];
        segments.push(encodeSegment(value));
      }
      const built = segments.join(SEPARATOR);
      if (built.length > MAX_CUSTOM_ID_LENGTH) {
        throw new Error(
          `LumenKit: built customId "${built}" exceeds Discord's ${MAX_CUSTOM_ID_LENGTH}-character limit (${built.length}).`,
        );
      }
      return built;
    },

    parse(customId: string): InferCustomIdParams<TSchema> | null {
      if (entries.length === 0) {
        return customId === header ? ({} as InferCustomIdParams<TSchema>) : null;
      }

      const expectedPrefix = `${header}${SEPARATOR}`;
      if (!customId.startsWith(expectedPrefix)) {
        return null;
      }

      const rest = customId.slice(expectedPrefix.length);
      const parts = rest.split(SEPARATOR);
      if (parts.length !== entries.length) {
        return null;
      }

      const output: Record<string, string | number | boolean> = {};
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const raw = parts[i];
        if (!entry || raw === undefined) return null;
        const [key, type] = entry;
        const decoded = decodeSegment(raw, type);
        if (decoded === null) return null;
        output[key] = decoded;
      }

      return output as InferCustomIdParams<TSchema>;
    },

    matches(customId: string): boolean {
      return codec.parse(customId) !== null;
    },
  };

  return Object.freeze(codec);
}

/**
 * Convenience helper to build a simple namespaced `customId` without declaring a codec.
 */
export function buildCustomId(prefix: string, ...parts: ReadonlyArray<string | number | boolean>): string {
  const encoded = [prefix, ...parts.map(encodeSegment)].join(SEPARATOR);
  if (encoded.length > MAX_CUSTOM_ID_LENGTH) {
    throw new Error(
      `LumenKit: customId "${encoded}" exceeds Discord's ${MAX_CUSTOM_ID_LENGTH}-character limit (${encoded.length}).`,
    );
  }
  return encoded;
}

/**
 * Convenience helper to split a simple namespaced `customId` into its prefix and decoded parts.
 */
export function parseCustomId(customId: string): { readonly prefix: string; readonly parts: readonly string[] } {
  const [prefix = '', ...rest] = customId.split(SEPARATOR);
  const parts = rest.map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
  return { prefix, parts };
}
