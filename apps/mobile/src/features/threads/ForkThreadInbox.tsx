import { useNavigation } from "@react-navigation/native";
import { forkInboxEntryId } from "@t3tools/client-runtime/state/fork-inbox-list";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { inboxActions, useForkInbox } from "../../state/fork-inbox-list";
import type { ForkQuestions } from "../../state/use-fork-questions";

const SHOWN = 5;

/** What waits on this thread without a place in its conversation, and what is snoozed. */
export function ForkThreadInbox({ questions }: { readonly questions: ForkQuestions }) {
  const gt = useGT();
  const { colorScheme } = useControlTheme();
  const navigation = useNavigation();
  const inbox = useForkInbox();
  const { ref, wakeActions } = questions;
  const inThread = new Set<string>([
    ...questions.pending.map(({ requestId }) => requestId),
    ...questions.cards.map(({ item }) => item.id),
  ]);
  const belongs = (entry: { environmentId: string; threadId: string; key: string }) =>
    entry.environmentId === ref?.environmentId &&
    entry.threadId === ref.threadId &&
    !inThread.has(entry.key);
  const waiting = inbox.open.filter(belongs);
  // A question or draft put off already wakes from its own line above.
  const asleep = inbox.snoozed.filter((entry) => belongs(entry) && entry.reported);
  const sleeping = wakeActions.length + asleep.length;
  if (waiting.length === 0 && sleeping === 0) return null;
  const label =
    waiting.length > 0
      ? gt`Inbox` + " " + waiting.length
      : gt({ context: "thread list section" })`Snoozed` + " " + sleeping;
  return (
    <View className="flex-row justify-center py-1">
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Inbox` + ", " + label}
        actions={[
          ...waiting.slice(0, SHOWN).map((entry) => ({
            id: "open:" + forkInboxEntryId(entry),
            title: entry.title,
          })),
          ...wakeActions.map(({ id, title, disabled }) => ({
            id: "wake:" + id,
            title: gt`Unsnooze` + " " + title,
            image: "clock",
            attributes: { disabled: !!disabled },
          })),
          ...asleep.map((entry) => ({
            id: "wake-entry:" + forkInboxEntryId(entry),
            title: gt`Unsnooze` + " " + entry.title,
            image: "clock",
            attributes: { disabled: !questions.canOperate },
          })),
        ]}
        onPressAction={({ nativeEvent: { event } }) => {
          const open = waiting.find((entry) => "open:" + forkInboxEntryId(entry) === event);
          if (open) return navigation.navigate("ForkInboxItem", { item: forkInboxEntryId(open) });
          const entry = asleep.find((each) => "wake-entry:" + forkInboxEntryId(each) === event);
          if (entry) return void inboxActions.wake(entry);
          const action = wakeActions.find(({ id }) => "wake:" + id === event);
          if (action && !action.disabled) action.wake();
        }}
      >
        <View className="min-h-[44px] justify-center">
          <Chip
            glass
            colorScheme={colorScheme}
            icon="tray"
            label={label}
            trailingIcon="chevron.up"
          />
        </View>
      </Menu>
    </View>
  );
}
