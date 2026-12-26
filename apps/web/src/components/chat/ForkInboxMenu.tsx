import { forkInboxEntryId } from "@t3tools/client-runtime/state/fork-inbox-list";
import { forkInboxLabel } from "@t3tools/client-runtime/state/thread-requests";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { AlarmClockOffIcon, ClockIcon, InboxIcon } from "lucide-react";
import { useForkInbox } from "../../state/forkInbox";
import { useInboxActions } from "../inbox/useInboxActions";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { ForkQuestionSnooze } from "./ForkInboxSnooze";
import { snoozedQuestionUntil } from "./ForkInboxSnooze.logic";
import type { useForkQuestions } from "./useForkQuestions";

type Questions = ReturnType<typeof useForkQuestions>;

/** What waits on this thread without a place in its conversation, and what is snoozed. */
export function ForkInboxMenu({ questions }: { questions: Questions }) {
  return questions.threadRef ? <InboxMenu questions={questions} /> : null;
}

function InboxMenu({ questions }: { questions: Questions }) {
  const gt = useGT();
  const { environmentId, threadId } = questions.threadRef!;
  const { now, inline, cards } = questions;
  const inbox = useForkInbox();
  const { wake } = useInboxActions();
  const inThread = new Set<string>([
    ...inline.map((request) => request.requestId),
    ...cards.map((card) => card.id),
  ]);
  const belongs = (entry: { environmentId: string; threadId: string; key: string }) =>
    entry.environmentId === environmentId &&
    entry.threadId === threadId &&
    !inThread.has(entry.key);
  const waiting = inbox.open.filter(belongs);
  const reported = inbox.snoozed.filter(belongs);
  const asleep = inline.filter((request) =>
    snoozedQuestionUntil(request.questions[0], Date.parse(now)),
  );
  const sleeping = reported.length + asleep.length;
  if (waiting.length === 0 && sleeping === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            size={waiting.length > 0 ? "sm" : "icon-sm"}
            variant="ghost"
            aria-label={gt`Inbox`}
            title={gt`Inbox`}
          />
        }
      >
        <InboxIcon />
        {waiting.length > 0 && (
          <Badge size="sm" variant="info">
            {waiting.length}
          </Badge>
        )}
      </MenuTrigger>
      <MenuPopup side="top" align="start">
        {waiting.slice(0, 5).map((entry) => (
          <MenuItem
            key={forkInboxEntryId(entry)}
            render={<Link to="/bots/questions" search={{ item: forkInboxEntryId(entry) }} />}
          >
            <span dir="auto" className="max-w-72 truncate">
              {entry.title}
            </span>
          </MenuItem>
        ))}
        {sleeping > 0 && (
          <MenuSub>
            <MenuSubTrigger>
              <ClockIcon />
              {gt({ context: "sidebar section" })`Snoozed`} · {sleeping}
            </MenuSubTrigger>
            <MenuSubPopup>
              {reported.map((entry) => (
                <MenuItem key={forkInboxEntryId(entry)} onClick={() => void wake(entry)}>
                  <AlarmClockOffIcon />
                  <span dir="auto" className="max-w-60 truncate">
                    {entry.title}
                  </span>
                </MenuItem>
              ))}
              {asleep.map((request) => (
                <ForkQuestionSnooze
                  key={request.requestId}
                  environmentId={environmentId}
                  threadId={threadId}
                  request={request}
                  wake={{
                    now,
                    until: request.questions[0]!.forkSnoozedUntil!,
                    label: forkInboxLabel(request),
                  }}
                />
              ))}
            </MenuSubPopup>
          </MenuSub>
        )}
        <MenuItem render={<Link to="/bots/questions" />}>
          <InboxIcon />
          {gt`Open Inbox`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
