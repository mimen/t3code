import { useAtomValue } from "@effect/atom-react";
import type { ForkInboxBriefingEntry } from "@t3tools/client-runtime/state/fork-inbox-briefings";
import { forkInboxUndoesIn } from "@t3tools/client-runtime/state/fork-inbox-requests";
import { useGT } from "gt-react-native";
import { type ReactNode, useEffect } from "react";
import { View } from "react-native";

import { Toast } from "../../components/ui/Toast";
import { appAtomRegistry } from "../../state/atom-registry";
import { inboxNoticeAtom, inboxSession, undoInboxAnswer } from "../../state/fork-inbox-list";
import { useInboxNavigation } from "./useInboxNavigation";

const NOTICE_MS = 8_000;
const clear = () => appAtomRegistry.set(inboxNoticeAtom, null);

/** The last answer with its Undo, or else what the Inbox last had to say. */
export function InboxToast(props: {
  readonly bottom: number;
  /** The report that is open. A question answered in it comes back in it. */
  readonly reading?: ForkInboxBriefingEntry | undefined;
  /** Sits over it, wherever it ends. */
  readonly above?: ReactNode;
}) {
  const gt = useGT();
  const { openEntry, openReport, openThread } = useInboxNavigation();
  const pending = useAtomValue(inboxSession.stateAtom, (state) => state.pending.at(-1));
  const notice = useAtomValue(inboxNoticeAtom);
  const shown = pending ? null : notice;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a notice leaves after a while on screen, not after a while of existing
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(clear, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  const { reading } = props;
  // An update marked less offers its own Undo, in its row.
  const undoes = pending?.kind === "less" ? undefined : pending;
  if (!undoes && !shown && !props.above) return null;
  const done =
    pending &&
    {
      answer: gt`Answered`,
      dismiss: gt`Dismissed`,
      send: gt`Sending`,
      reply: gt`Reply sent`,
      thread: gt`Thread started`,
      more: gt`More like this`,
      less: gt`Less like this`,
      done: gt({ context: "a task the user finished" })`Done`,
    }[pending.kind];
  const thread = shown?.thread;
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", left: 26, right: 26, bottom: props.bottom, gap: 8 }}
    >
      {props.above}
      {undoes ? (
        <Toast
          message={undoes.held ? gt`Waiting to send` : done!}
          singleLine
          action={{
            label: gt`Undo`,
            onPress: () => {
              const here =
                reading && forkInboxUndoesIn(reading, appAtomRegistry.get(inboxSession.stateAtom));
              const returned = undoInboxAnswer();
              if (!returned || here) return;
              if (undoes.kind === "done") openReport(returned);
              else openEntry(returned);
            },
          }}
        />
      ) : shown ? (
        <Toast
          message={shown.title}
          {...(shown.description ? { description: shown.description } : {})}
          tone={shown.type === "error" ? "danger" : "success"}
          {...(thread
            ? {
                action: {
                  label: gt({ context: "verb, open a link" })`Open`,
                  onPress: () => {
                    clear();
                    openThread(thread);
                  },
                },
              }
            : {})}
          dismissMode="swipe"
          onDismiss={clear}
        />
      ) : null}
    </View>
  );
}
