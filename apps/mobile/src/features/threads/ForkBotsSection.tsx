import {
  type BotGroupView,
  type BotNotice,
  type BotSectionRow,
  botAsksDue,
  botRowAsks,
  botRowOwed,
  resolveBotsSection,
} from "@t3tools/client-runtime/state/fork-bots-section";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { part, plural, useGT } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { useForkBotsLookup } from "../../state/forkBots";
import { ForkBotIcon } from "./forkBotIcon";
import {
  type ThreadListV2BotsListItem,
  toggleBotGroup,
  toggleBotsSection,
  useBotsSectionState,
} from "./forkBotsListItem";

type Lookup = ReturnType<typeof useForkBotsLookup>;
type Pane = "screen" | "sidebar";

const NOTICE_DOT_CLASS = {
  asking: "bg-warning-foreground",
  replied: "bg-adaptive-sky-600-400",
  failed: "bg-danger-foreground",
} satisfies Record<BotNotice, string>;

/** Every bot, quiet ones dimmed, with each group folded to its lead until opened. */
export const ForkBotsSection = memo(function ForkBotsSection(props: {
  readonly item: ThreadListV2BotsListItem;
  readonly pane?: Pane;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
}) {
  const { collapsed, openGroups } = useBotsSectionState();
  const lookup = useForkBotsLookup(props.item.threads);
  const nowMs = useNowMinuteMs();
  const section = resolveBotsSection(props.item.threads, {
    expanded: !collapsed,
    showAll: true,
    routeThreadKey: null,
    nowMs,
    grouping: lookup,
    expandedGroups: openGroups,
  });
  const pane = props.pane ?? "screen";
  return (
    <View className="pb-2">
      <BotsHeader
        collapsed={collapsed}
        needsYou={section.needsYouCount}
        working={section.working}
        pane={pane}
      />
      {section.entries.map((entry) =>
        entry.kind === "group-header" ? (
          <BotLine
            key={`group:${entry.group.name}`}
            pane={pane}
            title={entry.group.label}
            bot={lookup(entry.group.iconThread)}
            group={entry.group}
            onPress={() => toggleBotGroup(entry.group.name)}
          />
        ) : entry.kind === "row" ? (
          <BotRow
            key={`${entry.row.thread.environmentId}:${entry.row.thread.id}`}
            row={entry.row}
            lookup={lookup}
            nowMs={nowMs}
            pane={pane}
            onSelectThread={props.onSelectThread}
          />
        ) : null,
      )}
    </View>
  );
});

function BotsHeader(props: {
  readonly collapsed: boolean;
  readonly needsYou: number;
  readonly working: boolean;
  readonly pane: Pane;
}) {
  const gt = useGT();
  const sidebarPane = props.pane === "sidebar";
  const tone = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: !props.collapsed }}
      accessibilityLabel={gt`${plural(
        { count: props.needsYou },
        {
          one: part`Bots, ${{ count: props.needsYou }} needs you`,
          other: part`Bots, ${{ count: props.needsYou }} need you`,
        },
      )}`}
      className={cn("min-h-8 flex-row items-center gap-2", sidebarPane ? "px-3" : "px-5")}
      onPress={toggleBotsSection}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text className={cn("min-w-0 flex-1 text-xs font-t3-medium", tone)} numberOfLines={1}>
        {gt({ context: "thread list section" })`Bots`}
      </Text>
      {props.working ? <AppActivityIndicator size="small" colorClassName="accent-icon" /> : null}
      {props.needsYou > 0 ? (
        <Text className={cn("shrink-0 text-xs tabular-nums", tone)}>{props.needsYou}</Text>
      ) : null}
      <Chevron open={!props.collapsed} />
    </Pressable>
  );
}

function BotRow(props: {
  readonly row: BotSectionRow<EnvironmentThreadShell>;
  readonly lookup: Lookup;
  readonly nowMs: number;
  readonly pane: Pane;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
}) {
  const { row, nowMs } = props;
  const { thread, state, group } = row;
  const unseen = hasUnseenCompletion(thread);
  return (
    <BotLine
      pane={props.pane}
      title={group?.label ?? thread.title}
      status={thread.botReport?.status}
      bot={props.lookup(thread)}
      group={group}
      inGroup={row.inGroup}
      gutter={row.gutter}
      bold={state !== "quiet" || unseen}
      dimmed={row.dimmed && !unseen}
      asks={botRowAsks(state, thread, nowMs)}
      owed={botRowOwed(state, thread)}
      due={botAsksDue(thread, nowMs)}
      notice={state === "asking" || state === "replied" || state === "failed" ? state : null}
      working={state === "working"}
      onPress={() => props.onSelectThread(thread)}
    />
  );
}

/** One line of the section: a bot's row, or a group row standing for its members while folded. */
function BotLine(props: {
  readonly pane: Pane;
  readonly title: string;
  readonly status?: string | undefined;
  readonly bot: ReturnType<Lookup>;
  readonly group?: BotGroupView<EnvironmentThreadShell> | undefined;
  readonly inGroup?: boolean;
  readonly gutter?: boolean;
  readonly bold?: boolean;
  readonly dimmed?: boolean;
  readonly asks?: number;
  readonly owed?: number;
  readonly due?: boolean;
  readonly notice?: BotNotice | null;
  readonly working?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { group } = props;
  const folded = group !== undefined && !group.open;
  const asks = folded ? group.asks : (props.asks ?? 0);
  const owed = folded ? group.owed : (props.owed ?? 0);
  const due = folded ? group.due : props.due === true;
  const notices = folded ? group.notices : props.notice ? [props.notice] : [];
  const working = folded ? group.working : props.working === true;
  const quietGroup = folded && notices.length === 0 && asks + owed === 0 && !working;
  const sidebarPane = props.pane === "sidebar";
  return (
    <Pressable
      accessibilityRole="button"
      className={cn(
        "min-h-11 flex-row items-center gap-2.5 py-1.5",
        sidebarPane ? "px-3" : "px-5",
        props.inGroup && (sidebarPane ? "pl-8" : "pl-10"),
      )}
      onPress={props.onPress}
      style={({ pressed }) => ({
        opacity: pressed ? 0.6 : props.dimmed === true || quietGroup ? 0.55 : 1,
      })}
    >
      {group === undefined ? (
        props.gutter ? (
          <View className="w-3" />
        ) : null
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={group.name}
          accessibilityState={{ expanded: group.open }}
          hitSlop={12}
          onPress={() => toggleBotGroup(group.name)}
        >
          <Chevron open={group.open} />
        </Pressable>
      )}
      <ForkBotIcon bot={props.bot} />
      <View className="min-w-0 flex-1">
        <Text
          className={cn("text-base text-foreground", (props.bold ?? !quietGroup) && "font-t3-bold")}
          numberOfLines={1}
        >
          {props.title}
        </Text>
        {props.status ? (
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {props.status}
          </Text>
        ) : null}
      </View>
      {asks > 0 ? (
        <CountPill
          due={due}
          label={gt`${plural(
            { count: asks },
            {
              one: part`${{ count: asks }} decision waiting on you`,
              other: part`${{ count: asks }} decisions waiting on you`,
            },
          )}`}
        >
          {asks}
        </CountPill>
      ) : null}
      {owed > 0 ? (
        <CountPill
          outlined
          due={due && asks === 0}
          label={gt`${plural(
            { count: owed },
            {
              one: part`${{ count: owed }} to-do only you can do`,
              other: part`${{ count: owed }} to-dos only you can do`,
            },
          )}`}
        >
          {owed}
        </CountPill>
      ) : null}
      {!folded && props.notice === "failed" ? (
        <Text className="text-xs font-t3-medium text-danger-foreground">
          {gt({ context: "thread status" })`Failed`}
        </Text>
      ) : (
        notices.map((notice, index) => (
          <View
            // oxlint-disable-next-line react/no-array-index-key -- dots carry no identity of their own
            key={index}
            className={cn("size-2 rounded-full", NOTICE_DOT_CLASS[notice])}
          />
        ))
      )}
      {working ? <AppActivityIndicator size="small" colorClassName="accent-icon" /> : null}
    </Pressable>
  );
}

function CountPill(props: {
  readonly label: string;
  readonly due: boolean;
  readonly outlined?: boolean;
  readonly children: number;
}) {
  return (
    <View
      accessible
      accessibilityLabel={props.label}
      className={cn(
        "h-5 min-w-5 items-center justify-center rounded-full px-1.5",
        props.outlined
          ? props.due
            ? "border border-warning-foreground"
            : "border border-border"
          : props.due
            ? "bg-warning-foreground/20"
            : "bg-subtle-strong",
      )}
    >
      <Text
        className={cn(
          "text-xs font-t3-medium tabular-nums",
          props.due ? "text-warning-foreground" : "text-foreground-muted",
        )}
      >
        {props.children}
      </Text>
    </View>
  );
}

function Chevron(props: { readonly open: boolean }) {
  return (
    <SymbolView
      name="chevron.down"
      size={12}
      tintColorClassName="accent-foreground-muted"
      type="monochrome"
      style={{ transform: [{ rotate: props.open ? "0deg" : "-90deg" }] }}
    />
  );
}
