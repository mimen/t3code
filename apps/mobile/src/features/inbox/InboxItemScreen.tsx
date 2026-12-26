import { useAtomValue } from "@effect/atom-react";
import { isPendingUserInputOptionSelected } from "@t3tools/client-runtime/state/pending-user-input";
import { recommendedOption } from "@t3tools/client-runtime/work-log/thread-feed";
import { forkBotDraftClarificationMessage } from "@t3tools/client-runtime/state/fork-bots";
import type {
  ForkInboxPreparedReply,
  ForkInboxSubject,
} from "@t3tools/client-runtime/state/fork-inbox-actions";
import {
  forkInboxBefore,
  type ForkInboxTalkItem,
} from "@t3tools/client-runtime/state/fork-inbox-exchange";
import {
  type ForkInboxBriefingEntry,
  forkInboxStopId,
  forkInboxStopsAround,
} from "@t3tools/client-runtime/state/fork-inbox-briefings";
import { forkInboxBriefingOf } from "@t3tools/client-runtime/state/fork-inbox-requests";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
  followForkInboxEntry,
  forkInboxTalkId,
  forkInboxVersionId,
  groupForkInbox,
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
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ForkInboxItemResult } from "@t3tools/contracts/forkInboxList";
import type { ForkTimeWindow } from "@t3tools/contracts/forkCalendar";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { withoutForkFacts } from "@t3tools/contracts/forkInboxFacts";
import type { StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { Keyboard, Platform, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Toolbar } from "../../components/ui/Toolbar";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  inboxActions,
  type InboxBots,
  inboxMessageDraftKey,
  useForkInbox,
  useForkInboxHistory,
  useForkInboxItem,
  useInboxBots,
} from "../../state/fork-inbox-list";
import { useForkTimes } from "../../state/fork-times";
import { useEnvironmentScope } from "../../state/session";
import { clearComposerDraft, setComposerDraftText } from "../../state/use-composer-drafts";
import { CommaDraftCard } from "../threads/CommaDraftCard";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import { ForkInboxSignIn } from "../threads/ForkInboxSignIn";
import { ForkPreparedAction } from "../threads/ForkPreparedAction";
import { ForkPriorAnswers } from "../threads/ForkPriorAnswers";
import { QUESTION_CARD, QuestionMarkdown } from "../threads/ForkQuestionCard";
import { SecretRequestCard } from "../threads/SecretRequestCard";
import { InboxCalendar, InboxTimeSheet } from "./InboxCalendar";
import { InboxFactLine, InboxKindIcon, useInboxKinds } from "./InboxFacts";
import {
  InboxClosedCard,
  InboxDraftQuestion,
  InboxEarlierDrafts,
  InboxEarlierVersions,
  InboxItemError,
  InboxJumpButton,
  InboxReportLink,
  InboxSettledDraftCard,
  InboxUnseenOptions,
} from "./InboxItemParts";
import { inboxGroupingAtom } from "./InboxList";
import { InboxPageFrame } from "./InboxPageFrame";
import {
  InboxPullRequestCard,
  InboxPullRequestMerge,
  useInboxPullRequest,
  useSettleInboxPullRequest,
} from "./InboxPullRequest";
import {
  InboxAnswerButton,
  InboxAnswerRow,
  InboxQuestionCard,
  useInboxPictures,
} from "./InboxQuestionCard";
import { InboxMessageReply, InboxReplyBox } from "./InboxReplyBox";
import { InboxReportItem } from "./InboxReportScreen";
import { InboxNews, InboxTalk, talkAbout, useInboxExchange } from "./InboxTalk";
import { InboxSwipe } from "./InboxSwipe";
import { InboxTaskCard } from "./InboxTaskCard";
import { InboxTintedText, isPlainProse } from "./InboxTint";
import { InboxToast } from "./InboxToast";
import { inboxOutcomesAtom } from "./useInboxAnswer";
import { useInboxEntryMenu } from "./useInboxEntryMenu";
import { useInboxJump } from "./useInboxJump";
import { useInboxNavigation } from "./useInboxNavigation";
import { useInboxQuestion, useWorkspaceRoot } from "./useInboxQuestion";
import { useInboxStep, useInboxTurn } from "./useInboxStep";

export type InboxItemParams = {
  readonly item: string;
  /** It is in the history rather than in the list. */
  readonly past?: boolean;
  /** It is an unread report, which asks nothing. */
  readonly report?: boolean;
  /** It was opened from its report, which is under it and comes back once it is closed. */
  readonly over?: boolean;
};

type Go = ReturnType<typeof useInboxNavigation>;

/** What the parts of a page need of the page. */
interface Page {
  readonly go: Go;
  readonly bots: InboxBots;
  readonly nowMs: number;
  readonly onBack: () => void;
  readonly toast: (bottom: number, above?: ReactNode) => ReactNode;
}
interface OpenPage extends Page {
  readonly entry: ForkInboxEntry;
  readonly actions: readonly AppBarAction[];
  readonly menus: readonly AppBarMenu[];
  readonly version: string;
  readonly notice: ReactNode;
  readonly onClosed: () => void;
}

export function InboxItemScreen({ route }: StaticScreenProps<InboxItemParams>) {
  return route.params.report ? (
    <InboxReportItem id={route.params.item} />
  ) : route.params.past ? (
    <PastItem id={route.params.item} />
  ) : (
    <QueueItem id={route.params.item} over={route.params.over === true} />
  );
}

function usePage(nowMs: number): Page {
  const go = useInboxNavigation();
  const bots = useInboxBots();
  return {
    go,
    bots,
    nowMs,
    onBack: () =>
      go.navigation.canGoBack() ? go.navigation.goBack() : go.navigation.navigate("Home"),
    toast: (bottom, above) => <InboxToast bottom={bottom} above={above} />,
  };
}

function QueueItem({ id, over }: { readonly id: string; readonly over: boolean }) {
  const gt = useGT();
  const inbox = useForkInbox();
  const page = usePage(inbox.nowMs);
  const grouping = useAtomValue(inboxGroupingAtom);
  const [snoozing, setSnoozing] = useState(false);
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
  const { bots, nowMs } = page;
  const order = groupForkInbox(inbox.open, grouping, nowMs).flatMap(({ entries }) => entries);
  const at = order.findIndex(
    (other) => entry && forkInboxEntryId(other) === forkInboxEntryId(entry),
  );
  if (at >= 0 && at !== place) setPlace(at);
  const around = entry
    ? forkInboxStopsAround(order, inbox.briefings, entry, place)
    : { previous: undefined, next: undefined };
  const turnTo = useInboxTurn();
  const step = useInboxStep();
  /** The next one down opens, a request or a report. After the last one, the list. */
  const onClosed = () => {
    Keyboard.dismiss();
    if (around.next && !over) turnTo(around.next);
    else page.onBack();
  };
  if (!entry)
    return (
      <InboxPageFrame
        bot={gt`Inbox`}
        kind=""
        title=""
        version={id}
        onBack={page.onBack}
        renderFloating={(bottom) => page.toast(bottom)}
      >
        {inbox.reach.pending ? (
          <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
        ) : (
          <AppText className="px-1 text-foreground-muted">{gt`This is no longer open.`}</AppText>
        )}
      </InboxPageFrame>
    );
  const bot = bots.name(forkInboxBotKey(entry));
  return (
    <InboxSwipe id={id} previous={around.previous} next={around.next} onOpen={turnTo}>
      <WithMenu
        key={forkInboxTalkId(entry)}
        entry={entry}
        page={page}
        onClosed={onClosed}
        onCustomSnooze={() => setSnoozing(true)}
      >
        {(menus, menuVersion) => (
          <>
            <OpenItem
              {...page}
              entry={entry}
              detail={detail}
              failed={failed}
              actions={[step("previous", around.previous), step("next", around.next)]}
              menus={menus}
              version={JSON.stringify([
                forkInboxVersionId(entry),
                around.previous && forkInboxStopId(around.previous),
                around.next && forkInboxStopId(around.next),
                menuVersion,
              ])}
              onClosed={onClosed}
              notice={
                replaced ? (
                  <AppText textRole="footnote" className="px-1 pb-3 text-foreground-muted">
                    {gt`${{ bot }} changed this while it was open. This is the current version.`}
                  </AppText>
                ) : null
              }
            />
            {snoozing ? (
              <CustomSnoozeSheet
                onClose={() => setSnoozing(false)}
                onSnooze={(until) => {
                  void inboxActions.snoozeEntry(entry, until);
                  onClosed();
                }}
              />
            ) : null}
          </>
        )}
      </WithMenu>
    </InboxSwipe>
  );
}

/** The same menu a row has, as the page's bar shows it. */
function WithMenu(props: {
  readonly entry: ForkInboxEntry;
  readonly page: Page;
  readonly onClosed: () => void;
  readonly onCustomSnooze: () => void;
  readonly children: (menus: readonly AppBarMenu[], version: string) => ReactElement;
}) {
  const gt = useGT();
  const { entry, page } = props;
  const menu = useInboxEntryMenu({
    entry,
    bots: page.bots,
    nowMs: page.nowMs,
    onShowInChat: page.go.showInChat,
    onCustomSnooze: props.onCustomSnooze,
    onClosed: props.onClosed,
  });
  const toItem = (action: (typeof menu.actions)[number]): AppBarMenuItem => {
    const shared = {
      id: action.id ?? action.title,
      title: action.title,
      ...(typeof action.image === "string" ? { icon: action.image } : {}),
    };
    return action.subactions?.length
      ? {
          ...shared,
          ...(action.displayInline ? { inline: true } : {}),
          items: action.subactions.map(toItem),
        }
      : {
          ...shared,
          ...(action.subtitle ? { subtitle: action.subtitle } : {}),
          disabled: action.attributes?.disabled === true,
          onPress: () => menu.run(shared.id),
        };
  };
  const items: AppBarMenuItem[] = [
    ...menu.actions.map(toItem),
    ...(menu.dismiss.length ? [{ id: "end", inline: true, items: menu.dismiss.map(toItem) }] : []),
  ];
  return props.children(
    [{ title: gt`More actions`, icon: "ellipsis", separateBackground: true, items }],
    JSON.stringify([menu.canOperate, menu.actions.map(({ id }) => id), menu.snooze.length]),
  );
}

function OpenItem(
  props: OpenPage & { readonly detail: ForkInboxItemResult | null; readonly failed: boolean },
) {
  const { entry, detail } = props;
  const gt = useGT();
  const item = detail?.item;
  const news = entry.talk?.news;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the server that what its bot sent back is on screen, however it got there
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once for each time it comes back, not for each new entry object
    if (news) void inboxActions.seen(entry);
  }, [entry.environmentId, entry.threadId, entry.key, news]);
  if (entry.type === "wait") return <OtherItem {...props} item={null} />;
  if (!detail)
    return (
      <Framed {...props}>
        {props.failed ? (
          <AppText className="px-1 text-foreground-muted">{gt`Could not be reached`}</AppText>
        ) : (
          <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
        )}
      </Framed>
    );
  if (item?.type === "user_input_request")
    return item.status === "waiting" ? (
      <QuestionItem key={item.requestId} {...props} detail={detail} item={item} />
    ) : (
      <ClosedQuestion {...props} detail={detail} item={item} />
    );
  if (item?.type === "comma_draft" && item.forkSettledAs)
    return <SettledDraft {...props} item={item} />;
  if (item?.type === "comma_draft" || item?.type === "secret_request")
    return <OtherItem key={item.id} {...props} item={item} />;
  return (
    <Framed {...props}>
      <AppText className="px-1 text-foreground-muted">
        {gt`This is no longer open. ${{ bot: props.bots.name(forkInboxBotKey(entry)) }} changed or closed it.`}
      </AppText>
    </Framed>
  );
}

/** What was said about an item, for the page to put on its reply box. */
function useTalk(
  props: Pick<Page, "bots" | "nowMs"> & {
    readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
  },
  item: ForkInboxTalkItem | null,
  detail: ForkInboxItemResult | null,
  /** Where the user writes about it, for words that come back to be edited. */
  draftKey: string | null,
) {
  const { entry } = props;
  const [open, setOpen] = useState(false);
  const exchange = useInboxExchange(entry, item);
  const run = detail?.talkRun;
  const shown = exchange.latest.length > 0;
  return {
    open: open && shown,
    working: exchange.workingSince !== null,
    before: item && forkInboxBefore(item),
    onStop: run ? () => void inboxActions.stop(entry, run) : undefined,
    /** The bot has the words now, so the box is empty for the next ones. */
    say: (key: string, words: string, attachments: ForkInboxPreparedReply["attachments"]) => {
      if (!item) return;
      inboxActions.say(entry, item, words, { text: words, attachments });
      clearComposerDraft(key);
    },
    block: shown ? (
      <InboxTalk
        entry={entry}
        item={item}
        exchange={exchange}
        run={run}
        bots={props.bots}
        nowMs={props.nowMs}
        open={open}
        onOpen={setOpen}
        onEdit={(words) => draftKey && setComposerDraftText(draftKey, words)}
      />
    ) : null,
  };
}
type Talk = ReturnType<typeof useTalk>;

/** One box for the life of an item, so half a message survives a rewrite. */
const messageDraftKey = (entry: ForkInboxSubject, about: ForkInboxTalkItem | null) =>
  inboxMessageDraftKey(about ? talkAbout(entry, about) : forkInboxVersionId(entry));

/** The brief, with the words tinted that its bot changed since the user last wrote about it. */
function Brief(props: {
  readonly text: string;
  readonly before: Talk["before"];
  readonly environmentId: ForkInboxEntry["environmentId"];
  readonly threadId: ForkInboxEntry["threadId"];
  readonly workspaceRoot: string | null;
}) {
  const { text, before, ...place } = props;
  return (
    <View className="px-1 pb-3.5">
      {before && isPlainProse(text) ? (
        <InboxTintedText before={before.context} text={text} className="text-base" />
      ) : (
        <QuestionMarkdown value={text} {...place} />
      )}
    </View>
  );
}

/** Whose news it is goes first, then the dates. */
function TalkFacts(props: { readonly before: Talk["before"]; readonly children: ReactNode }) {
  return (
    <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1">
      {props.before ? <InboxNews news="changed" /> : null}
      {props.children}
    </View>
  );
}

/** Under a title: what is known of the question, and the report it came out of. */
function FactsAndReport(props: {
  readonly report: ForkInboxBriefingEntry | undefined;
  readonly children: ReactNode;
}) {
  return props.report ? (
    <View className="flex-row flex-wrap items-center justify-between gap-x-4">
      {props.children}
      <InboxReportLink report={props.report} />
    </View>
  ) : (
    props.children
  );
}

function Framed(
  props: Pick<OpenPage, "entry" | "bots" | "onBack" | "toast" | "version" | "actions" | "menus"> & {
    readonly children: ReactNode;
    readonly pinned?: ReactNode;
    readonly jump?: ReturnType<typeof useInboxJump> | undefined;
    readonly facts?: ReactNode;
    readonly talk?: Talk | undefined;
    readonly renderReply?: ((onHeight: (height: number) => void) => ReactNode) | undefined;
  },
) {
  const gt = useGT();
  const kinds = useInboxKinds();
  const { jump } = props;
  return (
    <InboxPageFrame
      {...(jump ? { scrollRef: jump.ref, onScroll: jump.onScroll } : {})}
      pinned={props.pinned}
      talk={props.talk?.block}
      raised={props.talk?.open === true}
      bot={props.bots.name(forkInboxBotKey(props.entry))}
      kind={kinds(props.entry.category).one}
      title={props.entry.title}
      facts={props.facts}
      actions={props.actions}
      menus={props.menus}
      version={props.version}
      onBack={props.onBack}
      renderReply={props.renderReply}
      renderFloating={(bottom) =>
        props.toast(
          bottom,
          jump?.below ? <InboxJumpButton label={gt`Show options`} onPress={jump.show} /> : null,
        )
      }
    >
      {props.children}
    </InboxPageFrame>
  );
}

/** A decision, a task or a sign-in: everything answered on a request. */
function QuestionItem(
  props: OpenPage & {
    readonly detail: ForkInboxItemResult;
    readonly item: ForkInboxQuestionItem;
  },
) {
  const { entry, item, detail, bots, nowMs } = props;
  const gt = useGT();
  const { environmentId, threadId } = entry;
  const threadRef = { environmentId, threadId };
  const bot = bots.name(forkInboxBotKey(entry));
  const question = useInboxQuestion({ entry, item, detail, onClosed: props.onClosed });
  const { request, single, answerable, blocked, typed, files, thread, stopped } = question;
  const { talks, canOperate } = question;
  const talk = useTalk(props, item, detail, question.draftKey ?? messageDraftKey(entry, item));
  const facts = item.questions[0]?.forkFacts;
  const signIn = single?.forkSignInInstanceId;
  const task = single?.forkTask === true && !signIn;
  const context = single?.forkContext
    ? task
      ? withoutForkFacts(single.forkContext, facts?.facts)
      : single.forkContext
    : (detail.context ?? []).join("\n\n");
  const calendar = task ? null : forkQuestionCalendar(single);
  const times = useForkTimes(entry, item);
  const [opened, setOpened] = useState<{ of: string; window: ForkTimeWindow } | null>(null);
  // Another version of the request has other times, and none of them is open.
  const openTime = calendar && answerable && opened?.of === single?.id ? opened!.window : null;
  const setOpenTime = (window: ForkTimeWindow | null) =>
    setOpened(window && single ? { of: single.id, window } : null);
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
  const markdown = (value: string) => <QuestionMarkdown value={value} {...question.place} />;
  const images = useInboxPictures(question, review !== null);
  const pictured = images.pictures.size > 0;
  const picked = single?.options.filter((option) =>
    isPendingUserInputOptionSelected(single, question.draft, option.value ?? option.label.trim()),
  );
  // The choices can start below a tall picture, out of sight.
  const jump = useInboxJump();
  const jumps = picture !== null && single !== null && !task;
  return (
    <Framed
      jump={jumps ? jump : undefined}
      // The card runs on under the page, and its last row stays in view above the reply box.
      pinned={
        review?.pr ? (
          <InboxPullRequestMerge
            review={review}
            pr={review.pr}
            approve={answerable ? approve : null}
          />
        ) : pictured ? (
          <View className="h-[60px] flex-row items-center gap-3 rounded-b-[20px] border border-border bg-subtle pl-4 pr-2.5">
            <AppText textRole="body" numberOfLines={1} className="min-w-0 flex-1">
              {picked?.map((option) => recommendedOption(option).label).join(", ")}
            </AppText>
            <InboxAnswerButton question={question} />
          </View>
        ) : null
      }
      {...props}
      talk={openTime ? undefined : talk}
      facts={
        <FactsAndReport report={forkInboxBriefingOf(detail, entry)}>
          <TalkFacts before={talk.before}>
            {calendar ? (
              <View className="flex-row items-center gap-1.5">
                <SymbolView name="clock" size={13} tintColorClassName="accent-foreground-muted" />
                <AppText textRole="footnote" className="text-foreground-muted">
                  {gt`${{ count: calendar.minutes }} min`}
                </AppText>
              </View>
            ) : null}
            <InboxFactLine
              due={single?.forkReportDue}
              facts={single ? facts : undefined}
              nowMs={nowMs}
            />
          </TalkFacts>
        </FactsAndReport>
      }
      renderReply={(onHeight) =>
        calendar && openTime ? (
          <InboxTimeSheet
            calendar={calendar}
            times={times}
            window={openTime}
            disabled={!answerable}
            onSelect={setOpenTime}
            onHeight={onHeight}
          />
        ) : question.draftKey && thread ? (
          <InboxReplyBox
            thread={thread}
            bot={bot}
            draftKey={question.draftKey}
            ready={(typed !== "" || files > 0) && !blocked}
            disabled={talks ? !canOperate : !answerable}
            onStop={talk.onStop}
            onHeightChange={onHeight}
            onSend={question.reply}
          />
        ) : (
          <InboxMessageReply
            entry={entry}
            bot={bot}
            draftKey={messageDraftKey(entry, talks ? item : null)}
            talk={talks ? talk : undefined}
            onSent={props.onClosed}
            onHeight={onHeight}
          />
        )
      }
    >
      {props.notice}
      {text ? <Brief text={text} before={talk.before} {...question.place} /> : null}
      {picture ? (
        <View className="mb-3.5 overflow-hidden rounded-2xl">{markdown(picture)}</View>
      ) : null}
      <InboxItemError entry={entry} />
      {review ? (
        <>
          {/* Its bot wrote these without knowing T3 shows the pull request and its Merge. */}
          {single && !review.target.named ? (
            <InboxUnseenOptions bot={bot} options={single.options} />
          ) : null}
          <InboxEarlierVersions item={item} bot={bot} nowMs={nowMs} />
          <InboxPullRequestCard review={review} open={review.pr !== null} />
        </>
      ) : calendar ? (
        <InboxCalendar
          // Another version starts from its own times, on its own days.
          key={single?.id}
          calendar={calendar}
          times={times}
          nowMs={nowMs}
          disabled={!answerable}
          selected={openTime}
          onSelect={setOpenTime}
          onWrite={(windows, labels) => {
            inboxActions.offerTimes(entry, item, windows, labels);
            props.onClosed();
          }}
        />
      ) : task && single?.forkPreparedAction ? (
        <ForkPreparedAction
          threadRef={threadRef}
          requestId={item.requestId}
          question={single}
          page={{ disabled: !answerable, onDone: () => question.finish(true) }}
        />
      ) : task && single ? (
        <InboxTaskCard
          question={single}
          outcome={question.outcome}
          onOutcome={(value) =>
            appAtomRegistry.update(inboxOutcomesAtom, (outcomes) => ({
              ...outcomes,
              [question.outcomeKey]: value,
            }))
          }
          disabled={!answerable || blocked}
          onDone={() => question.finish(true)}
          onHandBack={() => question.finish(false)}
        />
      ) : (
        <View className="gap-3" onLayout={({ nativeEvent }) => jump.setPlace(nativeEvent.layout.y)}>
          {request.questions.map((asked) => (
            <InboxQuestionCard
              key={asked.id}
              question={question}
              asked={asked}
              images={images}
              openEnded={pictured}
            >
              {single === null && asked.allowCustomAnswer !== false ? (
                <View className="px-4 pb-3">
                  <AppTextInput
                    accessibilityLabel={gt`Other answer for ${{ header: asked.header }}`}
                    placeholder={gt`Write your own answer`}
                    value={question.drafts[asked.id]?.customAnswer ?? ""}
                    editable={answerable}
                    onChangeText={(value) => question.type(asked.id, value)}
                  />
                </View>
              ) : null}
              {signIn ? (
                <View className="px-4 pb-4 pt-2">
                  <ForkInboxSignIn
                    threadRef={threadRef}
                    requestId={item.requestId}
                    questionId={asked.id}
                    instanceId={signIn}
                  />
                </View>
              ) : single && !pictured ? (
                <InboxAnswerRow question={question} />
              ) : null}
            </InboxQuestionCard>
          ))}
          {single === null ? (
            <View className="flex-row justify-end">
              <Button
                size="compact"
                tone="primary"
                label={gt`Submit answers`}
                disabled={!question.ready}
                onPress={question.submit}
              />
            </View>
          ) : null}
        </View>
      )}
      {(single?.forkRevision ?? 0) > 1 && !review && !calendar ? (
        <View className="px-1 pt-2">
          <ForkPriorAnswers
            disabled={!answerable}
            environmentId={environmentId}
            threadId={threadId}
            request={request}
          />
        </View>
      ) : null}
      {review ? null : <InboxEarlierVersions item={item} bot={bot} nowMs={nowMs} />}
      {stopped ? (
        <AppText textRole="footnote" className="px-1 pt-3 text-foreground-muted">
          {gt`This question can no longer be answered here. Open the thread.`}
        </AppText>
      ) : null}
      {images.viewer}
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
  props: OpenPage & {
    readonly detail: ForkInboxItemResult | null;
    readonly item: ForkInboxDraftItem | ForkInboxSecretItem | null;
  },
) {
  const { entry, item, bots, nowMs, detail } = props;
  const gt = useGT();
  const { environmentId, threadId } = entry;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { workspaceRoot } = useWorkspaceRoot({ environmentId, threadId });
  const { colors } = useControlTheme();
  const bot = bots.name(forkInboxBotKey(entry));
  const draft = item?.type === "comma_draft" ? item : null;
  const secret = item?.type === "secret_request" ? item : null;
  const about = detail?.talks === true ? draft : null;
  const talk = useTalk(props, draft, detail, messageDraftKey(entry, about));
  const asks = draft?.draftStatus === "open" && !talk.working ? draft.forkQuestion : undefined;
  const context = asks?.forkContext ?? draft?.forkContext ?? secret?.reason;
  return (
    <Framed
      {...props}
      talk={talk}
      facts={
        <TalkFacts before={talk.before}>
          <InboxFactLine due={entry.due} facts={entry} nowMs={nowMs} />
        </TalkFacts>
      }
      renderReply={(onHeight) => (
        <InboxMessageReply
          entry={entry}
          bot={bot}
          draftKey={messageDraftKey(entry, about)}
          talk={about ? talk : undefined}
          onSent={props.onClosed}
          onHeight={onHeight}
          {...(draft
            ? { write: (reply: string) => forkBotDraftClarificationMessage(draft, reply) }
            : {})}
        />
      )}
    >
      {props.notice}
      {context?.trim() ? (
        <Brief
          text={context}
          before={asks ? null : talk.before}
          environmentId={environmentId}
          threadId={threadId}
          workspaceRoot={workspaceRoot}
        />
      ) : null}
      <InboxItemError entry={entry} />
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
          threadId={draft.threadId}
          environmentId={environmentId}
          projectedItem={projected(draft)}
          page={{
            before: talk.before?.text ?? null,
            held: talk.working,
            onSend: (action) => {
              inboxActions.sendDraft(entry, draft, action);
              props.onClosed();
            },
          }}
        />
      ) : secret ? (
        <SecretRequestCard
          threadId={secret.threadId}
          environmentId={environmentId}
          projectedItem={projected(secret)}
          iconColor={colors["--color-icon-subtle"]}
          forkPage={{
            onAnswered: props.onClosed,
            header: (
              <View className="flex-row items-center gap-2">
                <InboxKindIcon category="access" />
                <AppText textRole="body" className="min-w-0 flex-1 font-t3-medium">
                  {secret.label}
                </AppText>
              </View>
            ),
          }}
        />
      ) : (
        <View className={`${QUESTION_CARD} flex-row items-center gap-3 px-4 py-3`}>
          <AppText textRole="body" className="min-w-0 flex-1">
            {gt`This waits for you in the bot's thread.`}
          </AppText>
          <Button
            size="compact"
            tone="primary"
            label={gt`Open thread`}
            onPress={() => props.go.openThread({ environmentId, threadId })}
          />
        </View>
      )}
      {draft ? <InboxEarlierDrafts item={draft} bot={bot} nowMs={nowMs} /> : null}
    </Framed>
  );
}

/** A draft that was settled without sending it. It stays in Comma as it was. */
function SettledDraft(
  props: Omit<OpenPage, "entry" | "notice" | "onClosed" | "actions" | "menus"> &
    Partial<Pick<OpenPage, "actions" | "menus">> & {
      readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
      readonly item: ForkInboxDraftItem;
    },
) {
  const { entry, item, bots } = props;
  const { environmentId, threadId } = entry;
  const { workspaceRoot } = useWorkspaceRoot({ environmentId, threadId });
  const kinds = useInboxKinds();
  const bot = bots.name(forkInboxBotKey(entry));
  const talk = useTalk(props, item, null, messageDraftKey(entry, item));
  return (
    <InboxPageFrame
      bot={bot}
      kind={kinds(entry.category).one}
      title={entry.title}
      {...(props.actions ? { actions: props.actions } : {})}
      {...(props.menus ? { menus: props.menus } : {})}
      version={props.version}
      onBack={props.onBack}
      talk={talk.block}
      raised={talk.open}
      renderReply={(onHeight) => (
        <InboxMessageReply
          entry={entry}
          bot={bot}
          draftKey={messageDraftKey(entry, item)}
          talk={talk}
          onHeight={onHeight}
        />
      )}
      renderFloating={props.toast}
    >
      {item.forkContext ? (
        <View className="px-1 pb-3.5">
          <QuestionMarkdown
            value={item.forkContext}
            environmentId={environmentId}
            threadId={threadId}
            workspaceRoot={workspaceRoot}
          />
        </View>
      ) : null}
      <InboxSettledDraftCard entry={entry} item={item} />
    </InboxPageFrame>
  );
}

function ClosedQuestion(
  props: Omit<OpenPage, "entry" | "notice" | "onClosed"> & {
    readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
    readonly item: ForkInboxQuestionItem;
    readonly detail: ForkInboxItemResult;
    readonly trailing?: ReactNode;
  },
) {
  const { entry, item, bots, nowMs, go } = props;
  const { environmentId, threadId } = entry;
  const { workspaceRoot } = useWorkspaceRoot({ environmentId, threadId });
  const kinds = useInboxKinds();
  const bot = bots.name(forkInboxBotKey(entry));
  const question = item.questions[0];
  const talked = item.forkTalk ? item : null;
  const talk = useTalk(props, item, null, messageDraftKey(entry, talked));
  const review = useInboxPullRequest(entry, item);
  return (
    <InboxPageFrame
      talk={talk.block}
      raised={talk.open}
      bot={bot}
      kind={kinds(entry.category).one}
      title={entry.title}
      actions={props.actions}
      menus={props.menus}
      trailing={props.trailing}
      version={props.version}
      onBack={props.onBack}
      renderReply={(onHeight) => (
        <InboxMessageReply
          entry={entry}
          bot={bot}
          draftKey={messageDraftKey(entry, talked)}
          talk={talked ? talk : undefined}
          onHeight={onHeight}
        />
      )}
      renderFloating={(bottom) => props.toast(bottom)}
      facts={
        <FactsAndReport report={forkInboxBriefingOf(props.detail, entry)}>
          {item.forkExpired ? (
            <InboxFactLine
              due={question?.forkReportDue}
              facts={question?.forkFacts}
              nowMs={nowMs}
              expired
            />
          ) : null}
        </FactsAndReport>
      }
    >
      {question?.forkContext ? (
        <View className="px-1 pb-3.5">
          <QuestionMarkdown
            value={question.forkContext}
            environmentId={environmentId}
            threadId={threadId}
            workspaceRoot={workspaceRoot}
          />
        </View>
      ) : null}
      <InboxClosedCard
        entry={entry}
        item={item}
        bot={bot}
        nowMs={nowMs}
        onShowInChat={(itemId) => go.showInChat({ ...entry, startedThreadId: undefined }, itemId)}
      />
      {review ? (
        <View className="pt-3.5">
          <InboxPullRequestCard review={review} open={false} />
        </View>
      ) : null}
    </InboxPageFrame>
  );
}

/** An entry from the history, which can be taken back. */
function PastItem({ id }: { readonly id: string }) {
  const gt = useGT();
  const m = useMessages();
  const { nowMs } = useForkInbox();
  const page = usePage(nowMs);
  const { rows, pending } = useForkInboxHistory();
  const [undoing, setUndoing] = useState(false);
  const entry = rows.find((row) => forkInboxEntryId(row) === id) ?? null;
  const { data: detail } = useForkInboxItem(entry);
  const canOperate = useEnvironmentScope(
    entry?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const kinds = useInboxKinds();
  const item = detail?.item;
  const bot = entry ? page.bots.name(forkInboxBotKey(entry)) : gt`History`;
  if (entry && detail && item?.type === "user_input_request") {
    const { canTakeBack } = forkInboxClosing(item, { bot, fromHistory: true, m });
    const undo = () => {
      setUndoing(true);
      void inboxActions.takeBackAnswer(entry, item).finally(() => setUndoing(false));
    };
    return (
      <ClosedQuestion
        {...page}
        entry={entry}
        item={item}
        detail={detail}
        menus={[]}
        // A word says what this does where an arrow alone would not.
        {...(canTakeBack && Platform.OS === "ios"
          ? {
              actions: [],
              trailing: (
                <Toolbar.Button
                  label={gt`Undo`}
                  accessibilityLabel={gt`Undo`}
                  disabled={!canOperate || undoing}
                  separateBackground
                  onPress={undo}
                />
              ),
            }
          : {
              actions: canTakeBack
                ? [
                    {
                      icon: "arrow.uturn.backward",
                      accessibilityLabel: gt`Undo`,
                      disabled: !canOperate || undoing,
                      onPress: undo,
                    },
                  ]
                : [],
            })}
        version={JSON.stringify([id, canTakeBack, canOperate, undoing])}
      />
    );
  }
  if (entry && item?.type === "comma_draft" && item.forkSettledAs)
    return <SettledDraft {...page} entry={entry} item={item} version={id} />;
  return (
    <InboxPageFrame
      bot={bot}
      kind={entry ? kinds(entry.category).one : ""}
      title={entry?.title ?? ""}
      version={id}
      onBack={page.onBack}
      renderFloating={(bottom) => page.toast(bottom)}
      renderReply={
        entry
          ? (onHeight) => <InboxMessageReply entry={entry} bot={bot} onHeight={onHeight} />
          : undefined
      }
    >
      {entry && item?.type === "comma_draft" ? (
        <CommaDraftCard
          threadId={item.threadId}
          environmentId={entry.environmentId}
          projectedItem={projected(item)}
        />
      ) : pending || (entry && !detail) ? (
        <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
      ) : null}
    </InboxPageFrame>
  );
}
