import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  seedUserInputDraftAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ForkBotQueueEntry,
  type ForkBotQuestion,
  type OrchestrationV2UserInputQuestion,
  ThreadId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, CornerDownRightIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { m } from "../i18n/messages";
import { usePendingUserInputAnswers } from "../questionAttachments";
import { useThreadShell } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useForkBot, useForkBotQuestions } from "../state/forkBots";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { cn, newMessageId } from "../lib/utils";
import ChatMarkdown from "./ChatMarkdown";
import { OptionRadio } from "./chat/ComposerPendingUserInputPanel";
import {
  buildForkBotCards,
  createForkBotAnswerBatcher,
  type ForkBotCard,
  forkBotAskQuestion,
  forkBotItemAnswer,
  forkBotItemKey,
  forkBotRequestKey,
  markForkBotItemSending,
  markForkBotQuestionAnswered,
  recommendedFirst,
  settleForkBotItem,
  useForkBotQuestionsSession,
} from "./ForkBotQuestions.logic";
import { ForkBotIcon } from "./Sidebar.forkBots";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { CheckboxMark } from "./ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./ui/collapsible";
import { ScrollArea } from "./ui/scroll-area";
import { SidebarInset } from "./ui/sidebar";
import { Spinner } from "./ui/spinner";
import { Textarea } from "./ui/textarea";
import { WorkspacePageContainer } from "./WorkspacePageContainer";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

const NO_DRAFTS: Record<string, PendingUserInputDraftAnswer> = {};

type Card = ForkBotCard<
  ForkBotQuestion & { readonly environmentId: EnvironmentId },
  ForkBotQueueEntry & { readonly environmentId: EnvironmentId }
>;
type ItemCard = Extract<Card, { readonly kind: "item" }>;

/** How long the view holds an answer to a logged ask, so answers to one bot go as one message. */
const ANSWER_BATCH_WINDOW_MS = 4_000;
const queueItemAnswer = createForkBotAnswerBatcher(ANSWER_BATCH_WINDOW_MS);

const cardKey = (card: Card) =>
  card.kind === "picker" ? forkBotRequestKey(card) : forkBotItemKey(card);

/** Fork: one place to answer every bot's questions, live pickers and logged asks alike. */
export function ForkBotQuestionsPage() {
  const gt = useGT();
  const { pending, questions, items, sidebarOrder } = useForkBotQuestions();
  const { answeredBots, answeredRequests, answeredItems } = useForkBotQuestionsSession();
  const { groups, olderAsks } = buildForkBotCards(
    questions.filter((question) => !answeredRequests.has(forkBotRequestKey(question))),
    items,
    { sidebarOrder, answeredBots, answeredItems },
  );
  const cardCount = groups.reduce((sum, cards) => sum + cards.length, 0);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{gt`Bot questions`}</h1>
          {cardCount > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">{cardCount}</span>
          ) : null}
        </WorkspacePageHeader>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          <WorkspacePageContainer className="gap-6 px-3 sm:px-6">
            {cardCount === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                {pending ? <Spinner size="xs" /> : null}
                {pending
                  ? gt`Loading bot questions…`
                  : gt`No bot is waiting on an answer. New questions appear here as bots ask them.`}
              </p>
            ) : (
              groups.map((cards) => (
                <section
                  key={`${cards[0]!.environmentId}\n${cards[0]!.threadId}`}
                  data-testid="fork-bot-question-group"
                  className="flex flex-col gap-3"
                >
                  <BotGroupHeader card={cards[0]!} />
                  {cards.map((card) => (
                    <ForkBotQuestionCard key={cardKey(card)} card={card} />
                  ))}
                </section>
              ))
            )}
            {olderAsks.length > 0 ? <OlderAsks entries={olderAsks} /> : null}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </SidebarInset>
  );
}

function BotGroupHeader(props: { readonly card: Card }) {
  const group = props.card;
  const gt = useGT();
  const bot = useForkBot(group.environmentId, group.botId);
  return (
    <header className="flex min-w-0 items-center gap-2">
      <ForkBotIcon bot={bot} className="size-4" />
      <h2 className="min-w-0 truncate text-sm font-medium">{bot?.name ?? group.botId}</h2>
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(
          scopeThreadRef(group.environmentId, ThreadId.make(group.threadId)),
        )}
        className="ms-auto shrink-0 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        {gt`Open thread`}
      </Link>
    </header>
  );
}

/**
 * Every card reads like the question picker: the bot's context, then each question with its
 * options and an Other box. A live picker answers through the request; a logged ask goes to the
 * bot thread as `<id>: <answer>`.
 */
function ForkBotQuestionCard(props: { readonly card: Card }) {
  const { card } = props;
  const gt = useGT();
  const threadRef = scopeThreadRef(card.environmentId, ThreadId.make(card.threadId));
  const thread = useThreadShell(threadRef);
  const questions = card.kind === "picker" ? card.questions : [forkBotAskQuestion(card.item)];
  const context = card.kind === "picker" ? card.context : [card.item.context];
  const draftKey = userInputDraftKey(
    card.environmentId,
    card.threadId,
    card.kind === "picker" ? card.requestId : `bot-item:${forkBotItemKey(card)}`,
  );
  const stored = usePendingUserInputAnswers((state) => state[draftKey] ?? NO_DRAFTS);
  const drafts = seedUserInputDraftAnswers(questions, stored);
  const answers = buildPendingUserInputAnswers(questions, drafts);
  const canOperate = useEnvironmentScope(card.environmentId, AuthOrchestrationOperateScope);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const sending = useForkBotQuestionsSession(
    (state) => card.kind === "item" && state.sendingItems.has(forkBotItemKey(card)),
  );
  const itemError = useForkBotQuestionsSession((state) =>
    card.kind === "item" ? (state.itemErrors.get(forkBotItemKey(card)) ?? null) : null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const busy = submitting || sending;
  // An empty multi-select would send the bot a bare id, so a logged ask needs a pick or words.
  const ready =
    answers !== null && (card.kind === "picker" || (answers[card.item.id]?.length ?? 0) > 0);
  const answerable =
    canOperate &&
    (card.kind === "picker" ? card.responseCapability !== "not_resumable" : thread !== null);

  const setDraft = (questionId: string, next: PendingUserInputDraftAnswer) =>
    usePendingUserInputAnswers.setState((state) => ({
      ...state,
      [draftKey]: { ...state[draftKey], [questionId]: next },
    }));

  const failureMessage = (result: Parameters<typeof squashAtomCommandFailure>[0]) =>
    thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Failed to send the answer.`;

  const submitPicker = async (picker: Extract<Card, { readonly kind: "picker" }>) => {
    if (answers === null) return;
    setSubmitting(true);
    setPickerError(null);
    const result = await respond({
      environmentId: picker.environmentId,
      input: { threadId: picker.threadId, requestId: picker.requestId, answers },
    });
    setSubmitting(false);
    if (result._tag === "Success") markForkBotQuestionAnswered(picker);
    else if (!isAtomCommandInterrupted(result)) setPickerError(failureMessage(result));
  };

  const submitItem = (item: ItemCard) => {
    const answer = answers?.[item.item.id];
    if (!ready || answer === undefined || thread === null) return;
    markForkBotItemSending(item);
    queueItemAnswer(
      `${item.environmentId}\n${item.threadId}`,
      {
        text: forkBotItemAnswer(item.item.id, answer),
        settle: (error) => settleForkBotItem(item, error),
      },
      async (text) => {
        const result = await startTurn({
          environmentId: item.environmentId,
          input: {
            threadId: thread.id,
            message: { messageId: newMessageId(), role: "user", text, attachments: [] },
            runtimeMode: thread.runtimeMode,
            interactionMode: thread.interactionMode,
            dispatchMode: "auto",
          },
        });
        if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
        return failureMessage(result);
      },
    );
  };

  const error = card.kind === "picker" ? pickerError : itemError;
  return (
    <article
      data-testid="fork-bot-question-card"
      className="flex flex-col gap-3 rounded-xl border bg-card p-3 sm:p-4"
    >
      {card.due === null && card.followUpTo === null ? null : (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {card.due === null ? null : (
            <Badge variant="warning" size="sm">
              {gt`Due ${{ date: new Date(card.due).toLocaleDateString(undefined, { month: "short", day: "numeric" }) }}`}
            </Badge>
          )}
          {card.followUpTo === null ? null : (
            <span
              data-testid="fork-bot-question-follow-up"
              className="flex min-w-0 items-center gap-1.5"
            >
              <CornerDownRightIcon className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">
                {card.followUpTo
                  ? gt`Follow-up to “${{ header: card.followUpTo }}”`
                  : gt`Follow-up to your answer`}
              </span>
            </span>
          )}
        </div>
      )}
      {context.length > 0 ? (
        <Collapsible defaultOpen>
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRightIcon className="size-3.5 transition-transform group-data-panel-open:rotate-90" />
            {gt`Context`}
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="mt-2 flex flex-col divide-y rounded-lg bg-muted/40">
              {context.map((text) => (
                <ChatMarkdown
                  key={text}
                  text={text}
                  cwd={undefined}
                  threadRef={threadRef}
                  className="p-3 text-sm wrap-anywhere"
                />
              ))}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
      {questions.map((question) => (
        <QuestionBlock
          key={question.id}
          question={question}
          draft={drafts[question.id]}
          disabled={!answerable || busy}
          threadRef={threadRef}
          onChange={(next) => setDraft(question.id, next)}
        />
      ))}
      <footer className="flex flex-wrap items-center justify-end gap-2">
        {error === null ? null : (
          <p className="me-auto text-xs text-destructive-foreground">{error}</p>
        )}
        {card.kind === "picker" && card.responseCapability === "not_resumable" ? (
          <p className="me-auto text-xs text-muted-foreground">
            {gt`This question can no longer be answered here. Open the thread.`}
          </p>
        ) : null}
        <Button
          size="sm"
          disabled={!answerable || !ready || busy}
          onClick={() => {
            if (card.kind === "picker") void submitPicker(card);
            else submitItem(card);
          }}
        >
          {busy ? <Spinner size="xs" /> : null}
          {sending ? gt`Sending…` : questions.length > 1 ? gt`Submit answers` : gt`Submit answer`}
        </Button>
      </footer>
    </article>
  );
}

/** Decides logged before they carried a question: counted here, listed on demand. */
function OlderAsks(props: {
  readonly entries: ReadonlyArray<ForkBotQueueEntry & { readonly environmentId: EnvironmentId }>;
}) {
  const gt = useGT();
  const count = props.entries.length;
  return (
    <Collapsible data-testid="fork-bot-older-asks">
      <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ChevronRightIcon className="size-3.5 transition-transform group-data-panel-open:rotate-90" />
        {count === 1
          ? gt`1 older ask needs its bot to reframe it`
          : gt`${{ count }} older asks need their bot to reframe them`}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="mt-2 flex flex-col gap-1.5 text-xs text-muted-foreground">
          {props.entries.map((entry) => (
            <OlderAsk key={forkBotItemKey(entry)} entry={entry} />
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function OlderAsk(props: {
  readonly entry: ForkBotQueueEntry & { readonly environmentId: EnvironmentId };
}) {
  const { entry } = props;
  const bot = useForkBot(entry.environmentId, entry.botId);
  return (
    <li className="flex min-w-0 items-center gap-2">
      <ForkBotIcon bot={bot} className="size-3.5" />
      <span className="shrink-0 font-medium text-foreground/80">{entry.item.id}</span>
      <span className="min-w-0 truncate">{entry.item.summary}</span>
    </li>
  );
}

export function QuestionBlock(props: {
  readonly question: OrchestrationV2UserInputQuestion;
  readonly draft: PendingUserInputDraftAnswer | undefined;
  readonly disabled: boolean;
  readonly threadRef: ReturnType<typeof scopeThreadRef>;
  readonly onChange: (next: PendingUserInputDraftAnswer) => void;
}) {
  const { question, draft, disabled } = props;
  const gt = useGT();
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5 border-t pt-3" disabled={disabled}>
      <Badge variant="outline" size="sm" className="self-start">
        {question.header}
      </Badge>
      <ChatMarkdown
        text={question.question}
        cwd={undefined}
        threadRef={props.threadRef}
        lineBreaks
        className="text-sm text-foreground/85 wrap-anywhere"
      />
      <div className="-mx-1.5 flex flex-col">
        {recommendedFirst(question.options).map((option) => {
          const value = option.value ?? option.label;
          const selected = isPendingUserInputOptionSelected(question, draft, value);
          // The preview sits outside the button: a click on its links or audio must not pick the option.
          return (
            <div key={value}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() =>
                  props.onChange(togglePendingUserInputOptionSelection(question, draft, value))
                }
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-md px-1.5 py-2 text-start outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-50",
                  selected ? "text-foreground" : "text-foreground/70 hover:bg-muted/30",
                )}
              >
                <span className="pointer-events-none flex h-5 shrink-0 items-center">
                  {question.multiSelect ? (
                    <CheckboxMark checked={selected} variant="contrast" />
                  ) : (
                    <OptionRadio checked={selected} />
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium wrap-anywhere">{option.label}</span>
                  {option.description !== option.label ? (
                    <span className="text-2xs text-secondary-label wrap-anywhere">
                      {option.description}
                    </span>
                  ) : null}
                </span>
              </button>
              {option.preview ? (
                <ChatMarkdown
                  text={option.preview}
                  cwd={undefined}
                  threadRef={props.threadRef}
                  lineBreaks
                  className="ps-8.5 pe-1.5 pb-1.5 text-xs text-foreground/70 wrap-anywhere"
                />
              ) : null}
            </div>
          );
        })}
      </div>
      {question.allowCustomAnswer === false ? null : (
        <Textarea
          aria-label={gt`Other answer for ${{ header: question.header }}`}
          placeholder={gt`Other: answer in your own words`}
          value={draft?.customAnswer ?? ""}
          onChange={(event) =>
            props.onChange(setPendingUserInputCustomAnswer(question, draft, event.target.value))
          }
          rows={1}
        />
      )}
    </fieldset>
  );
}
