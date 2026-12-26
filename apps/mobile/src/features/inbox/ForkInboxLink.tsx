import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useForkInboxCount } from "../../state/fork-inbox-list";
import { FORK_TABS_ELSEWHERE } from "../layout/workspace/forkInboxTabPlatform";

/** fork: inbox. The way in from Chats where the Inbox has no tab, as bots are found there too. */
export function ForkInboxLink() {
  return FORK_TABS_ELSEWHERE.includes("inbox") ? (
    <>
      <TodayLink />
      <InboxLink />
    </>
  ) : null;
}

export function TodayLink() {
  const gt = useGT();
  return <PageLink route="ForkInboxToday" label={gt`Today`} icon="sun.max" />;
}

function InboxLink() {
  const gt = useGT();
  return <PageLink route="ForkInbox" label={gt`Inbox`} icon="tray" count={useForkInboxCount()} />;
}

function PageLink({
  label,
  route,
  icon,
  count = 0,
}: {
  readonly label: string;
  readonly route: "ForkInbox" | "ForkInboxToday";
  readonly icon: "sun.max" | "tray";
  readonly count?: number;
}) {
  const navigation = useNavigation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `${label}, ${count}` : label}
      className="min-h-[44px] flex-row items-center gap-3 px-5 active:opacity-60"
      onPress={() => navigation.navigate(route)}
    >
      <SymbolView name={icon} size={20} tintColorClassName="accent-icon" />
      <AppText textRole="body" className="flex-1 font-t3-medium">
        {label}
      </AppText>
      {count > 0 ? (
        <View
          className="h-5 min-w-5 items-center justify-center rounded-full px-1.5"
          style={{ backgroundColor: "#4f39f6" }}
        >
          <AppText textRole="caption" className="font-t3-medium tabular-nums text-white">
            {String(count)}
          </AppText>
        </View>
      ) : null}
      <SymbolView
        name="chevron.right"
        size={14}
        weight="semibold"
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}
