import { ThreadPullRequest } from "../inbox/InboxPullRequest";
import { useAtomValue } from "@effect/atom-react";
import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  forkInboxLabel,
  snoozedQuestionUntil,
  takesReply,
  type ThreadPendingUserInput,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  type ForkFeedPassages,
  isForkQuestionItem,
  recommendedOption,
  type ThreadFeedActivity,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useGT } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import {
  type ForkQuestions,
  ForkQuestionsContext,
  useForkQuestionAnswer,
} from "../../state/use-fork-questions";
import { questionAttachmentDraftsAtom } from "../../state/use-composer-drafts";
import { questionAttachmentDraftPrefix } from "../../state/question-attachments";
import { userInputDraftsByRequestKeyAtom } from "../../state/fork-answer-drafts";
import { ForkInboxSignIn } from "./ForkInboxSignIn";
import { ForkPreparedAction } from "./ForkPreparedAction";
import { ForkPriorAnswers } from "./ForkPriorAnswers";
import { QUESTION_CARD, reportQuestionCard } from "./forkQuestionPlaces";
import { ForkRequestActions, ForkSnoozedMenu } from "./ForkQuestionLater";
import { QuestionText } from "./PendingUserInputCard";

type QuestionItem = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
type Row = {
  readonly type: string;
  readonly activities?: ReadonlyArray<ThreadFeedActivity>;
};

/** An async question where it was asked. Open, it is a live card. Closed or snoozed, one line. */
export function ForkQuestionRow({
  row,
  explained,
  workspaceRoot,
  children,
}: {
  readonly row: Row;
  readonly explained: ReadonlySet<RuntimeRequestId>;
  readonly workspaceRoot: string | null;
  readonly children: ReactNode;
}) {
  const projected =
    row.type === "activity-group" && row.activities?.length === 1
      ? row.activities[0]!.projectedItem
      : undefined;
  const item = projected?.item;
  if (
    projected?.visibility !== "local" ||
    item?.type !== "user_input_request" ||
    !isForkQuestionItem(item)
  )
    return children;
  return (
    <OwnQuestion
      item={item}
      explained={explained.has(item.requestId)}
      workspaceRoot={workspaceRoot}
    >
      {children}
    </OwnQuestion>
  );
}

function OwnQuestion({
  item,
  explained,
  workspaceRoot,
  children,
}: {
  readonly item: QuestionItem;
  readonly explained: boolean;
  readonly workspaceRoot: string | null;
  readonly children: ReactNode;
}) {
  const questions = use(ForkQuestionsContext);
  const request = questions?.pending.find((entry) => entry.requestId === item.requestId);
  if (!questions?.ref) return children;
  if (!request)
    return (
      <>
        {children}
        {/* The composer already shows a reply it still holds. */}
        {questions.attached?.requestId !== item.requestId &&
          !questions.sending.has(item.requestId) && (
            <UnsentReply questions={questions} requestId={item.requestId} />
          )}
      </>
    );
  if (snoozedQuestionUntil(request.questions[0], questions.nowMs))
    return (
      <View className="flex-row items-center">
        <View className="min-w-0 flex-1">{children}</View>
        <Wake questions={questions} request={request} />
      </View>
    );
  return (
    <QuestionCard
      key={request.requestId}
      questions={questions}
      request={request}
      explained={explained}
      workspaceRoot={workspaceRoot}
    />
  );
}

function Wake({
  questions,
  request,
}: {
  readonly questions: ForkQuestions;
  readonly request: ThreadPendingUserInput;
}) {
  const wake = questions.wakeActions.filter(({ id }) => id === request.requestId);
  return <ForkSnoozedMenu wakeActions={wake} />;
}

function QuestionCard({
  questions,
  request,
  explained,
  workspaceRoot,
}: {
  readonly questions: ForkQuestions;
  readonly request: ThreadPendingUserInput;
  readonly explained: boolean;
  readonly workspaceRoot: string | null;
}) {
  const { environmentId, threadId } = questions.ref!;
  const question = request.questions[0]!;
  const answer = useForkQuestionAnswer(questions, request);
  const attached = questions.attached?.requestId === request.requestId;
  const sending = questions.sending.has(request.requestId);
  const stopped = request.responseCapability === "not_resumable";
  const disabled = !questions.canOperate || sending || stopped || answer.snoozing;
  const ready = !disabled && answer.ready && !(attached && questions.conflict !== null);
  const topic = forkInboxLabel(request);
  const context = question.forkContext;
  const signIn = question.forkSignInInstanceId;
  const text = answer.draft?.customAnswer?.trim() ?? "";
  const files = answer.draft?.attachmentCount ?? 0;
  const markdown = (value: string) => (
    <QuestionMarkdown
      value={value}
      environmentId={environmentId}
      threadId={threadId}
      workspaceRoot={workspaceRoot}
    />
  );
  return (
    <View className="gap-2 pb-5">
      {context && !explained ? (
        <View className="gap-1.5 pt-1">
          {topic && topic !== question.question ? (
            <AppText textRole="body" className="font-t3-bold text-foreground">
              {topic}
            </AppText>
          ) : null}
          {markdown(context)}
        </View>
      ) : null}
      <Pressable
        accessible={false}
        disabled={attached || disabled}
        onPress={() => questions.onReply(request, false)}
        onLayout={({ nativeEvent: { layout } }) =>
          reportQuestionCard(request.requestId, { y: layout.y, height: layout.height })
        }
        className={QUESTION_CARD}
      >
        <QuestionBody
          question={question}
          draft={answer.draft}
          disabled={disabled}
          stopped={stopped}
          onSelect={answer.select}
          renderPreview={(value) => <View className="pb-2 pl-8">{markdown(value)}</View>}
          trailing={
            answer.snooze ? (
              <View className="-mr-3 -mt-2">
                <ForkRequestActions
                  key={question.forkRevision}
                  onLater={answer.snooze}
                  onDismiss={request.dismissible ? answer.dismiss : undefined}
                  disabled={disabled}
                />
              </View>
            ) : null
          }
        />
        <View className="gap-2 px-4 pb-2">
          <ForkPreparedAction
            threadRef={{ environmentId, threadId }}
            requestId={request.requestId}
            question={question}
          />
          {signIn ? (
            <ForkInboxSignIn
              threadRef={{ environmentId, threadId }}
              requestId={request.requestId}
              questionId={question.id}
              instanceId={signIn}
            />
          ) : null}
          {context && explained ? <QuestionContext>{markdown(context)}</QuestionContext> : null}
          {(question.forkRevision ?? 0) > 1 && !(attached && questions.conflict) ? (
            <ForkPriorAnswers
              disabled={disabled}
              environmentId={environmentId}
              threadId={threadId}
              request={request}
            />
          ) : null}
        </View>
        {question.forkFacts?.pullRequest ? (
          <ThreadPullRequest
            key={question.id}
            thread={{ environmentId, threadId }}
            request={request}
            disabled={disabled}
          />
        ) : null}
        {signIn ? null : (
          <View className="min-h-[60px] flex-row items-center gap-2 border-t border-border bg-subtle px-2 py-2">
            {takesReply(request) ? (
              <ReplyButton
                topic={topic ?? ""}
                attached={attached}
                disabled={disabled}
                onPress={() => questions.onReply(request, true)}
              />
            ) : null}
            <UnsentAnswer text={attached ? "" : text} files={attached ? 0 : files} />
            {question.forkTask ? (
              <View className="w-44">
                <TaskActions
                  hasReply={!!text || files > 0}
                  disabled={disabled || answer.draft?.attachmentsBlocked === true}
                  sendTask={answer.submit}
                />
              </View>
            ) : question.forkFacts?.pullRequest && !answer.ready ? null : (
              <AnswerButton
                sending={sending}
                answered={answer.ready}
                ready={ready}
                onPress={() => void answer.submit()}
              />
            )}
          </View>
        )}
      </Pressable>
    </View>
  );
}

/** What the question rests on, folded away where the page around it already tells it. */
export function QuestionContext({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-[36px] flex-row items-center gap-1 self-start active:opacity-60"
        onPress={() => setOpen(!open)}
      >
        <AppText textRole="footnote" className="text-foreground-muted">
          {gt`Context`}
        </AppText>
        <SymbolView
          name={open ? "chevron.up" : "chevron.down"}
          size={10}
          tintColorClassName="accent-foreground-muted"
        />
      </Pressable>
      {open ? children : null}
    </>
  );
}

/** Points the reply box at a question. */
export function ReplyButton(props: {
  readonly topic: string;
  readonly attached: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { attached, disabled } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Reply to ${{ topic: props.topic }}`}
      accessibilityState={{ disabled, selected: attached }}
      disabled={disabled}
      className="min-h-[44px] flex-row items-center gap-1.5 px-2 active:opacity-60"
      onPress={props.onPress}
    >
      <SymbolView
        name="arrow.turn.down.right"
        size={14}
        tintColorClassName={attached ? "accent-adaptive-indigo-600-300" : "accent-icon-muted"}
      />
      <AppText
        textRole="footnote"
        className={cn(
          "font-t3-medium",
          attached ? "text-adaptive-indigo-600-300" : "text-foreground-muted",
        )}
      >
        {attached ? gt`Replying` : gt`Reply`}
      </AppText>
    </Pressable>
  );
}

/** What was typed for a question while the reply box is elsewhere. Takes the room that is left. */
export function UnsentAnswer({ text, files }: { readonly text: string; readonly files: number }) {
  const gt = useGT();
  return (
    <AppText textRole="footnote" numberOfLines={1} className="min-w-0 flex-1 text-foreground-muted">
      {text || files > 0
        ? [gt`Not sent`, text, files > 0 && gt`Files: ${{ count: files }}`]
            .filter(Boolean)
            .join(" · ")
        : ""}
    </AppText>
  );
}

export { QUESTION_CARD };

export function QuestionMarkdown(props: {
  readonly value: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
}) {
  return (
    <QuestionText
      markdown={props.value}
      environmentId={props.environmentId}
      threadId={props.threadId}
      workspaceRoot={props.workspaceRoot}
      setDirection={markdownProseDirection(props.value)}
      preserveSoftBreaks
    />
  );
}

export function AnswerButton(props: {
  readonly sending: boolean;
  /** Something was picked or typed. */
  readonly answered: boolean;
  readonly ready: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  return (
    // An answer not picked yet is still a button, which its muted fill alone hides here.
    <View
      className={cn("rounded-full border", props.ready ? "border-transparent" : "border-border")}
    >
      <Button
        size="compact"
        label={
          props.sending
            ? gt`Submitting...`
            : gt({ context: "verb, sends the answer to a question" })`Answer`
        }
        tone={props.answered ? "primary" : "secondary"}
        disabled={!props.ready}
        onPress={props.onPress}
      />
    </View>
  );
}

/** What is asked and what can be picked, the same in a conversation and in the Inbox. */
export function QuestionBody(props: {
  readonly question: ThreadPendingUserInput["questions"][number];
  readonly draft: PendingUserInputDraftAnswer | undefined;
  readonly disabled: boolean;
  readonly stopped: boolean;
  readonly onSelect: (value: string) => void;
  /** Draws what an option brings to look at. */
  readonly renderPreview: (markdown: string, value: string) => ReactNode;
  readonly trailing?: ReactNode;
}) {
  const gt = useGT();
  const { question, draft, disabled } = props;
  return (
    <View className="gap-1 px-4 pt-3">
      <View className="flex-row items-start gap-2">
        <View className="h-7 justify-center">
          <SymbolView
            name={question.forkTask ? "checkmark.square" : "questionmark.circle"}
            size={18}
            weight="medium"
            tintColorClassName={
              question.forkTask ? "accent-adaptive-rose-600-400" : "accent-adaptive-indigo-600-300"
            }
          />
        </View>
        <View className="min-w-0 flex-1 pt-0.5">
          <AppText selectable textRole="body" className="font-t3-medium text-foreground">
            {question.question}
          </AppText>
        </View>
        {props.trailing}
      </View>
      {props.stopped ? (
        <AppText textRole="footnote" className="text-foreground-muted">
          {gt`The provider process for this request is no longer available. Interrupt or restart the run to continue.`}
        </AppText>
      ) : null}
      {question.multiSelect ? (
        <AppText textRole="footnote" className="text-foreground-secondary">
          {gt`Select all that apply`}
        </AppText>
      ) : null}
      {(question.forkSignInInstanceId ? [] : question.options).map((option) => {
        const value = option.value ?? option.label.trim();
        const selected = isPendingUserInputOptionSelected(question, draft, value);
        const { label, description, recommended } = recommendedOption(option);
        return (
          <View key={value}>
            <Pressable
              accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
              accessibilityState={{ checked: selected, disabled }}
              disabled={disabled}
              className={cn(
                "min-h-[48px] flex-row items-start gap-3 py-2 active:opacity-60",
                disabled && "opacity-45",
              )}
              onPress={() => props.onSelect(value)}
            >
              <View
                className={cn(
                  "mt-0.5 size-5 items-center justify-center border",
                  question.multiSelect ? "rounded-md" : "rounded-full",
                  selected ? "border-primary bg-primary" : "border-input-border",
                )}
              >
                {selected ? (
                  <SymbolView
                    name="checkmark"
                    size={11}
                    weight="bold"
                    tintColorClassName="accent-primary-foreground"
                  />
                ) : null}
              </View>
              <View className="min-w-0 flex-1 gap-0.5">
                <View className="flex-row flex-wrap items-center gap-x-2">
                  <AppText textRole="body" className="shrink text-foreground">
                    {label}
                  </AppText>
                  {recommended ? (
                    <View className="flex-row items-center gap-1">
                      <SymbolView
                        name="star.fill"
                        size={11}
                        tintColorClassName="accent-primary-text"
                      />
                      <AppText
                        textRole="footnote"
                        className="font-t3-medium text-primary-text"
                      >{gt`Recommended`}</AppText>
                    </View>
                  ) : null}
                </View>
                {description ? (
                  <AppText textRole="footnote" className="text-foreground-secondary">
                    {description}
                  </AppText>
                ) : null}
              </View>
            </Pressable>
            {option.preview ? props.renderPreview(option.preview, value) : null}
          </View>
        );
      })}
    </View>
  );
}

/** A reply that was still unsent when its question closed somewhere else. */
function UnsentReply({
  questions,
  requestId,
}: {
  readonly questions: ForkQuestions;
  readonly requestId: RuntimeRequestId;
}) {
  const gt = useGT();
  const { environmentId, threadId } = questions.ref!;
  const text = useAtomValue(userInputDraftsByRequestKeyAtom, (drafts) =>
    Object.values(drafts[userInputDraftKey(environmentId, threadId, requestId)] ?? {})
      .map((draft) => draft.customAnswer?.trim() ?? "")
      .filter(Boolean)
      .join("\n\n"),
  );
  const threadPrefix = questionAttachmentDraftPrefix(environmentId, threadId);
  const prefix = threadPrefix + encodeURIComponent(JSON.stringify([requestId]).slice(0, -1) + ",");
  const files = Object.entries(useAtomValue(questionAttachmentDraftsAtom(threadPrefix)))
    .flatMap(([key, draft]) => (key.startsWith(prefix) ? draft.attachments : []))
    .map((file) => file.name)
    .join(", ");
  if (!text && !files) return null;
  return (
    <View className="mb-2 gap-1.5 border-l-2 border-border pl-3">
      <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
        {gt`Your reply was not sent`}
      </AppText>
      {text ? (
        <AppText selectable textRole="body">
          {text}
        </AppText>
      ) : null}
      {files ? <AppText textRole="footnote">{files}</AppText> : null}
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          label={gt`Move to message`}
          onPress={() => questions.onMoveToMessage(requestId)}
        />
        <Button
          size="compact"
          tone="text"
          label={gt`Discard`}
          onPress={() => questions.onDiscard(requestId)}
        />
      </View>
    </View>
  );
}

/** Runs down the left of a question and of the message it follows. */
export function ForkQuestionMark({
  passages,
  rowId,
}: {
  readonly passages: ForkFeedPassages;
  readonly rowId: string;
}) {
  const questions = use(ForkQuestionsContext);
  const requestId = passages.requestByRow.get(rowId);
  if (!requestId || !questions?.awake.some((request) => request.requestId === requestId))
    return null;
  return (
    <View
      pointerEvents="none"
      className={cn(
        "absolute top-0 w-[3px] rounded-full",
        questions.attached?.requestId === requestId ? "bg-adaptive-indigo-600-300" : "bg-border",
      )}
      // The question's own row ends in the gap that separates it from what follows.
      style={{ left: -11, bottom: passages.rowByRequest.get(requestId) === rowId ? 20 : 0 }}
    />
  );
}

function TaskActions({
  hasReply,
  disabled,
  sendTask,
}: {
  readonly hasReply: boolean;
  readonly disabled: boolean;
  readonly sendTask: (done: boolean) => Promise<unknown>;
}) {
  const gt = useGT();
  return !hasReply ? (
    <Button
      fullWidth
      label={gt`Done`}
      tone="primary"
      disabled={disabled}
      onPress={() => void sendTask(true)}
    />
  ) : (
    <View
      className="flex-row overflow-hidden rounded-full bg-primary"
      style={{ opacity: disabled ? 0.5 : 1 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Reply`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        className="min-h-12 flex-1 items-center justify-center px-4 active:bg-primary-foreground/15"
        onPress={() => void sendTask(false)}
      >
        <AppText className="text-center font-t3-medium text-base text-primary-foreground">{gt`Reply`}</AppText>
      </Pressable>
      <View className="h-6 w-px self-center bg-primary-foreground/30" />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Reply & mark done`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        className="min-h-12 w-20 flex-row items-center justify-center gap-1 active:bg-primary-foreground/15"
        onPress={() => void sendTask(true)}
      >
        <SymbolView
          name="plus"
          size={13}
          weight="medium"
          tintColorClassName="accent-primary-foreground"
        />
        <SymbolView
          name="checkmark"
          size={17}
          weight="semibold"
          tintColorClassName="accent-primary-foreground"
        />
      </Pressable>
    </View>
  );
}
