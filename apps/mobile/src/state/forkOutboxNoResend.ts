// fork: live-turn-guard
import type { AtomCommand } from "@t3tools/client-runtime/state/runtime";

/** Wraps a startTurn command so outbox deliveries fail fast on socket loss instead of hanging. */
export const forkNoResend = <W extends { readonly input: object }, A, E>(
  command: AtomCommand<W, A, E>,
): AtomCommand<W, A, E> => ({
  ...command,
  run: (registry, arg) =>
    command.run(registry, { ...arg, input: { ...arg.input, resendAfterSocketLoss: false } }),
});
