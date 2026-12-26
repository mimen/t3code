import {
  forkInboxBotKey,
  type ForkInboxEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import { msg } from "gt-i18n";
import type { ReactNode } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { InboxBots } from "../../state/forkInboxList.ts";
import { ContextMenu } from "../../ui/ContextMenu.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { SwipeActions } from "../../ui/SwipeActions.tsx";
import { useTheme } from "../../ui/theme.ts";
import { InboxDue, InboxKindIcon, InboxQuick, InboxWaiting } from "./InboxFacts.tsx";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { InboxNews } from "./InboxTalk.tsx";
import { useInboxEntryMenu } from "./useInboxEntryMenu.ts";

/** One line of the Inbox, the same for what is open, put off, or closed. */
export function InboxLine(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly subtitle: string;
  readonly end?: ReactNode;
  readonly below?: ReactNode;
  /** News and notices are quieter than requests. */
  readonly small?: boolean;
  readonly trailing?: ReactNode;
}) {
  const theme = useTheme();
  const lineHeight = props.small ? 20 : 23;
  return (
    <View layout={{ flexDirection: "row", gap: 12, paddingHorizontal: 20, paddingVertical: 7 }}>
      <View
        layout={{ width: 20, height: lineHeight, alignItems: "center", justifyContent: "center" }}
      >
        {props.icon}
      </View>
      <View layout={{ flex: 1, minWidth: 0 }}>
        <Text
          fontSize={props.small ? 14 : 16}
          lineHeight={lineHeight}
          fontWeight="medium"
          color={theme.foreground}
          numberOfLines={2}
        >
          {props.title}
        </Text>
        {props.subtitle ? (
          <Text fontSize={14} lineHeight={19} color={theme.muted} numberOfLines={1}>
            {props.subtitle}
          </Text>
        ) : null}
      </View>
      {props.end || props.below ? (
        <View layout={{ maxWidth: 128, alignItems: "flex-end" }}>
          <View layout={{ height: 23, justifyContent: "center" }}>{props.end}</View>
          {props.below}
        </View>
      ) : null}
      {props.trailing ? <View layout={{ justifyContent: "center" }}>{props.trailing}</View> : null}
    </View>
  );
}

/** An open entry: tap to open, touch and hold or swipe for the rest. */
export function InboxEntryRow(props: {
  readonly entry: ForkInboxEntry;
  readonly bots: InboxBots;
  /** Its bot has it, or is about to. */
  readonly working?: boolean;
  readonly nowMs: number;
  readonly onOpen: (entry: ForkInboxEntry) => void;
  readonly onShowInChat: (entry: ForkInboxEntry) => void;
}) {
  const { entry, bots, nowMs } = props;
  const m = useMessages();
  const theme = useTheme();
  const menu = useInboxEntryMenu({
    entry,
    bots,
    nowMs,
    onShowInChat: props.onShowInChat,
    onClosed: () => {},
  });
  const line = (
    <ContextMenu items={menu.entries} onSelect={menu.run}>
      <Pressable onPress={() => props.onOpen(entry)} style={{ background: theme.screen }}>
        <InboxLine
          icon={<InboxKindIcon category={entry.category} via={entry.via} />}
          title={entry.title}
          subtitle={bots.name(forkInboxBotKey(entry))}
          end={
            props.working || entry.talk?.waitingSince ? (
              <ActivityIndicator layout={{ width: 20, height: 20 }} />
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
      </Pressable>
    </ContextMenu>
  );
  if (!menu.dismiss || !menu.canOperate) return line;
  const { title } = entry;
  return (
    <SwipeActions
      resetKey={`${entry.environmentId}:${entry.threadId}:${entry.key}`}
      background={theme.screen}
      actions={[
        {
          id: "dismiss",
          title: m(msg("Dismiss")),
          accessibilityLabel: m(msg`Dismiss ${{ title }}`),
          systemImage: "xmark",
          tone: "danger",
          fullSwipe: "none",
        },
        ...(menu.snooze.length
          ? [
              {
                id: "snooze",
                title: m(msg({ context: "verb, snooze the thread" })`Snooze`),
                accessibilityLabel: m(msg`Snooze ${{ title }}`),
                systemImage: "clock",
                tone: "secondary" as const,
                menu: { items: menu.snooze },
              },
            ]
          : []),
      ]}
      onAction={menu.run}
    >
      {line}
    </SwipeActions>
  );
}

export function InboxHeading(props: { readonly label: string; readonly count: number }) {
  const theme = useTheme();
  return (
    <View
      layout={{
        height: 34,
        flexDirection: "row",
        alignItems: "flex-end",
        justifyContent: "space-between",
        paddingHorizontal: 20,
        paddingBottom: 6,
      }}
    >
      <Text
        fontSize={14}
        fontWeight="medium"
        color={theme.muted}
        numberOfLines={1}
        layout={{ flexShrink: 1 }}
      >
        {props.label}
      </Text>
      <Text fontSize={14} color={theme.muted}>
        {String(props.count)}
      </Text>
    </View>
  );
}

/** A quiet line that opens or closes what follows it. */
export function InboxFold(props: {
  readonly label: string;
  readonly icon: string;
  readonly count?: number;
  readonly leading?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const icon = <Icon name={props.icon} size={props.leading ? 10 : 11} color={theme.muted} />;
  return (
    <Pressable
      onPress={props.onPress}
      layout={{
        height: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: props.leading ? 20 : 52,
        paddingRight: 20,
      }}
    >
      {props.leading ? icon : null}
      <Text
        fontSize={14}
        {...(props.leading ? { fontWeight: "medium" as const } : {})}
        color={theme.muted}
        numberOfLines={1}
        layout={{ flex: 1 }}
      >
        {props.label}
      </Text>
      {props.count === undefined ? null : (
        <Text fontSize={14} color={theme.muted}>
          {String(props.count)}
        </Text>
      )}
      {props.leading ? null : icon}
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
  /** At the foot of a card, the size of the button others have there. */
  readonly large?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const height = props.large ? 40 : 34;
  const title = props.accessibilityLabel ?? props.label;
  return (
    <View
      layout={{
        height,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: props.large ? 18 : 14,
        borderWidth: 1,
      }}
      style={{
        background: props.selected ? theme.foreground : theme.card,
        borderColor: props.selected ? theme.foreground : theme.border,
        cornerRadius: height / 2,
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      {props.icon}
      <Text
        fontSize={props.large ? 16 : 14}
        fontWeight="medium"
        color={props.selected ? theme.screen : theme.foreground}
      >
        {props.label}
      </Text>
      {props.disabled ? null : (
        <MenuOverlay
          items={[]}
          onSelect={() => {}}
          accessibilityTitle={props.selected ? m(msg`${{ title }} (selected)`) : title}
          onPress={props.onPress}
        />
      )}
    </View>
  );
}
