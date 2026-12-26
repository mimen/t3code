import { LegendList } from "@legendapp/list/react-native";
import { forkInboxBriefingHistory } from "@t3tools/client-runtime/state/fork-inbox-briefings";
import {
  forkInboxBotKey,
  forkInboxEntryId,
  matchesForkInboxSearch,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxHistoryDays,
  type ForkInboxOutcomeLabel,
  forkInboxOutcomeLabels,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useForkInbox, useForkInboxHistory, useInboxBots } from "../../state/fork-inbox-list";
import { InboxKindIcon, InboxReportIcon } from "./InboxFacts";
import { InboxHeading, InboxLine } from "./InboxRow";
import { InboxToast } from "./InboxToast";
import { useInboxNavigation } from "./useInboxNavigation";

const ICONS: Record<ForkInboxOutcomeLabel["icon"], AppSymbolName> = {
  check: "checkmark.circle",
  minus: "minus.circle",
  hourglass: "hourglass",
  send: "paperplane",
};
const TONES = {
  done: ["text-adaptive-emerald-700-300", "accent-adaptive-emerald-700-300"],
  quiet: ["text-foreground-muted", "accent-foreground-muted"],
  late: ["text-danger-foreground", "accent-danger-foreground"],
} as const;

/** What closed lately, newest first, under the day it closed. */
export function InboxHistoryScreen() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const { navigation, openPastReports } = useInboxNavigation();
  const [search, setSearch] = useState("");
  const { rows, briefings, pending } = useForkInboxHistory();
  const { nowMs } = useForkInbox();
  const bots = useInboxBots();
  const outcomeOf = forkInboxOutcomeLabels(m);
  const words = search.trim();
  const shown = [...rows, ...briefings.map(forkInboxBriefingHistory)]
    .sort((left, right) => right.closedAt.localeCompare(left.closedAt))
    .filter(
      (row) => words === "" || matchesForkInboxSearch(row, bots.name(forkInboxBotKey(row)), words),
    );
  const lines = forkInboxHistoryDays(shown, { nowMs, locale, yesterday: true, m }).flatMap(
    ({ day, entries }) => [
      { id: `day:${day}`, day, count: entries.length },
      ...entries.map((entry) => ({ id: forkInboxEntryId(entry), entry })),
    ],
  );
  return (
    <>
      <AppBar
        title={gt`History`}
        onBack={() => navigation.goBack()}
        search={{
          value: search,
          onChangeText: setSearch,
          placeholder: gt`Search history`,
          mode: "inline",
          compactToolbar: false,
        }}
      />
      <ScreenContent>
        {lines.length === 0 ? (
          <View className="flex-1 items-center justify-center bg-screen">
            {pending ? (
              <AppActivityIndicator
                colorClassName="accent-icon-muted"
                accessibilityLabel={gt`Loading history…`}
              />
            ) : (
              <AppText className="text-foreground-muted">
                {words ? gt`No results` : gt`Nothing closed yet.`}
              </AppText>
            )}
          </View>
        ) : (
          <LegendList
            data={lines}
            keyExtractor={(line) => line.id}
            getItemType={(line) => ("entry" in line ? "entry" : "day")}
            estimatedItemSize={56}
            recycleItems
            renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
            contentInsetAdjustmentBehavior="automatic"
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            className="bg-screen"
            contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
            renderItem={({ item: line }) => {
              if (!("entry" in line)) return <InboxHeading label={line.day} count={line.count} />;
              const { entry } = line;
              const { label, icon, tone } = outcomeOf(entry.outcome);
              const [text, accent] = TONES[tone];
              const bot = bots.name(forkInboxBotKey(entry));
              return (
                <RowPressable
                  accessibilityRole="button"
                  accessibilityLabel={[entry.title, bot, label].join(", ")}
                  className="active:bg-subtle"
                  onPress={() =>
                    entry.type === "report"
                      ? openPastReports(entry)
                      : navigation.navigate("ForkInboxItem", { item: line.id, past: true })
                  }
                >
                  <InboxLine
                    icon={
                      entry.type === "report" ? (
                        <InboxReportIcon />
                      ) : (
                        <InboxKindIcon category={entry.category} via={entry.via} />
                      )
                    }
                    title={entry.title}
                    subtitle={bot}
                    end={
                      <View className="flex-row items-center gap-1">
                        <SymbolView
                          name={ICONS[icon]}
                          size={14}
                          weight="medium"
                          tintColorClassName={accent}
                        />
                        <AppText textRole="footnote" className={text}>
                          {label}
                        </AppText>
                      </View>
                    }
                  />
                </RowPressable>
              );
            }}
          />
        )}
        <InboxToast bottom={insets.bottom + 16} />
      </ScreenContent>
    </>
  );
}
