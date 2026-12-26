import { useAtomValue } from "@effect/atom-react";
import { isForkCommaDraftSnoozed } from "@t3tools/client-runtime/state/fork-bots";
import {
  forkInboxSelection,
  type PendingThreadRequests,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import { useForkReviewCursor } from "./use-fork-review-cursor";
import * as Dialog from "../components/ui/Dialog";
import { useThreadListNow } from "../features/threads/use-thread-list-now";
import { appAtomRegistry } from "./atom-registry";
import { refreshForkWaiting } from "./fork-inbox";
import { withoutReplyMirror } from "./fork-question-replies";
import { serverEnvironment } from "./server";
import { readEnvironmentScope, useEnvironmentScope } from "./session";
import { environmentThreadDetails, threadEnvironment } from "./threads";
import { useAtomCommand } from "./use-atom-command";

type Thread = { readonly environmentId: EnvironmentId; readonly id: ThreadId };
/** The thread to answer for, its open requests, and whether an Inbox page shows only the first. */
export type ForkRequestSource = [
  thread: (Thread & { readonly modelSelection?: ModelSelection }) | null,
  requests: PendingThreadRequests | null | undefined,
  first?: boolean,
];
const updating = Atom.family((_key: string) => Atom.make<RuntimeRequestId | null>(null));
const empty: readonly OrchestrationV2ProjectedTurnItem[] = [];
const noItems = Atom.make(empty);
const unavailable = Atom.make(false);

const openDrafts = (rows: readonly OrchestrationV2ProjectedTurnItem[]) => {
  const open = rows.filter(
    ({ item, visibility, sourceThreadId }) =>
      visibility === "local" &&
      item.type === "comma_draft" &&
      item.draftStatus === "open" &&
      item.threadId === sourceThreadId,
  );
  return open.length ? open : empty;
};

function isCurrent(thread: Thread, request: ThreadPendingUserInput) {
  const question = request.questions[0];
  if (!question?.forkRevision) return true;
  const current = appAtomRegistry
    .get(
      environmentThreadDetails.pendingRequestsAtom({
        environmentId: thread.environmentId,
        threadId: thread.id,
      }),
    )
    ?.userInputs.find((r) => r.requestId === request.requestId)?.questions[0];
  return (
    current?.forkRevision === question.forkRevision &&
    current.forkSnoozedUntil === question.forkSnoozedUntil
  );
}

export function useForkQuestionSelection(
  thread: Thread | null,
  requests: readonly ThreadPendingUserInput[],
  first: boolean,
) {
  const gt = useGT();
  const scope = JSON.stringify([thread?.environmentId, thread?.id]);
  const busy = updating(scope);
  const updatingId = useAtomValue(busy);
  const canOperate = useEnvironmentScope(
    thread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const snooze = useAtomCommand(threadEnvironment.snoozeUserInput);
  const actOnDraft = useAtomCommand(serverEnvironment.actOnCommaDraft, {
    label: "snooze comma draft",
    reportFailure: false,
  });
  const canEditDraft = useAtomValue(
    thread ? serverEnvironment.actOnCommaDraft.permissionAtom(thread.environmentId) : unavailable,
  );
  const drafts = useAtomValue(
    thread && !first && canEditDraft
      ? environmentThreadDetails.timelineVisibleTurnItemsAtom({
          environmentId: thread.environmentId,
          threadId: thread.id,
        })
      : noItems,
    openDrafts,
  );
  const now = useThreadListNow([
    ...requests.map((r) => ({ snoozedUntil: r.questions[0]?.forkSnoozedUntil ?? null })),
    ...drafts.flatMap(({ item }) =>
      item.type === "comma_draft" ? [{ snoozedUntil: item.forkSnoozedUntil ?? null }] : [],
    ),
  ]);
  const nowMs = Date.parse(now);
  const snoozed: ThreadPendingUserInput[] = [];
  const available: ThreadPendingUserInput[] = [];
  for (const pending of requests) {
    const q = pending.questions[0];
    // An Inbox page shows a snoozed question to be answered. A conversation folds it away.
    if (!first && q?.forkRevision && q.forkSnoozedUntil && Date.parse(q.forkSnoozedUntil) > nowMs)
      snoozed.push(pending);
    else available.push(pending);
  }
  const snoozedDrafts = drafts.filter(
    ({ item }) => item.type === "comma_draft" && isForkCommaDraftSnoozed(item, nowMs),
  );
  const cursor = useForkReviewCursor(scope, available, first);
  const { choices, active } = forkInboxSelection(available, cursor.selected);
  const request = active[0] ?? null;
  const change = async (target: ThreadPendingUserInput, until: string | null) => {
    const revision = target.questions[0]?.forkRevision;
    if (
      !thread ||
      !revision ||
      appAtomRegistry.get(busy) ||
      !readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope) ||
      !isCurrent(thread, target)
    )
      return;
    const { environmentId, id: threadId } = thread;
    appAtomRegistry.set(busy, target.requestId);
    const result = await snooze({
      environmentId,
      input: { threadId, requestId: target.requestId, revision, snoozedUntil: until },
    }).finally(() => appAtomRegistry.set(busy, null));
    if (result._tag === "Failure") {
      Dialog.alert(gt`An error occurred.`, gt`Try again.`);
      return;
    }
    refreshForkWaiting(environmentId);
  };
  return {
    /** What can be answered now, the question on show first. */
    active,
    updatingId,
    canSubmit: () =>
      thread !== null &&
      request !== null &&
      appAtomRegistry.get(busy) !== request.requestId &&
      isCurrent(thread, request),
    inboxBar: {
      ...cursor,
      choices,
      wakeActions: [
        ...snoozed.map((target) => ({
          id: target.requestId,
          title: target.questions[0]?.question ?? "",
          disabled: !canOperate || updatingId !== null,
          wake: () => void change(target, null),
        })),
        ...snoozedDrafts.flatMap(({ item }) =>
          item.type === "comma_draft" && thread
            ? [
                {
                  id: `draft:${item.id}`,
                  title: item.subject
                    ? `${item.recipientName} · ${item.subject}`
                    : item.recipientName,
                  disabled: !canEditDraft || updatingId !== null,
                  wake: () =>
                    void actOnDraft({
                      environmentId: thread.environmentId,
                      input: {
                        threadId: item.threadId,
                        turnItemId: item.id,
                        expected: { draftId: item.draftId, draftUpdatedAt: item.draftUpdatedAt },
                        action: { type: "snooze", snoozedUntil: null },
                      },
                    }).then((result) => {
                      if (result._tag === "Success") refreshForkWaiting(thread.environmentId);
                      else Dialog.alert(gt`An error occurred.`, gt`Try again.`);
                    }),
                },
              ]
            : [],
        ),
      ],
      onLater: request?.questions[0]?.forkRevision
        ? (until: string) => void change(request, until)
        : undefined,
    },
  };
}

/** What the request hook hands out beyond upstream's fields, or in place of one of them. */
export function forkRequestFields<Choice extends readonly unknown[], Dismissed>(
  selection: ReturnType<typeof useForkQuestionSelection>,
  upstream: {
    readonly respondingUserInputId: RuntimeRequestId | null;
    readonly onSelectUserInputOption: (...choice: Choice) => void;
    readonly onDismissUserInput: () => Promise<Dismissed | undefined>;
  },
) {
  const respondingUserInputId = upstream.respondingUserInputId ?? selection.updatingId;
  const inboxBar = {
    ...selection.inboxBar,
    responding: respondingUserInputId === selection.active[0]?.requestId,
  };
  const instead: Partial<typeof upstream> = {
    respondingUserInputId,
    // Moving the files clears the draft the typed answer is also in.
    onSelectUserInputOption: (...choice) =>
      withoutReplyMirror(() => upstream.onSelectUserInputOption(...choice)),
    onDismissUserInput: async () =>
      selection.canSubmit() ? upstream.onDismissUserInput() : undefined,
  };
  return { inboxBar, ...instead };
}
