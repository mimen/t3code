import {
  forkInboxBotKey,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
  matchesForkInboxSearch,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxHistoryDays,
  type ForkInboxOutcomeLabel,
  forkInboxOutcomeLabels,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import { msg } from "gt-i18n";
import { useLayoutEffect, useState } from "react";
import { List, ListDataSource, type ListRenderers, Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { useForkInboxHistory, useForkInboxView, useInboxBots } from "../../state/forkInboxList.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { useListBottomPadding } from "../../ui/forkBottomInsets.ts";
import { Icon } from "../../ui/Icon.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { InboxKindIcon } from "./InboxFacts.tsx";
import { InboxHeading, InboxLine } from "./InboxRow.tsx";
import { useInboxNavigation } from "./useInboxNavigation.ts";

const ICONS: Record<ForkInboxOutcomeLabel["icon"], string> = {
  check: "checkmark.circle",
  minus: "minus.circle",
  hourglass: "hourglass",
  send: "paperplane",
};

type Rows = {
  day: { readonly day: string; readonly count: number };
  entry: { readonly entry: ForkInboxHistoryEntry; readonly bot: string };
};
const renderers: ListRenderers<Rows> = {
  day: ({ item }) => <InboxHeading label={item.data.day} count={item.data.count} />,
  entry: ({ item }) => <HistoryRow {...item.data} />,
};

function HistoryRow({ entry, bot }: Rows["entry"]) {
  const m = useMessages();
  const theme = useTheme();
  const { openPast } = useInboxNavigation();
  const { label, icon, tone } = forkInboxOutcomeLabels(m)(entry.outcome);
  const color = { done: theme.done, quiet: theme.muted, late: theme.danger }[tone];
  return (
    <Pressable onPress={() => openPast(forkInboxEntryId(entry))}>
      <InboxLine
        icon={<InboxKindIcon category={entry.category} via={entry.via} />}
        title={entry.title}
        subtitle={bot}
        end={
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name={ICONS[icon]} size={14} color={color} />
            <Text fontSize={14} color={color}>
              {label}
            </Text>
          </View>
        }
      />
    </Pressable>
  );
}

/** fork: inbox. What closed lately, newest first, under the day it closed. */
export function InboxHistoryScreen() {
  const m = useMessages();
  const theme = useTheme();
  const locale = useFormattingLocale();
  const insets = useSafeArea("left", "right");
  const bottom = useListBottomPadding(16);
  const [query, setQuery] = useState("");
  const { rows: closed, pending } = useForkInboxHistory();
  const { nowMs } = useForkInboxView();
  const bots = useInboxBots();
  const [rows] = useState(
    () =>
      new ListDataSource<Rows>({
        isContentEqualByType: {
          day: (left, right) =>
            left.data.day === right.data.day && left.data.count === right.data.count,
          entry: (left, right) =>
            left.data.entry === right.data.entry && left.data.bot === right.data.bot,
        },
      }),
  );
  const words = query.trim();
  const shown = closed.filter(
    (row) => words === "" || matchesForkInboxSearch(row, bots.name(forkInboxBotKey(row)), words),
  );
  const days = forkInboxHistoryDays(shown, { nowMs, locale, yesterday: true, m });
  // The native list owns its rows outside React, so each render hands it the current ones.
  useLayoutEffect(() => {
    rows.replaceData(
      days.flatMap(({ day, entries }) => [
        { type: "day" as const, key: `day:${day}`, data: { day, count: entries.length } },
        ...entries.map((entry) => ({
          type: "entry" as const,
          key: forkInboxEntryId(entry),
          data: { entry, bot: bots.name(forkInboxBotKey(entry)) },
        })),
      ]),
    );
  });
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: m(msg("History")) }}
        search={{ placeholder: m(msg("Search history")), onChange: setQuery }}
      />
      <List
        dataSource={rows}
        renderers={renderers}
        estimatedItemSize={56}
        contentPadding={{ left: insets.left, right: insets.right, top: 0, bottom }}
        layout={{ flex: 1 }}
      />
      {shown.length === 0 ? (
        <View
          isUserInteractionEnabled={false}
          layout={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {pending ? (
            <ActivityIndicator />
          ) : (
            <Text fontSize={16} color={theme.muted}>
              {words ? m(msg("No results")) : m(msg("Nothing closed yet."))}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}
