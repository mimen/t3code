import { useAtomValue } from "@effect/atom-react";
import {
  forkBotDraftClarificationMessage,
  forkTaskAnswer,
} from "@t3tools/client-runtime/state/fork-bots";
import type { ForkInboxTalkItem } from "@t3tools/client-runtime/state/fork-inbox-exchange";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
  followForkInboxEntry,
  forkInboxTalkId,
  forkInboxVersionId,
  groupForkInbox,
  forkInboxNeighbors,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxClosing,
  type ForkInboxDraftItem,
  type ForkInboxQuestionItem,
  type ForkInboxSecretItem,
  splitForkInboxPicture,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import { forkQuestionCalendar } from "@t3tools/client-runtime/state/fork-times";
import { forkInboxPullRequestLink } from "@t3tools/client-runtime/state/fork-inbox-pull-request";
import { isPendingUserInputOptionSelected } from "@t3tools/client-runtime/state/pending-user-input";
import { recommendedOption } from "@t3tools/client-runtime/work-log/thread-feed";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import type { ProviderUserInputAnswers } from "@t3tools/contracts/providerPolicy";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { withoutForkFacts } from "@t3tools/contracts/forkInboxFacts";
import { msg } from "gt-i18n";
import { type ReactNode, useEffect, useState } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, TextInput, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { useForkTimes } from "../../state/forkTimes.ts";
import {
  inboxActions,
  type InboxBots,
  inboxMessageDraftKey,
  useForkInboxHistory,
  useForkInboxItem,
  useForkInboxView,
  useInboxBots,
} from "../../state/forkInboxList.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { environmentThreadShells, projectAtomOrNone } from "../../state/threads.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Button } from "../../ui/Button.tsx";
import type { HeaderMenu } from "../../ui/NavigationBar.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { chooseOption, dismissKeyboard } from "../../ui/uikit.ts";
import { SecretRequestCard } from "../thread/AgentRequestCards.tsx";
import { CommaDraftCard } from "../thread/CommaDraftCard.tsx";
import { useThreadContentInsets } from "../thread/embedWidth.ts";
import { ForkInboxSignIn } from "../thread/ForkInboxSignIn.tsx";
import { ForkPreparedAction } from "../thread/ForkPreparedAction.tsx";
import { ForkPriorDrafts } from "../thread/ForkPriorDrafts.tsx";
import { AnswerButton, QuestionBody } from "../thread/ForkQuestionCard.tsx";
import { MessageMarkdown } from "../thread/MessageMarkdown.tsx";
import { InboxCalendar } from "./InboxCalendar.tsx";
import { InboxCard, InboxCardTitle } from "./InboxCard.tsx";
import {
  InboxClosedCard,
  InboxDraftQuestion,
  InboxEarlierDrafts,
  InboxEarlierVersions,
  InboxSettledDraftCard,
  InboxUnseenOptions,
} from "./InboxClosedCard.tsx";
import { InboxFactLine, InboxKindIcon, useInboxKinds } from "./InboxFacts.tsx";
import { InboxOptionPicture, optionPicture } from "./InboxOptionPicture.tsx";
import {
  InboxItemError,
  InboxMessageReply,
  InboxNote,
  InboxPage,
  useOptionsBelow,
} from "./InboxPage.tsx";
import {
  InboxPullRequestCard,
  InboxPullRequestMerge,
  useInboxPullRequest,
  useSettleInboxPullRequest,
} from "./InboxPullRequest.tsx";
import { InboxReplyBox } from "./InboxReplyBox.tsx";
import { inboxGroupingAtom } from "./InboxScreen.tsx";
import { InboxNews, talkAbout, useInboxTalk } from "./InboxTalk.tsx";
import { InboxSwipe } from "./InboxSwipe.tsx";
import { InboxTaskCard } from "./InboxTaskCard.tsx";
import { offerPictureChoice } from "./pictureChoice.ts";
import { inboxOutcomesAtom, useInboxAnswer } from "./useInboxAnswer.ts";
import { useInboxEntryMenu } from "./useInboxEntryMenu.ts";
import { useInboxNavigation } from "./useInboxNavigation.ts";

interface OpenPage {
  readonly go: ReturnType<typeof useInboxNavigation>;
  readonly bots: InboxBots;
  readonly nowMs: number;
  readonly entry: ForkInboxEntry;
  readonly actions: NonNullable<Parameters<typeof InboxPage>[0]["actions"]>;
  readonly onClosed: () => void;
  /** It changed while it was open. */
  readonly notice: ReactNode;
}

/** fork: inbox. One entry on a page of its own. */
export function InboxItemScreen() {
  const { item, past, fromToday } = useRoute().params as DetailRoutes["ForkInboxItem"];
  return past ? <PastItem id={item} /> : <QueueItem id={item} fromToday={!!fromToday} />;
}

function QueueItem({ id, fromToday }: { readonly id: string; readonly fromToday: boolean }) {
  const m = useMessages();
  const go = useInboxNavigation();
  const inbox = useForkInboxView();
  const bots = useInboxBots();
  const grouping = useAtomValue(inboxGroupingAtom);
  // The entry stays readable once it left the list by someone else's hand.
  const [seen, setSeen] = useState<{
    readonly id: string;
    readonly entry: ForkInboxEntry;
  } | null>(null);
  const [place, setPlace] = useState(0);
  const all = [...inbox.open, ...inbox.bots, ...inbox.snoozed, ...inbox.waiting];
  const known = seen?.id === id ? seen.entry : null;
  const { entry, replaced, remember } = followForkInboxEntry(all, id, known);
  if (remember && remember !== known) setSeen({ id, entry: remember });
  const { data: detail, failed } = useForkInboxItem(entry);
  // An item opened over Today goes back there, even if the Inbox has more to answer.
  const order = fromToday
    ? []
    : groupForkInbox(inbox.open, grouping, inbox.nowMs).flatMap(({ entries }) => entries);
  const at = order.findIndex(
    (other) => entry && forkInboxEntryId(other) === forkInboxEntryId(entry),
  );
  if (at >= 0 && at !== place) setPlace(at);
  if (!entry)
    return (
      <InboxPage bot={m(msg("Inbox"))} kind="" title="">
        {inbox.reach.pending ? (
          <ActivityIndicator />
        ) : (
          <InboxNote>{m(msg("This is no longer open."))}</InboxNote>
        )}
      </InboxPage>
    );
  const around = forkInboxNeighbors(order, entry, place);
  const turnTo = (to: ForkInboxEntry) => {
    dismissKeyboard();
    go.openEntry(forkInboxEntryId(to));
  };
  const step = (stepId: string, title: string, icon: string, to: ForkInboxEntry | undefined) =>
    to
      ? [
          {
            id: stepId,
            title,
            icon,
            onPress: () => turnTo(to),
          },
        ]
      : [];
  const bot = bots.name(forkInboxBotKey(entry));
  return (
    <InboxSwipe previous={around.previous} next={around.next} onOpen={turnTo}>
      <OpenItem
        key={forkInboxTalkId(entry)}
        go={go}
        bots={bots}
        nowMs={inbox.nowMs}
        entry={entry}
        detail={detail}
        failed={failed}
        actions={[
          ...step("previous", m(msg("Previous item")), "chevron.up", around.previous),
          ...step("next", m(msg("Next item")), "chevron.down", around.next),
        ]}
        // The next one down opens. After the last one, the list.
        onClosed={() => {
          dismissKeyboard();
          if (around.next) go.openEntry(forkInboxEntryId(around.next));
          else go.navigation.goBack();
        }}
        notice={
          replaced ? (
            <InboxNote key="notice">
              {m(msg`${{ bot }} changed this while it was open. This is the current version.`)}
            </InboxNote>
          ) : null
        }
      />
    </InboxSwipe>
  );
}

/**
 * The same menu a row has, as the page's bar shows it. The bar's menu holds no menus, so
 * the snooze times are chosen from a list of their own.
 */
function useEntryMenus(props: Omit<OpenPage, "actions" | "notice">): ReadonlyArray<HeaderMenu> {
  const m = useMessages();
  const menu = useInboxEntryMenu({
    entry: props.entry,
    bots: props.bots,
    nowMs: props.nowMs,
    onShowInChat: props.go.showInChat,
    onClosed: props.onClosed,
  });
  const toItem = (entry: (typeof menu.entries)[number]) => ({
    id: entry.id,
    title: entry.title,
    icon: entry.systemImage ?? "",
    ...(entry.subtitle ? { subtitle: entry.subtitle } : {}),
    disabled: entry.disabled === true,
    onPress: () => menu.run(entry.id),
  });
  const chooseSnooze = async () => {
    const chosen = await chooseOption(
      m(msg({ context: "verb, snooze the thread" })`Snooze`),
      menu.snooze.map(({ title, subtitle }) => ({
        title: [title, subtitle].filter(Boolean).join(" · "),
        selected: false,
      })),
    );
    const preset = menu.snooze[chosen];
    if (preset) menu.run(preset.id);
  };
  return [
    {
      id: "more",
      title: m(msg("More actions")),
      icon: "ellipsis",
      items: menu.entries.map((entry) =>
        entry.id === "snooze"
          ? { ...toItem(entry), onPress: () => void chooseSnooze() }
          : toItem(entry),
      ),
    },
  ];
}

function OpenItem(
  props: OpenPage & { readonly detail: ForkInboxItemResult | null; readonly failed: boolean },
) {
  const { entry, detail } = props;
  const m = useMessages();
  const menus = useEntryMenus(props);
  const item = detail?.item;
  const news = entry.talk?.news;
  // Tells the server that what its bot sent back is on screen, however it got there.
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once for each time it comes back, not for each new entry object
    if (news) void inboxActions.seen(entry);
  }, [entry.environmentId, entry.threadId, entry.key, news]);
  if (entry.type === "wait") return <OtherItem {...props} menus={menus} item={null} />;
  if (item?.type === "user_input_request")
    return item.status === "waiting" ? (
      <QuestionItem key={item.requestId} {...props} menus={menus} detail={detail!} item={item} />
    ) : (
      <ClosedQuestion {...props} menus={menus} item={item} />
    );
  if (item?.type === "comma_draft" && item.forkSettledAs)
    return <SettledDraft {...props} menus={menus} item={item} />;
  if (item?.type === "comma_draft" || item?.type === "secret_request")
    return <OtherItem key={item.id} {...props} menus={menus} item={item} />;
  const bot = props.bots.name(forkInboxBotKey(entry));
  return (
    <Framed {...props} menus={menus}>
      {detail ? (
        <InboxNote>{m(msg`This is no longer open. ${{ bot }} changed or closed it.`)}</InboxNote>
      ) : props.failed ? (
        <InboxNote>{m(msg("Could not be reached"))}</InboxNote>
      ) : (
        <ActivityIndicator />
      )}
    </Framed>
  );
}

type Menus = { readonly menus: ReadonlyArray<HeaderMenu> };

function Framed(
  props: Pick<OpenPage, "bots" | "actions"> &
    Menus &
    Pick<
      Parameters<typeof InboxPage>[0],
      "facts" | "reply" | "talk" | "pinned" | "options" | "children"
    > & {
      readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
    },
) {
  const kinds = useInboxKinds();
  const { entry, bots, children, ...page } = props;
  return (
    <InboxPage
      {...page}
      bot={bots.name(forkInboxBotKey(entry))}
      kind={kinds(entry.category).one}
      title={entry.title}
    >
      {children}
    </InboxPage>
  );
}

function useWorkspaceRoot(ref: ScopedThreadRef) {
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(ref));
  const project = useAtomValue(projectAtomOrNone(ref.environmentId, thread?.projectId));
  return { thread, workspaceRoot: thread?.worktreePath ?? project?.workspaceRoot ?? null };
}

/** One box for the life of an item, so half a message survives a rewrite. */
const messageDraftKey = (
  entry: ForkInboxEntry | ForkInboxHistoryEntry,
  about: ForkInboxTalkItem | null,
) => inboxMessageDraftKey(about ? talkAbout(entry, about) : forkInboxVersionId(entry));

function TalkFacts(props: { readonly changed: boolean; readonly children: ReactNode }) {
  return (
    <View layout={{ gap: 4 }}>
      {props.changed ? <InboxNews news="changed" /> : null}
      {props.children}
    </View>
  );
}

/** A decision, a task or a sign-in: everything answered on a request. */
function QuestionItem(
  props: OpenPage &
    Menus & {
      readonly detail: ForkInboxItemResult;
      readonly item: ForkInboxQuestionItem;
    },
) {
  const { entry, item, detail, bots, nowMs, go } = props;
  const m = useMessages();
  const theme = useTheme();
  const { environmentId, threadId } = entry;
  const threadRef = { environmentId, threadId };
  const { thread, workspaceRoot } = useWorkspaceRoot(threadRef);
  const bot = bots.name(forkInboxBotKey(entry));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const answer = useInboxAnswer({
    item,
    detail,
    threadRef,
    thread,
    createdAt: entry.createdAt,
    canOperate,
  });
  const { request, single, answers, blocked, typed, outcomeKey } = answer;
  const messageKey = messageDraftKey(entry, item);
  const talk = useInboxTalk({
    entry,
    item,
    detail,
    bots,
    nowMs,
    draftKey: answer.draftKey ?? messageKey,
  });
  const answerable = answer.answerable && !talk.working;
  /** Typed words go to the bot and leave the item open. A live picker blocks its run, so it needs an answer. */
  const talks = detail.talks === true && item.responseMode === "message" && single !== null;
  const outcome = useAtomValue(inboxOutcomesAtom, (outcomes) => outcomes[outcomeKey] ?? "");
  const [sending, setSending] = useState(false);
  const facts = item.questions[0]?.forkFacts;
  const ready = answerable && answers !== null && !blocked && !sending;
  const send = async (values: ProviderUserInputAnswers) => {
    // Files can still be on their way up, and a second tap must not answer twice meanwhile.
    if (sending) return;
    setSending(true);
    const prepared = await answer.prepare(values);
    setSending(false);
    if (!prepared) return;
    inboxActions.answer(entry, item.requestId, prepared);
    props.onClosed();
  };
  /** A task takes its outcome with whatever closes it. */
  const finish = (done: boolean) => {
    if (!single || !answerable || blocked) return;
    const words = [outcome.trim(), typed].filter(Boolean).join("\n\n");
    void send({
      [single.id]: forkTaskAnswer(words || (done ? "" : m(msg("Handing this back to you."))), done),
    });
  };
  const signIn = single?.forkSignInInstanceId;
  const task = single?.forkTask === true && !signIn;
  const context = single?.forkContext
    ? task
      ? withoutForkFacts(single.forkContext, facts?.facts)
      : single.forkContext
    : (detail.context ?? []).join("\n\n");
  const calendar = task ? null : forkQuestionCalendar(single);
  const times = useForkTimes(entry, item);
  const review = useInboxPullRequest(entry, item);
  useSettleInboxPullRequest({ entry, item, review, onClosed: props.onClosed });
  const landing = review?.target.landing;
  const approve = async (headSha: string) => {
    if (!landing) return false;
    const approved = await inboxActions.approveLanding(entry, item, { ...landing, headSha });
    if (approved) props.onClosed();
    return approved;
  };
  const { text, picture } = review
    ? { text: context, picture: null }
    : splitForkInboxPicture(context + forkInboxPullRequestLink(item));
  const markdown = (value: string) => (
    <MessageMarkdown threadRef={threadRef} text={value} workspaceRoot={workspaceRoot} />
  );
  const cardWidth = useThreadContentInsets().contentWidth - 32;
  // An option that is one picture shows it as wide as the card, and the pictures open as a set.
  const pictures = new Map(
    (single && !task && !review && !calendar ? single.options : []).flatMap((option) => {
      const shown = option.preview
        ? optionPicture(option.preview, recommendedOption(option).label, {
            environmentId,
            threadId,
            workspaceRoot,
          })
        : null;
      return shown ? [[option.value ?? option.label.trim(), shown] as const] : [];
    }),
  );
  const openPicture = (value: string) => {
    const values = [...pictures.keys()];
    offerPictureChoice(item.requestId, (index) => {
      const chosen = values[index];
      if (chosen !== undefined && !isPendingUserInputOptionSelected(single!, answer.draft, chosen))
        answer.select(single!, chosen);
    });
    go.navigation.push("ImagePreview", {
      environmentId,
      title: pictures.get(value)?.title ?? "",
      items: [...pictures.values()],
      initialIndex: values.indexOf(value),
      ...(answerable ? { forkChoice: item.requestId } : {}),
    });
  };
  const picked = single?.options.filter((option) =>
    isPendingUserInputOptionSelected(single, answer.draft, option.value ?? option.label.trim()),
  );
  const answerButton = (
    <AnswerButton
      sending={sending}
      answered={answers !== null}
      ready={ready}
      onPress={() => answers && void send(answers)}
    />
  );
  const stopped = request.responseCapability === "not_resumable";
  // The choices can start below a tall picture, out of sight.
  const options = useOptionsBelow(picture !== null && single !== null && !task);
  return (
    <Framed
      {...props}
      options={options}
      talk={talk.block}
      facts={
        <TalkFacts changed={talk.before !== null}>
          {calendar ? (
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name="clock" size={13} color={theme.muted} />
              <Text fontSize={14} color={theme.muted}>
                {m(msg`${{ count: calendar.minutes }} min`)}
              </Text>
            </View>
          ) : null}
          <InboxFactLine
            due={single?.forkReportDue}
            facts={single ? facts : undefined}
            nowMs={nowMs}
          />
        </TalkFacts>
      }
      pinned={
        review?.pr ? (
          <InboxPullRequestMerge
            review={review}
            pr={review.pr}
            approve={answerable ? approve : null}
          />
        ) : pictures.size > 0 ? (
          <View
            layout={{
              height: 60,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingLeft: 16,
              paddingRight: 10,
              borderWidth: 1,
            }}
            style={{ background: theme.subtle, borderColor: theme.border, cornerRadius: 20 }}
          >
            <Text fontSize={16} color={theme.foreground} numberOfLines={1} layout={{ flex: 1 }}>
              {(picked ?? []).map((option) => recommendedOption(option).label).join(", ")}
            </Text>
            {answerButton}
          </View>
        ) : null
      }
      reply={
        answer.draftKey && thread ? (
          <InboxReplyBox
            environmentId={environmentId}
            bot={bot}
            draftKey={answer.draftKey}
            disabled={talks ? !canOperate : !answerable || sending}
            onStop={talk.onStop}
            onSend={() => {
              if (talks)
                void talk.say(answer.draftKey!, answer.draft?.customAnswer ?? "").then((sent) => {
                  if (sent) props.onClosed();
                });
              else if (task) finish(false);
              else if (answers) void send(answers);
            }}
          />
        ) : (
          <InboxMessageReply
            entry={entry}
            bot={bot}
            onSent={props.onClosed}
            {...(talks ? { talk, draftKey: messageKey } : {})}
          />
        )
      }
    >
      {props.notice}
      {text ? <View key="context">{markdown(text)}</View> : null}
      {picture ? <View key="picture">{markdown(picture)}</View> : null}
      <InboxItemError key="error" entry={entry} />
      {/* Its bot wrote these without knowing T3 shows the pull request and its Merge. */}
      {review && single && !review.target.named ? (
        <InboxUnseenOptions key="unseen" bot={bot} options={single.options} />
      ) : null}
      {review ? (
        <InboxPullRequestCard key="options" review={review} />
      ) : calendar ? (
        <InboxCalendar
          // Another version starts from its own times, on its own days.
          key={`calendar:${single?.id}`}
          calendar={calendar}
          times={times}
          nowMs={nowMs}
          disabled={!answerable}
          width={cardWidth}
          onWrite={(windows, labels) => {
            inboxActions.offerTimes(entry, item, windows, labels);
            props.onClosed();
          }}
        />
      ) : task && single?.forkPreparedAction ? (
        <ForkPreparedAction
          key="options"
          threadRef={threadRef}
          requestId={item.requestId}
          question={single}
          page={{ disabled: !answerable, onDone: () => finish(true) }}
        />
      ) : task && single ? (
        <InboxTaskCard
          key="options"
          question={single}
          outcome={outcome}
          onOutcome={(value) =>
            appAtomRegistry.update(inboxOutcomesAtom, (outcomes) => ({
              ...outcomes,
              [outcomeKey]: value,
            }))
          }
          disabled={!answerable || blocked}
          onDone={() => finish(true)}
          onHandBack={() => finish(false)}
        />
      ) : (
        <View key="options" ref={options.cardRef} layout={{ gap: 12 }}>
          {request.questions.map((question) => (
            <InboxCard
              key={question.id}
              footerEnd
              footer={single && !signIn && pictures.size === 0 ? answerButton : null}
            >
              <QuestionBody
                question={question}
                draft={answer.drafts[question.id]}
                disabled={!answerable}
                stopped={stopped}
                onSelect={(value) => answer.select(question, value)}
                renderPreview={(preview, value) => {
                  const shown = pictures.get(value);
                  return shown ? (
                    <View layout={{ paddingBottom: 8 }}>
                      <InboxOptionPicture
                        environmentId={environmentId}
                        picture={shown}
                        width={cardWidth - 34}
                        onPress={() => openPicture(value)}
                      />
                    </View>
                  ) : (
                    <View layout={{ paddingLeft: 32, paddingBottom: 8 }}>{markdown(preview)}</View>
                  );
                }}
              />
              {single === null && question.allowCustomAnswer !== false ? (
                <View layout={{ paddingHorizontal: 16, paddingBottom: 12 }}>
                  <TextInput
                    placeholder={m(msg("Write your own answer"))}
                    defaultValue={answer.drafts[question.id]?.customAnswer ?? ""}
                    onBeforeTextChange={(edit) => (answerable ? edit.proposedText : edit.text)}
                    onTextChanged={(change) => answer.type(question, change.text)}
                    layout={{ height: 48, paddingHorizontal: 14, borderWidth: 1 }}
                    style={{
                      background: theme.inputBackground,
                      borderColor: theme.inputBorder,
                      cornerRadius: 14,
                    }}
                  />
                </View>
              ) : null}
              {signIn ? (
                <View layout={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 }}>
                  <ForkInboxSignIn
                    threadRef={threadRef}
                    requestId={item.requestId}
                    questionId={question.id}
                    instanceId={signIn}
                  />
                </View>
              ) : null}
            </InboxCard>
          ))}
          {single === null ? (
            <View layout={{ flexDirection: "row", justifyContent: "flex-end" }}>
              <Button
                compact
                tone="primary"
                label={m(msg("Submit answers"))}
                disabled={!ready}
                onPress={() => answers && void send(answers)}
              />
            </View>
          ) : null}
        </View>
      )}
      {(single?.forkRevision ?? 0) > 1 && answerable && !review && !calendar ? (
        <ForkPriorDrafts key="prior" threadRef={threadRef} request={request} />
      ) : null}
      <InboxEarlierVersions key="versions" item={item} bot={bot} nowMs={nowMs} />
      {stopped ? (
        <InboxNote key="stopped">
          {m(msg("This question can no longer be answered here. Open the thread."))}
        </InboxNote>
      ) : null}
    </Framed>
  );
}

const projected = (item: ForkInboxDraftItem | ForkInboxSecretItem) =>
  ({
    item,
    visibility: "local",
    sourceThreadId: item.threadId,
  }) as OrchestrationV2ProjectedTurnItem;

/** A message to send, a secret to enter, or work only the user can finish in the thread. */
function OtherItem(
  props: OpenPage &
    Menus & {
      readonly detail: ForkInboxItemResult | null;
      readonly item: ForkInboxDraftItem | ForkInboxSecretItem | null;
    },
) {
  const { entry, item, bots, nowMs, detail } = props;
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  const m = useMessages();
  const theme = useTheme();
  const { environmentId, threadId } = entry;
  const { workspaceRoot } = useWorkspaceRoot({ environmentId, threadId });
  const bot = bots.name(forkInboxBotKey(entry));
  const draft = item?.type === "comma_draft" ? item : null;
  const secret = item?.type === "secret_request" ? item : null;
  const about = detail?.talks === true ? draft : null;
  const draftKey = messageDraftKey(entry, about);
  const talk = useInboxTalk({ entry, item: draft, detail, bots, nowMs, draftKey });
  const asks = draft?.draftStatus === "open" && !talk.working ? draft.forkQuestion : undefined;
  const context = asks?.forkContext ?? draft?.forkContext ?? secret?.reason;
  return (
    <Framed
      {...props}
      talk={talk.block}
      facts={
        <TalkFacts changed={talk.before !== null}>
          <InboxFactLine due={entry.due} facts={entry} nowMs={nowMs} />
        </TalkFacts>
      }
      reply={
        <InboxMessageReply
          entry={entry}
          bot={bot}
          onSent={props.onClosed}
          draftKey={draftKey}
          talk={about ? talk : null}
          {...(draft
            ? { write: (reply: string) => forkBotDraftClarificationMessage(draft, reply) }
            : {})}
        />
      }
    >
      {props.notice}
      {context?.trim() ? (
        <MessageMarkdown
          key="context"
          threadRef={{ environmentId, threadId }}
          text={context}
          workspaceRoot={workspaceRoot}
        />
      ) : null}
      <InboxItemError key="error" entry={entry} />
      {draft && asks ? (
        <InboxDraftQuestion
          key={asks.question}
          question={asks}
          disabled={!canOperate}
          onAnswer={(words) => {
            inboxActions.say(entry, draft, words, { text: words, attachments: [] });
            props.onClosed();
          }}
        />
      ) : draft ? (
        <CommaDraftCard
          key="card"
          environmentId={environmentId}
          projectedItem={projected(draft)}
          page={{
            held: talk.working,
            onSend: (action) => {
              inboxActions.sendDraft(entry, draft, action);
              props.onClosed();
            },
          }}
        />
      ) : secret ? (
        <SecretRequestCard
          key="card"
          environmentId={environmentId}
          projectedItem={projected(secret)}
          forkPage={{
            onAnswered: props.onClosed,
            header: (
              <InboxCardTitle icon={<InboxKindIcon category="access" />} title={secret.label} />
            ),
          }}
        />
      ) : (
        <InboxCard key="card">
          <View layout={{ gap: 12, padding: 16 }}>
            <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
              {m(msg("This waits for you in the bot's thread."))}
            </Text>
            <Button
              compact
              tone="primary"
              label={m(msg("Open thread"))}
              onPress={() => props.go.openThread({ environmentId, threadId })}
            />
          </View>
        </InboxCard>
      )}
      {draft ? <InboxEarlierDrafts key="versions" item={draft} bot={bot} nowMs={nowMs} /> : null}
    </Framed>
  );
}

/** A draft that was settled without sending it. */
function SettledDraft(
  props: Pick<OpenPage, "bots" | "nowMs" | "actions"> &
    Menus & {
      readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
      readonly item: ForkInboxDraftItem;
    },
) {
  const { entry, item, bots, nowMs } = props;
  const { environmentId, threadId } = entry;
  const { workspaceRoot } = useWorkspaceRoot({ environmentId, threadId });
  const draftKey = messageDraftKey(entry, item);
  const talk = useInboxTalk({ entry, item, detail: null, bots, nowMs, draftKey });
  return (
    <Framed
      {...props}
      talk={talk.block}
      reply={
        <InboxMessageReply
          entry={entry}
          bot={bots.name(forkInboxBotKey(entry))}
          draftKey={draftKey}
          talk={talk}
        />
      }
    >
      {item.forkContext ? (
        <MessageMarkdown
          key="context"
          threadRef={{ environmentId, threadId }}
          text={item.forkContext}
          workspaceRoot={workspaceRoot}
        />
      ) : null}
      <InboxSettledDraftCard key="card" entry={entry} item={item} />
    </Framed>
  );
}

function ClosedQuestion(
  props: Pick<OpenPage, "go" | "bots" | "nowMs" | "actions"> &
    Menus & {
      readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
      readonly item: ForkInboxQuestionItem;
    },
) {
  const { entry, item, bots, nowMs, go } = props;
  const { environmentId, threadId } = entry;
  const { workspaceRoot } = useWorkspaceRoot({ environmentId, threadId });
  const bot = bots.name(forkInboxBotKey(entry));
  const question = item.questions[0];
  const talked = item.forkTalk ? item : null;
  const draftKey = messageDraftKey(entry, talked);
  const talk = useInboxTalk({ entry, item, detail: null, bots, nowMs, draftKey });
  const review = useInboxPullRequest(entry, item);
  return (
    <Framed
      {...props}
      talk={talk.block}
      reply={
        <InboxMessageReply
          entry={entry}
          bot={bot}
          draftKey={draftKey}
          talk={talked ? talk : null}
        />
      }
      facts={
        item.forkExpired ? (
          <InboxFactLine
            due={question?.forkReportDue}
            facts={question?.forkFacts}
            nowMs={nowMs}
            expired
          />
        ) : null
      }
    >
      {question?.forkContext ? (
        <MessageMarkdown
          key="context"
          threadRef={{ environmentId, threadId }}
          text={question.forkContext}
          workspaceRoot={workspaceRoot}
        />
      ) : null}
      <InboxClosedCard
        key="card"
        entry={entry}
        item={item}
        bot={bot}
        nowMs={nowMs}
        onShowInChat={(itemId) => go.showInChat({ ...entry, startedThreadId: undefined }, itemId)}
      />
      {review ? <InboxPullRequestCard key="pull-request" review={review} /> : null}
    </Framed>
  );
}

/** An entry from the history, which can be taken back. */
function PastItem({ id }: { readonly id: string }) {
  const m = useMessages();
  const go = useInboxNavigation();
  const { nowMs } = useForkInboxView();
  const bots = useInboxBots();
  const { rows, pending } = useForkInboxHistory();
  const [undoing, setUndoing] = useState(false);
  const entry = rows.find((row) => forkInboxEntryId(row) === id) ?? null;
  const { data: detail } = useForkInboxItem(entry);
  const canOperate = useEnvironmentScope(
    entry?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  if (!entry)
    return (
      <InboxPage bot={m(msg("History"))} kind="" title="">
        {pending ? <ActivityIndicator /> : <InboxNote>{m(msg("Nothing closed yet."))}</InboxNote>}
      </InboxPage>
    );
  const item = detail?.item;
  const bot = bots.name(forkInboxBotKey(entry));
  if (item?.type === "user_input_request") {
    const { canTakeBack } = forkInboxClosing(item, { bot, fromHistory: true, m });
    return (
      <ClosedQuestion
        go={go}
        bots={bots}
        nowMs={nowMs}
        entry={entry}
        item={item}
        menus={[]}
        actions={
          canTakeBack && canOperate && !undoing
            ? [
                {
                  id: "undo",
                  title: m(msg("Undo")),
                  icon: "arrow.uturn.backward",
                  onPress: () => {
                    setUndoing(true);
                    void inboxActions.takeBackAnswer(entry, item).finally(() => setUndoing(false));
                  },
                },
              ]
            : []
        }
      />
    );
  }
  if (item?.type === "comma_draft" && item.forkSettledAs)
    return (
      <SettledDraft entry={entry} bots={bots} nowMs={nowMs} item={item} actions={[]} menus={[]} />
    );
  return (
    <Framed
      entry={entry}
      bots={bots}
      actions={[]}
      menus={[]}
      reply={<InboxMessageReply key={forkInboxVersionId(entry)} entry={entry} bot={bot} />}
    >
      {item?.type === "comma_draft" ? (
        <CommaDraftCard environmentId={entry.environmentId} projectedItem={projected(item)} />
      ) : detail ? null : (
        <ActivityIndicator />
      )}
    </Framed>
  );
}
