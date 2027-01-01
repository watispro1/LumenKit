import type { ConfigField, ConfigSchema, ConfigStore, InferConfig } from './types.js';

/**
 * Error thrown when plugin or guild configuration fails schema validation.
 */
export class ConfigValidationError extends Error {
  /** Structured LumenKit error code. */
  readonly code = 'CONFIG_VALIDATION_FAILED' as const;
  /** Plugin name associated with the invalid configuration. */
  readonly pluginName: string;
  /** List of field-level validation issues. */
  readonly issues: readonly string[];

  constructor(pluginName: string, issues: readonly string[]) {
    super(`Invalid configuration for plugin "${pluginName}":\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigValidationError';
    this.pluginName = pluginName;
    this.issues = issues;
  }
}

/**
 * Default in-memory {@link ConfigStore} implementation for per-guild overrides.
 * Suitable for development, testing, or stateless bots.
 */
export class MemoryConfigStore implements ConfigStore {
  private readonly store = new Map<string, Record<string, unknown>>();

  private key(pluginName: string, guildId: string): string {
    return `${pluginName}::${guildId}`;
  }

  get(pluginName: string, guildId: string): Record<string, unknown> | undefined {
    const existing = this.store.get(this.key(pluginName, guildId));
    return existing ? { ...existing } : undefined;
  }

  set(pluginName: string, guildId: string, values: Record<string, unknown>): void {
    this.store.set(this.key(pluginName, guildId), { ...values });
  }

  delete(pluginName: string, guildId: string): void {
    this.store.delete(this.key(pluginName, guildId));
  }

  /** Clears all stored overrides (useful in tests). */
  clear(): void {
    this.store.clear();
  }
}

function validateField(key: string, field: ConfigField, value: unknown): string | null {
  switch (field.type) {
    case 'string': {
      if (typeof value !== 'string') {
        return `Field "${key}" expected a string, received ${typeof value}.`;
      }
      if (field.minLength !== undefined && value.length < field.minLength) {
        return `Field "${key}" must be at least ${field.minLength} characters long.`;
      }
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        return `Field "${key}" must be at most ${field.maxLength} characters long.`;
      }
      if (field.pattern) {
        field.pattern.lastIndex = 0;
        if (!field.pattern.test(value)) {
          return `Field "${key}" does not match required pattern ${field.pattern.toString()}.`;
        }
      }
      if (field.validate) {
        const res = field.validate(value);
        if (res !== true) {
          return typeof res === 'string' ? `Field "${key}": ${res}` : `Field "${key}" failed custom validation.`;
        }
      }
      return null;
    }

    case 'number': {
      if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
        return `Field "${key}" expected a finite number, received ${String(value)}.`;
      }
      if (field.integer && !Number.isInteger(value)) {
        return `Field "${key}" must be an integer.`;
      }
      if (field.min !== undefined && value < field.min) {
        return `Field "${key}" must be >= ${field.min}.`;
      }
      if (field.max !== undefined && value > field.max) {
        return `Field "${key}" must be <= ${field.max}.`;
      }
      if (field.validate) {
        const res = field.validate(value);
        if (res !== true) {
          return typeof res === 'string' ? `Field "${key}": ${res}` : `Field "${key}" failed custom validation.`;
        }
      }
      return null;
    }

    case 'boolean': {
      if (typeof value !== 'boolean') {
        return `Field "${key}" expected a boolean, received ${typeof value}.`;
      }
      if (field.validate) {
        const res = field.validate(value);
        if (res !== true) {
          return typeof res === 'string' ? `Field "${key}": ${res}` : `Field "${key}" failed custom validation.`;
        }
      }
      return null;
    }

    case 'enum': {
      if (typeof value !== 'string' || !field.choices.includes(value)) {
        return `Field "${key}" must be one of [${field.choices.join(', ')}], received ${JSON.stringify(value)}.`;
      }
      if (field.validate) {
        const res = field.validate(value);
        if (res !== true) {
          return typeof res === 'string' ? `Field "${key}": ${res}` : `Field "${key}" failed custom validation.`;
        }
      }
      return null;
    }

    case 'array': {
      if (!Array.isArray(value)) {
        return `Field "${key}" expected an array, received ${typeof value}.`;
      }
      if (field.minItems !== undefined && value.length < field.minItems) {
        return `Field "${key}" must contain at least ${field.minItems} item(s).`;
      }
      if (field.maxItems !== undefined && value.length > field.maxItems) {
        return `Field "${key}" must contain at most ${field.maxItems} item(s).`;
      }
      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        if (typeof item !== field.items) {
          return `Field "${key}[${i}]" expected ${field.items}, received ${typeof item}.`;
        }
        if (field.items === 'number' && (Number.isNaN(item as number) || !Number.isFinite(item as number))) {
          return `Field "${key}[${i}]" must be a finite number.`;
        }
      }
      if (field.validate) {
        const res = (field.validate as (v: readonly unknown[]) => boolean | string)(value);
        if (res !== true) {
          return typeof res === 'string' ? `Field "${key}": ${res}` : `Field "${key}" failed custom validation.`;
        }
      }
      return null;
    }
  }
}

/**
 * Validates and resolves a plugin's configuration by merging schema defaults
 * with provided values. Throws {@link ConfigValidationError} on invalid input.
 */
export function resolveConfig<TSchema extends ConfigSchema>(
  pluginName: string,
  schema: TSchema | undefined,
  provided: Record<string, unknown> | undefined,
): Readonly<InferConfig<TSchema>> {
  if (!schema) {
    return Object.freeze({}) as Readonly<InferConfig<TSchema>>;
  }

  const issues: string[] = [];
  const result: Record<string, unknown> = {};
  const input = provided ?? {};

  for (const key of Object.keys(input)) {
    if (!(key in schema)) {
      issues.push(`Unknown configuration field "${key}".`);
    }
  }

  for (const [key, field] of Object.entries(schema)) {
    const rawValue = input[key] !== undefined ? input[key] : field.default;
    if (rawValue === undefined) {
      if (field.required) {
        issues.push(`Required field "${key}" is missing.`);
      }
      continue;
    }

    const issue = validateField(key, field, rawValue);
    if (issue) {
      issues.push(issue);
    } else {
      result[key] = Array.isArray(rawValue) ? Object.freeze([...rawValue]) : rawValue;
    }
  }

  if (issues.length > 0) {
    throw new ConfigValidationError(pluginName, issues);
  }

  return Object.freeze(result) as Readonly<InferConfig<TSchema>>;
}

/**
 * Validates a partial set of per-guild configuration overrides against the plugin schema.
 */
export function validatePartialConfig<TSchema extends ConfigSchema>(
  pluginName: string,
  schema: TSchema | undefined,
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  if (!schema) {
    if (Object.keys(overrides).length > 0) {
      throw new ConfigValidationError(pluginName, [
        `Plugin "${pluginName}" does not declare a config schema.`,
      ]);
    }
    return {};
  }

  const issues: string[] = [];
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(overrides)) {
    const field = schema[key];
    if (!field) {
      issues.push(`Unknown configuration field "${key}".`);
      continue;
    }
    if (value === undefined) {
      continue;
    }
    const issue = validateField(key, field, value);
    if (issue) {
      issues.push(issue);
    } else {
      sanitized[key] = Array.isArray(value) ? [...value] : value;
    }
  }

  if (issues.length > 0) {
    throw new ConfigValidationError(pluginName, issues);
  }

  return sanitized;
}

/**
 * Resolves stored per-guild overrides against the current plugin schema without
 * crashing if an older stored record contains removed keys or values that no
 * longer pass updated validation rules. Unknown keys are ignored with a warning;
 * invalid stored values fall back to `globalConfig`.
 */
export function resolveStoredConfig<TSchema extends ConfigSchema>(
  pluginName: string,
  schema: TSchema | undefined,
  globalConfig: Readonly<InferConfig<TSchema>>,
  storedOverrides: Record<string, unknown>,
  onWarn?: (message: string) => void,
): Readonly<InferConfig<TSchema>> {
  if (!schema) {
    return globalConfig;
  }

  const sanitized: Record<string, unknown> = { ...(globalConfig as Record<string, unknown>) };

  for (const [key, value] of Object.entries(storedOverrides)) {
    const field = schema[key];
    if (!field) {
      onWarn?.(`Ignoring unknown stored config field "${key}" for plugin "${pluginName}".`);
      continue;
    }
    if (value === undefined) continue;
    const issue = validateField(key, field, value);
    if (issue) {
      onWarn?.(
        `Stored config field "${key}" for plugin "${pluginName}" is no longer valid (${issue}); falling back to default.`,
      );
      continue;
    }
    sanitized[key] = Array.isArray(value) ? Object.freeze([...value]) : value;
  }

  return Object.freeze(sanitized) as Readonly<InferConfig<TSchema>>;
}
