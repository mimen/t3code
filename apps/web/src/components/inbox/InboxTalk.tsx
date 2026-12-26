import { useAtomValue } from "@effect/atom-react";
import {
  forkInboxAgo,
  forkInboxElapsed,
  type ForkInboxExchange,
  forkInboxExchange,
  forkInboxNewsLabel,
  forkInboxNoteLabel,
  type ForkInboxSaid,
  type ForkInboxTalkItem,
} from "@t3tools/client-runtime/state/fork-inbox-exchange";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
  type ForkInboxHistoryEntry,
  forkInboxTalkId,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ChatAttachment } from "@t3tools/contracts";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ForkInboxTalkRun } from "@t3tools/contracts/forkInboxTalk";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowRightIcon, ChevronRightIcon, PaperclipIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useAssetUrlState } from "../../assets/assetUrls";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useNowSecond } from "../../hooks/useNowSecond";
import { cn } from "../../lib/utils";
import { inboxThreadRef, type useInboxBots } from "../../state/forkInbox";
import { useEnvironment } from "../../state/environments";
import ChatMarkdown from "../ChatMarkdown";
import { ForkBotIcon } from "../Sidebar.forkBots";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { inboxSession } from "./inboxSession";

type Entry = ForkInboxEntry | ForkInboxHistoryEntry;
type Bots = ReturnType<typeof useInboxBots>;

/** The entry as its exchange knows it: a card that replaced another has the first one's. */
const talkEntry = <T extends Entry>(entry: T, item: ForkInboxTalkItem | null) => ({
  ...entry,
  talk: item?.forkTalk ? { id: item.forkTalk.id } : undefined,
});

export function useInboxExchange(entry: Entry, item: ForkInboxTalkItem | null): ForkInboxExchange {
  const about = forkInboxTalkId(talkEntry(entry, item));
  const outgoing = useAtomValue(inboxSession.stateAtom, (state) => state.outgoing);
  return forkInboxExchange(
    item,
    outgoing.filter((message) => message.about === about),
  );
}

/** Its bot sent it back. The same mark in the list and beside the title. */
export function InboxNews({ news }: { news: string | undefined }) {
  const label = forkInboxNewsLabel(news, useMessages());
  if (!label) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-info-foreground">
      <span aria-hidden className="size-1.5 rounded-full bg-info" />
      {label}
    </span>
  );
}

function AttachedPicture(props: { environmentId: EnvironmentId; file: ChatAttachment }) {
  const { file } = props;
  const state = useAssetUrlState(
    props.environmentId,
    file.type === "image" ? { _tag: "attachment", attachmentId: file.id } : null,
  );
  if (state._tag === "Success")
    return (
      <img
        src={state.url}
        alt={file.name}
        className="size-11 rounded-md object-cover outline -outline-offset-1 outline-border"
      />
    );
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <PaperclipIcon aria-hidden className="size-3" />
      {file.name}
    </span>
  );
}

function Pictures(props: { said: ForkInboxSaid; threadRef: ScopedThreadRef }) {
  const { before, after } = props.said.pictures;
  if (after.length === 0) return null;
  const thumb = (url: string) => (
    <div
      key={url}
      className="size-11 shrink-0 overflow-hidden rounded-md [&_*]:m-0! [&_*]:size-full! [&_img]:object-cover"
    >
      <ChatMarkdown text={`![](<${url}>)`} cwd={undefined} threadRef={props.threadRef} />
    </div>
  );
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {before && thumb(before)}
      {before && <ArrowRightIcon aria-hidden className="size-3.5 text-muted-foreground" />}
      {after.slice(0, 4).map(thumb)}
    </div>
  );
}

function Yours(props: { said: ForkInboxSaid; entry: Entry; onEdit: (text: string) => void }) {
  const { said, entry } = props;
  const { outgoing } = said;
  const gt = useGT();
  const machine = useEnvironment(entry.environmentId)?.label ?? "";
  return (
    <div className="flex max-w-[80%] flex-col items-end gap-1 self-end">
      {said.attachments.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1.5">
          {said.attachments.map((file) => (
            <AttachedPicture key={file.id} environmentId={entry.environmentId} file={file} />
          ))}
        </div>
      )}
      {said.text && (
        <div
          dir="auto"
          className="rounded-2xl bg-message px-3 py-2 text-sm whitespace-pre-wrap text-message-foreground wrap-anywhere"
        >
          {said.text}
        </div>
      )}
      {outgoing && (outgoing.phase === "failed" || outgoing.phase === "held") && (
        <div role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className={cn(outgoing.phase === "failed" && "text-destructive-foreground")}>
            {outgoing.phase === "held"
              ? gt`Sends when ${{ machine }} is back`
              : (outgoing.error ?? gt`This was not sent.`)}
          </span>
          {outgoing.phase === "failed" && (
            <Button size="xs" variant="ghost-muted" onClick={() => inboxSession.retry(outgoing.id)}>
              {gt`Try again`}
            </Button>
          )}
          {outgoing.editable && (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => {
                const text = inboxSession.recall(outgoing.id);
                if (text !== null) props.onEdit(text);
              }}
            >
              {gt`Edit`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function Theirs(props: {
  entry: Entry;
  bots: Bots;
  when: ReactNode;
  end?: ReactNode;
  children?: ReactNode;
}) {
  const key = forkInboxBotKey(props.entry);
  return (
    <div className="flex items-start gap-2.5">
      <span className="flex h-5 shrink-0 items-center">
        <ForkBotIcon bot={props.bots.of(key)} className="size-4" />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex items-center gap-2 leading-5">
          <span dir="auto" className="truncate font-medium">
            {props.bots.name(key)}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            {props.when}
          </span>
        </div>
        {props.children}
      </div>
      {props.end}
    </div>
  );
}

function Said(props: {
  said: ForkInboxSaid;
  entry: Entry;
  bots: Bots;
  onEdit: (text: string) => void;
}) {
  const { said, entry } = props;
  const m = useMessages();
  const locale = useLocale();
  const nowMs = Math.max(Date.parse(`${useNowMinute()}Z`), Date.parse(said.at));
  if (said.from === "user") return <Yours said={said} entry={entry} onEdit={props.onEdit} />;
  const threadRef = inboxThreadRef(entry);
  return (
    <Theirs
      entry={entry}
      bots={props.bots}
      when={forkInboxAgo(said.at, { nowMs, locale, m })}
      end={<Pictures said={said} threadRef={threadRef} />}
    >
      {said.from === "t3" ? (
        <p className="text-muted-foreground">{forkInboxNoteLabel(said.note, m)}</p>
      ) : (
        <ChatMarkdown text={said.text} cwd={undefined} threadRef={threadRef} lineBreaks />
      )}
    </Theirs>
  );
}

/** What T3 knows of the bot's work: that it has the item, since when, and the step if it named one. */
function Working(props: {
  since: string;
  run: ForkInboxTalkRun | undefined;
  /** The server has the words. */
  arrived: boolean;
  entry: Entry;
  bots: Bots;
}) {
  const gt = useGT();
  const elapsed = forkInboxElapsed(props.since, useNowSecond());
  return (
    <Theirs
      entry={props.entry}
      bots={props.bots}
      when={
        <>
          <Spinner size="xs" />
          {!props.arrived
            ? gt`Sending`
            : props.run?.started === false
              ? gt`Finishing other work first`
              : gt`Working for ${{ time: elapsed }}`}
        </>
      }
    >
      {props.run?.step && (
        <p dir="auto" className="truncate text-muted-foreground">
          {props.run.step}
        </p>
      )}
    </Theirs>
  );
}

/** What was said about the item, on top of the reply box: the last of it open, the rest folded. */
export function InboxTalk(props: {
  entry: Entry;
  item: ForkInboxTalkItem | null;
  exchange: ForkInboxExchange;
  run: ForkInboxTalkRun | undefined;
  bots: Bots;
  onEdit: (text: string) => void;
}) {
  const gt = useGT();
  const { entry, bots, exchange, onEdit } = props;
  const { earlier, latest, workingSince } = exchange;
  const [open, setOpen] = useState(false);
  if (latest.length === 0) return null;
  const held = latest.some(({ outgoing }) => outgoing?.phase === "held");
  return (
    <section
      aria-label={gt`What was said about this`}
      className="flex max-h-[45dvh] shrink flex-col gap-3 overflow-y-auto pb-1"
    >
      {earlier.length > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1 self-start rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronRightIcon aria-hidden className={cn("size-3.5", open && "rotate-90")} />
          {earlier.length === 1
            ? gt`1 earlier message`
            : gt`${{ count: earlier.length }} earlier messages`}
        </button>
      )}
      {[...(open ? earlier : []), ...latest].map((said) => (
        <Said key={said.id} said={said} entry={entry} bots={bots} onEdit={onEdit} />
      ))}
      {workingSince && !held && (
        <Working
          since={workingSince}
          run={props.run}
          arrived={props.item?.forkTalk?.waitingSince !== undefined}
          entry={entry}
          bots={bots}
        />
      )}
    </section>
  );
}
