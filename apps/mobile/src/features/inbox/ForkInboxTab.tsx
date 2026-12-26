import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Toolbar } from "../../components/ui/Toolbar";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { InboxList } from "./InboxList";
import { useInboxNavigation } from "./useInboxNavigation";

/** fork: inbox. The Inbox as a workspace tab, whose bar and search the workspace draws. */
export function ForkInboxTab() {
  const workspace = useWorkspaceTabControls()!;
  const search = useWorkspaceTabsSelector((state) =>
    state.tabs.inbox.searchMode === "resting" ? "" : state.tabs.inbox.query,
  );
  const topInset = useContentTopInset();
  const { openEntry, openUpdates, openReport, showInChat } = useInboxNavigation();
  const [initialScrollOffset] = useState(() => workspace.getScrollOffset("inbox"));
  return (
    <InboxList
      search={search ?? ""}
      topInset={topInset}
      bottomInset={workspace.bottomClearance}
      initialScrollOffset={initialScrollOffset}
      onScrollOffset={(offset) => workspace.recordScrollOffset("inbox", offset)}
      onOpen={openEntry}
      onOpenUpdates={openUpdates}
      onOpenReport={openReport}
      onShowInChat={showInChat}
    />
  );
}

export function ForkInboxTabTitle() {
  const gt = useGT();
  return (
    <AppText
      accessibilityRole="header"
      textRole="title"
      numberOfLines={1}
      className="font-t3-medium text-foreground"
      style={{ letterSpacing: -0.2 }}
    >
      {gt`Inbox`}
    </AppText>
  );
}

export function useForkInboxHistoryButton(tab: string) {
  const gt = useGT();
  const navigation = useNavigation();
  return tab === "inbox" ? (
    <Toolbar.Button
      accessibilityLabel={gt`History`}
      icon="clock.arrow.circlepath"
      onPress={() => navigation.navigate("ForkInboxHistory")}
    />
  ) : null;
}

/** The Inbox as a page: how Android reaches it from Chats, and where a link to it leads. */
export function InboxRouteScreen({
  route,
}: StaticScreenProps<{ readonly item?: string } | undefined>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { navigation, openEntry, openUpdates, openReport, showInChat } = useInboxNavigation();
  const hasTab = useEnabledNavigationTabs().includes("inbox");
  const selectTab = useSelectWorkspaceTab();
  const [search, setSearch] = useState("");
  const item = route.params?.item;
  const settle = () => {
    // Where the Inbox has a tab, a link opens that rather than a second one over it.
    if (hasTab) selectTab("inbox");
    if (item) openEntry(item);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link lands on this route, and only then can it hand over to the tab and the entry it names
  useEffect(() => {
    settle();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once for the link that opened this page
  }, []);
  return (
    <>
      <AppBar
        title={gt`Inbox`}
        onBack={() => navigation.goBack()}
        actions={[
          {
            accessibilityLabel: gt`History`,
            icon: "clock.arrow.circlepath",
            separateBackground: false,
            onPress: () => navigation.navigate("ForkInboxHistory"),
          },
        ]}
        search={{
          value: search,
          onChangeText: setSearch,
          placeholder: gt`Search the Inbox`,
          mode: Platform.OS === "android" ? "collapsible" : "inline",
          compactToolbar: false,
        }}
      />
      <ScreenContent>
        <InboxList
          search={search}
          topInset={0}
          bottomInset={insets.bottom + 16}
          onOpen={openEntry}
          onOpenUpdates={openUpdates}
          onOpenReport={openReport}
          onShowInChat={showInChat}
        />
      </ScreenContent>
    </>
  );
}
