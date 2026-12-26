import {
  forkInboxBotKey,
  type ForkInboxEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import type { InboxBots } from "../../state/fork-inbox-list";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import {
  InboxDue,
  InboxKindIcon,
  InboxQuick,
  InboxWaiting,
  useInboxRequestCount,
} from "./InboxFacts";
import { InboxNews } from "./InboxTalk";
import { useInboxEntryMenu } from "./useInboxEntryMenu";

/** One line of the Inbox, the same for what is open, put off, or closed. */
export function InboxLine(props: {
  readonly icon?: ReactNode;
  readonly title: string;
  /** Beside the title alone, so what is below keeps the whole width. */
  readonly titleEnd?: ReactNode;
  /** What a report says, in one sentence. */
  readonly takeaway?: string;
  readonly subtitle?: string;
  readonly end?: ReactNode;
  readonly below?: ReactNode;
  /** News and notices are quieter than requests. */
  readonly small?: boolean;
  readonly trailing?: ReactNode;
}) {
  // Text this large leaves no room beside the title.
  const stacked = useWindowDimensions().fontScale >= 1.5;
  return (
    <View className="flex-row gap-3 px-5 py-[7px]">
      {props.icon ? (
        <View className={cn("w-5 items-center justify-center", props.small ? "h-5" : "h-[23px]")}>
          {props.icon}
        </View>
      ) : null}
      <View className="min-w-0 flex-1">
        <View className={stacked ? undefined : "flex-row gap-3"}>
          <AppText
            numberOfLines={2}
            textRole={props.small ? "footnote" : "body"}
            className={cn("font-t3-medium text-foreground", !stacked && "min-w-0 flex-1")}
          >
            {props.title}
          </AppText>
          {props.titleEnd}
        </View>
        {props.takeaway ? (
          <AppText textRole="footnote" numberOfLines={3}>
            {props.takeaway}
          </AppText>
        ) : null}
        {props.subtitle ? (
          <AppText textRole="footnote" numberOfLines={1} className="text-foreground-muted">
            {props.subtitle}
          </AppText>
        ) : null}
      </View>
      {props.end || props.below ? (
        <View className="max-w-32 items-end">
          <View className="h-[23px] justify-center">{props.end}</View>
          {props.below}
        </View>
      ) : null}
      {props.trailing ? <View className="justify-center">{props.trailing}</View> : null}
    </View>
  );
}

/** An open entry: tap to open, touch and hold or swipe for the rest. */
export function InboxEntryRow(props: {
  readonly entry: ForkInboxEntry;
  readonly bots: InboxBots;
  readonly nowMs: number;
  /** Its bot has it, or is about to. */
  readonly working?: boolean;
  readonly width: number;
  readonly backgroundColor: string;
  readonly onOpen: (entry: ForkInboxEntry) => void;
  readonly onShowInChat: (entry: ForkInboxEntry) => void;
  readonly onCustomSnooze: (entry: ForkInboxEntry) => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
}) {
  const { entry, bots, nowMs } = props;
  const gt = useGT();
  const menu = useInboxEntryMenu({
    entry,
    bots,
    nowMs,
    onShowInChat: props.onShowInChat,
    onCustomSnooze: props.onCustomSnooze,
    onClosed: () => {},
  });
  const key = `${entry.environmentId}:${entry.threadId}:${entry.key}`;
  const bot = bots.name(forkInboxBotKey(entry));
  const line = (
    <Menu
      shouldOpenOnLongPress
      actions={[
        ...menu.actions,
        ...(menu.dismiss.length
          ? [
              {
                id: "end",
                title: "",
                attributes: { disabled: false },
                displayInline: true,
                subactions: menu.dismiss,
              },
            ]
          : []),
      ]}
      onPressAction={({ nativeEvent }) => menu.run(nativeEvent.event)}
    >
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[entry.title, bot].join(", ")}
        className="active:bg-subtle"
        onPress={() => props.onOpen(entry)}
      >
        <InboxLine
          icon={<InboxKindIcon category={entry.category} via={entry.via} />}
          title={entry.title}
          subtitle={bot}
          end={
            props.working || entry.talk?.waitingSince ? (
              <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            ) : entry.talk?.news ? (
              <InboxNews news={entry.talk.news} />
            ) : entry.due ? (
              <InboxDue due={entry.due} nowMs={nowMs} />
            ) : entry.waiting ? (
              <InboxWaiting waiting={entry.waiting} />
            ) : null
          }
          below={entry.quick ? <InboxQuick /> : null}
        />
      </RowPressable>
    </Menu>
  );
  if (!menu.dismiss.length || !menu.canOperate) return line;
  return (
    <ThreadSwipeable
      threadKey={key}
      resetKey={key}
      threadTitle={entry.title}
      backgroundColor={props.backgroundColor}
      fullSwipeAction="none"
      fullSwipeWidth={props.width}
      listAnimatesLayout
      onDelete={() => menu.run("dismiss")}
      onSwipeableWillOpen={props.onSwipeableWillOpen}
      primaryAction={{
        accessibilityLabel: gt`Dismiss ${{ title: entry.title }}`,
        icon: "xmark",
        label: gt`Dismiss`,
        onPress: () => menu.run("dismiss"),
      }}
      secondaryAction={
        menu.snooze.length
          ? {
              accessibilityLabel: gt`Snooze ${{ title: entry.title }}`,
              icon: "clock",
              label: gt({ context: "verb, snooze the thread" })`Snooze`,
              menu: {
                actions: menu.snooze,
                onPressAction: ({ nativeEvent }) => menu.run(nativeEvent.event),
              },
              onPress: () => {},
            }
          : null
      }
    >
      {() => line}
    </ThreadSwipeable>
  );
}

/** A page a bot wrote: under its own name in the list, under its date among the past ones. */
export function InboxReportRow(props: {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly takeaway: string;
  readonly bot?: string;
  /** How many of its requests are open. */
  readonly requests?: number;
  readonly onPress: () => void;
}) {
  const { onPress, bot, requests = 0, ...line } = props;
  const countLabel = useInboxRequestCount();
  const count = requests > 0 ? countLabel(requests) : undefined;
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, count, props.takeaway, bot].filter(Boolean).join(", ")}
      className="active:bg-subtle"
      onPress={onPress}
    >
      <InboxLine
        {...line}
        {...(bot ? { subtitle: bot } : {})}
        titleEnd={
          count ? (
            <View className="min-h-[23px] justify-center">
              <AppText textRole="footnote" className="tabular-nums text-adaptive-indigo-600-300">
                {count}
              </AppText>
            </View>
          ) : null
        }
      />
    </RowPressable>
  );
}

export function InboxHeading(props: { readonly label: string; readonly count: number }) {
  return (
    <View className="h-[34px] flex-row items-end justify-between bg-screen px-5 pb-1.5">
      <AppText
        accessibilityRole="header"
        textRole="footnote"
        numberOfLines={1}
        className="shrink font-t3-medium text-foreground-muted"
      >
        {props.label}
      </AppText>
      <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
        {String(props.count)}
      </AppText>
    </View>
  );
}

export function InboxFold(props: {
  readonly label: string;
  readonly open: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.open }}
      className="h-11 flex-row items-center justify-between pl-[52px] pr-5 active:opacity-60"
      onPress={props.onPress}
    >
      <AppText textRole="footnote" numberOfLines={1} className="shrink text-foreground-muted">
        {props.label}
      </AppText>
      <SymbolView
        name={props.open ? "chevron.up" : "chevron.down"}
        size={11}
        weight="semibold"
        tintColorClassName="accent-foreground-muted"
      />
    </Pressable>
  );
}

/** What is out of the list for now: a count that opens. */
export function InboxAside(props: {
  readonly label: string;
  readonly count: number;
  readonly open: boolean;
  readonly first: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.label}, ${props.count}`}
      accessibilityState={{ expanded: props.open }}
      className={cn(
        "h-11 flex-row items-center gap-2 px-5 active:opacity-60",
        props.first && "mt-1.5 border-t border-border",
      )}
      onPress={props.onPress}
    >
      <SymbolView
        name={props.open ? "chevron.down" : "chevron.right"}
        size={10}
        weight="semibold"
        tintColorClassName="accent-foreground-muted"
      />
      <AppText textRole="footnote" className="flex-1 font-t3-medium text-foreground-muted">
        {props.label}
      </AppText>
      <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
        {String(props.count)}
      </AppText>
    </Pressable>
  );
}

export function InboxPill(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  /** One of several, and the one picked. */
  readonly selected?: boolean;
  readonly primary?: boolean;
  readonly fullTarget?: boolean;
  /** At the foot of a card, the size of the button others have there. */
  readonly large?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={props.selected === undefined ? undefined : { selected: props.selected }}
      disabled={props.disabled}
      hitSlop={props.fullTarget ? 0 : 6}
      className={cn(
        "flex-row items-center gap-1.5 rounded-full border active:opacity-60",
        props.primary
          ? "border-primary bg-primary"
          : props.selected
            ? "border-foreground bg-foreground"
            : "border-border bg-card",
        props.large ? "h-10 px-[18px]" : "px-3.5",
        props.fullTarget ? "min-h-[44px]" : !props.large && "h-[34px]",
        props.disabled && "opacity-45",
      )}
      onPress={props.onPress}
    >
      {props.icon}
      <AppText
        textRole={props.large ? "body" : "footnote"}
        className={cn(
          "font-t3-medium",
          props.primary
            ? "text-primary-foreground"
            : props.selected
              ? "text-screen"
              : "text-foreground",
        )}
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}
