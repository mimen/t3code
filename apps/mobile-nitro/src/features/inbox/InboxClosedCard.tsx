import type { ForkInboxTalkItem } from "@t3tools/client-runtime/state/fork-inbox-exchange";
import type {
  ForkInboxEntry,
  ForkInboxHistoryEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxClosing,
  type ForkInboxDraftItem,
  type ForkInboxQuestionItem,
  forkInboxStamp,
  forkInboxVersions,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import {
  buildPendingUserInputAnswers,
  type PendingUserInputDraftAnswer,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
import { recommendedOption } from "@t3tools/client-runtime/work-log/thread-feed";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-i18n";
import { type ReactNode, useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { inboxActions } from "../../state/forkInboxList.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useCalendarWords } from "./InboxCalendar.tsx";
import { InboxCard, InboxCardTitle, InboxFootAction } from "./InboxCard.tsx";
import { AnswerButton, QuestionBody } from "../thread/ForkQuestionCard.tsx";
import { InboxKindIcon, useInboxTime } from "./InboxFacts.tsx";
import { InboxPill } from "./InboxRow.tsx";

function useStamp(nowMs: number) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const formatTime = useInboxTime();
  return (iso: string) => forkInboxStamp(iso, { nowMs, locale, formatTime, m });
}

function HistoryLine(props: { readonly by: string; readonly at: string; readonly text: string }) {
  const theme = useTheme();
  return (
    <View layout={{ paddingVertical: 8 }}>
      <View layout={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
        <Text fontSize={14} color={theme.muted} numberOfLines={1} layout={{ flexShrink: 1 }}>
          {props.by}
        </Text>
        <Text fontSize={14} color={theme.muted}>
          {props.at}
        </Text>
      </View>
      <Text fontSize={16} lineHeight={23} color={theme.foreground} numberOfLines={0}>
        {props.text}
      </Text>
    </View>
  );
}

function Versions(props: {
  readonly item: ForkInboxQuestionItem;
  readonly bot: string;
  readonly nowMs: number;
}) {
  const stamp = useStamp(props.nowMs);
  return forkInboxVersions(props.item, useMessages()).map(({ id, at, text }) => (
    <HistoryLine key={id} by={props.bot} at={at ? stamp(at) : ""} text={text} />
  ));
}

function Fold(props: { readonly label: string; readonly children: ReactNode }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        onPress={() => setOpen(!open)}
        layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}
      >
        <Icon name={open ? "chevron.down" : "chevron.right"} size={10} color={theme.muted} />
        <Text fontSize={14} color={theme.muted}>
          {props.label}
        </Text>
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
  const m = useMessages();
  const stamp = useStamp(props.nowMs);
  const drafts = props.item.forkTalk?.drafts ?? [];
  if (drafts.length === 0) return null;
  return (
    <Fold label={m(msg("Earlier versions"))}>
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
    <InboxCard
      footerEnd
      footer={
        <AnswerButton
          sending={false}
          answered={ready}
          ready={ready}
          onPress={() => ready && props.onAnswer(words)}
        />
      }
    >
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
    </InboxCard>
  );
}

/** How its bot read the words that closed an item, and the way back. */
function SettledAs(props: {
  readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
  readonly item: ForkInboxTalkItem;
}) {
  const { entry, item } = props;
  const m = useMessages();
  const theme = useTheme();
  const [undoing, setUndoing] = useState(false);
  const canOperate = useEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope);
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 16,
        paddingRight: 10,
        paddingVertical: 10,
      }}
    >
      <Icon name="checkmark.circle" size={18} color={theme.online} />
      <View layout={{ flex: 1 }}>
        <Text fontSize={14} color={theme.muted}>
          {m(msg({ context: "followed by how the bot understood the user" })`Settled as`)}
        </Text>
        <Text
          fontSize={16}
          lineHeight={23}
          fontWeight="medium"
          color={theme.foreground}
          numberOfLines={0}
        >
          {item.forkSettledAs ?? ""}
        </Text>
      </View>
      <Button
        compact
        tone="secondary"
        label={m(msg("Undo"))}
        disabled={!canOperate || undoing}
        onPress={() => {
          setUndoing(true);
          void inboxActions.undoSettled(entry, item).finally(() => setUndoing(false));
        }}
      />
    </View>
  );
}

/** A draft that was settled without sending it. It stays in Comma as it was. */
export function InboxSettledDraftCard(props: {
  readonly entry: ForkInboxEntry | ForkInboxHistoryEntry;
  readonly item: ForkInboxDraftItem;
}) {
  const { item } = props;
  const m = useMessages();
  const theme = useTheme();
  return (
    <InboxCard>
      <SettledAs {...props} />
      <View layout={{ height: 1 }} style={{ background: theme.border }} />
      <View layout={{ gap: 8, paddingHorizontal: 16, paddingVertical: 12 }}>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <InboxKindIcon category="message" via={item.platform} />
          <Text fontSize={14} color={theme.muted} numberOfLines={1} layout={{ flex: 1 }}>
            {item.recipientName}
          </Text>
          <Text fontSize={14} color={theme.muted}>
            {m(msg("Not sent"))}
          </Text>
        </View>
        <Text fontSize={16} lineHeight={23} color={theme.muted} numberOfLines={0}>
          {item.text}
        </Text>
      </View>
    </InboxCard>
  );
}

/** The wordings a request had before this one. */
export function InboxEarlierVersions(props: {
  readonly item: ForkInboxQuestionItem;
  readonly bot: string;
  readonly nowMs: number;
}) {
  const m = useMessages();
  if (!props.item.forkPriorQuestions?.length) return null;
  return (
    <Fold label={m(msg("Earlier versions"))}>
      <Versions {...props} />
    </Fold>
  );
}

/** What a bot offered to pick from, where the page has its own way to do it. */
export function InboxUnseenOptions(props: {
  readonly bot: string;
  readonly options: ForkInboxQuestionItem["questions"][number]["options"];
}) {
  const m = useMessages();
  const theme = useTheme();
  if (props.options.length === 0) return null;
  return (
    <Fold label={m(msg`Options from ${{ bot: props.bot }}`)}>
      {props.options.map((option) => (
        <View key={option.label} layout={{ paddingBottom: 8 }}>
          <Text fontSize={14} lineHeight={20} color={theme.foreground} numberOfLines={0}>
            {option.label}
          </Text>
          <Text fontSize={14} lineHeight={20} color={theme.muted} numberOfLines={0}>
            {option.description}
          </Text>
        </View>
      ))}
    </Fold>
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
  const m = useMessages();
  const theme = useTheme();
  const stamp = useStamp(nowMs);
  const question = item.questions[0];
  const { chosen, options, typed, ending } = forkInboxClosing(item, {
    bot,
    fromHistory: true,
    m,
    clock: useCalendarWords(),
  });
  const done = item.status === "completed";
  const option = (label: string, picked: boolean): ReactNode => (
    <View
      key={label}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 7,
        ...(picked
          ? { marginHorizontal: 8, paddingLeft: 10, paddingRight: 8 }
          : { paddingLeft: 44, paddingRight: 16 }),
      }}
      {...(picked
        ? {
            style: {
              background:
                theme.appearance === "dark" ? "rgba(0, 188, 125, 0.16)" : "rgba(0, 188, 125, 0.12)",
              cornerRadius: 12,
            },
          }
        : {})}
    >
      {picked ? <Icon name="checkmark" size={14} color={theme.online} /> : null}
      <Text
        fontSize={16}
        {...(picked ? { fontWeight: "medium" as const } : {})}
        color={picked ? theme.foreground : theme.muted}
        numberOfLines={0}
        layout={{ flex: 1 }}
      >
        {label}
      </Text>
    </View>
  );
  return (
    <InboxCard
      footer={
        <>
          <InboxFootAction
            icon="arrow.up.right"
            label={m(msg("Show in chat"))}
            onPress={() => props.onShowInChat(item.id)}
          />
          {item.forkWork ? (
            <InboxPill
              large
              label={m(msg("Open work"))}
              onPress={() => props.onShowInChat(item.forkWork!.itemId)}
            />
          ) : null}
        </>
      }
    >
      {item.forkSettledAs ? <SettledAs entry={props.entry} item={item} /> : null}
      <View layout={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
        <InboxCardTitle
          icon={
            <Icon
              name={done ? "checkmark.circle" : "minus.circle"}
              size={18}
              color={done ? theme.online : theme.muted}
            />
          }
          title={question?.question ?? ""}
        />
      </View>
      {options.map((candidate) =>
        option(
          recommendedOption(candidate).label,
          chosen.includes(candidate.value ?? candidate.label),
        ),
      )}
      {done ? typed.map((answer) => option(answer, true)) : null}
      <View layout={{ height: 1, marginTop: 10 }} style={{ background: theme.border }} />
      <View layout={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 }}>
        <Text fontSize={14} fontWeight="medium" color={theme.muted}>
          {m(msg("History"))}
        </Text>
        <Versions item={item} bot={bot} nowMs={nowMs} />
        {ending ? <HistoryLine by={ending.by} at={stamp(ending.at)} text={ending.text} /> : null}
        {item.forkWork ? (
          <HistoryLine by={bot} at={stamp(item.forkWork.at)} text={item.forkWork.summary} />
        ) : null}
        {item.forkReopenedAs ? (
          <HistoryLine
            by={m(msg("You"))}
            at={stamp(DateTime.formatIso(item.updatedAt))}
            text={m(msg("Took it back. It was asked again."))}
          />
        ) : null}
      </View>
    </InboxCard>
  );
}
