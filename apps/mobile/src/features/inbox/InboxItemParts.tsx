import { useAtomValue } from "@effect/atom-react";
import type { ForkInboxTalkItem } from "@t3tools/client-runtime/state/fork-inbox-exchange";
import {
  type ForkInboxBriefingEntry,
  forkInboxBriefingId,
} from "@t3tools/client-runtime/state/fork-inbox-briefings";
import {
  forkInboxClosing,
  type ForkInboxDraftItem,
  type ForkInboxQuestionItem,
  forkInboxStamp,
  forkInboxVersions,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import {
  type ForkInboxEntry,
  type ForkInboxHistoryEntry,
  forkInboxVersionId,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
import { recommendedOption } from "@t3tools/client-runtime/work-log/thread-feed";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { cn } from "../../lib/cn";
import { inboxActions, inboxSession, useForkInbox } from "../../state/fork-inbox-list";
import { useEnvironmentScope } from "../../state/session";
import { AnswerButton, QUESTION_CARD, QuestionBody } from "../threads/ForkQuestionCard";
import { useCalendarWords } from "./InboxCalendar";
import { InboxKindIcon, useInboxTime } from "./InboxFacts";
import { InboxPill } from "./InboxRow";
import { useInboxNavigation } from "./useInboxNavigation";

export function InboxItemError({
  entry,
}: {
  readonly entry: Parameters<typeof forkInboxVersionId>[0];
}) {
  const error = useAtomValue(inboxSession.stateAtom, (state) =>
    state.errors.get(forkInboxVersionId(entry)),
  );
  return error ? (
    <AppText accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
      {error}
    </AppText>
  ) : null;
}

/** Floats over the page and leads to what is further down. */
export function InboxJumpButton(props: {
  readonly label: string;
  /** It counts what waits for the user. */
  readonly counts?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <View pointerEvents="box-none" className="items-center">
      <GlassSurface style={{ borderRadius: 22 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.label}
          className="min-h-11 flex-row items-center gap-2 px-5 py-1 active:opacity-60"
          onPress={props.onPress}
        >
          <SymbolView
            name="arrow.down"
            size={15}
            weight="medium"
            tintColorClassName="accent-foreground"
          />
          <AppText
            textRole="footnote"
            className={cn(
              "font-t3-medium tabular-nums",
              props.counts && "text-adaptive-indigo-600-300",
            )}
          >
            {props.label}
          </AppText>
        </Pressable>
      </GlassSurface>
    </View>
  );
}

/** From a question to the newest report that names it, unread or past. */
export function InboxReportLink({ report }: { readonly report: ForkInboxBriefingEntry }) {
  const { briefings } = useForkInbox();
  const { openPastReports, openReportOver } = useInboxNavigation();
  const id = forkInboxBriefingId(report);
  const unread = briefings.some((briefing) => forkInboxBriefingId(briefing) === id);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={report.report}
      hitSlop={12}
      className="ml-auto shrink flex-row items-center gap-1 active:opacity-60"
      onPress={() => (unread ? openReportOver(id) : openPastReports(report, id))}
    >
      <SymbolView
        name="doc.text"
        size={13}
        weight="medium"
        tintColorClassName="accent-primary-text"
      />
      <AppText
        textRole="footnote"
        numberOfLines={1}
        className="shrink font-t3-medium text-primary-text"
      >
        {report.report}
      </AppText>
    </Pressable>
  );
}

export function useInboxStamp(nowMs: number) {
  const m = useMessages();
  const locale = useLocale();
  const formatTime = useInboxTime();
  return (iso: string) => forkInboxStamp(iso, { nowMs, locale, formatTime, m });
}

function HistoryLine(props: { readonly by: string; readonly at: string; readonly text: string }) {
  return (
    <View className="py-2">
      <View className="flex-row justify-between gap-3">
        <AppText textRole="footnote" numberOfLines={1} className="shrink text-foreground-muted">
          {props.by}
        </AppText>
        <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
          {props.at}
        </AppText>
      </View>
      <AppText selectable textRole="body">
        {props.text}
      </AppText>
    </View>
  );
}

function Versions(props: {
  readonly item: ForkInboxQuestionItem;
  readonly bot: string;
  readonly nowMs: number;
}) {
  const stamp = useInboxStamp(props.nowMs);
  return forkInboxVersions(props.item, useMessages()).map(({ id, at, text }) => (
    <HistoryLine key={id} by={props.bot} at={at ? stamp(at) : ""} text={text} />
  ));
}

function Fold(props: { readonly label: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View className="px-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-[44px] flex-row items-center gap-1.5 self-start active:opacity-60"
        onPress={() => setOpen(!open)}
      >
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={10}
          weight="semibold"
          tintColorClassName="accent-foreground-muted"
        />
        <AppText textRole="footnote" className="text-foreground-muted">
          {props.label}
        </AppText>
      </Pressable>
      {open ? props.children : null}
    </View>
  );
}

/** How a message read before its bot rewrote it. */
export function InboxEarlierDrafts(props: {
  readonly item: ForkInboxDraftItem;
  readonly bot: string;
  readonly nowMs: number;
}) {
  const stamp = useInboxStamp(props.nowMs);
  const drafts = props.item.forkTalk?.drafts ?? [];
  const gt = useGT();
  if (drafts.length === 0) return null;
  return (
    <Fold label={gt`Earlier versions`}>
      {drafts.map((draft) => (
        <HistoryLine key={draft.draftId} by={props.bot} at={stamp(draft.at)} text={draft.text} />
      ))}
    </Fold>
  );
}

/** What a bot has to know before it can finish a draft. Its answer goes to the bot, not the draft. */
export function InboxDraftQuestion(props: {
  readonly question: OrchestrationV2UserInputQuestion;
  readonly disabled: boolean;
  readonly onAnswer: (words: string) => void;
}) {
  const question = { ...props.question, multiSelect: props.question.multiSelect ?? false };
  const [draft, setDraft] = useState<PendingUserInputDraftAnswer | undefined>(undefined);
  const answer = buildPendingUserInputAnswers([question], draft ? { [question.id]: draft } : {})?.[
    question.id
  ];
  const words = Array.isArray(answer) ? answer.join(", ") : answer;
  const ready = !props.disabled && typeof words === "string" && words.trim() !== "";
  return (
    <View className={QUESTION_CARD}>
      <QuestionBody
        question={question}
        draft={draft}
        disabled={props.disabled}
        stopped={false}
        onSelect={(value) =>
          setDraft((current) => togglePendingUserInputOptionSelection(question, current, value))
        }
        renderPreview={() => null}
      />
      <View className="mt-2 min-h-[60px] flex-row items-center justify-end border-t border-border bg-subtle px-2.5 py-2">
        <AnswerButton
          sending={false}
          answered={ready}
          ready={ready}
          onPress={() => ready && props.onAnswer(words)}
        />
      </View>
    </View>
  );
}

/** How its bot read the words that closed an item, and the way back. */
function SettledAs(props: {
  readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
  readonly item: ForkInboxTalkItem;
}) {
  const { entry, item } = props;
  const gt = useGT();
  const [undoing, setUndoing] = useState(false);
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  return (
    <View className="flex-row items-center gap-2 border-b border-border py-2.5 pl-4 pr-2.5">
      <SymbolView
        name="checkmark.circle"
        size={18}
        weight="medium"
        tintColorClassName="accent-adaptive-emerald-600-400"
      />
      <View className="min-w-0 flex-1">
        <AppText textRole="footnote" className="text-foreground-muted">
          {gt({ context: "followed by how the bot understood the user" })`Settled as`}
        </AppText>
        <AppText selectable textRole="body" className="font-t3-medium">
          {item.forkSettledAs}
        </AppText>
      </View>
      <InboxPill
        large
        label={gt`Undo`}
        disabled={!canOperate || undoing}
        onPress={() => {
          setUndoing(true);
          void inboxActions.undoSettled(entry, item).finally(() => setUndoing(false));
        }}
      />
    </View>
  );
}

export function InboxSettledDraftCard(props: {
  readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
  readonly item: ForkInboxDraftItem;
}) {
  const { item } = props;
  const gt = useGT();
  return (
    <View className={QUESTION_CARD}>
      <SettledAs {...props} />
      <View className="gap-2 px-4 py-3">
        <View className="flex-row items-center gap-2">
          <InboxKindIcon category="message" via={item.platform} />
          <AppText textRole="footnote" numberOfLines={1} className="flex-1 text-foreground-muted">
            {item.recipientName}
          </AppText>
          <AppText textRole="footnote" className="text-foreground-muted">{gt`Not sent`}</AppText>
        </View>
        <AppText selectable textRole="body" className="text-foreground-muted">
          {item.text}
        </AppText>
      </View>
    </View>
  );
}

/** The wordings a request had before this one. */
export function InboxEarlierVersions(props: {
  readonly item: ForkInboxQuestionItem;
  readonly bot: string;
  readonly nowMs: number;
}) {
  const gt = useGT();
  if (!props.item.forkPriorQuestions?.length) return null;
  return (
    <Fold label={gt`Earlier versions`}>
      <Versions {...props} />
    </Fold>
  );
}

/** What a bot offered to pick from, where the page has its own way to do it. */
export function InboxUnseenOptions(props: {
  readonly bot: string;
  readonly options: ForkInboxQuestionItem["questions"][number]["options"];
}) {
  const gt = useGT();
  if (props.options.length === 0) return null;
  return (
    <Fold label={gt`Options from ${{ bot: props.bot }}`}>
      {props.options.map((option) => (
        <View key={option.label} className="pb-2">
          <AppText selectable textRole="footnote">
            {option.label}
          </AppText>
          <AppText selectable textRole="footnote" className="text-foreground-muted">
            {option.description}
          </AppText>
        </View>
      ))}
    </Fold>
  );
}

/** What a request that is over asked, and what was chosen. `children` close the card. */
export function InboxClosedAnswer(props: {
  readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
  readonly item: ForkInboxQuestionItem;
  readonly bot: string;
  readonly children?: ReactNode;
}) {
  const { item, bot } = props;
  const m = useMessages();
  const question = item.questions[0];
  const { chosen, options, typed } = forkInboxClosing(item, {
    bot,
    fromHistory: true,
    m,
    clock: useCalendarWords(),
  });
  const done = item.status === "completed";
  const option = (label: string, picked: boolean): ReactNode => (
    <View
      key={label}
      className={cn(
        "flex-row items-center gap-3 py-[7px]",
        picked ? "mx-2 rounded-xl bg-adaptive-emerald-500-a12-a16 pl-2.5 pr-2" : "pl-11 pr-4",
      )}
    >
      {picked ? (
        <SymbolView
          name="checkmark"
          size={14}
          weight="medium"
          tintColorClassName="accent-adaptive-emerald-600-400"
        />
      ) : null}
      <AppText
        textRole="body"
        className={cn("shrink", picked ? "font-t3-medium" : "text-foreground-muted")}
      >
        {label}
      </AppText>
    </View>
  );
  return (
    <View className={cn(QUESTION_CARD, !props.children && "pb-2.5")}>
      {item.forkSettledAs ? <SettledAs entry={props.entry} item={item} /> : null}
      <View className="flex-row items-start gap-2 px-4 pb-1.5 pt-3.5">
        <View className="h-[23px] justify-center">
          <SymbolView
            name={done ? "checkmark.circle" : "minus.circle"}
            size={18}
            weight="medium"
            tintColorClassName={
              done ? "accent-adaptive-emerald-600-400" : "accent-foreground-muted"
            }
          />
        </View>
        <AppText selectable textRole="body" className="min-w-0 flex-1 font-t3-medium">
          {question?.question}
        </AppText>
      </View>
      {options.map((candidate) =>
        option(
          recommendedOption(candidate).label,
          chosen.includes(candidate.value ?? candidate.label),
        ),
      )}
      {done ? typed.map((answer) => option(answer, true)) : null}
      {props.children}
    </View>
  );
}

/** A request that is over: how it ended, what was chosen, and every version it went through. */
export function InboxClosedCard(props: {
  readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
  readonly item: ForkInboxQuestionItem;
  readonly bot: string;
  readonly nowMs: number;
  readonly onShowInChat: (itemId: string) => void;
}) {
  const { item, bot, nowMs } = props;
  const gt = useGT();
  const m = useMessages();
  const stamp = useInboxStamp(nowMs);
  const { ending } = forkInboxClosing(item, {
    bot,
    fromHistory: true,
    m,
    clock: useCalendarWords(),
  });
  return (
    <InboxClosedAnswer entry={props.entry} item={item} bot={bot}>
      <View className="mt-2.5 border-t border-border px-4 pb-1.5 pt-2.5">
        <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
          {gt`History`}
        </AppText>
        <Versions item={item} bot={bot} nowMs={nowMs} />
        {ending ? <HistoryLine by={ending.by} at={stamp(ending.at)} text={ending.text} /> : null}
        {item.forkWork ? (
          <HistoryLine by={bot} at={stamp(item.forkWork.at)} text={item.forkWork.summary} />
        ) : null}
        {item.forkReopenedAs ? (
          <HistoryLine
            by={gt`You`}
            at={stamp(DateTime.formatIso(item.updatedAt))}
            text={gt`Took it back. It was asked again.`}
          />
        ) : null}
      </View>
      <View className="min-h-[60px] flex-row items-center justify-between border-t border-border bg-subtle px-2.5 py-2">
        <Pressable
          accessibilityRole="button"
          className="min-h-[44px] flex-row items-center gap-1.5 px-2.5 active:opacity-60"
          onPress={() => props.onShowInChat(item.id)}
        >
          <SymbolView
            name="arrow.up.right"
            size={13}
            weight="medium"
            tintColorClassName="accent-foreground-muted"
          />
          <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
            {gt`Show in chat`}
          </AppText>
        </Pressable>
        {item.forkWork ? (
          <InboxPill
            large
            label={gt`Open work`}
            onPress={() => props.onShowInChat(item.forkWork!.itemId)}
          />
        ) : null}
      </View>
    </InboxClosedAnswer>
  );
}
