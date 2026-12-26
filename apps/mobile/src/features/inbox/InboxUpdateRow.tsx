import type { ForkInboxLess } from "@t3tools/client-runtime/state/fork-inbox-atoms";
import { forkInboxUpdateId } from "@t3tools/client-runtime/state/fork-inbox-atoms";
import type { ForkInboxUpdateEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import { forkInboxLessReasons } from "@t3tools/client-runtime/state/fork-inbox-text";
import { useGT, useMessages } from "gt-react-native";
import { type Dispatch, type ReactNode, type SetStateAction, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { inboxActions } from "../../state/fork-inbox-list";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { InboxPill } from "./InboxRow";

type SetLess = Dispatch<SetStateAction<ForkInboxLess | null>>;

/** An update under the finger: swipe clears it, touch and hold offers the rest, and thumbs rate it. */
export function InboxUpdateRow(props: {
  readonly update: ForkInboxUpdateEntry;
  readonly backgroundColor: string;
  readonly children: ReactNode;
  /** Sits beside the thumbs, or under them in a corner. */
  readonly thumbs: "beside" | "corner";
  readonly onPress?: (() => void) | undefined;
  readonly onReply: () => void;
  readonly onRead: () => void;
  readonly onRate: (rating: "more" | "less") => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
}) {
  const { update, onReply, onRead, onRate } = props;
  const gt = useGT();
  const { width } = useWindowDimensions();
  const id = forkInboxUpdateId(update);
  const run = (action: string) => (action === "reply" ? onReply() : onRead());
  // Beside the menu's own view, not in it, so a tap on a thumb never waits on the long press.
  const thumbs = (
    <View className={props.thumbs === "corner" ? "absolute bottom-0 right-2 flex-row" : "flex-row"}>
      <InboxThumb
        icon="hand.thumbsup"
        label={gt`More like this`}
        hint={update.text}
        onPress={() => onRate("more")}
      />
      <InboxThumb
        icon="hand.thumbsdown"
        label={gt`Less like this`}
        hint={update.text}
        onPress={() => onRate("less")}
      />
    </View>
  );
  return (
    <ThreadSwipeable
      threadKey={id}
      resetKey={id}
      threadTitle={update.text}
      backgroundColor={props.backgroundColor}
      fullSwipeAction="primary"
      fullSwipeWidth={width}
      listAnimatesLayout
      onDelete={onRead}
      onSwipeableWillOpen={props.onSwipeableWillOpen}
      primaryAction={{
        accessibilityLabel: gt`Got it`,
        icon: "checkmark",
        label: gt`Got it`,
        onPress: onRead,
      }}
      secondaryAction={null}
    >
      {() => (
        <View className="flex-row items-center">
          <View className="min-w-0 flex-1">
            <Menu
              shouldOpenOnLongPress
              actions={[
                { id: "reply", title: gt`Reply`, image: "arrow.turn.down.right" },
                { id: "read", title: gt`Got it`, image: "checkmark" },
              ]}
              onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
            >
              <Pressable
                accessibilityRole={props.onPress ? "button" : "text"}
                accessibilityActions={[
                  { name: "read", label: gt`Got it` },
                  { name: "reply", label: gt`Reply` },
                ]}
                onAccessibilityAction={({ nativeEvent }) => run(nativeEvent.actionName)}
                onPress={props.onPress}
              >
                {props.children}
              </Pressable>
            </Menu>
          </View>
          {thumbs}
        </View>
      )}
    </ThreadSwipeable>
  );
}

function InboxThumb(props: {
  readonly icon: "hand.thumbsup" | "hand.thumbsdown";
  readonly label: string;
  readonly hint: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={props.hint}
      className="size-11 items-center justify-center active:opacity-50"
      onPress={props.onPress}
    >
      <SymbolView
        name={props.icon}
        size={19}
        weight="medium"
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}

/** An update marked less: already cleared, with a moment to say what of it, or to take it back. */
export function InboxLessRow(props: { readonly less: ForkInboxLess; readonly onLess: SetLess }) {
  const { less, onLess } = props;
  const { update, reason } = less;
  const gt = useGT();
  const m = useMessages();
  const { offered, typed } = forkInboxLessReasons(less, m);
  const [words, setWords] = useState<string | null>(null);
  const choose = (next: string | undefined) => {
    setWords(null);
    if (next === reason) return;
    inboxActions.rate(update, "less", next);
    onLess((current) => (current?.update === update ? { update, reason: next } : current));
  };
  const undo = () =>
    void inboxActions.unrate(update).then((undone) => {
      if (undone) onLess((current) => (current?.update === update ? null : current));
    });
  const check = (
    <SymbolView name="checkmark" size={12} weight="semibold" tintColorClassName="accent-screen" />
  );
  return (
    <View className="gap-2.5 bg-subtle px-4 py-3">
      <View className="flex-row items-start gap-3">
        <View className="h-[23px] justify-center">
          <SymbolView
            name="hand.thumbsdown"
            size={18}
            weight="medium"
            tintColorClassName="accent-icon-muted"
          />
        </View>
        <AppText textRole="body" numberOfLines={2} className="flex-1 text-foreground-muted">
          {update.text}
        </AppText>
        <InboxPill
          label={gt`Undo`}
          icon={
            <SymbolView
              name="arrow.uturn.backward"
              size={13}
              weight="medium"
              tintColorClassName="accent-foreground"
            />
          }
          onPress={undo}
        />
      </View>
      <AppText textRole="footnote" className="text-foreground-muted">
        {gt({ context: "label before kinds of news" })`Less of`}
      </AppText>
      <View className="flex-row flex-wrap gap-2">
        {offered.map((kind) => (
          <InboxPill
            key={kind}
            label={kind}
            selected={kind === reason}
            icon={kind === reason ? check : undefined}
            onPress={() => choose(kind === reason ? undefined : kind)}
          />
        ))}
        {words === null ? (
          <InboxPill
            label={typed ?? gt`Something else`}
            selected={typed !== undefined}
            icon={typed === undefined ? undefined : check}
            onPress={() => setWords(typed ?? "")}
          />
        ) : null}
      </View>
      {words === null ? null : (
        <AppTextInput
          autoFocus
          maxLength={200}
          returnKeyType="done"
          accessibilityLabel={gt`Something else`}
          placeholder={gt`Something else`}
          value={words}
          onChangeText={setWords}
          // Done, a tap elsewhere and leaving the page all end the edit.
          onEndEditing={() => choose(words.trim() || (typed === undefined ? reason : undefined))}
        />
      )}
    </View>
  );
}
