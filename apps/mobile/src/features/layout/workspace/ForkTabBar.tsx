import { requireOptionalNativeModule } from "expo";
import type { ComponentType } from "react";
import { type NativeSyntheticEvent, Pressable, View, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMessages } from "gt-react-native";

import { type AppSymbolName, SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import { cn } from "../../../lib/cn";
import { useForkInboxCount } from "../../../state/fork-inbox-list";
import { NAVIGATION_TAB_ICONS, WORKSPACE_TAB_LABELS } from "./navigation-tabs";
import type { NavigationTab } from "./navigation-tab-order";

interface TabBarProps extends ViewProps {
  readonly tabs: readonly string[];
  readonly selectedTab: string;
  readonly selectedColor: string;
  readonly appearance: string;
  readonly showsCompose: boolean;
  readonly composeLabel: string;
  readonly compact?: boolean;
  readonly forkInboxBadge?: number;
  readonly onSelectionChange: (event: NativeSyntheticEvent<{ tab: string }>) => void;
  readonly onCompose: () => void;
}

/** A native bar from before the Inbox leaves out a tab it has no item for, without a word. */
const drawsInbox =
  requireOptionalNativeModule<{ readonly forkInboxTab?: boolean }>("T3NativeControls")
    ?.forkInboxTab === true;

/**
 * fork: inbox. UIKit's own tab bar, where the installed app has an Inbox item for it. An app from
 * before gets the same bar drawn here until it is replaced.
 */
export function ForkTabBar({
  native: NativeBar,
  ...props
}: TabBarProps & { readonly native: ComponentType<TabBarProps> }) {
  const inbox = useForkInboxCount();
  return drawsInbox || !props.tabs.includes("inbox") ? (
    <NativeBar {...props} {...(drawsInbox ? { forkInboxBadge: inbox } : {})} />
  ) : (
    <DrawnTabBar {...props} forkInboxBadge={inbox} />
  );
}

/** The question purple-blue, as the native badge has it. */
const BADGE_COLOR = "#4f39f6";

const icon = (tab: string, selected: boolean): AppSymbolName =>
  tab === "settings"
    ? "gearshape"
    : selected && tab === "threads"
      ? "text.bubble.fill"
      : selected && tab === "inbox"
        ? "tray.fill"
        : NAVIGATION_TAB_ICONS[tab as NavigationTab];

export function DrawnTabBar(props: TabBarProps) {
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { tabs, selectedTab } = props;
  const glass = NATIVE_LIQUID_GLASS_SUPPORTED;
  const items = tabs.map((tab) => {
    const selected = tab === selectedTab;
    const badge = tab === "inbox" ? (props.forkInboxBadge ?? 0) : 0;
    const label =
      tab === "settings" ? m("Settings") : m(WORKSPACE_TAB_LABELS[tab as NavigationTab]);
    return (
      <Pressable
        key={tab}
        accessibilityRole="tab"
        accessibilityLabel={badge > 0 ? `${label}, ${badge}` : label}
        accessibilityState={{ selected }}
        className={cn(
          "h-[54px] flex-1 items-center justify-center rounded-full active:opacity-60",
          selected && glass && "bg-foreground/10",
        )}
        onPress={() =>
          props.onSelectionChange({ nativeEvent: { tab } } as NativeSyntheticEvent<{ tab: string }>)
        }
      >
        <SymbolView
          name={icon(tab, selected)}
          size={24}
          weight="medium"
          tintColorClassName={selected ? "accent-primary-text" : "accent-foreground"}
        />
        {badge > 0 ? (
          // Wider than the tab, so a number of any length has room past its edge.
          <View
            pointerEvents="none"
            className="absolute top-[5px] w-20 items-start"
            style={{ left: "50%", marginLeft: 3 }}
          >
            <View
              className="h-[18px] min-w-[18px] items-center justify-center rounded-full px-[5px]"
              style={{ backgroundColor: BADGE_COLOR }}
            >
              <AppText
                textRole="caption"
                numberOfLines={1}
                className="font-t3-medium tabular-nums text-white"
              >
                {String(badge)}
              </AppText>
            </View>
          </View>
        ) : null}
      </Pressable>
    );
  });
  if (!glass)
    return (
      <View style={props.style} pointerEvents="box-none" className="justify-end">
        <View
          accessibilityRole="tablist"
          className="flex-row border-t border-border bg-screen px-1"
          style={{ paddingBottom: insets.bottom }}
        >
          {items}
        </View>
      </View>
    );
  return (
    <View style={props.style} pointerEvents="box-none">
      <View
        pointerEvents="box-none"
        className="absolute inset-x-0 flex-row items-center gap-5 pl-4 pr-3"
        style={{ bottom: Math.max(insets.bottom - 14, 12) }}
      >
        <GlassSurface
          chrome="none"
          tintColor={null}
          className="flex-1"
          style={{ borderRadius: 31 }}
        >
          <View accessibilityRole="tablist" className="h-[62px] flex-row items-center px-1">
            {items}
          </View>
        </GlassSurface>
        {props.showsCompose ? (
          <GlassSurface chrome="none" tintColor={null} style={{ borderRadius: 31 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.composeLabel}
              className="size-[62px] items-center justify-center active:opacity-60"
              onPress={props.onCompose}
            >
              <SymbolView
                name="square.and.pencil"
                size={24}
                weight="medium"
                tintColorClassName="accent-foreground"
              />
            </Pressable>
          </GlassSurface>
        ) : null}
      </View>
    </View>
  );
}
