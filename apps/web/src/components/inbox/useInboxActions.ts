import {
  createForkInboxActions,
  type ForkInboxActions,
  type ForkInboxNotice,
  type ForkInboxPreparedAnswer,
} from "@t3tools/client-runtime/state/fork-inbox-actions";
import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { randomUUID } from "../../lib/utils";
import { readThreadShell } from "../../state/entities";
import { inboxThreadRef, readForkInboxItem, refreshForkInbox } from "../../state/forkInbox";
import { readForkTimes } from "../../state/forkTimes";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { commaDraftEdit, useCommaDraftEdits } from "../chat/commaDraftEdits";
import { settleSentAnswer } from "../chat/forkQuestionDrafts";
import { toastManager } from "../ui/toast";
import { inboxSession } from "./inboxSession";

export type PreparedAnswer = ForkInboxPreparedAnswer;
export type InboxActions = ForkInboxActions & {
  readonly openThread: (
    target: Pick<ForkInboxEntry, "environmentId" | "threadId"> & {
      readonly startedThreadId?: ThreadId | undefined;
    },
  ) => void;
};

const QUIET = { reportFailure: false } as const;

/** The shared Inbox actions with this app's commands, toasts and routes. */
export function useInboxActions(): InboxActions {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const openRef = (ref: ReturnType<typeof inboxThreadRef>) =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  const notify = ({ thread, ...notice }: ForkInboxNotice) =>
    toastManager.add({
      ...notice,
      ...(thread
        ? { actionProps: { children: gt`Open thread`, onClick: () => openRef(thread) } }
        : {}),
    });
  const actions = createForkInboxActions(
    {
      respond: useOrchestrationCommand(threadEnvironment.respondToUserInput, QUIET),
      dismiss: useOrchestrationCommand(threadEnvironment.dismissUserInput, QUIET),
      snoozeQuestion: useOrchestrationCommand(threadEnvironment.snoozeUserInput),
      snoozeItem: useOrchestrationCommand(threadEnvironment.snoozeBotItem),
      startTurn: useOrchestrationCommand(threadEnvironment.startTurn, QUIET),
      actOnInbox: useOrchestrationCommand(threadEnvironment.actOnInbox, QUIET),
      interruptTurn: useOrchestrationCommand(threadEnvironment.interruptTurn, QUIET),
      cancelQueuedRun: useAtomCommand(threadEnvironment.cancelQueuedRun, {
        label: "stop a bot's queued work",
        reportFailure: false,
      }),
      actOnDraft: useAtomCommand(serverEnvironment.actOnCommaDraft, {
        label: "act on comma draft",
        reportFailure: false,
      }),
      answerSecret: useAtomCommand(serverEnvironment.answerSecretRequest, {
        label: "answer secret request",
        reportFailure: false,
      }),
      scheduleTask: useAtomCommand(serverEnvironment.upsertScheduledTask, {
        label: "schedule a bot wake",
        reportFailure: false,
      }),
      readThread: readThreadShell,
      refresh: refreshForkInbox,
      readItem: readForkInboxItem,
      readTimes: (target, item) => {
        const { changed, windows } = readForkTimes(target, item);
        return changed ? windows : undefined;
      },
      readDraftEdit: (environmentId, item) => {
        const edit = commaDraftEdit(useCommaDraftEdits.getState().edits, {
          environmentId,
          threadId: item.threadId,
          turnItemId: item.id,
          version: { draftId: item.draftId, draftUpdatedAt: item.draftUpdatedAt },
          text: item.text,
          ...(item.subject === undefined ? {} : { subject: item.subject }),
        });
        if (edit.text === item.text && edit.subject === undefined) return null;
        return {
          version: item.draftUpdatedAt,
          text: edit.text,
          subject: edit.subject ?? item.subject ?? "",
          originalSubject: item.subject,
        };
      },
      newId: randomUUID,
      messages,
      notify,
      onSent: (job) => {
        if (job.type === "answer" && !job.dismisses)
          settleSentAnswer(inboxThreadRef(job), job.requestId);
      },
    },
    inboxSession,
  );
  return {
    ...actions,
    openThread: (entry) =>
      openRef(inboxThreadRef({ ...entry, threadId: entry.startedThreadId ?? entry.threadId })),
  };
}
