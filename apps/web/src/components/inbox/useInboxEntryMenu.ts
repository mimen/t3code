import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  canDismissForkInboxEntry,
  canSnoozeForkInboxEntry,
  canStartForkInboxThread,
  forkInboxBotKey,
  type ForkInboxEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { type M, msg, useMessages } from "gt-react";
import type { MouseEvent } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { configuredHostedAppUrl } from "../../hostedPairing";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { readLocalApi } from "../../localApi";
import {
  readEnvironmentServerConfigLoaded,
  readProjects,
  readThreadShell,
} from "../../state/entities";
import { useForkBotMenuHandler } from "../../state/forkBots";
import type { useInboxBots } from "../../state/forkInbox";
import { readEnvironmentScope } from "../../state/session";
import { threadTriagePermitted } from "../../state/use-orchestration-command";
import { popOutThread } from "../../threadPopoutActions";
import {
  closeThreadPopout,
  isThreadPoppedOut,
  threadPopoutsSupported,
} from "../../threadPopoutStore";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { pickSnoozePreset, resolveSnoozePresets, snoozeWakeLabel } from "../Sidebar.snooze";
import { canMarkLatestRunUnread } from "../threadActionMenu.logic";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { buildInboxEntryMenuItems, type InboxEntryMenuActionId } from "./inboxEntryMenu";
import type { InboxActions } from "./useInboxActions";

type Bots = ReturnType<typeof useInboxBots>;
export type InboxThreadMenuTarget = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly startedThreadId?: ThreadId | undefined;
};

function failureToast(title: string, error: unknown, m: M) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

/** Shared right-click context menu for Inbox queue, snoozed, waiting, history, and update rows. */
export function useInboxEntryMenu(input: {
  readonly bots: Bots;
  readonly actions: InboxActions;
  readonly onClosed: (entry: ForkInboxEntry) => void;
}) {
  const { bots, actions, onClosed } = input;
  const m = useMessages();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const confirmThreadArchive = useClientSettings((s) => s.confirmThreadArchive);
  const threadPopoutWindowsEnabled = useClientSettings((s) => s.threadPopoutWindowsEnabled);
  const {
    settleThread,
    unsettleThread,
    pinThread,
    confirmAndUnpinThread,
    markThreadUnread,
    archiveThread,
  } = useThreadActions();
  const handleForkBotMenu = useForkBotMenuHandler();
  const { copyToClipboard: copyPathToClipboard } = useCopyToClipboard<{ path: string }>({
    onError: (error) => failureToast(m(msg("Failed to copy path")), error, m),
  });
  const { copyToClipboard: copyBranchToClipboard } = useCopyToClipboard<{ branch: string }>({
    target: {
      target: "branch name",
      unavailableMessage: msg("Clipboard API is unavailable while copying branch name."),
      failureMessage: msg("Failed to copy branch name to the clipboard."),
    },
    onError: (error) => failureToast(m(msg("Failed to copy branch")), error, m),
  });
  const { copyToClipboard: copyThreadIdToClipboard } = useCopyToClipboard<{ threadId: ThreadId }>({
    onError: (error) => failureToast(m(msg("Failed to copy thread ID")), error, m),
  });

  const openMenu = async (
    target: InboxThreadMenuTarget,
    entry: ForkInboxEntry | null,
    event: MouseEvent<HTMLButtonElement>,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();

    const targetThreadId = target.startedThreadId ?? target.threadId;
    const threadRef = scopeThreadRef(target.environmentId, targetThreadId);
    const thread = readThreadShell(threadRef);
    const botThread = entry
      ? readThreadShell(scopeThreadRef(entry.environmentId, entry.threadId))
      : null;
    const canOperate = readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
    const canTriage = threadTriagePermitted(target.environmentId);
    const configLoaded = readEnvironmentServerConfigLoaded(target.environmentId);
    const now = new Date();
    const wasPoppedOut = isThreadPoppedOut(threadRef);
    const workspacePath = thread
      ? (thread.worktreePath ??
        readProjects().find(
          (project) =>
            project.environmentId === thread.environmentId && project.id === thread.projectId,
        )?.workspaceRoot ??
        null)
      : null;

    const canSnooze = entry !== null && canSnoozeForkInboxEntry(entry);
    const snoozePresets = canSnooze
      ? resolveSnoozePresets(now, timestampFormat, target.environmentId, m).filter(
          (preset) => preset.id !== "indefinite",
        )
      : [];

    const items = buildInboxEntryMenuItems(
      {
        canOperate,
        canTriage,
        ...(entry
          ? {
              item: {
                ...(entry.snoozedUntil
                  ? {
                      snoozedDetail: snoozeWakeLabel(
                        entry.snoozedUntil,
                        { now: now.toISOString() },
                        m,
                      ),
                    }
                  : {}),
                canSnooze,
                snoozePresets,
                canTakeBack: Boolean(entry.startedThreadId),
                canStartThread: canStartForkInboxThread(entry) && botThread !== null,
                canDismiss: canDismissForkInboxEntry(entry),
              },
            }
          : {}),
        thread: {
          loaded: thread !== null,
          isBotThread: thread?.botId != null,
          isHandedOff: Boolean(target.startedThreadId),
          canPopout: threadPopoutsSupported && (threadPopoutWindowsEnabled || wasPoppedOut),
          isPoppedOut: wasPoppedOut,
          isPinned: thread?.pinnedAt != null,
          isSettled: configLoaded && thread?.settledOverride === "settled",
          isRunning: thread !== null && !threadRuntimeCanArchive(thread.runtime),
          hasCompletedRun: thread !== null && canMarkLatestRunUnread(thread.latestRun),
          branch: thread?.branch ?? null,
          hasPath: workspacePath !== null,
          supports: {
            pinning: configLoaded,
            settlement: configLoaded,
          },
        },
      },
      m,
    );

    const clicked = await settlePromise(() =>
      api.contextMenu.show(items, { x: event.clientX, y: event.clientY }, "mouse"),
    );
    if (clicked._tag !== "Success" || clicked.value === null) return;
    const action: InboxEntryMenuActionId = clicked.value;

    if (entry) {
      if (action === "wake") {
        void actions.wake(entry);
        return;
      }
      if (action === "take-back") {
        void actions.takeBack(entry);
        return;
      }
      if (action === "start-thread") {
        const started = await actions.startThreadForEntry(entry, bots.name(forkInboxBotKey(entry)));
        if (started) onClosed(entry);
        return;
      }
      if (action === "dismiss") {
        const dismissed = await actions.dismissEntry(entry);
        if (dismissed) onClosed(entry);
        return;
      }
      if (action === "snooze:custom") {
        const choice = await requestCustomSnooze();
        if (choice) {
          void actions.snoozeEntry(entry, choice.snoozedUntil);
          onClosed(entry);
        }
        return;
      }
      if (action.startsWith("snooze:")) {
        const picked = pickSnoozePreset(
          snoozePresets,
          action.slice("snooze:".length),
          timestampFormat,
          target.environmentId,
          m,
        );
        if (picked) {
          void actions.snoozeEntry(entry, picked.snoozedUntil);
          onClosed(entry);
        }
        return;
      }
    }

    if (action === "open-thread") {
      actions.openThread(target);
      return;
    }

    if (!thread) return;

    const reportFailure = async (
      title: string,
      run: () => Promise<AtomCommandResult<unknown, unknown>>,
    ) => {
      const result = await run();
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        failureToast(title, squashAtomCommandFailure(result), m);
      }
    };

    switch (action) {
      case "popout":
        if (wasPoppedOut) closeThreadPopout(threadRef);
        else popOutThread(threadRef, m);
        return;
      case "pin":
        await reportFailure(m(msg("Failed to pin thread")), () => pinThread(threadRef));
        return;
      case "unpin":
        await reportFailure(m(msg("Failed to unpin thread")), () =>
          confirmAndUnpinThread(threadRef),
        );
        return;
      case "settle":
        await reportFailure(m(msg("Failed to settle thread")), () => settleThread(threadRef));
        return;
      case "unsettle":
        await reportFailure(m(msg("Failed to un-settle thread")), () => unsettleThread(threadRef));
        return;
      case "mark-unread":
        markThreadUnread(threadRef);
        return;
      case "bot:here":
        await handleForkBotMenu(threadRef, thread, "bot:here");
        return;
      case "copy-thread":
        void copyThreadReference(
          threadChipCopyTarget(threadRef, thread.title, configuredHostedAppUrl(), m),
        );
        return;
      case "copy-thread-id":
        copyThreadIdToClipboard(thread.id, { threadId: thread.id });
        return;
      case "copy-branch":
        if (thread.branch) copyBranchToClipboard(thread.branch, { branch: thread.branch });
        return;
      case "copy-path":
        if (workspacePath) copyPathToClipboard(workspacePath, { path: workspacePath });
        return;
      case "archive": {
        if (confirmThreadArchive) {
          const confirmed = await settlePromise(() =>
            api.dialogs.confirm(m(msg`Archive thread "${{ title: thread.title }}"?`)),
          );
          if (confirmed._tag === "Failure" || !confirmed.value) return;
        }
        await reportFailure(m(msg("Failed to archive thread")), () => archiveThread(threadRef));
        return;
      }
    }
  };

  return {
    openEntryMenu: (entry: ForkInboxEntry, event: MouseEvent<HTMLButtonElement>) =>
      void openMenu(entry, entry, event),
    openThreadMenu: (target: InboxThreadMenuTarget, event: MouseEvent<HTMLButtonElement>) =>
      void openMenu(target, null, event),
  };
}
