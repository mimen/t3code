import {
  forkInboxEntryId,
  forkInboxVersionId,
  type ForkInboxEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkToday,
  forkTodayAgenda,
  forkTodayReply,
  TODAY_TABS,
  type TodayLine,
  type TodayPage,
} from "@t3tools/client-runtime/state/fork-today";
import { msg } from "gt-i18n";
import { useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { useForkInboxView, useInboxBots } from "../../state/forkInboxList.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { useListBottomPadding } from "../../ui/forkBottomInsets.ts";
import { Icon } from "../../ui/Icon.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useThreadContentInsets } from "../thread/embedWidth.ts";
import { useCalendarWords } from "./InboxCalendar.tsx";
import { InboxCard } from "./InboxCard.tsx";
import { InboxKindIcon } from "./InboxFacts.tsx";
import { InboxItemError, InboxMessageReply, InboxNote } from "./InboxPage.tsx";
import { InboxEntryRow, InboxPill } from "./InboxRow.tsx";
import { useInboxNavigation } from "./useInboxNavigation.ts";

const tabs = {
  overview: msg("Overview"),
  people: msg("People"),
  projects: msg("Projects"),
  slipping: msg("Falling behind"),
};

const states = {
  loading: msg("Loading today…"),
  empty: msg("No briefing yet"),
  pending: msg("Waiting for the briefing"),
  unavailable: msg("Couldn’t reach every machine"),
};

const emptyTab = {
  people: msg("No one listed as waiting."),
  projects: msg("No projects in today's briefing."),
  slipping: msg("Nothing is falling behind."),
};

export function TodayScreen() {
  const { view } = useRoute().params as DetailRoutes["ForkToday"];
  const { navigation, openThread } = useInboxNavigation();
  const m = useMessages();
  const theme = useTheme();
  const sides = useThreadContentInsets();
  const bottom = useListBottomPadding(20);
  const inbox = useForkInboxView();
  const page = forkToday(inbox, view);
  const { source } = page;
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: m(msg("Today")), subtitle: page.date }}
        {...(source
          ? {
              actions: {
                items: [
                  { id: "thread", title: m(msg("Show in chat")), systemImage: "text.bubble" },
                ],
                onSelect: () => openThread(source),
              },
            }
          : {})}
      />
      <View layout={{ flex: 1, paddingLeft: sides.left, paddingRight: sides.right }}>
        <ScrollPage
          key={view}
          lazy
          safeArea={false}
          paddingHorizontal={16}
          paddingTop={6}
          paddingBottom={bottom}
          gap={14}
          bottomAccessory={
            source ? (
              <View layout={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
                <InboxMessageReply
                  key={forkInboxVersionId(source)}
                  entry={source}
                  bot={m(msg("Today"))}
                  write={(text) => forkTodayReply(source, text)}
                />
              </View>
            ) : null
          }
        >
          <View key="tabs" layout={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {TODAY_TABS.map((tab) => (
              <Pressable
                key={tab}
                layout={{
                  minHeight: 44,
                  justifyContent: "center",
                  paddingHorizontal: 11,
                  borderWidth: 1,
                }}
                style={{
                  background: view === tab ? theme.secondaryFill : theme.card,
                  borderColor: view === tab ? theme.secondaryFill : theme.border,
                  cornerRadius: 17,
                }}
                onPress={() => navigation.setParams({ view: tab })}
              >
                <Text
                  fontSize={14}
                  fontWeight="medium"
                  color={view === tab ? theme.foreground : theme.muted}
                >
                  {m(tabs[tab])}
                </Text>
              </Pressable>
            ))}
          </View>
          {source ? <InboxItemError key="error" entry={source} /> : null}
          {page.state !== "ready" ? (
            <View key="status" layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {page.state === "loading" ? <ActivityIndicator /> : null}
              <InboxNote>{m(states[page.state])}</InboxNote>
            </View>
          ) : view === "overview" ? (
            <View key="briefing" layout={{ paddingHorizontal: 4, gap: 4 }}>
              <Text fontSize={22} lineHeight={28} fontWeight="medium" color={theme.foreground}>
                {page.headline}
              </Text>
              {page.summary ? (
                <Text fontSize={16} lineHeight={23} color={theme.muted}>
                  {page.summary}
                </Text>
              ) : null}
              {page.updated ? (
                <InboxNote>{m(msg`Updated ${{ time: page.updated }}`)}</InboxNote>
              ) : null}
              {page.change ? <InboxNote>{page.change}</InboxNote> : null}
            </View>
          ) : !page.sections.length ? (
            <InboxNote key="empty">{m(emptyTab[view])}</InboxNote>
          ) : null}
          {page.sections.flatMap(({ title, kind, lines }) => {
            const rows = lines.map((line, index) => {
              const key = JSON.stringify([view, title, line.id]);
              return (
                <View key={key}>
                  {kind === "priority" && index > 0 ? (
                    <View layout={{ height: 1 }} style={{ background: theme.border }} />
                  ) : null}
                  <Insight
                    line={line}
                    nowMs={inbox.nowMs}
                    kind={kind}
                    first={index === 0}
                    expanded={expanded === key}
                    onToggle={() => setExpanded(expanded === key ? null : key)}
                  />
                </View>
              );
            });
            if (kind === "priority") return [<InboxCard key="priority">{rows}</InboxCard>];
            return kind === "focus"
              ? rows
              : [<Heading key={"section:" + title} text={title} />, ...rows];
          })}
          {view === "overview" ? <Agenda key="agenda" page={page} /> : null}
        </ScrollPage>
      </View>
    </View>
  );
}

function Heading({ text }: { readonly text: string }) {
  const theme = useTheme();
  return (
    <Text
      fontSize={19}
      lineHeight={26}
      fontWeight="medium"
      color={theme.foreground}
      layout={{ marginHorizontal: 4 }}
    >
      {text}
    </Text>
  );
}

function Insight(props: {
  readonly line: TodayLine;
  readonly nowMs: number;
  readonly kind: TodayPage["sections"][number]["kind"];
  readonly first: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const { line, expanded, kind } = props;
  const { entries, thread } = line;
  const m = useMessages();
  const theme = useTheme();
  const { navigation, openThread, showInChat } = useInboxNavigation();
  const focus = kind === "focus";
  const priority = kind === "priority";
  const first = priority && props.first && !line.done;
  const open = (entry: ForkInboxEntry) =>
    navigation.push("ForkInboxItem", { item: forkInboxEntryId(entry), fromToday: true });
  const single =
    entries.length === 1 && !thread && !expanded && !line.missing ? entries[0] : undefined;
  const label = single
    ? single.type === "draft"
      ? m(msg("Read draft"))
      : m(msg("Review"))
    : entries.length
      ? expanded
        ? m(msg("Hide items"))
        : entries.length === 1
          ? m(msg("Show details"))
          : m(msg`Open ${{ count: entries.length }} items`)
      : thread
        ? m(msg("Open thread"))
        : null;
  const press = () => {
    if (single) open(single);
    else if (entries.length > 0) props.onToggle();
    else if (thread) openThread(thread);
  };
  const action = label ? (
    <View
      layout={{
        minHeight: 34,
        alignSelf: "flex-start",
        justifyContent: "center",
        paddingHorizontal: 13,
        borderWidth: 1,
      }}
      style={{
        cornerRadius: 17,
        borderColor: first ? theme.primary : theme.border,
        background: first ? theme.primary : theme.card,
      }}
    >
      <Text
        fontSize={14}
        fontWeight="medium"
        color={first ? theme.primaryForeground : theme.foreground}
      >
        {label}
      </Text>
    </View>
  ) : null;
  const beside = priority && single;
  return (
    <View>
      <Pressable
        disabled={!label}
        onPress={press}
        layout={{
          flexDirection: "row",
          alignItems: "flex-start",
          paddingHorizontal: priority ? 15 : 4,
          paddingVertical: 11,
          gap: 12,
        }}
      >
        {!focus || line.done ? (
          <View layout={{ height: 23, justifyContent: "center" }}>
            {line.done ? (
              <Icon name="checkmark.circle.fill" color={theme.done} size={18} />
            ) : (
              <InboxKindIcon category={line.kind === "draft" ? "message" : line.kind} />
            )}
          </View>
        ) : null}
        <View layout={{ flex: 1, gap: 3 }}>
          {focus && line.project ? <InboxNote>{line.project}</InboxNote> : null}
          <Text
            fontSize={focus ? 19 : 16}
            lineHeight={focus ? 26 : 23}
            fontWeight="medium"
            color={line.done ? theme.muted : theme.foreground}
          >
            {line.title}
          </Text>
          {line.why && !line.done ? (
            <Text
              fontSize={focus ? 16 : 14}
              lineHeight={focus ? 23 : 20}
              color={focus ? theme.foreground : theme.muted}
            >
              {line.why}
            </Text>
          ) : null}
          {line.due && !line.done ? (
            <Text color={theme.warning} fontSize={14}>
              {line.due}
            </Text>
          ) : null}
          {line.missing > 0 ? (
            <InboxNote>
              {line.missing === 1
                ? m(msg("One item is unavailable."))
                : m(msg`${{ count: line.missing }} items are unavailable.`)}
            </InboxNote>
          ) : null}
          {action && !beside ? <View layout={{ marginTop: 6 }}>{action}</View> : null}
        </View>
        {beside ? <View layout={{ alignSelf: "center" }}>{action}</View> : null}
      </Pressable>
      {expanded && entries.length ? (
        <RelatedItems line={line} nowMs={props.nowMs} onOpen={open} onShowInChat={showInChat} />
      ) : null}
    </View>
  );
}

function RelatedItems(props: {
  readonly line: TodayLine;
  readonly nowMs: number;
  readonly onOpen: (entry: ForkInboxEntry) => void;
  readonly onShowInChat: (entry: ForkInboxEntry) => void;
}) {
  const bots = useInboxBots();
  const { openThread } = useInboxNavigation();
  const m = useMessages();
  const { thread, entries } = props.line;
  return (
    <View layout={{ paddingBottom: 8 }}>
      {entries.map((entry) => (
        <InboxEntryRow
          key={forkInboxEntryId(entry)}
          entry={entry}
          bots={bots}
          nowMs={props.nowMs}
          onOpen={props.onOpen}
          onShowInChat={props.onShowInChat}
        />
      ))}
      {thread ? (
        <View layout={{ alignSelf: "flex-start", paddingLeft: 16, paddingTop: 6 }}>
          <InboxPill label={m(msg("Open thread"))} onPress={() => openThread(thread)} />
        </View>
      ) : null}
    </View>
  );
}

function Agenda({ page }: { readonly page: TodayPage }) {
  const m = useMessages();
  const theme = useTheme();
  const agenda = forkTodayAgenda(page, useCalendarWords());
  if (!agenda && !page.upcoming.length) return null;
  return (
    <View layout={{ gap: 12 }}>
      {agenda ? (
        <View layout={{ gap: 12 }}>
          <Heading text={m(msg("Schedule"))} />
          <View layout={{ gap: 6 }}>
            <View layout={{ flexDirection: "row" }}>
              {agenda.ticks.map(({ at, label, align }) => (
                <View key={at} layout={{ flex: align === "center" ? 1 : 0.5, alignItems: align }}>
                  <Text fontSize={11} color={theme.muted}>
                    {label}
                  </Text>
                </View>
              ))}
            </View>
            <View
              layout={{ height: agenda.height, flexDirection: "row" }}
              style={{ background: theme.subtle, cornerRadius: 6 }}
            >
              {agenda.ticks.slice(1).map(({ at }, i) => (
                <View key={at} layout={{ flex: 1 }}>
                  {i > 0 ? (
                    <View layout={{ width: 1, flex: 1 }} style={{ background: theme.border }} />
                  ) : null}
                </View>
              ))}
              {agenda.events.map((event) => (
                <View
                  key={event.id}
                  layout={{
                    position: "absolute",
                    left: event.left,
                    width: event.width,
                    minWidth: 2,
                    top: event.top,
                    height: 16,
                  }}
                  style={{ background: event.color, cornerRadius: 4 }}
                />
              ))}
              {agenda.now && (
                <View
                  layout={{ position: "absolute", left: agenda.now, top: -2, bottom: -2, width: 2 }}
                  style={{ background: theme.danger }}
                >
                  <View
                    layout={{ position: "absolute", left: -2, top: -2, width: 6, height: 6 }}
                    style={{ background: theme.danger, cornerRadius: 3 }}
                  />
                </View>
              )}
            </View>
          </View>
          {agenda.events.map((event) => (
            <View key={event.id} layout={{ flexDirection: "row", gap: 10 }}>
              <View layout={{ width: 3 }} style={{ background: event.color, cornerRadius: 2 }} />
              <View layout={{ flex: 1, gap: 2 }}>
                <Text
                  fontSize={16}
                  fontWeight="medium"
                  color={event.ended ? theme.muted : theme.foreground}
                >
                  {event.title}
                </Text>
                <Text fontSize={13} color={event.current ? theme.primaryText : theme.muted}>
                  {event.range}
                </Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {page.upcoming.length ? <Heading text={m(msg("Coming up"))} /> : null}
      {page.upcoming.map((event) => (
        <View
          key={JSON.stringify(event)}
          layout={{ flexDirection: "row", gap: 14, alignItems: "center", paddingHorizontal: 4 }}
        >
          <View
            layout={{
              minWidth: 44,
              minHeight: 46,
              borderWidth: 1,
              alignItems: "center",
              justifyContent: "center",
            }}
            style={{ cornerRadius: 14, borderColor: theme.border, background: theme.card }}
          >
            <Text fontSize={12} color={theme.muted}>
              {event.weekday}
            </Text>
            <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
              {event.day}
            </Text>
          </View>
          <Text
            fontSize={16}
            lineHeight={23}
            fontWeight="medium"
            color={theme.foreground}
            layout={{ flex: 1 }}
          >
            {event.title}
          </Text>
        </View>
      ))}
    </View>
  );
}
