// fork: comma-drafts. A draft the agent placed in Comma, edited and sent from the thread.
import { useAtomValue } from "@effect/atom-react";
import {
  commaDraftClosedLabel,
  commaDraftFailureLine,
  commaDraftMovedLine,
} from "@t3tools/client-runtime/state/fork-bots";
import { forkInboxTint } from "@t3tools/client-runtime/state/fork-inbox-exchange";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  forkCommaDraftState,
  type ForkCommaDraftAction,
  type ForkCommaDraftPlatform,
} from "@t3tools/contracts/forkCommaDrafts";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ForkBotDraft } from "@t3tools/contracts/forkBotQuestions";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { T, msg, useMessages } from "gt-react";
import {
  AlarmClockOffIcon,
  ArrowUpRightIcon,
  ClockIcon,
  PaperclipIcon,
  SendIcon,
} from "lucide-react";
import { type Ref, useRef, useState, type KeyboardEvent } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { GmailIcon, type Icon, IMessageIcon, SlackIcon } from "../Icons";
import { commaDraftErrorMessage } from "@t3tools/client-runtime/state/fork-inbox-actions";
import { refreshForkInbox } from "../../state/forkInbox";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatShortTimestamp } from "../../timestampFormat";
import { snoozeWakeLabel } from "../Sidebar.snooze";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  type CommaDraftSource,
  commaDraftEdit,
  commaDraftKey,
  editCommaDraft,
  useCommaDraftEdits,
} from "./commaDraftEdits";
import { ForkDraftConversation, type ForkConversationDraft } from "./ForkDraftConversation";
import { SnoozeMenu } from "./ForkInboxSnooze";
import { snoozedDraftUntil } from "./ForkInboxSnooze.logic";
import { WorkLogRow } from "./WorkLog";

type CommaDraftItem = Extract<OrchestrationV2TurnItem, { readonly type: "comma_draft" }>;

export const COMMA_DRAFT_ICON: Record<ForkCommaDraftPlatform, Icon> = {
  imessage: IMessageIcon,
  gmail: GmailIcon,
  slack: SlackIcon,
};

/** What an open draft's last send or its conversation did since it was written. */
function CommaDraftNotes({
  draft,
}: {
  readonly draft: Pick<ForkBotDraft, "draftDelivery" | "moved" | "platform">;
}) {
  const m = useMessages();
  const failure = commaDraftFailureLine(draft, m);
  const moved = commaDraftMovedLine(draft.moved, m);
  return (
    <>
      {failure !== null ? (
        <Tooltip>
          <TooltipTrigger
            render={<p role="status" className="self-start text-xs text-destructive" />}
          >
            {failure}
          </TooltipTrigger>
          {draft.draftDelivery?.reason ? (
            <TooltipPopup>{draft.draftDelivery.reason}</TooltipPopup>
          ) : null}
        </Tooltip>
      ) : null}
      {moved !== null ? (
        <p role="status" className="wrap-anywhere text-xs text-muted-foreground">
          {moved}
        </p>
      ) : null}
    </>
  );
}

export function CommaDraftCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: CommaDraftItem;
  /** Takes the send, for a page that lets the user undo it and has its own snooze and dismiss. */
  readonly onSend?: ((action: ForkCommaDraftAction) => void) | undefined;
  /** What it said before its bot rewrote it. The new words are tinted until they are edited. */
  readonly before?: string | null | undefined;
  /** Its bot is rewriting it. */
  readonly held?: boolean | undefined;
}) {
  const { item, onSend } = props;
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const act = useAtomCommand(serverEnvironment.actOnCommaDraft, {
    label: "act on comma draft",
    reportFailure: false,
  });
  const canAct = useAtomValue(
    serverEnvironment.actOnCommaDraft.permissionAtom(props.environmentId),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editedInComma, setEditedInComma] = useState(false);
  const [viewing, setViewing] = useState(false);
  // Two clicks can land before a render.
  const inFlight = useRef(false);
  const Icon = COMMA_DRAFT_ICON[item.platform];
  const draft = {
    environmentId: props.environmentId,
    threadId: item.threadId,
    turnItemId: item.id,
    version: { draftId: item.draftId, draftUpdatedAt: item.draftUpdatedAt },
    text: item.text,
    recipientAddress: item.recipientAddress,
    platform: item.platform,
    subject: item.subject,
    moved: item.moved,
  };

  const run = async (action: ForkCommaDraftAction) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const result = await act({
      environmentId: props.environmentId,
      input: {
        threadId: item.threadId,
        turnItemId: item.id,
        expected: { draftId: item.draftId, draftUpdatedAt: item.draftUpdatedAt },
        action,
      },
    }).finally(() => {
      inFlight.current = false;
      setBusy(false);
    });
    if (result._tag === "Success") {
      if (action.type === "save" && result.value.outcome === "saved" && result.value.savedVersion) {
        const { edits } = useCommaDraftEdits.getState();
        const previous = commaDraftEdit(edits, draft);
        const next = { ...draft, text: action.text, version: result.value.savedVersion };
        if (previous.subject !== undefined && !edits.has(commaDraftKey(next)))
          editCommaDraft(next, { subject: previous.subject });
      }
      if (action.type === "snooze" && result.value.outcome === "snoozed") {
        void refreshForkInbox(props.environmentId);
      }
      setEditedInComma(result.value.outcome === "changed" && result.value.moved === undefined);
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    setError(
      commaDraftErrorMessage(squashAtomCommandFailure(result)) ??
        m(msg("Could not reach Comma. Try again.")),
    );
  };

  if (item.draftStatus !== "open" || item.forkSettledAs !== undefined) {
    const settledInTalk = item.draftStatus === "open" && item.forkSettledAs !== undefined;
    const sent = item.draftStatus === "sent";
    const state = forkCommaDraftState(item);
    const unnamed = state === "unknown" || state === "replied" || state === "replaced";
    const sentAt =
      item.draftDelivery?.at ??
      (item.completedAt === null ? null : DateTime.toEpochMillis(item.completedAt));
    return (
      <div data-v2-item-type={item.type} className="flex min-w-0 flex-col">
        <WorkLogRow
          icon={<Icon className="size-3.5" />}
          label={settledInTalk ? item.forkSettledAs : commaDraftClosedLabel(item, m)}
          trailing={
            <span className="flex items-center gap-2">
              {unnamed || settledInTalk ? (
                <span className="text-xs text-muted-foreground">{item.recipientName}</span>
              ) : null}
              {(state === "sent" || state === "delivered") && sentAt !== null ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatShortTimestamp(new Date(sentAt).toISOString(), timestampFormat)}
                </span>
              ) : null}
              {state === "unknown" ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  render={<a href={item.url} target="_blank" rel="noopener noreferrer" />}
                >
                  <T>Check in Comma</T>
                  <ArrowUpRightIcon aria-hidden />
                </Button>
              ) : null}
              {settledInTalk ? null : sent ? (
                <Button size="xs" variant="ghost-muted" onClick={() => setViewing((open) => !open)}>
                  {viewing ? <T>Hide</T> : <T>View</T>}
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={busy || !canAct}
                  onClick={() => void run({ type: "restore" })}
                >
                  {state === "replied" ? <T>Reopen draft</T> : <T>Restore</T>}
                </Button>
              )}
            </span>
          }
        />
        {sent && viewing ? (
          <p className="pt-1 pb-2 pl-5 text-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground">
            {item.text}
          </p>
        ) : null}
        {error !== null ? (
          <p role="alert" className="pl-5 text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <OpenDraft
      // A new draft text from Comma or another device starts the editor over from it.
      key={`${item.draftId}:${item.draftUpdatedAt}`}
      item={item}
      draft={draft}
      Icon={Icon}
      busy={busy || props.held === true}
      before={props.before ?? null}
      canAct={canAct}
      error={error}
      editedInComma={editedInComma}
      onAction={run}
      onSend={onSend}
    />
  );
}

/** The words of the text box again, unseen, with a tint under the new ones. A text box has no marks. */
function DraftTint({
  ref,
  before,
  text,
}: {
  ref: Ref<HTMLDivElement>;
  before: string;
  text: string;
}) {
  const parts = forkInboxTint(before, text);
  return (
    <div
      ref={ref}
      aria-hidden
      dir="auto"
      data-draft-tint
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden px-3 py-1.5 text-base whitespace-pre-wrap text-transparent wrap-anywhere sm:text-sm"
    >
      {parts.map(({ at, text: words, fresh }) =>
        fresh ? (
          <mark
            key={at}
            className="rounded-xs bg-info/16 box-decoration-clone py-0.5 text-transparent dark:bg-info/28"
          >
            {words}
          </mark>
        ) : (
          <span key={at}>{words}</span>
        ),
      )}
    </div>
  );
}

/** A person by first name, or a channel. A group, number or address stays out of the button. */
function shortRecipient(name: string) {
  if (/^#[\w-]{1,24}$/.test(name)) return name;
  if (name.includes(",")) return null;
  const first = name.trim().split(/\s+/)[0] ?? "";
  return /^\p{L}[\p{L}'’.-]{0,19}$/u.test(first) ? first : null;
}

function OpenDraft(props: {
  readonly item: CommaDraftItem;
  readonly draft: CommaDraftSource & ForkConversationDraft;
  readonly Icon: Icon;
  readonly busy: boolean;
  readonly before: string | null;
  readonly canAct: boolean;
  readonly error: string | null;
  readonly editedInComma: boolean;
  readonly onAction: (action: ForkCommaDraftAction) => Promise<void>;
  readonly onSend: ((action: ForkCommaDraftAction) => void) | undefined;
}) {
  const { item, Icon } = props;
  const m = useMessages();
  const now = `${useNowMinute()}Z`;
  const snoozedUntil = snoozedDraftUntil(item, Date.parse(now));
  const draft = props.draft;
  const edit = commaDraftEdit(
    useCommaDraftEdits((state) => state.edits),
    draft,
  );
  const { text } = edit;
  const subject = edit.subject ?? item.subject ?? "";
  const disabled = props.busy || !props.canAct;
  const failed = item.draftDelivery?.state === "failed";
  const canSend = !disabled && text.trim().length > 0;
  const recipient = shortRecipient(item.recipientName);
  const tint = useRef<HTMLDivElement>(null);

  const send = () => {
    if (!canSend) return;
    const action = {
      type: "send" as const,
      text,
      seenMovedAt: item.moved?.at ?? null,
      ...(item.subject !== undefined && subject !== item.subject ? { subject } : {}),
    };
    if (props.onSend) props.onSend(action);
    else void props.onAction(action);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      send();
    }
  };

  return (
    <section
      data-v2-item-type={item.type}
      aria-label={m(msg`Draft to ${{ name: item.recipientName }}`)}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4"
    >
      <div className="flex min-w-0 items-center gap-3">
        <Icon className="size-6 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="wrap-anywhere text-sm font-medium text-foreground">{item.recipientName}</p>
          {item.recipientAddress !== "" && item.recipientAddress !== item.recipientName ? (
            <p className="wrap-anywhere text-xs text-muted-foreground tabular-nums">
              {item.recipientAddress}
            </p>
          ) : null}
        </div>
        <Button
          size="xs"
          variant="ghost-muted"
          render={<a href={item.url} target="_blank" rel="noopener noreferrer" />}
        >
          <span className="max-sm:sr-only">
            <T>Open in Comma</T>
          </span>
          <ArrowUpRightIcon aria-hidden />
        </Button>
      </div>
      {/* Comma shows a conversation beside a draft, and sending took this one. */}
      {failed ? null : <ForkDraftConversation draft={draft} />}
      <div className="flex min-w-0 flex-col gap-2">
        {item.subject !== undefined ? (
          <Input
            aria-label={m(msg("Subject"))}
            value={subject}
            disabled={disabled}
            onChange={(event) => editCommaDraft(draft, { subject: event.currentTarget.value })}
          />
        ) : null}
        <div className="relative flex">
          {props.before !== null && text === item.text ? (
            <DraftTint ref={tint} before={props.before} text={text} />
          ) : null}
          <Textarea
            onScroll={(event) => {
              if (tint.current) tint.current.scrollTop = event.currentTarget.scrollTop;
            }}
            aria-label={m(msg`Message to ${{ name: item.recipientName }}`)}
            value={text}
            disabled={disabled}
            onChange={(event) => editCommaDraft(draft, { text: event.currentTarget.value })}
            onBlur={(event) => {
              // On an Inbox page, Send/Dismiss/Snooze can follow immediately; blur-saving bumps draftUpdatedAt first.
              if (props.onSend) return;
              if (event.currentTarget.closest("section")?.contains(event.relatedTarget)) return;
              if (text !== item.text && text.trim().length > 0) {
                void props.onAction({ type: "save", text });
              }
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        {item.attachments.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {item.attachments.map((name) => (
              <span
                key={name}
                className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-0.5 text-xs text-muted-foreground"
              >
                <PaperclipIcon className="size-3" aria-hidden />
                {name}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <CommaDraftNotes draft={item} />
      {props.error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {props.error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {props.editedInComma ? (
          <span className="me-auto text-xs text-muted-foreground">
            <T>Edited in Comma</T>
          </span>
        ) : snoozedUntil ? (
          <span className="me-auto flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
            <ClockIcon className="size-3" />
            {snoozeWakeLabel(snoozedUntil, { now }, m)}
            <Button
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => void props.onAction({ type: "snooze", snoozedUntil: null })}
            >
              <AlarmClockOffIcon />
              <T>Wake</T>
            </Button>
          </span>
        ) : null}
        {!snoozedUntil && !props.onSend ? (
          <SnoozeMenu
            size="sm"
            environmentId={props.draft.environmentId}
            disabled={disabled}
            snooze={(until) => void props.onAction({ type: "snooze", snoozedUntil: until })}
          />
        ) : null}
        <div className={props.onSend ? "contents" : "grid grid-cols-2 gap-2"}>
          {props.onSend ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void props.onAction({ type: "discard" })}
            >
              <T>Discard</T>
            </Button>
          )}
          <Button size="sm" title={m(msg("Send (⌘↵)"))} disabled={!canSend} onClick={send}>
            {failed ? (
              <T>Try again</T>
            ) : recipient ? (
              m(msg`Send to ${{ name: recipient }}`)
            ) : (
              <T>Send</T>
            )}
            <SendIcon aria-hidden />
          </Button>
        </div>
      </div>
    </section>
  );
}
