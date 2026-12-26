import type { StaticScreenProps } from "@react-navigation/native";
import {
  forkInboxBotKey,
  forkInboxEntryId,
  forkInboxVersionId,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkToday,
  forkTodayAgenda,
  forkTodayReply,
  isTodayTab,
  TODAY_TABS,
  type TodayLine,
  type TodayPage,
  type TodayTab,
} from "@t3tools/client-runtime/state/fork-today";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useThreadShell } from "../../state/entities";
import { useForkInbox, useInboxBots } from "../../state/fork-inbox-list";
import { useEnvironmentScope } from "../../state/session";
import { QUESTION_CARD } from "../threads/forkQuestionPlaces";
import { useCalendarWords } from "./InboxCalendar";
import { InboxKindIcon } from "./InboxFacts";
import { InboxItemError } from "./InboxItemParts";
import { InboxFilterPill } from "./InboxListControls";
import { InboxPageFrame } from "./InboxPageFrame";
import { InboxMessageReply } from "./InboxReplyBox";
import { InboxLine, InboxPill } from "./InboxRow";
import { InboxToast } from "./InboxToast";
import { useInboxNavigation } from "./useInboxNavigation";

type Section = TodayPage["sections"][number];

export function TodayScreen({ route }: StaticScreenProps<{ readonly view?: string } | undefined>) {
  const gt = useGT();
  const { navigation } = useInboxNavigation();
  const view = route.params?.view;
  const tab = isTodayTab(view) ? view : "overview";
  const page = forkToday(useForkInbox(), tab);
  const { source } = page;
  const thread = useThreadShell(source ?? null);
  const canOperate = useEnvironmentScope(
    source?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const editor = useRef<ComposerEditorHandle | null>(null);
  const { bottom } = useSafeAreaInsets();
  const reply = canOperate && thread ? source : undefined;
  const labels: Record<TodayTab, string> = {
    overview: gt`Overview`,
    people: gt`People`,
    projects: gt`Projects`,
    slipping: gt`Falling behind`,
  };
  return (
    <InboxPageFrame
      bot={gt`Today`}
      kind={page.date}
      version={JSON.stringify([page.date, reply && forkInboxVersionId(reply)])}
      onBack={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate("Home"))}
      actions={
        reply
          ? [
              {
                icon: "arrow.uturn.backward",
                accessibilityLabel: gt`Reply to Today`,
                onPress: () => editor.current?.focus(),
              },
            ]
          : []
      }
      renderReply={
        reply
          ? (onHeight) => (
              <InboxMessageReply
                key={forkInboxVersionId(reply)}
                bot={gt`Today`}
                entry={reply}
                editorRef={editor}
                onHeight={onHeight}
                write={(message) => forkTodayReply(reply, message)}
              />
            )
          : undefined
      }
      renderFloating={(height) => <InboxToast bottom={Math.max(height, bottom)} />}
    >
      <View accessibilityRole="tablist" className="flex-row flex-wrap gap-2 pb-3.5 pt-1">
        {TODAY_TABS.map((id) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === id }}
            className="min-h-[44px] justify-center"
            onPress={() => navigation.navigate("ForkInboxToday", { view: id })}
          >
            <InboxFilterPill selected={id === tab}>
              <AppText
                textRole="footnote"
                className={cn("font-t3-medium", id !== tab && "text-foreground-muted")}
              >
                {labels[id]}
              </AppText>
            </InboxFilterPill>
          </Pressable>
        ))}
      </View>
      {source ? <InboxItemError entry={source} /> : null}
      <View key={JSON.stringify([page.date, tab])} style={{ paddingBottom: reply ? 0 : bottom }}>
        <Briefing page={page} tab={tab} />
      </View>
    </InboxPageFrame>
  );
}

function Briefing({ page, tab }: { readonly page: TodayPage; readonly tab: TodayTab }) {
  const gt = useGT();
  const empty = {
    people: gt`No one listed as waiting.`,
    projects: gt`No projects in today's briefing.`,
    slipping: gt`Nothing is falling behind.`,
  };
  const status = {
    unavailable: gt`Could not reach every machine.`,
    pending: gt`Waiting for the briefing.`,
    empty: gt`No briefing yet.`,
    ready: !page.sections.length && tab !== "overview" ? empty[tab] : undefined,
    loading: undefined,
  }[page.state];
  return (
    <>
      <View className="gap-1 px-1">
        {tab === "overview" && page.headline ? (
          <>
            <AppText accessibilityRole="header" textRole="title" className="font-t3-medium">
              {page.headline}
            </AppText>
            {page.summary ? (
              <AppText textRole="body" className="text-foreground-muted">
                {page.summary}
              </AppText>
            ) : null}
            {page.updated ? (
              <AppText
                textRole="footnote"
                className="tabular-nums text-foreground-muted"
              >{gt`Updated at ${{ time: page.updated }}`}</AppText>
            ) : null}
            {page.change ? <AppText textRole="body">{page.change}</AppText> : null}
          </>
        ) : null}
        {page.state === "loading" ? (
          <AppActivityIndicator
            className="my-4"
            colorClassName="accent-icon"
            accessibilityLabel={gt`Loading Today…`}
          />
        ) : null}
        {status ? (
          <AppText textRole="body" className="text-foreground-muted">
            {status}
          </AppText>
        ) : null}
      </View>
      {page.sections.map((section) => (
        <View
          key={JSON.stringify([section.kind, section.title])}
          className={section.kind === "priority" ? "mt-3.5" : "mt-6"}
        >
          {section.kind === "list" ? (
            <AppText
              accessibilityRole="header"
              textRole="headline"
              className="mb-2 px-1 font-t3-medium"
            >
              {section.title}
            </AppText>
          ) : null}
          <View className={section.kind === "priority" ? QUESTION_CARD : "gap-4 px-1"}>
            {section.lines.map((line, index) => (
              <View
                key={line.id}
                className={cn(
                  section.kind === "priority" && "px-4 py-3",
                  section.kind === "priority" && index > 0 && "border-t border-border",
                )}
              >
                <Insight
                  line={line}
                  kind={section.kind}
                  primary={section.kind === "priority" && index === 0}
                />
              </View>
            ))}
          </View>
        </View>
      ))}
      {tab === "overview" ? <Agenda page={page} /> : null}
    </>
  );
}

function Insight({
  line,
  kind,
  primary,
}: {
  readonly line: TodayLine;
  readonly kind: Section["kind"];
  readonly primary: boolean;
}) {
  const gt = useGT();
  const { openEntryOver, openThread } = useInboxNavigation();
  const [expanded, setExpanded] = useState(false);
  const { entries, thread, done } = line;
  const focus = kind === "focus";
  const single =
    entries.length === 1 && !expanded && !thread && !line.missing ? entries[0] : undefined;
  const open = entries.length ? (
    <InboxPill
      fullTarget
      primary={primary}
      label={
        expanded
          ? gt`Hide items`
          : entries.length > 1
            ? gt`Open ${{ count: entries.length }} items`
            : single?.type === "draft"
              ? gt`Read draft`
              : gt`Review`
      }
      accessibilityLabel={
        expanded ? gt`Hide items for ${{ title: line.title }}` : gt`Open ${{ title: line.title }}`
      }
      onPress={() => (single ? openEntryOver(forkInboxEntryId(single)) : setExpanded(!expanded))}
    />
  ) : thread ? (
    <InboxPill
      fullTarget
      primary={primary && !done}
      label={gt`Open thread`}
      onPress={() => openThread(thread)}
    />
  ) : null;
  const beside = kind === "priority" && !!single;
  return (
    <View>
      <View className="flex-row items-start gap-3">
        {done ? (
          <View className="h-[23px] justify-center">
            <SymbolView
              name="checkmark"
              size={16}
              weight="semibold"
              tintColorClassName="accent-adaptive-emerald-600-400"
            />
          </View>
        ) : !focus ? (
          <View className="h-[23px] justify-center">
            <InboxKindIcon
              size={16}
              via={single?.via}
              category={line.kind === "draft" ? "message" : line.kind}
            />
          </View>
        ) : null}
        <View className="min-w-0 flex-1 gap-1">
          {focus && line.project ? (
            <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
              {line.project}
            </AppText>
          ) : null}
          <AppText
            textRole={focus ? "headline" : "body"}
            className={cn("font-t3-medium", done && "text-foreground-muted line-through")}
          >
            {line.title}
          </AppText>
          {!done && line.why ? (
            <AppText
              textRole={focus ? "body" : "footnote"}
              className={focus ? undefined : "text-foreground-muted"}
            >
              {line.why}
            </AppText>
          ) : null}
          {!done && line.due ? (
            <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
              {line.due}
            </AppText>
          ) : null}
          {line.missing > 0 ? (
            <AppText
              textRole="footnote"
              className="text-foreground-muted"
            >{gt`Some linked items are unavailable.`}</AppText>
          ) : null}
          {open && !beside ? <View className="mt-1 flex-row flex-wrap gap-2">{open}</View> : null}
        </View>
        {open && beside ? <View className="self-center">{open}</View> : null}
      </View>
      {expanded && entries.length > 0 ? <LinkedItems line={line} /> : null}
    </View>
  );
}

function LinkedItems({ line }: { readonly line: TodayLine }) {
  const gt = useGT();
  const bots = useInboxBots();
  const { openEntryOver, openThread } = useInboxNavigation();
  const { thread } = line;
  return (
    <View className="mt-3 overflow-hidden rounded-2xl border border-border">
      {line.entries.map((entry, i) => {
        const id = forkInboxEntryId(entry);
        const bot = bots.name(forkInboxBotKey(entry));
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[entry.title, bot, entry.talk?.waitingSince && gt`Waiting on bot`]
              .filter(Boolean)
              .join(", ")}
            key={id}
            onPress={() => openEntryOver(id)}
            className={cn("active:bg-subtle", i > 0 && "border-t border-border")}
          >
            <InboxLine
              icon={<InboxKindIcon category={entry.category} via={entry.via} />}
              title={entry.title}
              subtitle={bot}
              end={
                entry.talk?.waitingSince ? (
                  <AppActivityIndicator
                    size="small"
                    colorClassName="accent-icon-muted"
                    accessibilityLabel={gt`Waiting on bot`}
                  />
                ) : null
              }
              trailing={
                <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
              }
            />
          </Pressable>
        );
      })}
      {thread ? (
        <Pressable
          accessibilityRole="button"
          className="min-h-[44px] justify-center border-t border-border px-5 active:bg-subtle"
          onPress={() => openThread(thread)}
        >
          <AppText
            textRole="footnote"
            className="font-t3-medium text-primary-text"
          >{gt`Open thread`}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

function Agenda({ page }: { readonly page: TodayPage }) {
  const gt = useGT();
  const agenda = forkTodayAgenda(page, useCalendarWords());
  return (
    <>
      {agenda ? (
        <View className="mt-6 gap-3 px-1">
          <AppText
            accessibilityRole="header"
            textRole="headline"
            className="font-t3-medium"
          >{gt`Schedule`}</AppText>
          <View
            className="gap-1.5"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <View className="flex-row">
              {agenda.ticks.map(({ at, label, align }) => (
                <View key={at} style={{ flex: align === "center" ? 1 : 0.5, alignItems: align }}>
                  <AppText className="text-3xs text-foreground-muted tabular-nums">{label}</AppText>
                </View>
              ))}
            </View>
            <View className="flex-row rounded-md bg-subtle" style={{ height: agenda.height }}>
              {agenda.ticks.slice(1).map(({ at }, i) => (
                <View key={at} className={cn("flex-1", i > 0 && "border-l border-border")} />
              ))}
              {agenda.events.map((event) => (
                <View
                  key={event.id}
                  className="absolute h-4 min-w-0.5 rounded"
                  style={{
                    left: event.left,
                    width: event.width,
                    top: event.top,
                    backgroundColor: event.color,
                  }}
                />
              ))}
              {agenda.now && (
                <View
                  className="absolute -inset-y-0.5 w-0.5 bg-danger-foreground"
                  style={{ left: agenda.now }}
                >
                  <View className="absolute -left-0.5 -top-0.5 size-1.5 rounded-full bg-danger-foreground" />
                </View>
              )}
            </View>
          </View>
          {agenda.events.map((event) => (
            <View key={event.id} accessible className="flex-row gap-2.5">
              <View className="w-1 rounded-full" style={{ backgroundColor: event.color }} />
              <View className="flex-1">
                <AppText
                  textRole="body"
                  className={cn("font-t3-medium", event.ended && "text-foreground-muted")}
                >
                  {event.title}
                </AppText>
                <AppText
                  textRole="footnote"
                  className={cn(
                    "tabular-nums",
                    event.current ? "font-t3-medium text-primary-text" : "text-foreground-muted",
                  )}
                >
                  {event.range}
                </AppText>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {page.upcoming.length ? (
        <View className="mt-6 gap-3 px-1">
          <AppText
            accessibilityRole="header"
            textRole="headline"
            className="font-t3-medium"
          >{gt`Coming up`}</AppText>
          {page.upcoming.map((event) => (
            <View key={JSON.stringify(event)} className="flex-row items-center gap-3.5">
              <View className="min-h-11 min-w-11 items-center justify-center rounded-[14px] border border-border bg-card px-1">
                <AppText textRole="caption" className="text-foreground-muted">
                  {event.weekday}
                </AppText>
                <AppText textRole="body" className="font-t3-medium tabular-nums">
                  {event.day}
                </AppText>
              </View>
              <AppText textRole="body" className="flex-1 font-t3-medium">
                {event.title}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}
