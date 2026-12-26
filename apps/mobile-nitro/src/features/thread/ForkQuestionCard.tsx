import { ThreadPullRequest } from "../inbox/InboxPullRequest.tsx";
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
  isForkQuestionItem,
  recommendedOption,
  type ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { RuntimeRequestId } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { type ReactNode, use, useState } from "react";
import { Text, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { forkAttachmentDraftsAtom } from "../../state/composerAttachments.ts";
import { answerDraftPrefix } from "../../state/forkAnswerKey.ts";
import { respondingRequestsAtom, userInputDraftsAtom } from "../../state/threadRequests.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ForkInboxSignIn } from "./ForkInboxSignIn.tsx";
import { ForkPreparedAction } from "./ForkPreparedAction.tsx";
import { ForkPriorDrafts } from "./ForkPriorDrafts.tsx";
import { reportQuestionCard } from "./ForkQuestionJump.tsx";
import { ForkRequestActions } from "./ForkQuestionSnooze.tsx";
import { MessageMarkdown } from "./MessageMarkdown.tsx";
import {
  type ForkQuestions,
  ForkQuestionsContext,
  sendQuestionAnswer,
  useForkQuestionAnswer,
} from "./useForkQuestions.tsx";

/** What a feed row has to do with an open question. */
export interface ForkRowQuestion {
  readonly requestId: RuntimeRequestId;
  /** The question's own row, rather than the message it follows. */
  readonly own: boolean;
  readonly explained: boolean;
}

/** Runs a mark down the left of a question and of the message it follows. */
export function ForkQuestionRow({
  entry,
  question,
  children,
}: {
  readonly entry: ThreadFeedEntry;
  readonly question: ForkRowQuestion | undefined;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const questions = use(ForkQuestionsContext);
  const marked =
    question && questions?.awake.some(({ requestId }) => requestId === question.requestId);
  return (
    <>
      {marked ? (
        <View
          isUserInteractionEnabled={false}
          layout={{
            position: "absolute",
            left: -11,
            top: 0,
            bottom: question.own ? 20 : 0,
            width: 3,
          }}
          style={{
            background:
              questions?.attached?.requestId === question.requestId ? theme.input : theme.border,
            cornerRadius: 1.5,
          }}
        />
      ) : null}
      {entry.type === "activity-group" && questions ? (
        <Question entry={entry} questions={questions} explained={question?.explained ?? false}>
          {children}
        </Question>
      ) : (
        children
      )}
    </>
  );
}

/** An async question where it was asked. Open, it is a live card. Closed or snoozed, one line. */
function Question({
  entry,
  questions,
  explained,
  children,
}: {
  readonly entry: Extract<ThreadFeedEntry, { type: "activity-group" }>;
  readonly questions: ForkQuestions;
  readonly explained: boolean;
  readonly children: ReactNode;
}) {
  const projected = entry.activities.length === 1 ? entry.activities[0]!.projectedItem : undefined;
  const item = projected?.item;
  if (projected?.visibility !== "local" || !item) return children;
  if (item.type === "secret_request" || item.type === "comma_draft")
    return <View ref={(view) => measured(item.id, view)}>{children}</View>;
  if (item.type !== "user_input_request" || !isForkQuestionItem(item)) return children;
  const request = questions.pending.find(({ requestId }) => requestId === item.requestId);
  if (!request)
    return (
      <>
        {children}
        {/* The composer already shows a reply it still holds. */}
        {questions.attached?.requestId !== item.requestId &&
        !questions.sending.has(item.requestId) ? (
          <UnsentReply questions={questions} requestId={item.requestId} />
        ) : null}
      </>
    );
  if (snoozedQuestionUntil(request.questions[0], questions.nowMs))
    return <Snoozed questions={questions} request={request} row={children} />;
  return (
    <QuestionCard
      key={request.requestId}
      questions={questions}
      request={request}
      explained={explained}
    />
  );
}

function measured(itemId: string, view: Parameters<typeof reportQuestionCard>[1]) {
  if (view === null) return;
  reportQuestionCard(itemId, view);
  return () => reportQuestionCard(itemId, null);
}

function Snoozed({
  questions,
  request,
  row,
}: {
  readonly questions: ForkQuestions;
  readonly request: ThreadPendingUserInput;
  readonly row: ReactNode;
}) {
  const m = useMessages();
  const wake = questions.wakeActions.find(({ id }) => id === request.requestId);
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View layout={{ flex: 1 }}>{row}</View>
      {wake ? (
        <Button
          compact
          tone="text"
          label={m(msg("Wake now"))}
          disabled={wake.disabled}
          onPress={wake.wake}
        />
      ) : null}
    </View>
  );
}

function QuestionCard({
  questions,
  request,
  explained,
}: {
  readonly questions: ForkQuestions;
  readonly request: ThreadPendingUserInput;
  readonly explained: boolean;
}) {
  const m = useMessages();
  const theme = useTheme();
  const { ref: threadRef } = questions;
  const question = request.questions[0]!;
  const answer = useForkQuestionAnswer(threadRef, request);
  const responding = useAtomValue(respondingRequestsAtom)[request.requestId] === true;
  const [contextOpen, setContextOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attached = questions.attached?.requestId === request.requestId;
  const sending = responding || questions.sending.has(request.requestId);
  const stopped = request.responseCapability === "not_resumable";
  const disabled = !questions.canOperate || sending || stopped;
  const topic = forkInboxLabel(request);
  const context = question.forkContext;
  const signIn = question.forkSignInInstanceId;
  const text = answer.draft?.customAnswer?.trim() ?? "";
  const conflicted = attached && questions.conflict !== null;
  const ready = !disabled && !conflicted && answer.ready;
  const send = (action: "reply" | "done") => {
    setError(null);
    void sendQuestionAnswer(threadRef, request, action).then((failure) =>
      setError(failure || null),
    );
  };
  const problem = error ?? answer.blocked;
  const attach = () => {
    if (!attached && !disabled) questions.onReply(request, false);
  };
  return (
    <View layout={{ gap: 8, paddingBottom: 20 }}>
      {context && !explained ? (
        <View layout={{ gap: 6, paddingTop: 4 }}>
          {topic && topic !== question.question ? (
            <Text fontSize={16} fontWeight="bold" color={theme.foreground} numberOfLines={0}>
              {topic}
            </Text>
          ) : null}
          <MessageMarkdown threadRef={threadRef} text={context} />
        </View>
      ) : null}
      <View
        ref={(view) => measured("item:" + request.requestId, view)}
        layout={{ borderWidth: 1, overflow: "hidden" }}
        style={{ background: theme.card, cornerRadius: 20, borderColor: theme.border }}
      >
        <QuestionBody
          question={question}
          draft={answer.draft}
          disabled={disabled}
          stopped={stopped}
          onPress={attach}
          onSelect={(value) => {
            setError(null);
            questions.onSelect(request, value);
          }}
          renderPreview={(preview) => (
            <View layout={{ paddingLeft: 32, paddingBottom: 8 }}>
              <MessageMarkdown threadRef={threadRef} text={preview} />
            </View>
          )}
          trailing={
            <ForkRequestActions threadRef={threadRef} request={request} disabled={disabled} />
          }
        />
        <View layout={{ gap: 4, paddingHorizontal: 16, paddingBottom: 8 }}>
          <ForkPreparedAction
            threadRef={threadRef}
            requestId={request.requestId}
            question={question}
          />
          {signIn ? (
            <ForkInboxSignIn
              threadRef={threadRef}
              requestId={request.requestId}
              questionId={question.id}
              instanceId={signIn}
            />
          ) : null}
          {context && explained ? (
            <>
              <Pressable
                onPress={() => setContextOpen(!contextOpen)}
                layout={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36 }}
              >
                <Text fontSize={14} color={theme.muted}>
                  {m(msg("Context"))}
                </Text>
                <Icon
                  name={contextOpen ? "chevron.up" : "chevron.down"}
                  size={10}
                  color={theme.iconSubtle}
                />
              </Pressable>
              {contextOpen ? <MessageMarkdown threadRef={threadRef} text={context} /> : null}
            </>
          ) : null}
          {(question.forkRevision ?? 0) > 1 && !conflicted && questions.canOperate ? (
            <ForkPriorDrafts threadRef={threadRef} request={request} />
          ) : null}
          {problem ? (
            <Text fontSize={14} color={theme.danger} numberOfLines={0}>
              {problem}
            </Text>
          ) : null}
        </View>
        {question.forkFacts?.pullRequest ? (
          <ThreadPullRequest
            key={question.id}
            thread={threadRef}
            request={request}
            disabled={disabled}
          />
        ) : null}
        {signIn ? null : (
          <View
            layout={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              minHeight: 60,
              paddingHorizontal: 8,
              paddingVertical: 8,
            }}
            style={{ background: theme.subtle }}
          >
            {takesReply(request) ? (
              <Pressable
                disabled={disabled}
                onPress={() => questions.onReply(request, true)}
                layout={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  minHeight: 44,
                  paddingHorizontal: 8,
                }}
              >
                <Icon
                  name="arrow.turn.down.right"
                  size={14}
                  color={attached ? theme.input : theme.iconMuted}
                />
                <Text
                  fontSize={14}
                  fontWeight="medium"
                  color={attached ? theme.input : theme.muted}
                >
                  {attached ? m(msg("Replying")) : m(msg("Reply"))}
                </Text>
              </Pressable>
            ) : null}
            <Text fontSize={13} color={theme.muted} numberOfLines={1} layout={{ flex: 1 }}>
              {!attached && answer.hasReply
                ? [m(msg("Not sent")), text, ...answer.files.map(({ name }) => name)]
                    .filter(Boolean)
                    .join(" · ")
                : ""}
            </Text>
            {question.forkTask ? (
              <>
                {answer.hasReply ? (
                  <Button
                    compact
                    label={m(msg("Reply"))}
                    disabled={disabled || conflicted || !answer.ready}
                    onPress={() => send("reply")}
                  />
                ) : null}
                <Button
                  compact
                  tone="primary"
                  label={answer.hasReply ? m(msg("Reply & mark done")) : m(msg("Done"))}
                  disabled={disabled || conflicted || answer.blocked !== null}
                  onPress={() => send("done")}
                />
              </>
            ) : question.forkFacts?.pullRequest && !answer.ready ? null : (
              <AnswerButton
                sending={sending}
                answered={answer.ready}
                ready={ready}
                onPress={() => send("reply")}
              />
            )}
          </View>
        )}
      </View>
    </View>
  );
}

/** Sends an answer. One not picked yet is still a button, which its muted fill alone hides here. */
export function AnswerButton(props: {
  readonly sending: boolean;
  /** Something was picked or typed. */
  readonly answered: boolean;
  readonly ready: boolean;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  return (
    <View
      layout={{ borderWidth: 1 }}
      style={{ cornerRadius: 23, borderColor: props.ready ? theme.primary : theme.border }}
    >
      <Button
        compact
        tone={props.answered ? "primary" : "secondary"}
        label={
          props.sending
            ? m(msg("Submitting..."))
            : m(msg({ context: "verb, sends the answer to a question" })`Answer`)
        }
        disabled={!props.ready}
        onPress={props.onPress}
      />
    </View>
  );
}

/** The question and its choices, the same on its card and on its Inbox page. */
export function QuestionBody(props: {
  readonly question: ThreadPendingUserInput["questions"][number];
  readonly draft: PendingUserInputDraftAnswer | undefined;
  readonly disabled: boolean;
  readonly stopped: boolean;
  readonly onPress?: () => void;
  readonly onSelect: (value: string) => void;
  /** Draws what an option brings to look at. */
  readonly renderPreview: (markdown: string, value: string) => ReactNode;
  readonly trailing?: ReactNode;
}) {
  const m = useMessages();
  const theme = useTheme();
  const { question, disabled } = props;
  const title = (
    <Text fontSize={16} fontWeight="medium" color={theme.foreground} numberOfLines={0}>
      {question.question}
    </Text>
  );
  return (
    <View layout={{ gap: 4, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 }}>
      <View layout={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <View layout={{ paddingTop: 2 }}>
          <Icon
            name={question.forkTask ? "checkmark.square" : "questionmark.circle"}
            size={18}
            color={question.forkTask ? theme.closed : theme.input}
          />
        </View>
        {props.onPress ? (
          <Pressable onPress={props.onPress} layout={{ flex: 1 }}>
            {title}
          </Pressable>
        ) : (
          <View layout={{ flex: 1 }}>{title}</View>
        )}
        {props.trailing ? (
          <View layout={{ marginTop: -10, marginRight: -12 }}>{props.trailing}</View>
        ) : null}
      </View>
      {props.stopped ? (
        <Text fontSize={14} color={theme.muted} numberOfLines={0}>
          {m(
            msg(
              "The provider process for this request is no longer available. Interrupt or restart the run to continue.",
            ),
          )}
        </Text>
      ) : null}
      {question.multiSelect ? (
        <Text fontSize={14} color={theme.secondary}>
          {m(msg("Select all that apply"))}
        </Text>
      ) : null}
      {(question.forkSignInInstanceId ? [] : question.options).map((option) => {
        const value = option.value ?? option.label.trim();
        const selected = isPendingUserInputOptionSelected(question, props.draft, value);
        const { label, description, recommended } = recommendedOption(option);
        const title = [label, recommended && m(msg("Recommended")), description]
          .filter(Boolean)
          .join(", ");
        return (
          <View key={value}>
            <View
              layout={{
                flexDirection: "row",
                alignItems: "flex-start",
                minHeight: 48,
                gap: 12,
                paddingVertical: 8,
              }}
              style={{ opacity: disabled ? 0.45 : 1 }}
            >
              <View
                layout={{
                  width: 20,
                  height: 20,
                  marginTop: 1,
                  borderWidth: selected ? 0 : 1.5,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                style={{
                  cornerRadius: question.multiSelect ? 6 : 10,
                  borderColor: theme.inputBorder,
                  ...(selected ? { background: theme.primary } : {}),
                }}
              >
                {selected ? (
                  <Icon name="checkmark" size={11} color={theme.primaryForeground} />
                ) : null}
              </View>
              <View layout={{ flex: 1, gap: 2 }}>
                <View
                  layout={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    columnGap: 8,
                  }}
                >
                  <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
                    {label}
                  </Text>
                  {recommended ? (
                    <View layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                      <Icon name="star.fill" size={11} color={theme.primaryText} />
                      <Text fontSize={13} fontWeight="medium" color={theme.primaryText}>
                        {m(msg("Recommended"))}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {description ? (
                  <Text fontSize={14} lineHeight={20} color={theme.secondary} numberOfLines={0}>
                    {description}
                  </Text>
                ) : null}
              </View>
              {disabled ? null : (
                <MenuOverlay
                  items={[]}
                  onSelect={() => {}}
                  accessibilityTitle={
                    selected ? m(msg`${{ title }} (selected)`) : m(msg`${{ title }} (not selected)`)
                  }
                  onPress={() => props.onSelect(value)}
                />
              )}
            </View>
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
  const m = useMessages();
  const theme = useTheme();
  const { ref } = questions;
  const text = useAtomValue(userInputDraftsAtom, (drafts) =>
    Object.values(drafts[userInputDraftKey(ref.environmentId, ref.threadId, requestId)] ?? {})
      .map((draft) => draft.customAnswer?.trim() ?? "")
      .filter(Boolean)
      .join("\n\n"),
  );
  const prefix =
    answerDraftPrefix(ref) + encodeURIComponent(JSON.stringify([requestId]).slice(0, -1) + ",");
  const files = useAtomValue(forkAttachmentDraftsAtom, (drafts) =>
    Object.entries(drafts)
      .flatMap(([key, draft]) => (key.startsWith(prefix) ? draft.attachments : []))
      .map((file) => file.name)
      .join(", "),
  );
  if (!text && !files) return null;
  return (
    <View layout={{ gap: 6, paddingLeft: 12, paddingBottom: 8 }}>
      <Text fontSize={14} fontWeight="medium" color={theme.muted}>
        {m(msg("Your reply was not sent"))}
      </Text>
      {text ? (
        <Text fontSize={15} lineHeight={21} color={theme.foreground} numberOfLines={0}>
          {text}
        </Text>
      ) : null}
      {files ? (
        <Text fontSize={14} color={theme.secondary} numberOfLines={0}>
          {files}
        </Text>
      ) : null}
      <View layout={{ flexDirection: "row", gap: 8 }}>
        <Button
          compact
          label={m(msg("Move to message"))}
          onPress={() => questions.onMoveToMessage(requestId)}
        />
        <Button
          compact
          tone="text"
          label={m(msg("Discard"))}
          onPress={() => questions.onDiscard(requestId)}
        />
      </View>
    </View>
  );
}
