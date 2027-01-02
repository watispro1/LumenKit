import {
  MessageFlags,
  type InteractionEditReplyOptions,
  type InteractionReplyOptions,
  type MessagePayload,
  type RepliableInteraction,
} from 'discord.js';

/** Discord REST error code for an expired or unknown interaction (3-second window exceeded). */
const UNKNOWN_INTERACTION_CODE = 10062;

/**
 * Payload accepted by {@link safeReply}.
 */
export type SafeReplyPayload = string | MessagePayload | InteractionReplyOptions;

/**
 * Safely responds to a repliable Discord interaction without having to manually
 * branch on `interaction.deferred` or `interaction.replied`:
 * - If `deferred` and not yet `replied`, calls `editReply()`.
 * - If already `replied`, calls `followUp()`.
 * - Otherwise calls `reply()`.
 *
 * Returns `false` instead of throwing if the interaction has already expired
 * (Discord error code `10062`).
 */
export async function safeReply(
  interaction: RepliableInteraction,
  payload: SafeReplyPayload,
): Promise<boolean> {
  try {
    if (interaction.deferred && !interaction.replied) {
      await interaction.editReply(payload as string | MessagePayload | InteractionEditReplyOptions);
    } else if (interaction.replied) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
    return true;
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? (error as { code?: unknown }).code
        : undefined;
    if (code === UNKNOWN_INTERACTION_CODE) {
      return false;
    }
    throw error;
  }
}

/**
 * Options for {@link deferAndRun}.
 */
export interface DeferAndRunOptions {
  /** Whether the deferred reply should be ephemeral (defaults to `false`). */
  readonly ephemeral?: boolean;
  /** Fallback error message sent if `work()` throws so users are not stuck on "thinking...". */
  readonly errorMessage?: string;
}

/**
 * Immediately defers an interaction to beat Discord's 3-second acknowledgement
 * timeout, runs async `work()`, and sends the returned payload via {@link safeReply}.
 * If `work()` throws, sends a fallback error reply and rethrows the error.
 */
export async function deferAndRun(
  interaction: RepliableInteraction,
  work: () => Promise<SafeReplyPayload | void> | SafeReplyPayload | void,
  options?: DeferAndRunOptions,
): Promise<boolean> {
  if (!interaction.deferred && !interaction.replied) {
    try {
      await interaction.deferReply(
        options?.ephemeral ? { flags: MessageFlags.Ephemeral } : undefined,
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (code === UNKNOWN_INTERACTION_CODE) {
        return false;
      }
      throw error;
    }
  }

  try {
    const result = await work();
    if (result === undefined) {
      return true;
    }
    return await safeReply(interaction, result);
  } catch (error) {
    await safeReply(
      interaction,
      options?.errorMessage ?? 'Something went wrong while processing this request.',
    ).catch(() => {});
    throw error;
  }
}

/**
 * Minimal structural interface for interactions that support in-place message updates
 * (buttons, select menus, and modals opened from a message component).
 */
export interface UpdatableInteractionLike {
  readonly deferred?: boolean;
  readonly replied?: boolean;
  isFromMessage?(): boolean;
  update?(payload: Record<string, unknown>): Promise<unknown>;
  editReply?(payload: Record<string, unknown>): Promise<unknown>;
  reply(payload: Record<string, unknown>): Promise<unknown>;
}

/**
 * Updates an existing panel message in place when supported (`interaction.update`),
 * falling back to `editReply` if deferred or ephemeral `reply` otherwise.
 *
 * Returns `false` instead of throwing if the interaction has already expired
 * (Discord error code `10062`).
 */
export async function safeUpdate(
  interaction: UpdatableInteractionLike,
  payload: Record<string, unknown>,
): Promise<boolean> {
  try {
    const canUpdate =
      typeof interaction.update === 'function' &&
      (typeof interaction.isFromMessage !== 'function' || interaction.isFromMessage());

    if (interaction.deferred && !interaction.replied && typeof interaction.editReply === 'function') {
      await interaction.editReply(payload);
    } else if (canUpdate) {
      await interaction.update!(payload);
    } else {
      await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    }
    return true;
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? (error as { code?: unknown }).code
        : undefined;
    if (code === UNKNOWN_INTERACTION_CODE) {
      return false;
    }
    throw error;
  }
}

