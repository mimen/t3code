import type { PendingUserInputDraftAnswer } from "./pendingUserInput.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { msg } from "gt-i18n";
import type { M } from "gt-i18n";
import { RuntimeRequestId, type EnvironmentId } from "@t3tools/contracts";
import {
  type ForkCommaDraftAction,
  type ForkCommaDraftActResult,
  type ForkCommaDraftDelivery,
  type ForkCommaDraftMoved,
  type ForkCommaDraftPlatform,
  type ForkCommaDraftStatus,
  forkCommaDraftState,
} from "@t3tools/contracts/forkCommaDrafts";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { WS_METHODS } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

export function createForkInboxAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  shells: Atom.Atom<readonly EnvironmentThreadShell[]>,
  settingsValueAtom?: (environmentId: EnvironmentId) => Atom.Atom<ServerSettings | null>,
) {
  const botIdsKeyAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const ids = new Set<string>();
      for (const thread of get(shells)) {
        if (thread.environmentId === environmentId && thread.botId) {
          // Recount when a conversation opens or closes, never on background run updates.
          ids.add(thread.botId);
          if (thread.botChatAt) ids.add("chat:" + thread.id);
        }
      }
      return [...ids].sort().join(",");
    }),
  );

  const botReportsKeyAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) =>
      get(shells)
        .filter((thread) => thread.environmentId === environmentId && thread.botId)
        .map(
          (thread) =>
            // The snoozes too: snoozing or waking an ask leaves `reportedAt` as the bot set it.
            `${thread.id}:${thread.botReport?.reportedAt ?? ""}:${thread.botReport?.asks ?? 0}:${thread.botReport?.owed ?? 0}:${thread.archivedAt === null ? "" : "a"}:${thread.settledOverride ?? ""}:${thread.botReport?.snoozes?.map((snooze) => snooze.until).join("|") ?? ""}`,
        )
        .sort()
        .join(","),
    ),
  );

  const inboxEnvironmentIdsAtom = Atom.make((get) =>
    [...new Set(get(shells).map((thread) => thread.environmentId))].sort().join(","),
  );
  // Only what bots do changes the Inbox, and a thread the user took a request into finishing.
  const inboxKeyAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      // By time, not by count: a thread reads as settled or reopened here before its server has done
      // it, and only the server's own time says that a new read will find it so.
      let moved = 0;
      let latest = "";
      let count = 0;
      for (const thread of get(shells)) {
        if (thread.environmentId !== environmentId) continue;
        const movedAt =
          thread.archivedAt ??
          (thread.settledOverride === "settled" ? thread.settledAt : thread.unsettledAt);
        if (movedAt) moved += Date.parse(movedAt);
        if (!thread.botId || thread.archivedAt !== null) continue;
        count++;
        if (thread.updatedAt > latest) latest = thread.updatedAt;
      }
      const updates = get(shells).flatMap((thread) =>
        thread.environmentId === environmentId &&
        (thread.botReport?.updateCount || thread.botReport?.briefingCount)
          ? [
              `${thread.id}:${thread.botReport.updateCount ?? 0}:${thread.botReport.briefingCount ?? 0}`,
            ]
          : [],
      );
      return JSON.stringify([
        [moved, count, latest],
        updates,
        get(botReportsKeyAtom(environmentId)),
      ]);
    }),
  );

  const refreshKeyAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const directory = settingsValueAtom
        ? (get(settingsValueAtom(environmentId))?.forkBotsDirectory ?? "")
        : "";
      return `${directory}\n${get(botIdsKeyAtom(environmentId))}`;
    }).pipe(Atom.withLabel(`environment-data:fork-bots:refresh-key:${environmentId}`)),
  );
  const queries = {
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:fork-bots:list",
      tag: WS_METHODS.forkBotsList,
      // An editor can change recommendations without changing any thread or bot id.
      refreshIntervalMs: 30 * 60_000,
      refreshTrigger: ({ environmentId }) => refreshKeyAtom(environmentId),
    }),
    inboxList: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:fork-inbox:list",
      tag: WS_METHODS.forkInboxList,
      refreshTrigger: ({ environmentId }) => inboxKeyAtom(environmentId),
    }),
    inboxItem: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:fork-inbox:item",
      tag: WS_METHODS.forkInboxItem,
      refreshTrigger: ({ environmentId }) => inboxKeyAtom(environmentId),
    }),
    inboxHistory: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:fork-inbox:history",
      tag: WS_METHODS.forkInboxHistory,
      refreshTrigger: ({ environmentId }) => inboxKeyAtom(environmentId),
    }),
    inboxBriefings: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:fork-inbox:briefings",
      tag: WS_METHODS.forkInboxBriefings,
      refreshTrigger: ({ environmentId }) => inboxKeyAtom(environmentId),
    }),
  };
  return { ...queries, inboxEnvironmentIdsAtom };
}

/** Text sent to a bot when the user drops a question from the questions view without answering. */
export const FORK_BOT_DISMISS_TEXT = "Dismissed (user chose not to answer; drop this item)";

export function forkTaskAnswer(reply: string, done: boolean) {
  return done ? ["Done", reply.trim()].filter(Boolean).join("\n") : reply.trim();
}

/** The bot T3 opens to at launch when no thread was asked for. */
const FORK_LAUNCH_BOT_ID = "chief-of-staff";

/** The launch bot's thread, preferring the primary environment's. */
export function forkLaunchBotThread<
  T extends { readonly environmentId: EnvironmentId; readonly botId: string | null },
>(threads: ReadonlyArray<T>, primaryEnvironmentId: EnvironmentId | null): T | null {
  const own = threads.filter((thread) => thread.botId === FORK_LAUNCH_BOT_ID);
  return own.find((thread) => thread.environmentId === primaryEnvironmentId) ?? own[0] ?? null;
}

export type ForkLaunchBotPhase = "pending" | "opening" | "done";

/**
 * Open the chief thread, give up, or keep waiting. An empty catalog still reports shells
 * bootstrapped, because there is no environment left to wait on. That is not a settled list.
 */
export function decideForkLaunchBot(input: {
  readonly phase: ForkLaunchBotPhase;
  readonly bootstrapped: boolean;
  readonly catalogSettled: boolean;
  readonly hasTarget: boolean;
}): ForkLaunchBotPhase {
  if (input.phase !== "pending" || !input.bootstrapped || !input.catalogSettled) return input.phase;
  return input.hasTarget ? "opening" : "done";
}

/** Hold the index draft while this launch might still open the chief thread. */
export function forkLaunchBotHold(input: {
  readonly phase: ForkLaunchBotPhase;
  readonly bootstrapped: boolean;
  readonly catalogSettled: boolean;
  readonly hasTarget: boolean;
}): boolean {
  if (input.phase !== "pending") return input.phase === "opening";
  if (!input.bootstrapped || !input.catalogSettled) return true;
  return input.hasTarget;
}

// A provider owns these waits. Only its roster can complete them, and no command
// or sign-in URL should be copied into a second, answerable request.
export function forkBackgroundActions(
  thread: Pick<
    EnvironmentThreadShell,
    "environmentId" | "id" | "archivedAt" | "pendingBackgroundTasks"
  >,
) {
  const { environmentId, id: threadId } = thread;
  if (thread.archivedAt !== null || !thread.pendingBackgroundTasks?.length) return [];
  const seen = new Set<string>();
  return thread.pendingBackgroundTasks.flatMap((task) => {
    if (
      !task.needsUserAction ||
      (task.sourceThreadId && task.sourceThreadId !== threadId) ||
      seen.has(task.taskId)
    )
      return [];
    seen.add(task.taskId);
    const label = task.description?.trim();
    const command = task.command?.trim();
    return [
      {
        environmentId,
        threadId,
        taskId: task.taskId,
        requestId: RuntimeRequestId.make(
          "fork:wait:" + JSON.stringify([environmentId, threadId, task.runId, task.taskId]),
        ),
        description:
          label && !(command && label.includes(command)) && !label.includes("://") ? label : null,
        createdAt: task.needsUserActionAt,
      },
    ];
  });
}
export type ForkBackgroundAction = ReturnType<typeof forkBackgroundActions>[number];

export function isForkCommaDraftSnoozed(
  draft: { readonly forkSnoozedUntil?: string | null | undefined },
  nowMs: number,
): boolean {
  return typeof draft.forkSnoozedUntil === "string" && Date.parse(draft.forkSnoozedUntil) > nowMs;
}

const FORK_BOT_DRAFT_PLATFORM_LABELS: Readonly<Record<string, string>> = {
  imessage: "iMessage",
  slack: "Slack",
  gmail: "Gmail",
};

export interface ForkBotDraftClarificationSource {
  readonly recipientName: string;
  readonly recipientAddress?: string | undefined;
  readonly platform: string;
  readonly note?: string | undefined;
  readonly subject?: string | undefined;
}

export function forkBotDraftClarificationMessage(
  draft: ForkBotDraftClarificationSource,
  clarification: string,
): string {
  const recipient = draft.recipientName.trim() || draft.recipientAddress?.trim() || "recipient";
  const platform = FORK_BOT_DRAFT_PLATFORM_LABELS[draft.platform.trim()] ?? draft.platform.trim();
  const qualifiers = [platform, draft.note?.trim(), draft.subject?.trim()].filter(
    (entry): entry is string => entry !== undefined && entry.length > 0,
  );
  const qualifierText = qualifiers.length > 0 ? ` (${qualifiers.join(", ")})` : "";
  // oxlint-disable-next-line t3code/no-untranslated-copy, t3code/no-em-dash-copy -- message sent to the bot thread, not UI copy
  return `Draft to ${recipient}${qualifierText} — do not send yet: ${clarification.trim()}`;
}

/** The one line a closed draft card shows. */
export function commaDraftClosedLabel(
  card: {
    readonly draftStatus: ForkCommaDraftStatus;
    readonly draftDelivery?: ForkCommaDraftDelivery | undefined;
    readonly repliedAt?: number | undefined;
    readonly platform: ForkCommaDraftPlatform;
    readonly recipientName: string;
  },
  resolve: M,
): string {
  const name = card.recipientName;
  switch (forkCommaDraftState(card)) {
    case "sending":
      return resolve(msg`Sending to ${{ name }}`);
    case "delivered":
      return resolve(msg`Delivered to ${{ name }}`);
    case "unknown":
      return resolve(msg("Couldn't confirm this was sent"));
    case "replied":
      return resolve(msg`You replied in ${{ app: COMMA_APP[card.platform] }}`);
    case "replaced":
      return resolve(msg("Replaced by a newer draft"));
    case "discarded":
      return resolve(msg`Discarded draft to ${{ name }}`);
    case "open":
    case "failed":
    case "sent":
      return resolve(msg`Sent to ${{ name }}`);
  }
}

const COMMA_APP = { imessage: "Messages", slack: "Slack", gmail: "Gmail" } as const;

/** Why the last send failed, in plain words. Comma's own reason can be a platform's raw error. */
export function commaDraftFailureLine(
  card: {
    readonly draftDelivery?: ForkCommaDraftDelivery | undefined;
    readonly platform: ForkCommaDraftPlatform;
  },
  resolve: M,
): string | null {
  if (card.draftDelivery?.state !== "failed") return null;
  switch (card.draftDelivery.reason) {
    case "Nothing picked it up in time":
      return resolve(msg("This wasn't sent. Comma couldn't start sending it in time."));
    case "Messages could not deliver it":
      return resolve(msg("This wasn't delivered. Messages couldn't reach them."));
    default:
      return resolve(msg`This wasn't sent. ${{ app: COMMA_APP[card.platform] }} didn't accept it.`);
  }
}

/** The quiet line on an open draft whose conversation moved on. */
export function commaDraftMovedLine(
  moved: ForkCommaDraftMoved | undefined,
  resolve: M,
): string | null {
  if (moved === undefined) return null;
  if (moved.by === "me") return resolve(msg("You replied here after this was written"));
  return moved.senderName
    ? resolve(msg`${{ name: moved.senderName }} wrote again after this was written`)
    : resolve(msg("Someone wrote again after this was written"));
}

type CommaDraftItem = Pick<
  Extract<OrchestrationV2TurnItem, { readonly type: "comma_draft" }>,
  "threadId" | "id" | "draftId" | "draftUpdatedAt" | "recipientAddress" | "subject" | "text"
>;
const draftBusy = Atom.family((_key: string) => Atom.make(false));
type DraftEdit = {
  readonly version: number;
  readonly savedVersion?: number;
  readonly text: string;
  readonly subject: string;
  readonly originalSubject: string | undefined;
};
export type CommaDraftEdit = DraftEdit;
const draftEdits = Atom.family((_key: string) =>
  Atom.make<DraftEdit | null>(null).pipe(Atom.setIdleTTL(30 * 60_000)),
);

export function commaDraftFields(item: CommaDraftItem, edit: DraftEdit | null) {
  // Comma saves the body on blur, but accepts a subject edit only at send time.
  if (
    edit &&
    edit.originalSubject === item.subject &&
    (edit.version === item.draftUpdatedAt ||
      (edit.savedVersion === item.draftUpdatedAt && edit.text === item.text))
  ) {
    return { text: edit.text, subject: edit.subject };
  }
  return { text: item.text, subject: item.subject ?? "" };
}

export function commaDraftBusy(environmentId: EnvironmentId, item: CommaDraftItem) {
  return draftBusy(JSON.stringify([environmentId, item.threadId, item.id]));
}

export function commaDraftEdits(environmentId: EnvironmentId, item: CommaDraftItem) {
  return draftEdits(
    JSON.stringify([environmentId, item.threadId, item.id, item.draftId, item.recipientAddress]),
  );
}

export function commaDraftEdit(
  item: CommaDraftItem,
  patch: { text: string } | { subject: string },
  previous: DraftEdit | null,
): DraftEdit {
  return {
    version: item.draftUpdatedAt,
    originalSubject: item.subject,
    ...commaDraftFields(item, previous),
    ...patch,
  };
}

export function commaDraftAfterAction(
  item: CommaDraftItem,
  action: ForkCommaDraftAction,
  result: ForkCommaDraftActResult,
  edit: DraftEdit | null,
): DraftEdit | null {
  if (!edit || (edit.version !== item.draftUpdatedAt && edit.savedVersion !== item.draftUpdatedAt))
    return edit;
  // With `moved`, nothing was sent and the card is still open on the same draft.
  if (result.outcome === "snoozed" || result.moved !== undefined) return edit;
  if (result.outcome !== "saved") return null;
  const saved = result.savedVersion;
  if (saved?.draftId !== item.draftId || action.type !== "save" || action.text !== edit.text)
    return edit;
  return { ...edit, savedVersion: saved.draftUpdatedAt };
}

// Both clients encode [requestId, questionId] as a URI component. Verify the whole
// client-specific key before offering a file, even if two threads use the same revision.
export function forkAttachmentQuestionId(source: string, key: (questionId: string) => string) {
  const id = /(decision-[1-9]\d*)%22%5D$/.exec(source)?.[1];
  return id && source === key(id) ? id : undefined;
}

export function forkPriorDrafts(
  revision: number | undefined,
  drafts: Readonly<Record<string, PendingUserInputDraftAnswer>>,
  attachmentQuestionIds: readonly string[] = [],
): readonly { questionId: string; revision: number; draft: PendingUserInputDraftAnswer }[] {
  if (!revision || revision < 2) return [];
  const attachments = new Set(attachmentQuestionIds);
  return [...new Set([...Object.keys(drafts), ...attachments])]
    .flatMap((questionId) => {
      const match = /^decision-([1-9]\d*)$/.exec(questionId);
      const prior = Number(match?.[1]);
      if (!match || prior >= revision) return [];
      const draft = drafts[questionId] ?? {};
      if (
        !draft.customAnswer?.trim() &&
        !draft.selectedOptionValues?.length &&
        !draft.attachmentCount &&
        !attachments.has(questionId)
      )
        return [];
      return [{ questionId, revision: prior, draft }];
    })
    .sort((a, b) => b.revision - a.revision);
}

export const forkSqueezePrompt = "/squeeze";

/** The composer's question button sends `/q`, a Claude Code skill; in a bot's thread, `/here` starts a session with the bot. */
export function forkQuestionsPrompt(botId: string | null | undefined) {
  return botId ? "/here" : "/q";
}
