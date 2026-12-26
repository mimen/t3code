import {
  type ForkInboxLess,
  forkInboxUpdateId,
} from "@t3tools/client-runtime/state/fork-inbox-atoms";
import type { ForkInboxUpdateEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import { forkInboxLessReasons } from "@t3tools/client-runtime/state/fork-inbox-text";
import { forkInboxReply } from "@t3tools/contracts/forkBots";
import { msg } from "gt-i18n";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { inboxActions } from "../../state/forkInboxList.ts";
import { ContextMenu } from "../../ui/ContextMenu.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { SwipeActions } from "../../ui/SwipeActions.tsx";
import { useTheme } from "../../ui/theme.ts";
import { prompt } from "../../ui/uikit.ts";
import { InboxPill } from "./InboxRow.tsx";

export type SetInboxLess = Dispatch<SetStateAction<ForkInboxLess | null>>;

/** An update under the finger: swipe clears it, touch and hold offers the rest, and thumbs rate it. */
export function InboxUpdateRow(props: {
  readonly update: ForkInboxUpdateEntry;
  readonly bot: string;
  readonly background: string;
  readonly children: ReactNode;
  /** Sits beside the thumbs, or under them in a corner. */
  readonly thumbs: "beside" | "corner";
  readonly onPress: () => void;
  /** Clears it, with the words to its bot when there are any. */
  readonly onRead: (reply?: string) => void;
  readonly onRate: (rating: "more" | "less") => void;
}) {
  const { update, bot, onRead, onRate } = props;
  const m = useMessages();
  const run = async (action: string) => {
    if (action === "read") return onRead();
    const words = await prompt({
      title: mNow(msg`Reply to ${{ bot }}`),
      initialValue: "",
      confirmText: mNow(msg("Send reply")),
    });
    if (words?.trim()) onRead(forkInboxReply(update.text, words));
  };
  return (
    <SwipeActions
      resetKey={forkInboxUpdateId(update)}
      background={props.background}
      actions={[
        {
          id: "read",
          title: m(msg("Got it")),
          accessibilityLabel: m(msg("Got it")),
          systemImage: "checkmark",
          tone: "primary",
        },
      ]}
      onAction={(id) => void run(id)}
    >
      <View layout={{ flexDirection: "row", alignItems: "center" }}>
        <View layout={{ flex: 1, minWidth: 0 }}>
          <ContextMenu
            items={[
              { id: "reply", title: m(msg("Reply")), systemImage: "arrow.turn.down.right" },
              { id: "read", title: m(msg("Got it")), systemImage: "checkmark" },
            ]}
            onSelect={(id) => void run(id)}
          >
            <Pressable onPress={props.onPress} style={{ background: props.background }}>
              {props.children}
            </Pressable>
          </ContextMenu>
        </View>
        {/* Beside the menu's own view, not in it, so a tap never waits on the long press. */}
        <View
          layout={{
            flexDirection: "row",
            ...(props.thumbs === "corner" ? { position: "absolute", right: 8, bottom: 0 } : {}),
          }}
        >
          <InboxThumb
            icon="hand.thumbsup"
            label={m(msg("More like this"))}
            onPress={() => onRate("more")}
          />
          <InboxThumb
            icon="hand.thumbsdown"
            label={m(msg("Less like this"))}
            onPress={() => onRate("less")}
          />
        </View>
      </View>
    </SwipeActions>
  );
}

function InboxThumb(props: {
  readonly icon: string;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <View layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
      <Icon name={props.icon} size={19} color={theme.iconMuted} />
      <MenuOverlay
        items={[]}
        onSelect={() => {}}
        accessibilityTitle={props.label}
        onPress={props.onPress}
      />
    </View>
  );
}

/** An update marked less: already cleared, with a moment to say what of it, or to take it back. */
export function InboxLessRow(props: {
  readonly less: ForkInboxLess;
  readonly onLess: SetInboxLess;
}) {
  const { less, onLess } = props;
  const { update, reason } = less;
  const m = useMessages();
  const theme = useTheme();
  const { offered, typed } = forkInboxLessReasons(less, m);
  const choose = (next: string | undefined) => {
    if (next === reason) return;
    inboxActions.rate(update, "less", next);
    onLess((current) => (current?.update === update ? { update, reason: next } : current));
  };
  const type = async () => {
    const words = await prompt({
      title: mNow(msg({ context: "label before kinds of news" })`Less of`),
      initialValue: typed ?? "",
      confirmText: mNow(msg("Done")),
    });
    if (words === undefined) return;
    choose(words.trim().slice(0, 200) || (typed === undefined ? reason : undefined));
  };
  const undo = () =>
    void inboxActions.unrate(update).then((undone) => {
      if (undone) onLess((current) => (current?.update === update ? null : current));
    });
  const check = <Icon name="checkmark" size={12} color={theme.screen} />;
  return (
    <View
      layout={{ gap: 10, paddingHorizontal: 16, paddingVertical: 12 }}
      style={{ background: theme.subtle }}
    >
      <View layout={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View layout={{ height: 23, justifyContent: "center" }}>
          <Icon name="hand.thumbsdown" size={18} color={theme.iconMuted} />
        </View>
        <Text
          fontSize={16}
          lineHeight={23}
          color={theme.muted}
          numberOfLines={2}
          layout={{ flex: 1 }}
        >
          {update.text}
        </Text>
        <InboxPill
          label={m(msg("Undo"))}
          icon={<Icon name="arrow.uturn.backward" size={13} color={theme.foreground} />}
          onPress={undo}
        />
      </View>
      <Text fontSize={14} color={theme.muted}>
        {m(msg({ context: "label before kinds of news" })`Less of`)}
      </Text>
      <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {offered.map((kind) => (
          <InboxPill
            key={kind}
            label={kind}
            selected={kind === reason}
            icon={kind === reason ? check : null}
            onPress={() => choose(kind === reason ? undefined : kind)}
          />
        ))}
        <InboxPill
          label={typed ?? m(msg("Something else"))}
          selected={typed !== undefined}
          icon={typed === undefined ? null : check}
          onPress={() => void type()}
        />
      </View>
    </View>
  );
}
