import type { PluginErrorContext } from './types.js';

/**
 * Structured machine-readable error codes emitted by LumenKit runtime operations.
 */
export type LumenErrorCode =
  | 'PLUGIN_INVALID'
  | 'PLUGIN_ALREADY_REGISTERED'
  | 'PLUGIN_LIFECYCLE_CONFLICT'
  | 'PLUGIN_DEPENDENCY_MISSING'
  | 'PLUGIN_DEPENDENCY_VERSION_MISMATCH'
  | 'PLUGIN_DEPENDENT_ACTIVE'
  | 'PLUGIN_INITIALIZATION_FAILED'
  | 'PLUGIN_RELOAD_FAILED'
  | 'PLUGIN_ROLLBACK_FAILED'
  | 'PLUGIN_DISPOSAL_FAILED'
  | 'COMMAND_COLLISION'
  | 'COMPONENT_COLLISION'
  | 'CONFIG_VALIDATION_FAILED'
  | 'CONFIG_FUTURE_SCHEMA_VERSION'
  | 'CONFIG_MIGRATION_FAILED'
  | 'SERVICE_ALREADY_REGISTERED';

/**
 * Options for constructing a structured {@link LumenError}.
 */
export interface LumenErrorOptions {
  readonly code: LumenErrorCode;
  readonly message: string;
  readonly pluginName?: string;
  readonly phase?: PluginErrorContext['phase'];
  readonly target?: string;
  readonly recoverable?: boolean;
  readonly cause?: unknown;
}

/**
 * Structured error class carrying machine-readable {@link LumenErrorCode},
 * plugin/phase metadata, recoverability classification, and timestamp.
 */
export class LumenError extends Error {
  readonly code: LumenErrorCode;
  readonly pluginName?: string;
  readonly phase?: PluginErrorContext['phase'];
  readonly target?: string;
  readonly recoverable: boolean;
  readonly timestamp: number;

  constructor(options: LumenErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'LumenError';
    this.code = options.code;
    this.pluginName = options.pluginName;
    this.phase = options.phase;
    this.target = options.target;
    this.recoverable = options.recoverable ?? true;
    this.timestamp = Date.now();
  }
}

/**
 * Type guard checking whether an unknown error is a {@link LumenError},
 * optionally narrowing to a specific {@link LumenErrorCode}.
 */
export function isLumenError(error: unknown, code?: LumenErrorCode): error is LumenError {
  if (!(error instanceof LumenError)) return false;
  return code === undefined ? true : error.code === code;
}
