import { useAtomValue } from "@effect/atom-react";
import {
  createForkInboxListAtoms,
  forkInboxBotNames,
  forkInboxHeld,
  viewForkInbox,
} from "@t3tools/client-runtime/state/fork-inbox-atoms";
import type { ForkInboxBriefingEntry } from "@t3tools/client-runtime/state/fork-inbox-briefings";
import {
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxBriefingOpen,
  forkInboxBriefingRequests,
  forkInboxBriefingStage,
} from "@t3tools/client-runtime/state/fork-inbox-requests";
import { createForkInboxPhone } from "@t3tools/client-runtime/state/fork-inbox-phone";
import {
  type AtomCommand,
  runAtomCommand,
  type AtomCommandOptions,
} from "@t3tools/client-runtime/state/runtime";
import { forkInboxDirectory } from "@t3tools/client-runtime/state/thread-requests";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, mSource } from "gt-react-native";
import { useEffect } from "react";
import { AppState } from "react-native";
import { useThreadListNow } from "../features/threads/use-thread-list-now";
import { writeFileAtomically } from "../lib/atomic-file";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { forkInbox } from "./fork-inbox";
import { readForkTimes } from "./fork-times";
import { questionReplies } from "./fork-question-replies";
import { environmentSummariesAtom } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentThreadShells, threadEnvironment } from "./threads";
import { clearComposerDraft } from "./use-composer-drafts";

export const inboxAtoms = createForkInboxListAtoms({
  queries: forkInbox,
  machinesAtom: environmentSummariesAtom,
  shellsAtom: environmentThreadShells.threadShellsAtom,
});

/** Where a message about an entry that is not a question is typed. */
export const inboxMessageDraftKey = (version: string) => `fork-inbox-reply:${version}`;

async function savedFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, "fork-inbox-submissions.json");
}
const run =
  <W, A, E>(command: AtomCommand<W, A, E>, options: AtomCommandOptions = {}) =>
  (value: W) =>
    runAtomCommand(appAtomRegistry, command, value, { reportFailure: false, ...options });

let messages: typeof mSource = mSource;
const commands: Parameters<typeof createForkInboxPhone>[0]["commands"] = {
  respond: run(threadEnvironment.respondToUserInput),
  dismiss: run(threadEnvironment.dismissUserInput),
  snoozeQuestion: run(threadEnvironment.snoozeUserInput),
  snoozeItem: run(threadEnvironment.snoozeBotItem),
  startTurn: run(threadEnvironment.startTurn),
  actOnInbox: run(threadEnvironment.actOnInbox),
  interruptTurn: run(threadEnvironment.interruptTurn),
  cancelQueuedRun: run(threadEnvironment.cancelQueuedRun),
  actOnDraft: run(serverEnvironment.actOnCommaDraft),
  answerSecret: run(serverEnvironment.answerSecretRequest, { reportDefect: false }),
  scheduleTask: run(serverEnvironment.upsertScheduledTask),
  readThread: (ref) => appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref)),
  readTimes: (target, item) => {
    const { changed, windows } = readForkTimes(target, item);
    return changed ? windows : undefined;
  },
  newId: uuidv4,
  get messages() {
    return messages;
  },
  onSent: (job, closes) => {
    if (job.type === "answer" && !job.dismisses) {
      const ref = { environmentId: job.environmentId, threadId: job.threadId };
      questionReplies.discard(ref, job.requestId);
      questionReplies.settleSent(ref, job.requestId);
    } else if (job.type === "message")
      for (const id of closes) clearComposerDraft(inboxMessageDraftKey(id));
  },
  creationSource: "mobile",
};

const phone = createForkInboxPhone({
  registry: appAtomRegistry,
  list: inboxAtoms,
  machinesAtom: environmentSummariesAtom,
  commands,
  read: async () => {
    const file = await savedFile();
    return file.exists ? file.text() : null;
  },
  write: async (saved) => writeFileAtomically(await savedFile(), saved),
});
export const {
  session: inboxSession,
  actions: inboxActions,
  noticeAtom: inboxNoticeAtom,
  threadCountsAtom: inboxThreadCountsAtom,
  undo: undoInboxAnswer,
} = phone;

export function installForkInboxDelivery(): () => void {
  void getMessages().then((resolve) => {
    messages = resolve;
  });
  return phone.install((listener) => {
    const subscription = AppState.addEventListener("change", listener);
    return () => subscription.remove();
  });
}

/** Everything bots want from the user on every machine, without what this phone already answered. */
export function useForkInbox() {
  const data = useAtomValue(inboxAtoms.inboxAtom);
  const session = useAtomValue(inboxSession.stateAtom);
  const nowMs = Date.parse(useThreadListNow(data.entries));
  return viewForkInbox(data, session.closed, nowMs, forkInboxHeld(session));
}
export type ForkInbox = ReturnType<typeof useForkInbox>;

export const useForkInboxCounts = () => useAtomValue(inboxThreadCountsAtom);
/** An atom, so the tab bar draws again when the number changes and not on every thread update. */
export const useForkInboxCount = () => useAtomValue(phone.countAtom);

const noItemAtom = Atom.make(AsyncResult.initial<never, never>());
/** What an entry shows once opened, or null while it loads. */
export function useForkInboxItem(entry: ForkInboxEntry | ForkInboxHistoryEntry | null) {
  const open = entry && "createdAt" in entry && entry.talk ? entry : null;
  const stage = open && [forkInboxEntryId(open), open.talk?.waitingSince, open.talk?.news].join();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the server for the item on screen, for as long as its bot has it
  useEffect(
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the stage says when the entry moved, and a new object for the same one must not restart the watch
    () => (open ? inboxAtoms.watchItem(appAtomRegistry, open) : undefined),
    [stage],
  );
  const result = useAtomValue(
    entry === null || entry.type === "wait" ? noItemAtom : inboxAtoms.itemAtom(entry),
  );
  return {
    data: AsyncResult.getOrElse(result, () => null),
    failed: result._tag === "Failure",
  };
}

export const warmForkInboxItem = (entry: ForkInboxEntry) =>
  inboxAtoms.warmItem(appAtomRegistry, entry);

/** A report's questions as they stand, read while it is on screen, and those the Inbox counts. */
export function useForkReportRequests(briefing: ForkInboxBriefingEntry) {
  const { open, bots, snoozed, waiting } = useForkInbox();
  const requests = forkInboxBriefingRequests(
    briefing,
    [...open, ...bots, ...snoozed, ...waiting],
    useAtomValue(inboxAtoms.briefingItemsAtom(briefing)),
    useAtomValue(inboxSession.stateAtom),
  );
  const { key: stage, waits } = forkInboxBriefingStage(requests);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the server for the report on screen, for as long as there is an exchange about one of its questions
  useEffect(() => {
    if (!stage) return;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new object for the same report must not restart the watch
    return inboxAtoms.watchBriefing(appAtomRegistry, briefing, waits);
  }, [stage, waits, briefing.id]);
  return {
    requests,
    open: (briefing.requests ?? []).filter(
      (id) => forkInboxBriefingOpen({ ...briefing, requests: [id] }, open) > 0,
    ),
  };
}

export const useForkInboxHistory = () => useAtomValue(inboxAtoms.historyAtom);

/** One bot's past reports, newest first, read while they are on screen. */
export const useForkPastReports = (
  bot: Pick<ForkInboxBriefingEntry, "environmentId" | "threadId">,
) => useAtomValue(inboxAtoms.pastBriefingsAtom(bot));

const botsAtom = forkInboxDirectory(forkInbox);
export function useInboxBots() {
  return forkInboxBotNames(
    useAtomValue(botsAtom),
    useAtomValue(environmentThreadShells.threadShellsAtom),
  );
}
export type InboxBots = ReturnType<typeof useInboxBots>;
