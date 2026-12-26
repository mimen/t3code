import * as Option from "effect/Option";
import * as Flag from "effect/cli/Flag";

const FORK_THREAD_SEND_MODES = ["auto", "queue", "inbox"] as const;
type ForkThreadSendMode = (typeof FORK_THREAD_SEND_MODES)[number];

export const forkSendModeFlag = Flag.Literals("mode", FORK_THREAD_SEND_MODES).pipe(
  Flag.withDescription(
    "Explicit t3_thread_send delivery mode (auto, queue, or inbox); skips answering pending questions.",
  ),
  Flag.optional,
);

export function forkSendDeliveryLabel(delivery: string): string {
  if (delivery === "inbox") return "Inboxed.";
  if (delivery === "queued") return "Queued.";
  return "Sent.";
}

export function forkExplicitSendMode(
  mode: Option.Option<ForkThreadSendMode>,
): ForkThreadSendMode | undefined {
  return Option.getOrUndefined(mode);
}
