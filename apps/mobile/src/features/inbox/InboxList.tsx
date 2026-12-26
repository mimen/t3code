import { LegendList } from "@legendapp/list/react-native";
import {
  type ForkInboxLess,
  forkInboxStanding,
} from "@t3tools/client-runtime/state/fork-inbox-atoms";
import {
  forkInboxBriefingId,
  type ForkInboxBriefingLine,
  forkInboxBriefingLines,
  matchesForkInboxBriefing,
} from "@t3tools/client-runtime/state/fork-inbox-briefings";
import {
  type ForkInboxPhoneLine,
  forkInboxPhoneLines,
} from "@t3tools/client-runtime/state/fork-inbox-phone";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxGrouping,
  matchesForkInboxSearch,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import { forkInboxBriefingOpen } from "@t3tools/client-runtime/state/fork-inbox-requests";
import { forkInboxStamp } from "@t3tools/client-runtime/state/fork-inbox-text";
import IconServerOff from "@tabler/icons-react-native/IconServerOff";
import { useFocusEffect } from "@react-navigation/native";
import * as Atom from "effect/reactivity/Atom";
import { useAtom } from "@effect/atom-react";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useCallback, useRef, useState } from "react";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { withUniwind } from "uniwind";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { environmentCatalog } from "../../connection/catalog";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import { inboxActions, inboxAtoms, useForkInbox, useInboxBots } from "../../state/fork-inbox-list";
import { useAtomCommand } from "../../state/use-atom-command";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import { TodayLink } from "./ForkInboxLink";
import { InboxReportIcon, useInboxKinds, useInboxTime } from "./InboxFacts";
import { type InboxFilter, InboxListControls } from "./InboxListControls";
import {
  InboxAside,
  InboxEntryRow,
  InboxFold,
  InboxHeading,
  InboxLine,
  InboxPill,
  InboxReportRow,
} from "./InboxRow";
import { InboxToast } from "./InboxToast";
import { InboxLessRow, InboxUpdateRow } from "./InboxUpdateRow";

/** How the list is grouped, which is also the order the arrows on an entry follow. */
export const inboxGroupingAtom = Atom.make<ForkInboxGrouping>("priority").pipe(Atom.keepAlive);

type Line =
  | ForkInboxPhoneLine
  | { readonly type: "reports"; readonly id: "reports"; readonly count: number }
  | ForkInboxBriefingLine;

const ServerOff = withUniwind(IconServerOff);
/** Everything bots need the user for, in one list. Its host brings the bar and the search. */
export function InboxList(props: {
  readonly search: string;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly initialScrollOffset?: number;
  readonly onScrollOffset?: (offset: number) => void;
  readonly onOpen: (entryId: string) => void;
  /** Null opens every update but the one already in the list. */
  readonly onOpenUpdates: (only: string | null, act?: "reply") => void;
  readonly onOpenReport: (reportId: string) => void;
  readonly onShowInChat: (entry: ForkInboxEntry) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const formatTime = useInboxTime();
  const { width } = useWindowDimensions();
  const { colors } = useControlTheme();
  const inbox = useForkInbox();
  const bots = useInboxBots();
  const kinds = useInboxKinds();
  const [grouping, setGrouping] = useAtom(inboxGroupingAtom);
  const [chosen, setFilter] = useState<InboxFilter>("all");
  const [allReports, setAllReports] = useState(false);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [openAsides, setOpenAsides] = useState<ReadonlySet<string>>(new Set());
  const [snoozing, setSnoozing] = useState<ForkInboxEntry | null>(null);
  const [less, setLess] = useState<ForkInboxLess | null>(null);
  // Opening anything else is moving on.
  useFocusEffect(useCallback(() => () => setLess(null), []));
  const openSwipeable = useRef<SwipeableMethods | null>(null);
  const openOneSwipeable = (methods: SwipeableMethods) => {
    if (openSwipeable.current !== methods) openSwipeable.current?.close();
    openSwipeable.current = methods;
  };
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: (event) => props.onScrollOffset?.(Math.max(0, event.nativeEvent.contentOffset.y)),
    onScrollBeginDrag: () => openSwipeable.current?.close(),
  });
  const retryNow = useAtomCommand(environmentCatalog.retryNow, "environment retry");

  const { nowMs } = inbox;
  const search = props.search.trim();
  const standing = forkInboxStanding(inbox);
  // The Reports chip goes with the last report, and with the requests it sets reports apart from.
  if (chosen === "reports" && inbox.briefings.length === 0) setFilter("all");
  const filter = chosen === "reports" && standing !== "open" ? "all" : chosen;
  const quickOnly = filter === "quick";
  const quick = inbox.open.filter((entry) => entry.quick);
  const visible = (quickOnly ? quick : inbox.open).filter(
    (entry) =>
      search === "" || matchesForkInboxSearch(entry, bots.name(forkInboxBotKey(entry)), search),
  );
  const plain = search === "" && !quickOnly;
  const reports = quickOnly
    ? []
    : inbox.briefings.filter(
        (briefing) =>
          search === "" ||
          matchesForkInboxBriefing(briefing, bots.name(forkInboxBotKey(briefing)), search),
      );
  const reportLines: readonly Line[] =
    search !== "" || filter === "reports"
      ? forkInboxBriefingLines(reports, true).filter(({ type }) => type === "briefing")
      : forkInboxBriefingLines(reports, allReports);
  const lines: readonly Line[] =
    filter === "reports"
      ? reportLines
      : [
          ...forkInboxPhoneLines(inbox, {
            visible,
            grouping,
            searching: search !== "",
            quickOnly,
            unfolded,
            openAsides,
            less,
          }),
          ...(reports.length
            ? [{ type: "reports" as const, id: "reports" as const, count: reports.length }]
            : []),
          ...reportLines,
        ];
  const toggle = (set: typeof setUnfolded, id: string) =>
    set((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const groupLabel = (key: string) => {
    if (key === "other") return gt({ context: "group of single items" })`Other`;
    if (grouping === "kind") return kinds(key).many;
    if (grouping === "bot") return bots.name(key);
    return key === "today" ? gt`Today` : key === "week" ? gt`This week` : gt`Whenever`;
  };

  /** Only the time says it for today. */
  const reachedAt = (at: number) => {
    const iso = new Date(at).toISOString();
    return new Date(at).toDateString() === new Date(nowMs).toDateString()
      ? formatTime(iso)
      : forkInboxStamp(iso, { nowMs, locale, formatTime, m });
  };

  const listKey = JSON.stringify([filter, search, visible.length > 0]);
  const [firstKey] = useState(listKey);

  const renderLine = (line: Line) => {
    switch (line.type) {
      case "group":
        return <InboxHeading label={groupLabel(line.key)} count={line.count} />;
      case "fold":
        return (
          <InboxFold
            label={
              line.open
                ? gt`Show fewer from ${{ bot: bots.name(line.bot) }}`
                : gt`${{ count: line.count }} more from ${{ bot: bots.name(line.bot) }}`
            }
            open={line.open}
            onPress={() => toggle(setUnfolded, line.id)}
          />
        );
      case "entry":
        return (
          <InboxEntryRow
            entry={line.entry}
            bots={bots}
            working={inbox.bots.includes(line.entry)}
            nowMs={nowMs}
            width={width}
            backgroundColor={colors["--color-screen"]}
            onOpen={(entry) => props.onOpen(forkInboxEntryId(entry))}
            onShowInChat={props.onShowInChat}
            onCustomSnooze={setSnoozing}
            onSwipeableWillOpen={openOneSwipeable}
          />
        );
      case "machine":
        return (
          <View className="mb-1 border-b border-border pb-1.5">
            <InboxLine
              icon={<ServerOff size={18} colorClassName="accent-icon-muted" />}
              title={gt`Could not reach ${{ machines: line.machine.names }}`}
              subtitle={
                line.machine.reachedAt === undefined
                  ? ""
                  : gt`Last reached ${{
                      time: reachedAt(line.machine.reachedAt),
                    }}`
              }
              trailing={
                <InboxPill
                  label={gt`Try again`}
                  onPress={() => {
                    for (const environmentId of line.machine.environmentIds)
                      void retryNow(environmentId).then(() =>
                        inboxAtoms.refresh(appAtomRegistry, environmentId),
                      );
                  }}
                />
              }
            />
          </View>
        );
      case "update": {
        const { update } = line;
        return (
          <View className={line.last ? "mb-1 border-b border-border pb-1.5" : undefined}>
            {line.less ? (
              <InboxLessRow less={line.less} onLess={setLess} />
            ) : (
              <InboxUpdateRow
                update={update}
                thumbs="beside"
                backgroundColor={colors["--color-screen"]}
                onPress={() => props.onOpenUpdates(line.id)}
                onReply={() => props.onOpenUpdates(line.id, "reply")}
                onRead={() => inboxActions.acknowledge([update], update.text)}
                onRate={(rating) => {
                  inboxActions.rate(update, rating);
                  setLess(rating === "less" ? { update } : null);
                }}
                onSwipeableWillOpen={openOneSwipeable}
              >
                <InboxLine
                  small
                  icon={
                    <SymbolView
                      name="bubble.left"
                      size={18}
                      weight="medium"
                      tintColorClassName="accent-icon-muted"
                    />
                  }
                  title={update.text}
                  subtitle={bots.name(forkInboxBotKey(update))}
                />
              </InboxUpdateRow>
            )}
          </View>
        );
      }
      case "updates":
        return (
          <Pressable
            accessibilityRole="button"
            className="mb-1 h-11 flex-row items-center gap-2 border-b border-border pl-[52px] pr-5 active:opacity-60"
            onPress={() => props.onOpenUpdates(null)}
          >
            <AppText textRole="footnote" className="flex-1 text-foreground-muted">
              {gt`More updates`}
            </AppText>
            <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
              {String(line.count)}
            </AppText>
            <SymbolView
              name="chevron.right"
              size={11}
              weight="semibold"
              tintColorClassName="accent-foreground-muted"
            />
          </Pressable>
        );
      case "more":
        return (
          <AppText textRole="footnote" className="px-5 py-3 text-foreground-muted">
            {gt`${{ count: line.count }} more are not shown.`}
          </AppText>
        );
      case "reports":
        return <InboxHeading label={gt`Reports`} count={line.count} />;
      case "briefing":
        return (
          <InboxReportRow
            icon={<InboxReportIcon />}
            title={line.briefing.report}
            takeaway={line.briefing.takeaway}
            bot={bots.name(forkInboxBotKey(line.briefing))}
            requests={forkInboxBriefingOpen(line.briefing, inbox.open)}
            onPress={() => props.onOpenReport(forkInboxBriefingId(line.briefing))}
          />
        );
      case "briefings":
        return (
          <InboxFold
            label={line.open ? gt`Show fewer` : gt`${{ count: line.count }} more`}
            open={line.open}
            onPress={() => setAllReports(!line.open)}
          />
        );
      case "aside":
        return (
          <InboxAside
            label={
              line.id === "bots"
                ? gt`Waiting on bots`
                : line.id === "snoozed"
                  ? gt({ context: "sidebar section" })`Snoozed`
                  : gt`Waiting on others`
            }
            count={line.count}
            open={line.open}
            first={line.first}
            onPress={() => toggle(setOpenAsides, line.id)}
          />
        );
    }
  };

  const nothing =
    reports.length > 0 ? null : standing === "loading" ? (
      <AppActivityIndicator
        colorClassName="accent-icon-muted"
        accessibilityLabel={gt`Loading inbox…`}
      />
    ) : standing === "clear" && inbox.briefings.length === 0 ? (
      <>
        <SymbolView
          name="checkmark"
          size={26}
          weight="medium"
          tintColorClassName="accent-adaptive-emerald-600-400"
        />
        <AppText textRole="title" className="font-t3-medium">{gt`Inbox cleared`}</AppText>
      </>
    ) : (standing === "open" || inbox.briefings.length > 0) && visible.length === 0 && !plain ? (
      <AppText className="text-foreground-muted">{gt`No results`}</AppText>
    ) : null;
  const controls = standing === "open" || quickOnly;

  return (
    <View className="flex-1 bg-screen">
      <View style={{ paddingTop: props.topInset }}>
        {search === "" ? <TodayLink /> : null}
        {controls ? (
          <InboxListControls
            total={inbox.open.length}
            quick={quick.length}
            reports={inbox.briefings.length}
            filter={filter}
            onFilter={setFilter}
            grouping={grouping}
            onGrouping={setGrouping}
          />
        ) : null}
      </View>
      {lines.length === 0 ? null : (
        <SwipeableScrollGateProvider enabled={swipeEnabled}>
          <LegendList<Line>
            // A sticky heading that moves up without a scroll stays drawn where it was.
            key={listKey}
            data={lines}
            renderItem={({ item }) => renderLine(item)}
            keyExtractor={(line) => line.id}
            getItemType={(line) => line.type}
            estimatedItemSize={56}
            drawDistance={400}
            recycleItems
            extraData={[nowMs, unfolded, allReports, inbox.open]}
            // Nor does one move down when the row above it grows, as it does for the reasons.
            stickyHeaderIndices={lines.flatMap((line, index) =>
              !less && (line.type === "group" || line.type === "reports") ? [index] : [],
            )}
            renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
            contentInsetAdjustmentBehavior="never"
            initialScrollOffset={listKey === firstKey ? props.initialScrollOffset : 0}
            contentContainerStyle={{ paddingBottom: props.bottomInset }}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={Platform.OS !== "android"}
            style={{ flex: 1 }}
            {...scrollGateHandlers}
            scrollEventThrottle={16}
          />
        </SwipeableScrollGateProvider>
      )}
      {nothing ? (
        <View
          pointerEvents="none"
          className="absolute inset-x-0 items-center justify-center gap-3.5"
          style={{ top: props.topInset + 40, bottom: props.bottomInset }}
        >
          {nothing}
        </View>
      ) : null}
      <InboxToast bottom={props.bottomInset} />
      {snoozing ? (
        <CustomSnoozeSheet
          onClose={() => setSnoozing(null)}
          onSnooze={(until) => void inboxActions.snoozeEntry(snoozing, until)}
        />
      ) : null}
    </View>
  );
}
