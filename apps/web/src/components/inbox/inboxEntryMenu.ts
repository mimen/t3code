import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import type { ContextMenuItem } from "@t3tools/contracts";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { joinMenuGroups } from "../threadActionMenu.logic";

export type InboxEntryMenuActionId =
  | "wake"
  | "snooze"
  | `snooze:${string}`
  | "take-back"
  | "start-thread"
  | "dismiss"
  | "open-thread"
  | "popout"
  | "pin"
  | "unpin"
  | "settle"
  | "unsettle"
  | "mark-unread"
  | "bot:here"
  | "copy-thread"
  | "copy"
  | "copy-thread-id"
  | "copy-branch"
  | "copy-path"
  | "archive";

export interface InboxEntryMenuState {
  readonly canOperate: boolean;
  readonly canTriage: boolean;
  /** Queue-item triage actions; omitted for History and Update rows. */
  readonly item?: {
    readonly snoozedDetail?: string | undefined;
    readonly canSnooze: boolean;
    readonly snoozePresets: ReadonlyArray<SnoozePreset>;
    readonly canTakeBack: boolean;
    readonly canStartThread: boolean;
    readonly canDismiss: boolean;
  };
  readonly thread: {
    readonly loaded: boolean;
    readonly isBotThread: boolean;
    readonly isHandedOff: boolean;
    readonly canPopout: boolean;
    readonly isPoppedOut: boolean;
    readonly isPinned: boolean;
    readonly isSettled: boolean;
    readonly isRunning: boolean;
    readonly hasCompletedRun: boolean;
    readonly branch: string | null;
    readonly hasPath: boolean;
    readonly supports: {
      readonly pinning: boolean;
      readonly settlement: boolean;
    };
  };
}

/**
 * Right-click menu for rows in the Inbox: item triage first, then safe actions on the row's
 * thread (bot thread or handed-off user thread), copy actions, and archive for handed-off threads.
 */
export function buildInboxEntryMenuItems(
  state: InboxEntryMenuState,
  resolve: MessageResolver = mSource,
): ReadonlyArray<ContextMenuItem<InboxEntryMenuActionId>> {
  const { canOperate, canTriage, item, thread } = state;

  const triage: ContextMenuItem<InboxEntryMenuActionId>[] = [];
  if (item) {
    if (item.snoozedDetail !== undefined) {
      triage.push({
        id: "wake",
        label: resolve(msg({ context: "verb, end a snooze now" })`Wake`),
        detail: item.snoozedDetail,
        disabled: !canOperate,
      });
    }
    if (item.canSnooze) {
      triage.push({
        id: "snooze",
        label: resolve(msg({ context: "verb, snooze the thread" })`Snooze`),
        disabled: !canOperate,
        children: [
          ...item.snoozePresets.map((preset) => ({
            id: `snooze:${preset.id}` as const,
            label: preset.label,
            detail: preset.whenLabel,
            disabled: !canOperate,
          })),
          {
            id: "snooze:custom",
            label: resolve(msg("Custom…")),
            separatorBefore: item.snoozePresets.length > 0,
            disabled: !canOperate,
          },
        ],
      });
    }
    if (item.canTakeBack) {
      triage.push({
        id: "take-back",
        label: resolve(msg("Take back")),
        disabled: !canOperate,
      });
    }
    if (item.canStartThread) {
      triage.push({
        id: "start-thread",
        label: resolve(msg("Start thread")),
        disabled: !canOperate,
      });
    }
    if (item.canDismiss) {
      triage.push({
        id: "dismiss",
        label: resolve(msg("Dismiss")),
        disabled: !canOperate,
      });
    }
  }

  const threadActions: ContextMenuItem<InboxEntryMenuActionId>[] = [
    {
      id: "open-thread",
      label: resolve(msg("Open thread")),
    },
  ];
  if (thread.loaded && thread.canPopout) {
    threadActions.push({
      id: "popout",
      label: thread.isPoppedOut
        ? resolve(msg("Return to main window"))
        : resolve(msg("Pop out into window")),
    });
  }
  if (thread.loaded && thread.supports.pinning) {
    threadActions.push(
      thread.isPinned
        ? {
            id: "unpin",
            label: resolve(msg("Unpin thread")),
            disabled: !canOperate,
          }
        : {
            id: "pin",
            label: resolve(msg("Pin thread")),
            disabled: !canOperate,
          },
    );
  }
  if (thread.loaded && thread.supports.settlement) {
    threadActions.push(
      thread.isSettled
        ? {
            id: "unsettle",
            label: resolve(msg("Un-settle thread")),
            disabled: !canTriage,
          }
        : {
            id: "settle",
            label: resolve(msg("Settle thread")),
            disabled: !canTriage,
          },
    );
  }
  if (thread.loaded && thread.hasCompletedRun && !thread.isRunning) {
    threadActions.push({
      id: "mark-unread",
      label: resolve(msg("Mark unread")),
    });
  }
  if (thread.loaded && thread.isBotThread && !thread.isHandedOff) {
    threadActions.push({
      id: "bot:here",
      label: resolve(msg("Start /here")),
      disabled: !canOperate,
    });
  }

  const copyItems: ContextMenuItem<InboxEntryMenuActionId>[] = [];
  if (thread.loaded) {
    const copyOtherChildren: ContextMenuItem<InboxEntryMenuActionId>[] = [
      { id: "copy-thread-id", label: resolve(msg("Thread ID")) },
      ...(thread.branch
        ? [
            {
              id: "copy-branch" as const,
              label: resolve(msg({ context: "copy the git branch name" })`Branch`),
              separatorBefore: true,
            },
          ]
        : []),
      ...(thread.hasPath
        ? [
            {
              id: "copy-path" as const,
              label: resolve(msg({ context: "copy the file path" })`Path`),
              separatorBefore: !thread.branch,
            },
          ]
        : []),
    ];
    copyItems.push(
      { id: "copy-thread", label: resolve(msg("Copy link")) },
      {
        id: "copy",
        label: resolve(msg({ context: "submenu of other things to copy" })`Copy other`),
        children: copyOtherChildren,
      },
    );
  }

  const archiveItems: ContextMenuItem<InboxEntryMenuActionId>[] =
    thread.loaded && thread.isHandedOff && !thread.isBotThread
      ? [
          {
            id: "archive",
            label: resolve(msg("Archive thread")),
            disabled: thread.isRunning || !canOperate,
          },
        ]
      : [];

  return joinMenuGroups([triage, threadActions, copyItems, archiveItems]);
}
