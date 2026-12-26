import { type MessageId, TurnItemId } from "@t3tools/contracts";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import {
  type ForkBotRunTrigger,
  forkBotRunTrigger,
} from "../orchestration-v2/ForkBotHubReporter.ts";
import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

import { CHIEF_OF_STAFF_THREAD_ID } from "../orchestration-v2/ForkBotsShell.ts";

/**
 * Fork: the one rule for which question pickers buzz the phone. Only a picker the Chief of staff
 * opened on its own (a schedule or another bot started the run, not the user) pushes; every other
 * picker waits in T3. An unknown trigger pushes, so a failed lookup never loses an urgent ask.
 */
const forkPickerPushes = (input: {
  readonly threadId: string;
  readonly trigger: ForkBotRunTrigger | null;
}) =>
  input.threadId === CHIEF_OF_STAFF_THREAD_ID &&
  input.trigger !== "user" &&
  input.trigger !== "here";

type PickerThread = Pick<
  OrchestrationV2ThreadShell,
  "id" | "activeRunId" | "pendingRuntimeRequest"
>;

const isPicker = (thread: PickerThread) =>
  thread.pendingRuntimeRequest?.kind === "user_input" &&
  thread.pendingRuntimeRequest.userOnly !== true;

const runTrigger = Effect.fn("ForkPickerPush.runTrigger")(
  function* (threads: ThreadManagement.ThreadManagementService["Service"], thread: PickerThread) {
    // An Inbox question can outlive its run and remain open during unrelated turns.
    let runId = thread.activeRunId;
    const requestId = thread.pendingRuntimeRequest?.id;
    if (requestId?.startsWith("fork:inbox:")) {
      const { item } = yield* threads.getTurnItem({
        threadId: thread.id,
        itemId: TurnItemId.make("item:" + requestId),
      });
      if (item?.type !== "user_input_request" || item.requestId !== requestId) return null;
      runId = item.runId;
    }
    if (runId === null) return null;
    const { runs } = yield* threads.getThreadRecords(thread.id, ["runs"], {
      runIds: [runId],
    });
    const messageId: MessageId | undefined = runs[0]?.userMessageId;
    if (messageId === undefined) return null;
    const message = (yield* threads.getMessagesById(thread.id, [messageId])).get(messageId);
    return message === undefined ? null : forkBotRunTrigger(message);
  },
  Effect.orElseSucceed(() => null),
);

const forkWithoutPicker = <T extends { readonly pendingRuntimeRequest?: unknown }>(
  thread: Option.Option<T>,
) => Option.map(thread, (value) => ({ ...value, pendingRuntimeRequest: null }));

export const forkResolvePickerPush = Effect.fnUntraced(function* <
  E extends string,
  T extends PickerThread,
  P,
  R,
  RE,
  S extends { readonly state: { readonly phase: string } | null },
>(
  threads: Option.Option<ThreadManagement.ThreadManagementService["Service"]>,
  base: {
    readonly environmentId: E;
    readonly thread: Option.Option<T>;
    readonly project: Option.Option<P>;
  },
  loadSubagent: Effect.Effect<R, RE>,
  resolve: (arg: typeof base & { readonly pendingSubagentRequest: R }) => S,
) {
  const input = { ...base, pendingSubagentRequest: yield* loadSubagent };
  const snapshot = resolve(input);
  return Option.isSome(threads)
    ? yield* forkGatePickerPush(threads.value, Option.getOrNull(input.thread), snapshot, () =>
        resolve({ ...input, thread: forkWithoutPicker(input.thread) }),
      )
    : snapshot;
});

/** Drops the waiting state of a picker that should not push, re-projecting non-blocking pickers. */
export const forkGatePickerPush = Effect.fnUntraced(function* <
  S extends { readonly state: { readonly phase: string } | null },
>(
  threads: ThreadManagement.ThreadManagementService["Service"],
  thread: PickerThread | null,
  snapshot: S,
  fallback?: () => S,
) {
  if (thread === null || snapshot.state?.phase !== "waiting_for_input" || !isPicker(thread)) {
    return snapshot;
  }
  const trigger =
    thread.id === CHIEF_OF_STAFF_THREAD_ID ? yield* runTrigger(threads, thread) : null;
  if (forkPickerPushes({ threadId: thread.id, trigger })) return snapshot;
  // Non-blocking Inbox pickers stay open across runs; re-project so run/subagent alerts still push.
  if (thread.pendingRuntimeRequest?.blocking === false && fallback !== undefined) {
    return fallback();
  }
  return { ...snapshot, state: null };
});
