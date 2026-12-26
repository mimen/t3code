// fork: live-turn-guard
import {
  isDeliveredProviderTurn,
  type MessageId,
  type NodeId,
  type ProviderThreadId,
} from "@t3tools/contracts";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

/** The provider never accepted this completion wake's prompt, so its news never arrived. */
function delegatedDeliveryFailedBeforePrompt(
  run: Pick<OrchestrationV2Run, "status" | "activeAttemptId">,
  providerTurns: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "runAttemptId" | "promptDropped">>,
): boolean {
  const attempted = providerTurns.filter((turn) => turn.runAttemptId === run.activeAttemptId);
  if (run.status === "failed") return !attempted.some(isDeliveredProviderTurn);
  return run.status === "interrupted" && attempted.some((turn) => turn.promptDropped === true);
}

/**
 * Loads and formats a concise note naming terminal delegated child tasks whose completion wake
 * failed before prompt delivery since the last completed root turn on this provider thread.
 * Queries messages/subagents only when a failed run exists after the last completed root turn.
 */
const loadUndeliveredDelegatedTasksNote = Effect.fn(
  "ProviderTurnStartService.loadUndeliveredDelegatedTasksNote",
)(function* <E>(input: {
  readonly providerThreadId: ProviderThreadId | null;
  readonly run: Pick<OrchestrationV2Run, "id" | "ordinal" | "userMessageId">;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly providerTurns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "runAttemptId" | "promptDropped" | "status" | "nativeTurnRef">
  >;
  readonly compactionMessageIds: ReadonlySet<string>;
  readonly loadRecords: (messageIds: ReadonlyArray<MessageId>) => Effect.Effect<
    {
      readonly messages: ReadonlyArray<
        Pick<OrchestrationV2ConversationMessage, "id" | "delegatedCompletion">
      >;
      readonly subagents: ReadonlyArray<
        Pick<OrchestrationV2Subagent, "id" | "title" | "status" | "completionDelivery">
      >;
    },
    E
  >;
}) {
  if (input.compactionMessageIds.has(input.run.userMessageId)) return "";
  const sameThread = (candidate: OrchestrationV2Run) =>
    input.providerThreadId === null ||
    candidate.providerThreadId === null ||
    candidate.providerThreadId === input.providerThreadId;
  const lastCompletedOrdinal = input.runs
    .filter(
      (candidate) =>
        candidate.ordinal < input.run.ordinal &&
        sameThread(candidate) &&
        candidate.status === "completed" &&
        !input.compactionMessageIds.has(candidate.userMessageId),
    )
    .reduce((max, candidate) => Math.max(max, candidate.ordinal), 0);

  const failedCandidates = input.runs.filter(
    (candidate) =>
      candidate.ordinal > lastCompletedOrdinal &&
      candidate.ordinal < input.run.ordinal &&
      sameThread(candidate) &&
      delegatedDeliveryFailedBeforePrompt(candidate, input.providerTurns),
  );
  if (failedCandidates.length === 0) return "";

  const { messages, subagents } = yield* input.loadRecords(
    failedCandidates.map((candidate) => candidate.userMessageId),
  );
  const messageById = new Map(messages.map((message) => [message.id, message]));
  const failedTaskIds = new Set<NodeId>();
  for (const candidate of failedCandidates) {
    const completion = messageById.get(candidate.userMessageId)?.delegatedCompletion;
    if (completion === undefined) continue;
    for (const taskId of completion.taskIds) failedTaskIds.add(taskId);
  }
  if (failedTaskIds.size === 0) return "";

  const subagentById = new Map(subagents.map((subagent) => [subagent.id, subagent]));
  const lines: Array<string> = [];
  for (const taskId of failedTaskIds) {
    const task = subagentById.get(taskId);
    if (task === undefined) continue;
    if (task.status !== "completed" && task.status !== "failed" && task.status !== "interrupted") {
      continue;
    }
    const deliveryState = task.completionDelivery?.state;
    if (deliveryState === "acknowledged" || deliveryState === "disposed") continue;
    const title = (task.title ?? "").trim();
    const label = title.length > 0 ? `"${title}"` : "delegated task";
    lines.push(`- ${label} (${task.id}) [${task.status}]`);
  }
  if (lines.length === 0) return "";
  return [
    "Delegated task completion wakes that failed before reaching you:",
    ...lines,
    "Read their final output with task_status (or t3_thread_read on the child thread) before assuming they are still running or ignoring their results.",
  ].join("\n");
});

export const forkLoadUndeliveredNote = <Id, E>(
  store: {
    readonly getThreadRecords: (
      threadId: Id,
      keys: readonly ["messages", "subagents"],
      filter: { readonly messageIds: ReadonlyArray<MessageId> },
    ) => Effect.Effect<
      {
        readonly messages: ReadonlyArray<
          Pick<OrchestrationV2ConversationMessage, "id" | "delegatedCompletion">
        >;
        readonly subagents: ReadonlyArray<
          Pick<OrchestrationV2Subagent, "id" | "title" | "status" | "completionDelivery">
        >;
      },
      E
    >;
  },
  projection: {
    readonly thread: { readonly id: Id };
    readonly runs: ReadonlyArray<OrchestrationV2Run>;
    readonly providerTurns: ReadonlyArray<
      Pick<
        OrchestrationV2ProviderTurn,
        "runAttemptId" | "promptDropped" | "status" | "nativeTurnRef"
      >
    >;
  },
  run: Pick<OrchestrationV2Run, "id" | "ordinal" | "userMessageId" | "providerThreadId">,
  fallbackProviderThreadId: ProviderThreadId | null,
  compactionMessageIds: ReadonlySet<string>,
) =>
  loadUndeliveredDelegatedTasksNote({
    providerThreadId: run.providerThreadId ?? fallbackProviderThreadId,
    run,
    runs: projection.runs,
    providerTurns: projection.providerTurns,
    compactionMessageIds,
    loadRecords: (messageIds) =>
      store.getThreadRecords(projection.thread.id, ["messages", "subagents"], { messageIds }),
  });
