import {
  isOrchestrationV2WorkActive,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as Option from "effect/Option";

/**
 * A subagent can settle on the server without emitting a replayable parent event.
 * Force a full snapshot on warm reopens (`resumeCache`) and live reconnects/wakeups when the
 * previously held thread state still has an active subagent, while letting cold HTTP opens
 * (`priorData = None`) resume directly from the fresh HTTP snapshot sequence.
 */
export function forkCanResumeThreadSubscription(
  priorData: Option.Option<OrchestrationV2ThreadProjection>,
  latestData: Option.Option<OrchestrationV2ThreadProjection>,
  forceSnapshot: boolean,
): boolean {
  if (Option.isNone(latestData) || forceSnapshot) return false;
  return !Option.exists(priorData, (thread) =>
    thread.subagents.some((subagent) => isOrchestrationV2WorkActive(subagent.status)),
  );
}
