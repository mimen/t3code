import { useAtomValue } from "@effect/atom-react";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
  forkInboxVersionId,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ForkInboxSubject } from "@t3tools/client-runtime/state/fork-inbox-actions";
import {
  forkInboxClosing,
  type ForkInboxDraftItem,
  type ForkInboxQuestionItem,
  type ForkInboxSecretItem,
  forkInboxThreadBrief,
  forkInboxVersions,
  splitForkInboxPicture,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import { forkInboxPullRequestLink } from "@t3tools/client-runtime/state/fork-inbox-pull-request";
import { forkBotDraftClarificationMessage } from "@t3tools/client-runtime/state/fork-bots";
import { forkQuestionCalendar } from "@t3tools/client-runtime/state/fork-times";
import { takesReply } from "@t3tools/client-runtime/state/thread-requests";
import {
  buildPendingUserInputAnswers,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  seedUserInputDraftAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  forkInboxBefore,
  type ForkInboxTalkItem,
} from "@t3tools/client-runtime/state/fork-inbox-exchange";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { type ForkInboxFacts, withoutForkFacts } from "@t3tools/contracts/forkInboxFacts";
import type { ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import { forkInboxReply } from "@t3tools/contracts/forkBots";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import { RuntimeRequestId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import {
  AlarmClockOffIcon,
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleMinusIcon,
  ClockIcon,
  FileTextIcon,
  MessageSquarePlusIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { recommendedOption } from "@t3tools/client-runtime/work-log/thread-feed";

import { useThreadShell } from "../../state/entities";
import { inboxThreadRef, type useInboxBots } from "../../state/forkInbox";
import { useForkTimes } from "../../state/forkTimes";
import { useEnvironmentScope } from "../../state/session";
import { usePendingUserInputAnswers } from "../../questionAttachments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useClientSettings } from "../../hooks/useSettings";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { showInChat } from "../chat/forkChatPlace";
import { CommaDraftCard } from "../chat/CommaDraftCard";
import { ComposerPendingUserInputPanel } from "../chat/ComposerPendingUserInputPanel";
import { useForkAnswerFiles } from "../chat/forkAnswerFiles";
import { ForkCredentialCard } from "../chat/ForkCredentialCard";
import { ForkCardChromeContext } from "../chat/ForkDecisionPrompt";
import { ForkInboxComposer } from "../chat/ForkInboxComposer";
import { SnoozeMenu } from "../chat/ForkInboxSnooze";
import { ForkPreparedAction } from "../chat/ForkPreparedAction";
import { ForkPriorDrafts } from "../chat/ForkPriorDrafts";
import { QuestionBody } from "../chat/ForkQuestionCard";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { ScrollArea } from "../ui/scroll-area";
import { Skeleton } from "../ui/skeleton";
import { InboxCalendar, useCalendarWords } from "./InboxCalendar";
import { InboxDue, InboxKindIcon, InboxQuick, InboxWaiting, useInboxKinds } from "./InboxFacts";
import {
  InboxPullRequestPanel,
  useInboxPullRequest,
  useSettleInboxPullRequest,
} from "./InboxPullRequest";
import { InboxReply } from "./InboxReply";
import { InboxNews, InboxTalk, useInboxExchange } from "./InboxTalk";
import { InboxTint } from "./InboxTint";
import { inboxSession, useInboxOutcomes } from "./inboxSession";
import { InboxTaskCard } from "./InboxTaskCard";
import type { InboxActions } from "./useInboxActions";
import { useInboxQuestion } from "./useInboxQuestion";
import { useThreadCwd } from "./useThreadCwd";

type Bots = ReturnType<typeof useInboxBots>;
const NO_DRAFTS = {};
export const INBOX_LANE = "mx-auto flex w-full max-w-[46rem] flex-col gap-4 px-4 sm:px-6";
const MESSAGE_ID = RuntimeRequestId.make("bot-item:reply");

/** The frame every entry shares: whose it is, what can be done with it, what it is about. */
function Frame(props: {
  entry: ForkInboxEntry | ForkInboxHistoryEntry;
  bots: Bots;
  onBack: (() => void) | undefined;
  actions?: ReactNode;
  facts?: ReactNode;
  /** The way to the report it belongs to. */
  report?: ReactNode;
  children: ReactNode;
  /** What was said about it, on top of the reply box. */
  talk?: ReactNode;
  /** Fills the page below what the entry says, and scrolls by itself. */
  panel?: ReactNode;
  /** A card that takes the room left between what the entry says and the reply box. */
  card?: ReactNode;
  reply?: ReactNode;
}) {
  const { entry } = props;
  const gt = useGT();
  const about = (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <h2 dir="auto" className="text-xl font-medium tracking-tight wrap-anywhere">
          {entry.title}
        </h2>
        {props.facts}
      </div>
      {props.children}
    </>
  );
  return (
    <section aria-label={entry.title} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 border-b px-3 text-sm sm:px-5">
        {props.onBack && (
          <Button size="icon-sm" variant="ghost" aria-label={gt`Back`} onClick={props.onBack}>
            <ArrowLeftIcon />
          </Button>
        )}
        <Link
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(inboxThreadRef(entry))}
          title={gt`Open the bot's thread`}
          className="min-w-0 truncate rounded font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {props.bots.name(forkInboxBotKey(entry))}
        </Link>
        <ChevronRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        {props.report}
        <span className="min-w-0 truncate text-muted-foreground">
          {useInboxKinds()(entry.category).one}
        </span>
        <span className="flex-1" />
        <div className="flex shrink-0 items-center gap-0.5">{props.actions}</div>
      </div>
      {props.panel ? (
        <>
          {/* A long note scrolls, so the pull request under it always has most of the page. */}
          <div className="max-h-2/5 shrink-0 overflow-y-auto border-b">
            <div className="flex flex-col gap-2 px-4 py-4">{about}</div>
          </div>
          <div className="min-h-0 flex-1 pt-2">{props.panel}</div>
          <div className="flex shrink-0 flex-col gap-2 border-t px-4 py-3 *:data-[slot=composer-shell]:max-w-none">
            {props.talk}
            {props.reply}
          </div>
        </>
      ) : props.card ? (
        <>
          {/* On a short window the page scrolls, and the card keeps the height to be used. */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="flex h-full min-h-110 flex-col gap-3 px-4 pt-4 pb-3 sm:px-5">
              <div className="flex max-h-2/5 shrink-0 flex-col gap-1 overflow-y-auto">{about}</div>
              {props.card}
            </div>
          </div>
          <div className="shrink-0 px-4 pb-4 sm:px-5 *:data-[slot=composer-shell]:max-w-none">
            {props.talk}
            {props.reply}
          </div>
        </>
      ) : (
        <>
          <ScrollArea className="min-h-0 flex-1" observeContent>
            <div className={`${INBOX_LANE} py-5`}>{about}</div>
          </ScrollArea>
          {props.reply && (
            <div className={`${INBOX_LANE} shrink-0 pt-2 pb-4 sm:pb-5`}>
              {props.talk}
              {props.reply}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function InboxItemFacts(props: {
  due: string | undefined;
  facts: Pick<ForkInboxFacts, "afterDue" | "waiting" | "quick"> | undefined;
  nowMs: number;
  expired?: boolean;
}) {
  const gt = useGT();
  const { due, facts, nowMs } = props;
  if (!due && !facts?.waiting && !facts?.quick) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      {due && (
        <span className="inline-flex flex-wrap items-center gap-x-2">
          <InboxDue
            full
            due={due}
            nowMs={nowMs}
            expired={props.expired === true}
            className="font-medium"
          />
          {facts?.afterDue && <span className="text-muted-foreground">{facts.afterDue}</span>}
        </span>
      )}
      {facts?.waiting && <InboxWaiting full waiting={facts.waiting} />}
      {facts?.quick && (
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <InboxQuick />
          {gt`Quick`}
        </span>
      )}
    </span>
  );
}

/** The item changed since the user last wrote about it, until they act on it or write again. */
export function Changed({ before }: { before: ReturnType<typeof forkInboxBefore> }) {
  return (
    before && (
      <span className="text-sm">
        <InboxNews news="changed" />
      </span>
    )
  );
}

function Prose(props: { text: string; threadRef: ScopedThreadRef }) {
  const cwd = useThreadCwd(props.threadRef);
  return (
    <ChatMarkdown
      text={props.text}
      cwd={cwd}
      threadRef={props.threadRef}
      renderInsights
      previewMarkdownFences
      lineBreaks={shouldPreserveAssistantLineBreaks(props.text)}
    />
  );
}

/** Opens the bot's thread where this was asked, or at `itemId`, what the bot did about it. */
export function ShowInChat(props: {
  entry: ForkInboxEntry | ForkInboxHistoryEntry;
  itemId: string;
  children?: ReactNode;
}) {
  const gt = useGT();
  const threadRef = inboxThreadRef(props.entry);
  // A reported item was never a message. Its thread opens where the bot last spoke.
  const placed = !("reported" in props.entry && props.entry.reported);
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      render={
        <Link
          to="/$environmentId/$threadId"
          params={buildThreadRouteParams(threadRef)}
          onClick={() => {
            if (placed) showInChat(threadRef, props.itemId);
          }}
        />
      }
    >
      {props.children ? null : <ArrowUpRightIcon />}
      {props.children ?? gt`Show in chat`}
      {props.children ? <ArrowUpRightIcon /> : null}
    </Button>
  );
}

/** Each wording a request went through, oldest first. */
function Versions(props: { item: ForkInboxQuestionItem; bot: string; children?: ReactNode }) {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <ol className="flex flex-col gap-1.5 text-sm">
      {forkInboxVersions(props.item, m).map(({ id, at, text }) => (
        <HistoryLine
          key={id}
          at={at ? formatDayAwareTimestamp(at, timestampFormat) : ""}
          by={props.bot}
        >
          {text}
        </HistoryLine>
      ))}
      {props.children}
    </ol>
  );
}

function HistoryLine(props: { at: string; by: string; end?: ReactNode; children: ReactNode }) {
  return (
    <li className="gap-x-3 sm:grid sm:grid-cols-[11rem_8rem_minmax(0,1fr)]">
      <span className="text-muted-foreground tabular-nums max-sm:me-2">{props.at}</span>
      <span className="truncate">{props.by}</span>
      <span className="flex flex-wrap items-center justify-between gap-x-2">
        <span dir="auto" className="min-w-0 wrap-anywhere">
          {props.children}
        </span>
        {props.end}
      </span>
    </li>
  );
}

export interface InboxItemProps {
  entry: ForkInboxEntry;
  detail: ForkInboxItemResult | null;
  bots: Bots;
  nowMs: number;
  actions: InboxActions;
  onBack: (() => void) | undefined;
  /** The entry left the list by the user's hand. */
  onClosed: (entry: ForkInboxEntry) => void;
  /** The user wrote to the bot about it, and it stays on screen. */
  onSaid?: ((entry: ForkInboxEntry) => void) | undefined;
  notice?: ReactNode;
  report?: ReactNode;
}

/** Leads from a question to the report that names it, between its bot and what it is. */
export function InboxReportLink(props: { report: string; onOpen: () => void }) {
  return (
    <>
      <button
        type="button"
        onClick={props.onOpen}
        className="flex min-w-0 items-center gap-1.5 rounded font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span dir="auto" className="min-w-0 truncate">
          {props.report}
        </span>
      </button>
      <ChevronRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
    </>
  );
}

export function InboxItem(props: InboxItemProps) {
  const { entry, detail } = props;
  const item = detail?.item;
  const news = entry.talk?.news;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the server that what its bot sent back is on screen, however it got there
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once for each time it comes back, not for each new entry object
    if (news) void props.actions.seen(entry);
  }, [entry.environmentId, entry.threadId, entry.key, news]);
  if (entry.type === "wait") return <OtherItem {...props} item={null} />;
  if (!detail) return <LoadingItem {...props} />;
  if (item?.type === "user_input_request")
    return item.status === "waiting" ? (
      <QuestionItem key={item.requestId} {...props} detail={detail} item={item} />
    ) : (
      <ClosedItem {...props} item={item} />
    );
  if (item?.type === "comma_draft" && item.forkSettledAs)
    return <SettledDraft {...props} item={item} />;
  if (item?.type === "comma_draft" || item?.type === "secret_request")
    return <OtherItem key={item.id} {...props} item={item} />;
  return <GoneItem {...props} />;
}

function LoadingItem({ entry, bots, onBack }: InboxItemProps) {
  return (
    <Frame entry={entry} bots={bots} onBack={onBack}>
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-28 w-full" />
    </Frame>
  );
}

function GoneItem({ entry, bots, onBack }: InboxItemProps) {
  const gt = useGT();
  return (
    <Frame entry={entry} bots={bots} onBack={onBack}>
      <p role="status" className="text-sm text-muted-foreground">
        {gt`This is no longer open. ${{ bot: bots.name(forkInboxBotKey(entry)) }} changed or closed it.`}
      </p>
    </Frame>
  );
}

/** Snooze, start a thread, dismiss. The same three, in the same place, on every entry. */
function ItemActions(props: {
  entry: ForkInboxEntry;
  disabled: boolean;
  onSnooze?: ((until: string | null) => void) | undefined;
  onTakeBack?: (() => void) | undefined;
  onThread?: (() => Promise<boolean>) | undefined;
  onDismiss?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [starting, setStarting] = useState(false);
  return (
    <>
      {props.onTakeBack && (
        <Button size="xs" variant="ghost-muted" onClick={props.onTakeBack}>
          <Undo2Icon />
          {gt`Take back`}
        </Button>
      )}
      {props.onSnooze && props.entry.snoozedUntil && (
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={props.disabled}
          onClick={() => props.onSnooze!(null)}
        >
          <AlarmClockOffIcon />
          {gt({ context: "verb, end a snooze now" })`Wake`}
        </Button>
      )}
      {props.onSnooze && !props.entry.snoozedUntil && (
        <SnoozeMenu
          size="xs"
          environmentId={props.entry.environmentId}
          disabled={props.disabled}
          snooze={props.onSnooze}
        />
      )}
      {props.onThread && (
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={props.disabled || starting}
          aria-label={gt`Start thread`}
          onClick={() => {
            setStarting(true);
            void props.onThread!().finally(() => setStarting(false));
          }}
        >
          <MessageSquarePlusIcon />
          <span className="max-sm:hidden">{gt`Start thread`}</span>
        </Button>
      )}
      {props.onDismiss && (
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={props.disabled}
          aria-label={gt`Dismiss`}
          onClick={props.onDismiss}
        >
          <XIcon />
          <span className="max-sm:hidden">{gt`Dismiss`}</span>
        </Button>
      )}
    </>
  );
}

export function ItemError({ entry }: { entry: ForkInboxEntry }) {
  const error = useAtomValue(inboxSession.stateAtom, (state) =>
    state.errors.get(forkInboxVersionId(entry)),
  );
  return error ? (
    <p role="alert" className="text-sm text-destructive-foreground">
      {error}
    </p>
  ) : null;
}

/** A decision, a task or a sign-in: everything answered on a request. */
function QuestionItem(
  props: InboxItemProps & { detail: ForkInboxItemResult; item: ForkInboxQuestionItem },
) {
  const { entry, item, detail, bots, actions, nowMs } = props;
  const gt = useGT();
  const threadRef = inboxThreadRef(entry);
  const { environmentId, threadId } = threadRef;
  const bot = bots.name(forkInboxBotKey(entry));
  const { requestId } = item;
  const thread = useThreadShell(threadRef);
  const question = useInboxQuestion({
    entry,
    item,
    detail,
    actions,
    onClosed: props.onClosed,
    onSaid: props.onSaid,
  });
  const { single, facts, request, cwd, drafts, files, typed, typedFiles, outcome } = question;
  const { answerable, answers, ready, select, type, send, finish, draftKey } = question;
  const { exchange, before, talks, canOperate, say } = question;
  const task = single?.forkTask === true && !single.forkSignInInstanceId;
  const context = single?.forkContext
    ? task
      ? withoutForkFacts(single.forkContext, facts?.facts)
      : single.forkContext
    : (detail.context ?? []).join("\n\n");
  const calendar = task ? null : forkQuestionCalendar(single);
  const times = useForkTimes(entry, item);
  const review = useInboxPullRequest(entry, item);
  const onPullRequestEnded = useSettleInboxPullRequest({
    entry,
    item,
    review,
    actions,
    onClosed: () => props.onClosed(entry),
  });
  const approve = async (headSha: string) => {
    const landing = review?.target.landing;
    if (!landing) return false;
    const approved = await actions.approveLanding(entry, item, { ...landing, headSha });
    if (approved) props.onClosed(entry);
    return approved;
  };
  const { text, picture } = splitForkInboxPicture(
    review ? context : context + forkInboxPullRequestLink(item),
  );
  const chat = <ShowInChat entry={entry} itemId={item.id} />;
  const versions = item.forkPriorQuestions && item.forkPriorQuestions.length > 0 && (
    <Fold label={gt`Earlier versions`}>
      <Versions item={item} bot={bot} />
    </Fold>
  );
  const stopped = request.responseCapability === "not_resumable" && (
    <p className="text-sm text-muted-foreground">
      {gt`This question can no longer be answered here. Open the thread.`}
    </p>
  );

  return (
    <Frame
      entry={entry}
      bots={bots}
      onBack={props.onBack}
      report={props.report}
      facts={
        <>
          <Changed before={before} />
          {calendar && (
            <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
              <ClockIcon aria-hidden className="size-3.5" />
              {gt`${{ count: calendar.minutes }} min`}
            </span>
          )}
          <InboxItemFacts due={single?.forkReportDue} facts={facts} nowMs={nowMs} />
        </>
      }
      card={
        calendar && (
          <InboxCalendar
            // Another version starts from its own times, on its own days.
            key={single?.id}
            calendar={calendar}
            times={times}
            nowMs={nowMs}
            disabled={!answerable}
            onWrite={(windows, labels) => {
              actions.offerTimes(entry, item, windows, labels);
              props.onClosed(entry);
            }}
          />
        )
      }
      talk={
        <InboxTalk
          entry={entry}
          item={item}
          exchange={exchange}
          run={detail.talkRun}
          bots={bots}
          onEdit={(words) => single && type(single, words)}
        />
      }
      actions={
        <ItemActions
          entry={entry}
          disabled={!canOperate || request.responseCapability === "not_resumable"}
          onSnooze={
            single?.forkRevision
              ? (until) => {
                  void actions.snooze(entry, item, until);
                  if (until) props.onClosed(entry);
                }
              : undefined
          }
          onTakeBack={entry.startedThreadId ? () => void actions.takeBack(entry) : undefined}
          onThread={
            single?.forkRevision && thread && !entry.startedThreadId
              ? async () => {
                  const started = await actions.startThread(
                    entry,
                    item,
                    forkInboxThreadBrief(entry, bot, item),
                  );
                  if (started) props.onClosed(entry);
                  return started;
                }
              : undefined
          }
          onDismiss={() => {
            actions.dismiss(entry, item);
            props.onClosed(entry);
          }}
        />
      }
      panel={
        review && (
          // A bot that rewrote the item has pushed to its pull request, so it is read afresh.
          <InboxPullRequestPanel
            key={single?.id}
            target={review.target}
            onEnded={onPullRequestEnded}
            onApprove={answerable ? approve : null}
          />
        )
      }
      reply={
        <>
          {review && versions}
          {single && (talks || takesReply(request)) ? (
            <InboxReply
              threadRef={threadRef}
              draftId={files.keys[0]!}
              bot={bot}
              value={drafts[single.id]?.customAnswer ?? ""}
              onChange={(value) => type(single, value)}
              ready={(typed !== "" || typedFiles > 0) && !files.blocked}
              disabled={talks ? !canOperate : !answerable}
              onSend={() => (talks ? say() : task ? finish(false) : answers && send(answers))}
              onStop={question.onStop}
            />
          ) : (
            <MessageReply
              entry={entry}
              actions={actions}
              bot={bot}
              onSent={() => props.onClosed(entry)}
            />
          )}
        </>
      }
    >
      {props.notice}
      {review ? (
        <>
          {context && (
            <InboxTint before={before?.context ?? null}>
              <Prose text={context} threadRef={threadRef} />
            </InboxTint>
          )}
          <ItemError entry={entry} />
          {/* Its bot wrote these without knowing T3 shows the pull request and its Merge. */}
          {single && single.options.length > 0 && !review.target.named && (
            <Fold label={gt`Options from ${{ bot }}`}>
              <ul className="flex flex-col gap-1.5 text-sm">
                {single.options.map((option) => (
                  <li key={option.label} dir="auto" className="wrap-anywhere">
                    {option.label}
                    <span className="text-muted-foreground"> · {option.description}</span>
                  </li>
                ))}
              </ul>
            </Fold>
          )}
          {stopped}
        </>
      ) : (
        <>
          {text && (
            <InboxTint before={before?.context ?? null}>
              <Prose text={text} threadRef={threadRef} />
            </InboxTint>
          )}
          <ItemError entry={entry} />
          {!calendar && (
            <div
              className={
                picture ? "grid items-start gap-4 md:grid-cols-[16rem_minmax(0,1fr)]" : "contents"
              }
            >
              {picture && (
                <div className="[&_img]:rounded-xl [&_img]:outline [&_img]:-outline-offset-1 [&_img]:outline-border">
                  <Prose text={picture} threadRef={threadRef} />
                </div>
              )}
              <ForkCardChromeContext value={false}>
                {task && single?.forkPreparedAction ? (
                  <ForkPreparedAction
                    threadRef={threadRef}
                    requestId={requestId}
                    question={single}
                    disabled={!answerable}
                    page={{ onDone: () => finish(true), footer: chat }}
                  />
                ) : task && single ? (
                  <InboxTaskCard
                    question={single}
                    outcome={outcome}
                    onOutcome={(value) => useInboxOutcomes.setState({ [draftKey]: value })}
                    disabled={!answerable || files.blocked}
                    onDone={() => finish(true)}
                    onHandBack={() => finish(false)}
                    footer={chat}
                  />
                ) : single ? (
                  <div className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-xs">
                    <QuestionBody
                      attached
                      request={request}
                      disabled={!answerable}
                      context={undefined}
                      footer={chat}
                      questions={{
                        threadRef,
                        cwd,
                        supportsAttachments: question.supportsAttachments,
                        sending: new Set(),
                        conflict: null,
                        onSelect: (_, id, value) => id === single.id && select(single, value),
                        onDismiss: () => undefined,
                        onReply: () => undefined,
                        onAnswer: () => ready && answers && send(answers),
                      }}
                    />
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {item.questions.map((question, index) => (
                      <div
                        key={question.id}
                        className="min-w-0 overflow-hidden rounded-2xl border bg-card pb-3 shadow-xs"
                      >
                        <ComposerPendingUserInputPanel
                          forkInline
                          forkReadingContext
                          pendingUserInputs={[
                            { ...request, questions: [request.questions[index]!] },
                          ]}
                          cwd={cwd}
                          threadRef={threadRef}
                          disabled={!answerable}
                          respondingRequestIds={[]}
                          answers={drafts}
                          questionIndex={0}
                          onToggleOption={(_, value) => select(question, value)}
                          onAdvance={() => {}}
                          onDismiss={() => {}}
                        />
                        {question.allowCustomAnswer !== false && (
                          <div className="px-4 pt-1">
                            <ForkInboxComposer
                              compact
                              draftId={files.keys[index]!}
                              draftIds={files.keys}
                              environmentId={environmentId}
                              threadId={threadId}
                              disabled={!answerable}
                              ariaLabel={gt`Other answer for ${{ header: question.header }}`}
                              placeholder={gt`Write your own answer`}
                              value={drafts[question.id]?.customAnswer ?? ""}
                              onChange={(value) => type(question, value)}
                            />
                          </div>
                        )}
                      </div>
                    ))}
                    <Button
                      size="sm"
                      className="self-end"
                      disabled={!ready}
                      onClick={() => answers && send(answers)}
                    >
                      {gt`Submit answers`}
                    </Button>
                  </div>
                )}
                {task && single && (
                  <ForkPriorDrafts
                    inThread
                    threadRef={threadRef}
                    requestId={requestId}
                    question={{ ...single, multiSelect: single.multiSelect ?? false }}
                  />
                )}
              </ForkCardChromeContext>
            </div>
          )}
          {versions}
          {stopped}
        </>
      )}
    </Frame>
  );
}

/** Stops the run that has the item. Known only once the server says which run that is. */
const stopOf = (
  { entry, actions }: Pick<InboxItemProps, "entry" | "actions">,
  detail: ForkInboxItemResult | null,
) => (detail?.talkRun ? () => void actions.stop(entry, detail.talkRun!) : undefined);

/** One box for the life of an item, so half a message survives a rewrite. */
const messageDraftKey = (entry: ForkInboxSubject, about: ForkInboxTalkItem | null) =>
  `bot-item:${
    about
      ? forkInboxEntryId({ ...entry, key: about.forkTalk?.id ?? entry.key })
      : forkInboxVersionId(entry)
  }`;
const editMessage = (key: string, customAnswer: string) =>
  usePendingUserInputAnswers.setState({ [key]: { [key]: { customAnswer } } });
function Fold(props: { label: string; children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground">
        <ChevronRightIcon className="size-3.5 group-data-panel-open:rotate-90" />
        {props.label}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="pt-2">{props.children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The reply box where the entry is not itself a question: it writes to the bot about it. */
export function MessageReply(props: {
  entry: ForkInboxSubject;
  actions: InboxActions;
  onSent?: () => void;
  bot: string;
  /** How the message names what it is about. */
  write?: (reply: string) => string;
  /** The item to go back and forth about, where the server keeps that. */
  about?: ForkInboxTalkItem | null;
  onStop?: (() => void) | undefined;
}) {
  const { entry } = props;
  const about = props.about ?? null;
  const threadRef = inboxThreadRef(entry);
  const draftKey = messageDraftKey(entry, about);
  const files = useForkAnswerFiles(threadRef, MESSAGE_ID, [draftKey]);
  const stored = usePendingUserInputAnswers((state) => state[draftKey] ?? NO_DRAFTS);
  const text = (stored as Record<string, { customAnswer?: string }>)[draftKey]?.customAnswer ?? "";
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  // The words stay in the box until they leave, where the entry stays open. Once is enough.
  const sending = useAtomValue(inboxSession.stateAtom, (state) =>
    state.pending.some(
      ({ kind, closes }) => kind === "reply" && closes.includes(forkInboxVersionId(entry)),
    ),
  );
  return (
    <InboxReply
      threadRef={threadRef}
      draftId={files.keys[0]!}
      bot={props.bot}
      value={text}
      onChange={(words) => editMessage(draftKey, words)}
      ready={(text.trim() !== "" || !!files.counts[draftKey]) && !files.blocked}
      disabled={!canOperate || sending}
      onStop={props.onStop}
      onSend={() => {
        const clear = () => {
          files.clear();
          usePendingUserInputAnswers.setState(
            (state) =>
              Object.fromEntries(Object.entries(state).filter(([key]) => key !== draftKey)),
            true,
          );
        };
        const prepare = async (words: string) => {
          const prepared = await files.prepare(draftKey, stored, { [draftKey]: words });
          if ("error" in prepared) return prepared;
          const said = prepared.answers[draftKey];
          return {
            text: typeof said === "string" ? said : words,
            attachments: prepared.attachmentsByQuestionId?.[draftKey] ?? [],
          };
        };
        if (about) {
          props.actions.say(entry, about, text, async () => {
            const prepared = await prepare(text);
            if (!("error" in prepared)) clear();
            return prepared;
          });
          props.onSent?.();
          return;
        }
        const words = props.write ? props.write(text) : forkInboxReply(entry.title, text);
        props.actions.reply(entry, () => prepare(words), clear);
        props.onSent?.();
      }}
    />
  );
}

/** A message to send, a secret to enter, or work only the user can finish in the thread. */
function OtherItem(
  props: InboxItemProps & {
    item: ForkInboxDraftItem | ForkInboxSecretItem | null;
  },
) {
  const { entry, item, bots, actions, detail } = props;
  const gt = useGT();
  const threadRef = inboxThreadRef(entry);
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const bot = bots.name(forkInboxBotKey(entry));
  const draft = item?.type === "comma_draft" ? item : null;
  const open = draft === null || draft.draftStatus === "open";
  const secret = item?.type === "secret_request" && item.secretStatus === "pending" ? item : null;
  const subject = open ? (draft ?? secret) : null;
  const about = detail?.talks === true ? draft : null;
  const exchange = useInboxExchange(entry, draft);
  const working = exchange.workingSince !== null;
  const before = draft && forkInboxBefore(draft);
  const asks = open && !working ? draft?.forkQuestion : undefined;
  return (
    <Frame
      entry={entry}
      bots={bots}
      onBack={props.onBack}
      facts={
        <>
          <Changed before={before} />
          <InboxItemFacts due={entry.due} facts={entry} nowMs={props.nowMs} />
        </>
      }
      talk={
        draft && (
          <InboxTalk
            entry={entry}
            item={draft}
            exchange={exchange}
            run={detail?.talkRun}
            bots={bots}
            onEdit={(words) => editMessage(messageDraftKey(entry, about), words)}
          />
        )
      }
      actions={
        subject && (
          <ItemActions
            entry={entry}
            disabled={!canOperate}
            onSnooze={(until) => {
              void actions.snooze(entry, subject, until);
              if (until) props.onClosed(entry);
            }}
            onTakeBack={
              draft && entry.startedThreadId ? () => void actions.takeBack(entry) : undefined
            }
            onThread={
              draft && entry.startedThreadId
                ? undefined
                : async () => {
                    const started = await actions.startThread(
                      entry,
                      subject,
                      forkInboxThreadBrief(entry, bot, subject),
                    );
                    if (started && draft) props.onClosed(entry);
                    return started;
                  }
            }
            onDismiss={() => {
              actions.dismiss(entry, subject);
              props.onClosed(entry);
            }}
          />
        )
      }
      reply={
        <MessageReply
          entry={entry}
          actions={actions}
          bot={bot}
          about={about}
          onStop={stopOf(props, detail)}
          onSent={() => (about ? props.onSaid?.(entry) : props.onClosed(entry))}
          {...(draft
            ? { write: (reply: string) => forkBotDraftClarificationMessage(draft, reply) }
            : {})}
        />
      }
    >
      {props.notice}
      {asks?.forkContext ? (
        <Prose text={asks.forkContext} threadRef={threadRef} />
      ) : (
        draft?.forkContext && (
          <InboxTint before={before?.context ?? null}>
            <Prose text={draft.forkContext} threadRef={threadRef} />
          </InboxTint>
        )
      )}
      <ItemError entry={entry} />
      {draft && asks ? (
        <DraftQuestion
          entry={entry}
          draft={draft}
          question={asks}
          disabled={!canOperate}
          onAnswer={(words) => {
            actions.say(entry, draft, words, { text: words, attachments: [] });
            props.onSaid?.(entry);
          }}
        />
      ) : draft ? (
        <CommaDraftCard
          environmentId={entry.environmentId}
          item={draft}
          before={before?.text}
          held={working}
          onSend={(action) => {
            actions.sendDraft(entry, draft, action);
            props.onClosed(entry);
          }}
        />
      ) : item?.type === "secret_request" ? (
        <ForkCredentialCard environmentId={entry.environmentId} item={item} />
      ) : (
        <div className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-3 text-sm shadow-xs">
          <span className="min-w-0 flex-1">{gt`This waits for you in the bot's thread.`}</span>
          <Button
            size="sm"
            render={
              <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(threadRef)} />
            }
          >
            {gt`Open thread`}
          </Button>
        </div>
      )}
      {draft && <DraftVersions draft={draft} bot={bot} />}
    </Frame>
  );
}

/** What a bot has to know before it can finish a draft. Its answer goes to the bot, not the draft. */
function DraftQuestion(props: {
  entry: ForkInboxEntry;
  draft: ForkInboxDraftItem;
  question: OrchestrationV2UserInputQuestion;
  disabled: boolean;
  onAnswer: (words: string) => void;
}) {
  const { draft, question, disabled } = props;
  const threadRef = inboxThreadRef(props.entry);
  const cwd = useThreadCwd(threadRef);
  const requestId = RuntimeRequestId.make(draft.id);
  const draftKey = userInputDraftKey(threadRef.environmentId, threadRef.threadId, requestId);
  const stored = usePendingUserInputAnswers((state) => state[draftKey] ?? NO_DRAFTS);
  const drafts = seedUserInputDraftAnswers([question], stored);
  const { forkSignInInstanceId: _none, ...asked } = question;
  return (
    <ForkCardChromeContext value={false}>
      <div className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-xs">
        <QuestionBody
          attached
          request={{
            requestId,
            createdAt: props.entry.createdAt,
            questions: [{ ...asked, multiSelect: question.multiSelect ?? false }],
            responseMode: "message",
            responseCapability: "message",
            dismissible: false,
          }}
          disabled={disabled}
          context={undefined}
          questions={{
            threadRef,
            cwd,
            supportsAttachments: false,
            sending: new Set(),
            conflict: null,
            onSelect: (_, id, value) => {
              if (id !== question.id) return false;
              const next = togglePendingUserInputOptionSelection(question, drafts[id], value);
              usePendingUserInputAnswers.setState({ [draftKey]: { [id]: next ?? {} } });
              return true;
            },
            onDismiss: () => undefined,
            onReply: () => undefined,
            onAnswer: () => {
              const answer = buildPendingUserInputAnswers([question], drafts)?.[question.id];
              const words = Array.isArray(answer) ? answer.join(", ") : answer;
              if (disabled || typeof words !== "string" || !words.trim()) return;
              usePendingUserInputAnswers.setState({ [draftKey]: {} });
              props.onAnswer(words);
            },
          }}
        />
      </div>
    </ForkCardChromeContext>
  );
}

function DraftVersions({ draft, bot }: { draft: ForkInboxDraftItem; bot: string }) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const drafts = draft.forkTalk?.drafts ?? [];
  if (drafts.length === 0) return null;
  return (
    <Fold label={gt`Earlier versions`}>
      <ol className="flex flex-col gap-1.5 text-sm">
        {drafts.map((version) => (
          <HistoryLine
            key={version.draftId}
            at={formatDayAwareTimestamp(version.at, timestampFormat)}
            by={bot}
          >
            <span className="whitespace-pre-wrap">{version.text}</span>
          </HistoryLine>
        ))}
      </ol>
    </Fold>
  );
}

/** How its bot read the words that closed an item, and the way back. */
function SettledAs(props: {
  entry: ForkInboxEntry | ForkInboxHistoryEntry;
  item: ForkInboxTalkItem;
  actions: InboxActions;
}) {
  const { entry, item } = props;
  const gt = useGT();
  const [undoing, setUndoing] = useState(false);
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  return (
    <div className="flex items-start gap-2 border-b px-4 py-3 text-sm">
      <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" />
      <span className="flex min-w-0 flex-1 flex-wrap gap-x-2">
        <span className="text-muted-foreground">{gt({
          context: "followed by how the bot understood the user",
        })`Settled as`}</span>
        <span dir="auto" className="min-w-0 font-medium wrap-anywhere">
          {item.forkSettledAs}
        </span>
      </span>
      <Button
        size="xs"
        variant="outline"
        disabled={!canOperate || undoing}
        onClick={() => {
          setUndoing(true);
          void props.actions.undoSettled(entry, item).finally(() => setUndoing(false));
        }}
      >
        <Undo2Icon />
        {gt`Undo`}
      </Button>
    </div>
  );
}

/** A draft that was settled without sending it. It stays in Comma as it was. */
export function SettledDraft(props: {
  entry: ForkInboxEntry | ForkInboxHistoryEntry;
  item: ForkInboxDraftItem;
  bots: Bots;
  actions: InboxActions;
  onBack: (() => void) | undefined;
}) {
  const { entry, item, bots } = props;
  const gt = useGT();
  const threadRef = inboxThreadRef(entry);
  const exchange = useInboxExchange(entry, item);
  return (
    <Frame
      entry={entry}
      bots={bots}
      onBack={props.onBack}
      talk={
        <InboxTalk
          entry={entry}
          item={item}
          exchange={exchange}
          run={undefined}
          bots={bots}
          onEdit={(words) => editMessage(messageDraftKey(entry, item), words)}
        />
      }
      reply={
        <MessageReply
          entry={entry}
          actions={props.actions}
          bot={bots.name(forkInboxBotKey(entry))}
          about={item}
        />
      }
    >
      {item.forkContext && <Prose text={item.forkContext} threadRef={threadRef} />}
      <div className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-xs">
        <SettledAs entry={entry} item={item} actions={props.actions} />
        <div className="flex flex-col gap-1.5 px-4 py-3 text-sm text-muted-foreground">
          <div className="flex items-center gap-2">
            <InboxKindIcon category="message" via={item.platform} />
            <span className="min-w-0 flex-1 truncate">{item.recipientName}</span>
            <span className="shrink-0">{gt`Not sent`}</span>
          </div>
          <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
            {item.text}
          </p>
        </div>
      </div>
    </Frame>
  );
}

/** What was asked, with what was chosen marked, or how the user's words settled it. */
export function ClosedCard(props: {
  entry: ForkInboxEntry | ForkInboxHistoryEntry;
  item: ForkInboxQuestionItem;
  chosen: readonly string[];
  /** Answers that were typed rather than picked. */
  typed: readonly string[];
  actions: InboxActions;
  children?: ReactNode;
}) {
  const { entry, item, chosen, typed } = props;
  const question = item.questions[0];
  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border bg-card text-sm shadow-xs">
      {item.forkSettledAs && <SettledAs entry={entry} item={item} actions={props.actions} />}
      <div className="px-4 py-3">
        <h3 className="flex items-start gap-2 font-medium">
          {item.forkSettledAs ? null : item.status === "completed" ? (
            <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-success-foreground" />
          ) : (
            <CircleMinusIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          )}
          <span dir="auto" className="wrap-anywhere">
            {question?.question}
          </span>
        </h3>
        <ul className="mt-2 flex flex-col">
          {/* Times that were offered stand on their own, whatever was suggested. */}
          {(item.forkOffered ? [] : (question?.options ?? [])).map((option) => {
            const picked = chosen.includes(option.value ?? option.label);
            return (
              <li
                key={option.label}
                className={
                  picked
                    ? "-mx-1.5 flex items-center gap-2 rounded-lg bg-success/10 px-1.5 py-1.5 font-medium"
                    : "py-1.5 ps-6 text-muted-foreground"
                }
              >
                {picked && (
                  <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
                )}
                {recommendedOption(option).label}
              </li>
            );
          })}
          {typed.map((answer) => (
            <li key={answer} className="py-1.5 ps-6 font-medium whitespace-pre-wrap wrap-anywhere">
              {answer}
            </li>
          ))}
        </ul>
        {props.children}
        <div className="-mx-4 mt-3 -mb-3 border-t bg-muted/40 px-3 py-1.5">
          <ShowInChat entry={entry} itemId={item.id} />
        </div>
      </div>
    </div>
  );
}

/** A request that is over: how it ended, what was chosen, and every version it went through. */
export function ClosedItem(props: {
  entry: ForkInboxEntry | ForkInboxHistoryEntry;
  item: ForkInboxQuestionItem;
  bots: Bots;
  nowMs: number;
  actions: InboxActions;
  onBack: (() => void) | undefined;
  report?: ReactNode;
}) {
  const { entry, item, bots } = props;
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const threadRef = inboxThreadRef(entry);
  const [undoing, setUndoing] = useState(false);
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const bot = bots.name(forkInboxBotKey(entry));
  const question = item.questions[0];
  const exchange = useInboxExchange(entry, item);
  const talked = item.forkTalk ? item : null;
  const review = useInboxPullRequest(entry, item);
  const stamp = (iso: string) => formatDayAwareTimestamp(iso, timestampFormat);
  const { chosen, typed, ending, canTakeBack } = forkInboxClosing(item, {
    bot,
    fromHistory: "outcome" in entry,
    m: useMessages(),
    clock: useCalendarWords(),
  });
  return (
    <Frame
      entry={entry}
      bots={bots}
      onBack={props.onBack}
      report={props.report}
      actions={
        canTakeBack && (
          <Button
            size="xs"
            variant="outline"
            disabled={!canOperate || undoing}
            onClick={() => {
              setUndoing(true);
              void props.actions.takeBackAnswer(entry, item).finally(() => setUndoing(false));
            }}
          >
            <Undo2Icon />
            {gt`Undo`}
          </Button>
        )
      }
      talk={
        <InboxTalk
          entry={entry}
          item={item}
          exchange={exchange}
          run={undefined}
          bots={bots}
          onEdit={(words) => editMessage(messageDraftKey(entry, talked), words)}
        />
      }
      panel={review && <InboxPullRequestPanel target={review.target} />}
      reply={<MessageReply entry={entry} actions={props.actions} bot={bot} about={talked} />}
      facts={
        item.forkExpired ? (
          <InboxItemFacts
            due={question?.forkReportDue}
            facts={question?.forkFacts}
            nowMs={props.nowMs}
            expired
          />
        ) : null
      }
    >
      {question?.forkContext && <Prose text={question.forkContext} threadRef={threadRef} />}
      <ClosedCard entry={entry} item={item} chosen={chosen} typed={typed} actions={props.actions}>
        <div className="mt-2 border-t pt-2.5">
          <h4 className="pb-1 text-xs font-medium text-muted-foreground">{gt`History`}</h4>
          <Versions item={item} bot={bot}>
            {ending && (
              <HistoryLine at={stamp(ending.at)} by={ending.by}>
                {ending.text}
              </HistoryLine>
            )}
            {item.forkWork && (
              <HistoryLine
                at={stamp(item.forkWork.at)}
                by={bot}
                end={
                  <ShowInChat entry={entry} itemId={item.forkWork.itemId}>
                    {gt`Open work`}
                  </ShowInChat>
                }
              >
                {item.forkWork.summary}
              </HistoryLine>
            )}
            {item.forkReopenedAs && (
              <HistoryLine at={stamp(DateTime.formatIso(item.updatedAt))} by={gt`You`}>
                {gt`Took it back. It was asked again.`}
              </HistoryLine>
            )}
          </Versions>
        </div>
      </ClosedCard>
    </Frame>
  );
}

/** A closed draft from the history: the shipped card, which says how it went and can bring it back. */
export function ClosedDraft(props: {
  entry: ForkInboxHistoryEntry;
  item: ForkInboxDraftItem;
  bots: Bots;
  actions: InboxActions;
  onBack: (() => void) | undefined;
}) {
  const { entry, item } = props;
  return (
    <Frame
      entry={entry}
      bots={props.bots}
      onBack={props.onBack}
      reply={
        <MessageReply
          entry={entry}
          actions={props.actions}
          bot={props.bots.name(forkInboxBotKey(entry))}
        />
      }
    >
      {item.forkContext && <Prose text={item.forkContext} threadRef={inboxThreadRef(entry)} />}
      <CommaDraftCard environmentId={entry.environmentId} item={item} />
    </Frame>
  );
}
