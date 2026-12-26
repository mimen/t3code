import { forkInboxEntryId } from "@t3tools/client-runtime/state/fork-inbox-list";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { inboxActions, useForkInboxView } from "../../state/forkInboxList.ts";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { useTheme } from "../../ui/theme.ts";
import { pill } from "./ForkQuestionJump.tsx";
import type { ForkQuestions } from "./useForkQuestions.tsx";

const SHOWN = 5;

/** What waits on this thread without a place in its conversation, and what is snoozed. */
export function ForkThreadInbox({ questions }: { readonly questions: ForkQuestions }) {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const inbox = useForkInboxView();
  const { ref, wakeActions } = questions;
  const inThread = new Set<string>([
    ...questions.pending.map(({ requestId }) => requestId),
    ...questions.cards.map(({ item }) => item.id),
  ]);
  const belongs = (entry: { environmentId: string; threadId: string; key: string }) =>
    entry.environmentId === ref.environmentId &&
    entry.threadId === ref.threadId &&
    !inThread.has(entry.key);
  const waiting = inbox.open.filter(belongs);
  // A question or draft put off already wakes from its own line above.
  const asleep = inbox.snoozed.filter((entry) => belongs(entry) && entry.reported);
  const sleeping = wakeActions.length + asleep.length;
  if (waiting.length === 0 && sleeping === 0) return null;
  const label =
    waiting.length > 0
      ? m(msg("Inbox")) + " " + waiting.length
      : m(msg({ context: "thread list section" })`Snoozed`) + " " + sleeping;
  const wake = { systemImage: "clock", group: m(msg("Wake now")), on: false };
  return (
    <View layout={{ flexDirection: "row", justifyContent: "center" }}>
      <GlassSurface cornerRadius={22} interactive layout={pill}>
        <Icon name="tray" size={14} color={theme.icon} />
        <Text fontSize={13} fontWeight="medium" color={theme.foreground}>
          {label}
        </Text>
        <Icon name="chevron.up" size={11} color={theme.iconMuted} />
        <MenuOverlay
          accessibilityTitle={m(msg("Inbox")) + ", " + label}
          items={[
            ...waiting.slice(0, SHOWN).map((entry) => ({
              id: "open:" + forkInboxEntryId(entry),
              title: entry.title,
              group: "",
              on: false,
            })),
            ...wakeActions.map(({ id, title, disabled }) => ({
              ...wake,
              id: "wake:" + id,
              title,
              disabled,
            })),
            ...asleep.map((entry) => ({
              ...wake,
              id: "wake-entry:" + forkInboxEntryId(entry),
              title: entry.title,
              disabled: !questions.canOperate,
            })),
          ]}
          onSelect={(id) => {
            const open = waiting.find((entry) => "open:" + forkInboxEntryId(entry) === id);
            if (open) return navigation.push("ForkInboxItem", { item: forkInboxEntryId(open) });
            const entry = asleep.find((each) => "wake-entry:" + forkInboxEntryId(each) === id);
            if (entry) return void inboxActions.wake(entry);
            const action = wakeActions.find((each) => "wake:" + each.id === id);
            if (action && !action.disabled) action.wake();
          }}
        />
      </GlassSurface>
    </View>
  );
}
