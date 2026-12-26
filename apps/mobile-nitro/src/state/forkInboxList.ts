import { useAtomValue } from "@effect/atom-react";
import {
  createForkInboxListAtoms,
  forkInboxBotNames,
  forkInboxHeld,
  viewForkInbox,
} from "@t3tools/client-runtime/state/fork-inbox-atoms";
import {
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import { createForkInboxPhone } from "@t3tools/client-runtime/state/fork-inbox-phone";
import {
  type AtomCommand,
  type AtomCommandOptions,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { forkInboxDirectory } from "@t3tools/client-runtime/state/thread-requests";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { useEffect } from "react";

import { m } from "../i18n/messages.ts";
import { openAppLink } from "../navigation/rootNavigation.ts";
import { onAppStateChange } from "../platform/deviceSignals.ts";
import { randomUUID, t3Platform } from "../platform/native.ts";
import { hideToast, showToast } from "../ui/uikit.ts";
import { clearDraftAttachments } from "./composerAttachments.ts";
import { clearComposerDraft } from "./composerDrafts.ts";
import { forkInbox } from "./forkInbox.ts";
import { readForkTimes } from "./forkTimes.ts";
import { questionReplies } from "./forkQuestionReplies.ts";
import { appAtomRegistry } from "./registry.ts";
import { serverEnvironment } from "./server.ts";
import { environmentSummariesAtom, useThreadListNow } from "./threadList.ts";
import { environmentThreadShells, threadEnvironment } from "./threads.ts";

const SAVED_FILE = "fork-inbox-submissions.json";

export const inboxAtoms = createForkInboxListAtoms({
  queries: forkInbox,
  machinesAtom: environmentSummariesAtom,
  shellsAtom: environmentThreadShells.threadShellsAtom,
});

/** Where a message about an entry that is not a question is typed. */
export const inboxMessageDraftKey = (version: string) => `fork-inbox-reply:${version}`;

const run =
  <W, A, E>(command: AtomCommand<W, A, E>, options: AtomCommandOptions = {}) =>
  (value: W) =>
    runAtomCommand(appAtomRegistry, command, value, { reportFailure: false, ...options });

const phone = createForkInboxPhone({
  registry: appAtomRegistry,
  list: inboxAtoms,
  machinesAtom: environmentSummariesAtom,
  commands: {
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
    newId: randomUUID,
    messages: m,
    onSent: (job, closes) => {
      if (job.type === "answer" && !job.dismisses) {
        const ref = { environmentId: job.environmentId, threadId: job.threadId };
        questionReplies.discard(ref, job.requestId);
        questionReplies.settleSent(ref, job.requestId);
      } else if (job.type === "message")
        for (const id of closes) {
          const key = inboxMessageDraftKey(id);
          clearDraftAttachments(key, job.environmentId);
          clearComposerDraft(key);
        }
    },
    creationSource: "mobile",
  },
  read: () => t3Platform().readCacheFile(SAVED_FILE),
  write: (saved) => t3Platform().writeCacheFile(SAVED_FILE, saved),
});
export const { session: inboxSession, actions: inboxActions, threadCountsAtom } = phone;

/** The last answer with its Undo, or else what the Inbox last had to say, over any screen. */
const toastAtom = Atom.make((get) => {
  const latest = get(inboxSession.stateAtom).pending.at(-1);
  // An update marked less offers its own Undo, in its row.
  return latest?.kind === "less" ? null : (latest ?? get(phone.noticeAtom));
});

function installInboxToast(): () => void {
  let hide: (() => void) | null = null;
  const clear = () => appAtomRegistry.set(phone.noticeAtom, null);
  const show = (shown: Atom.Type<typeof toastAtom>) => {
    hide?.();
    hide = null;
    if (!shown) return;
    if ("kind" in shown) {
      const done = {
        answer: msg("Answered"),
        dismiss: msg("Dismissed"),
        send: msg("Sending"),
        reply: msg("Reply sent"),
        thread: msg("Thread started"),
        more: msg("More like this"),
        less: msg("Less like this"),
        done: msg({ context: "a task the user finished" })`Done`,
      }[shown.kind];
      hide = showToast({
        message: m(shown.held ? msg("Waiting to send") : done),
        actionTitle: m(msg("Undo")),
        onAction: () => {
          const item = phone.undo();
          if (item) openAppLink({ kind: "inbox", item });
        },
        onDismiss: () => {},
      });
    } else {
      const { thread } = shown;
      hide = showToast({
        message: [shown.title, shown.description].filter(Boolean).join(". "),
        actionTitle: thread ? m(msg({ context: "verb, open a link" })`Open`) : m(msg("OK")),
        onAction: () => {
          clear();
          if (thread) openAppLink({ kind: "thread", ...thread });
        },
        onDismiss: clear,
      });
    }
  };
  const stop = appAtomRegistry.subscribe(toastAtom, show);
  return () => {
    stop();
    if (hide) hideToast();
  };
}

export function installForkInbox(): () => void {
  const stops = [phone.install(onAppStateChange), installInboxToast()];
  return () => {
    for (const stop of stops) stop();
  };
}

/** Everything bots want from the user on every machine, without what this phone already answered. */
export function useForkInboxView() {
  const data = useAtomValue(inboxAtoms.inboxAtom);
  const session = useAtomValue(inboxSession.stateAtom);
  const nowMs = Date.parse(useThreadListNow(data.entries));
  return viewForkInbox(data, session.closed, nowMs, forkInboxHeld(session));
}

/** An atom, so Chats draws again when the number changes and not on every thread update. */
export const useForkInboxCount = () => useAtomValue(phone.countAtom);

const noItemAtom = Atom.make(AsyncResult.initial<never, never>());
/** What an entry shows once opened, or null while it loads. */
export function useForkInboxItem(entry: ForkInboxEntry | ForkInboxHistoryEntry | null) {
  const open = entry && "createdAt" in entry && entry.talk ? entry : null;
  const stage = open && [forkInboxEntryId(open), open.talk?.waitingSince, open.talk?.news].join();
  // The server is polled for the item on screen, for as long as its bot has it.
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

export const useForkInboxHistory = () => useAtomValue(inboxAtoms.historyAtom);

const botsAtom = forkInboxDirectory(forkInbox);
export function useInboxBots() {
  return forkInboxBotNames(
    useAtomValue(botsAtom),
    useAtomValue(environmentThreadShells.threadShellsAtom),
  );
}
export type InboxBots = ReturnType<typeof useInboxBots>;
