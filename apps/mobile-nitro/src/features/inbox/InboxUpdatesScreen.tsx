import { useAtomValue } from "@effect/atom-react";
import {
  type ForkInboxLess,
  forkInboxUpdateId,
  forkInboxUpdatesPage,
} from "@t3tools/client-runtime/state/fork-inbox-atoms";
import {
  forkInboxBotKey,
  type ForkInboxUpdateEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import { msg } from "gt-i18n";
import { useRoute } from "nitro-ui-navigation";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { openUrl } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import {
  inboxActions,
  inboxSession,
  useForkInboxView,
  useInboxBots,
} from "../../state/forkInboxList.ts";
import { useBottomInset, useListBottomPadding } from "../../ui/forkBottomInsets.ts";
import { Button } from "../../ui/Button.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { InboxCard } from "./InboxCard.tsx";
import { InboxLessRow, InboxUpdateRow } from "./InboxUpdateRow.tsx";
import { useInboxNavigation } from "./useInboxNavigation.ts";

const FOOT = 57;

/** fork: inbox. News that asks nothing: rate it, swipe it away or answer it, and it is gone. */
export function InboxUpdatesScreen() {
  const { only } = useRoute().params as DetailRoutes["ForkInboxUpdates"];
  const m = useMessages();
  const theme = useTheme();
  const inset = useBottomInset();
  const bottom = useListBottomPadding(24);
  const inbox = useForkInboxView();
  const bots = useInboxBots();
  const errors = useAtomValue(inboxSession.stateAtom, (state) => state.errors);
  const { navigation } = useInboxNavigation();
  const [marked, setMarked] = useState<ForkInboxLess | null>(null);
  const { unread, less, rows } = forkInboxUpdatesPage(inbox.updates, only ?? null, marked);
  /** Every way to clear updates but "less", which leaves its row here to say more. */
  const clear = (done: readonly ForkInboxUpdateEntry[], send: () => void) => {
    send();
    setMarked(null);
    if (done.length === unread.length) navigation.goBack();
  };
  const many = unread.length > 1;
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar title={{ text: m(msg("Updates")) }} />
      <ScrollPage
        paddingTop={8}
        paddingBottom={bottom + (many ? FOOT : 0)}
        paddingHorizontal={16}
        bottomAccessory={
          many ? (
            <View
              layout={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
              style={{ background: theme.screen }}
            >
              <View layout={{ height: 1 }} style={{ background: theme.border }} />
              <View
                layout={{
                  flexDirection: "row",
                  justifyContent: "flex-end",
                  paddingHorizontal: 16,
                  paddingTop: 8,
                  paddingBottom: inset + 8,
                }}
              >
                <Button
                  compact
                  tone="primary"
                  label={m(msg`Got it, all ${{ count: unread.length }}`)}
                  onPress={() =>
                    clear(unread, () =>
                      inboxActions.acknowledge(unread, m(msg`${{ count: unread.length }} updates`)),
                    )
                  }
                />
              </View>
            </View>
          ) : undefined
        }
      >
        <InboxCard>
          {rows.map((update, index) => {
            const id = forkInboxUpdateId(update);
            const bot = bots.name(forkInboxBotKey(update));
            const error = errors.get(id);
            const { url } = update;
            return (
              <View key={id}>
                {index > 0 ? (
                  <View layout={{ height: 1 }} style={{ background: theme.border }} />
                ) : null}
                {update === less?.update ? (
                  <InboxLessRow less={less} onLess={setMarked} />
                ) : (
                  <InboxUpdateRow
                    update={update}
                    bot={bot}
                    thumbs="corner"
                    background={theme.card}
                    onPress={() => {
                      if (url) openUrl(url);
                    }}
                    onRead={(reply) =>
                      clear([update], () => inboxActions.acknowledge([update], update.text, reply))
                    }
                    onRate={(rating) => {
                      if (rating === "more")
                        return clear([update], () => inboxActions.rate(update, "more"));
                      inboxActions.rate(update, "less");
                      setMarked({ update });
                    }}
                  >
                    <View layout={{ paddingHorizontal: 16, paddingTop: 12 }}>
                      <Text
                        fontSize={16}
                        lineHeight={23}
                        fontWeight="medium"
                        color={url ? theme.primaryText : theme.foreground}
                        numberOfLines={0}
                      >
                        {update.text}
                      </Text>
                      {/* As tall as the thumbs beside it, and clear of them. */}
                      <View layout={{ height: 44, justifyContent: "center", paddingRight: 96 }}>
                        <Text fontSize={14} color={theme.muted} numberOfLines={1}>
                          {bot}
                        </Text>
                      </View>
                    </View>
                  </InboxUpdateRow>
                )}
                {error && update !== less?.update ? (
                  <Text
                    fontSize={14}
                    color={theme.danger}
                    numberOfLines={0}
                    layout={{ paddingHorizontal: 16, paddingBottom: 12 }}
                  >
                    {error}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </InboxCard>
      </ScrollPage>
    </View>
  );
}
