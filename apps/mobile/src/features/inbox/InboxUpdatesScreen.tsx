import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  type ForkInboxLess,
  forkInboxUpdateId,
  forkInboxUpdatesPage,
} from "@t3tools/client-runtime/state/fork-inbox-atoms";
import {
  forkInboxBotKey,
  type ForkInboxUpdateEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import { forkInboxReply } from "@t3tools/contracts/forkBots";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, View } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import {
  inboxActions,
  inboxSession,
  useForkInbox,
  useInboxBots,
} from "../../state/fork-inbox-list";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { QUESTION_CARD } from "../threads/ForkQuestionCard";
import { InboxPill } from "./InboxRow";
import { InboxToast } from "./InboxToast";
import { InboxLessRow, InboxUpdateRow } from "./InboxUpdateRow";
import { useInboxNavigation } from "./useInboxNavigation";

/** News that asks nothing: rate it, swipe it away or answer it, and it is gone. */
export function InboxUpdatesScreen({
  route,
}: StaticScreenProps<
  | { readonly only?: string; /** Opens the one update to reply to it. */ readonly act?: "reply" }
  | undefined
>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { colors } = useControlTheme();
  const inbox = useForkInbox();
  const bots = useInboxBots();
  const errors = useAtomValue(inboxSession.stateAtom, (state) => state.errors);
  const { navigation } = useInboxNavigation();
  const only = route.params?.only ?? null;
  const [replying, setReplying] = useState(route.params?.act === "reply" ? only : null);
  const [reply, setReply] = useState("");
  const [marked, setMarked] = useState<ForkInboxLess | null>(null);
  const [footHeight, setFootHeight] = useState(0);
  const openSwipeable = useRef<SwipeableMethods | null>(null);
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScrollBeginDrag: () => openSwipeable.current?.close(),
  });
  const { unread, less, rows } = forkInboxUpdatesPage(inbox.updates, only, marked);
  const bottom = unread.length > 1 ? footHeight : insets.bottom;
  const moveOn = () => {
    Keyboard.dismiss();
    setReplying(null);
    setReply("");
    setMarked(null);
  };
  /** Every way to clear updates but "less", which leaves its row here to say more. */
  const clear = (done: readonly ForkInboxUpdateEntry[], send: () => void) => {
    send();
    moveOn();
    if (done.length === unread.length) navigation.goBack();
  };
  const read = (done: readonly ForkInboxUpdateEntry[], label: string, text?: string) =>
    clear(done, () => inboxActions.acknowledge(done, label, text));
  return (
    <>
      <AppBar title={gt`Updates`} onBack={() => navigation.goBack()} />
      <ScreenContent>
        <SwipeableScrollGateProvider enabled={swipeEnabled}>
          <ScreenScrollView
            className="flex-1 bg-screen"
            contentInsetAdjustmentBehavior="automatic"
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            {...scrollGateHandlers}
            scrollEventThrottle={16}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 8,
              paddingBottom: bottom + 24,
            }}
          >
            <View className={QUESTION_CARD}>
              {rows.map((update, index) => {
                const id = forkInboxUpdateId(update);
                const bot = bots.name(forkInboxBotKey(update));
                const error = errors.get(id);
                const { url } = update;
                return (
                  <View key={id} className={cn(index > 0 && "border-t border-border")}>
                    {update === less?.update ? (
                      <InboxLessRow less={less} onLess={setMarked} />
                    ) : (
                      <InboxUpdateRow
                        update={update}
                        thumbs="corner"
                        backgroundColor={colors["--color-card"]}
                        onPress={
                          url ? () => void tryOpenExternalUrl(url, "external-link") : undefined
                        }
                        onReply={() => {
                          moveOn();
                          setReplying(id);
                        }}
                        onRead={() => read([update], update.text)}
                        onRate={(rating) => {
                          if (rating === "more")
                            return clear([update], () => inboxActions.rate(update, "more"));
                          moveOn();
                          inboxActions.rate(update, "less");
                          setMarked({ update });
                        }}
                        onSwipeableWillOpen={(methods) => {
                          if (openSwipeable.current !== methods) openSwipeable.current?.close();
                          openSwipeable.current = methods;
                        }}
                      >
                        <View className="px-4 pt-3">
                          <AppText
                            textRole="body"
                            className={cn("font-t3-medium", url && "text-primary-text")}
                          >
                            {update.text}
                          </AppText>
                          {/* As tall as the thumbs beside it, and clear of them. */}
                          <View className="h-11 justify-center pr-24">
                            <AppText
                              textRole="footnote"
                              numberOfLines={1}
                              className="text-foreground-muted"
                            >
                              {bot}
                            </AppText>
                          </View>
                        </View>
                      </InboxUpdateRow>
                    )}
                    {error && update !== less?.update ? (
                      <AppText
                        accessibilityRole="alert"
                        textRole="footnote"
                        className="px-4 pb-3 text-danger-foreground"
                      >
                        {error}
                      </AppText>
                    ) : null}
                    {replying === id ? (
                      <View className="gap-2 px-4 pb-3">
                        <AppTextInput
                          autoFocus
                          multiline
                          accessibilityLabel={gt`Reply to ${{ bot }}`}
                          placeholder={gt`Reply to ${{ bot }}`}
                          value={reply}
                          onChangeText={setReply}
                        />
                        <View className="flex-row justify-end">
                          <InboxPill
                            label={gt`Send reply`}
                            disabled={!reply.trim()}
                            onPress={() =>
                              read([update], update.text, forkInboxReply(update.text, reply))
                            }
                          />
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </ScreenScrollView>
        </SwipeableScrollGateProvider>
        {unread.length > 1 ? (
          <View
            className="absolute inset-x-0 bottom-0 items-end border-t border-border bg-screen px-4 pt-2"
            style={{ paddingBottom: insets.bottom + 8 }}
            onLayout={({ nativeEvent }) => setFootHeight(nativeEvent.layout.height)}
          >
            <Button
              size="compact"
              tone="primary"
              label={gt`Got it, all ${{ count: unread.length }}`}
              onPress={() => read(unread, gt`${{ count: unread.length }} updates`)}
            />
          </View>
        ) : null}
        <InboxToast bottom={bottom + 16} />
      </ScreenContent>
    </>
  );
}
