import type { ForkInboxGrouping } from "@t3tools/client-runtime/state/fork-inbox-list";
import { GlassView } from "expo-glass-effect";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { type LayoutChangeEvent, Pressable, ScrollView, View } from "react-native";
import { withUniwind } from "uniwind";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { cn } from "../../lib/cn";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";

// oxlint-disable-next-line t3code/no-mobile-pull-request-glyph-literals -- layers here are the groups of a list
const GROUP_ICON = "square.3.layers.3d";
const PILL = "min-h-8 flex-row items-center gap-1.5 rounded-full px-3";
const Glass = withUniwind(GlassView, { style: { fromClassName: "className" } });

export function InboxFilterPill(props: {
  readonly selected?: boolean;
  readonly children: ReactNode;
}) {
  const { colorScheme } = useControlTheme();
  if (props.selected || !NATIVE_LIQUID_GLASS_SUPPORTED)
    return (
      <View className={cn(PILL, props.selected ? "bg-foreground/10" : "bg-subtle")}>
        {props.children}
      </View>
    );
  return (
    <Glass isInteractive colorScheme={colorScheme} className={PILL}>
      {props.children}
    </Glass>
  );
}

const label = (selected: boolean) =>
  cn("font-t3-medium", selected ? "text-foreground" : "text-foreground-muted");

export type InboxFilter = "all" | "quick" | "reports";

/** Between two pills, and between what is in one. */
const GAP = 8;
const PILL_GAP = 6;
/** The grouping pill without its word: its sides, the two symbols and the gap between them. */
const MENU_ICONS = 24 + 16 + PILL_GAP + 9;

const widthOf = (set: (width: number) => void) => (event: LayoutChangeEvent) =>
  set(Math.ceil(event.nativeEvent.layout.width));

/** All, the quick ones or the reports, and what the list is grouped by. */
export function InboxListControls(props: {
  readonly total: number;
  readonly quick: number;
  readonly reports: number;
  readonly filter: InboxFilter;
  readonly onFilter: (filter: InboxFilter) => void;
  readonly grouping: ForkInboxGrouping;
  readonly onGrouping: (grouping: ForkInboxGrouping) => void;
}) {
  const gt = useGT();
  const { filter } = props;
  const [row, setRow] = useState(0);
  const [chips, setChips] = useState(0);
  const [menuWord, setMenuWord] = useState(0);
  const groupings = [
    ["priority", gt`Priority`],
    ["kind", gt`Kind`],
    ["bot", gt`Bot`],
  ] as const;
  const grouped = groupings.find(([id]) => id === props.grouping)![1];
  // The word gives way first, and then the chips scroll.
  const tight = chips + GAP + MENU_ICONS > row;
  const named = chips + GAP + MENU_ICONS + menuWord + PILL_GAP <= row;
  const chip = (id: InboxFilter, name: string, count: number, icon?: ReactNode) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: filter === id }}
      hitSlop={6}
      onPress={() => props.onFilter(id)}
    >
      <InboxFilterPill selected={filter === id}>
        {icon}
        <AppText textRole="footnote" className={label(filter === id)}>
          {name}
        </AppText>
        <AppText textRole="footnote" className="tabular-nums text-foreground-muted">
          {String(count)}
        </AppText>
      </InboxFilterPill>
    </Pressable>
  );
  return (
    <View className="px-4 pb-2 pt-1">
      <View
        className="flex-row items-center justify-between"
        style={{ gap: GAP }}
        onLayout={widthOf(setRow)}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          scrollEnabled={tight}
          keyboardShouldPersistTaps="handled"
          className={cn("shrink grow-0", !tight && "overflow-visible")}
          contentContainerStyle={{ gap: GAP }}
          onContentSizeChange={(width) => setChips(Math.ceil(width))}
        >
          {chip("all", gt({ context: "every inbox item" })`All`, props.total)}
          {props.quick > 0 || filter === "quick"
            ? chip(
                "quick",
                gt`Quick`,
                props.quick,
                <SymbolView
                  name="bolt.fill"
                  size={12}
                  tintColorClassName={
                    filter === "quick" ? "accent-foreground" : "accent-foreground-muted"
                  }
                />,
              )
            : null}
          {props.reports > 0 ? chip("reports", gt`Reports`, props.reports) : null}
        </ScrollView>
        {filter === "reports" ? null : (
          <Menu
            title={gt`Group by`}
            actions={groupings.map(([id, title]) => ({
              id,
              title,
              state: id === props.grouping ? ("on" as const) : ("off" as const),
            }))}
            onPressAction={({ nativeEvent }) => {
              const picked = groupings.find(([id]) => id === nativeEvent.event);
              if (picked) props.onGrouping(picked[0]);
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Group by`}
              accessibilityValue={{ text: grouped }}
              hitSlop={6}
            >
              <InboxFilterPill>
                <SymbolView
                  name={GROUP_ICON}
                  size={16}
                  weight="medium"
                  tintColorClassName="accent-foreground-muted"
                />
                {named ? (
                  <AppText textRole="footnote" className={label(false)}>
                    {grouped}
                  </AppText>
                ) : null}
                <SymbolView
                  name="chevron.down"
                  size={9}
                  weight="semibold"
                  tintColorClassName="accent-foreground-muted"
                />
              </InboxFilterPill>
            </Pressable>
          </Menu>
        )}
      </View>
      {/* How wide the word would be, read where nothing makes it narrower. */}
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="absolute left-0 top-0 h-0 w-[1000px] flex-row overflow-hidden"
      >
        <View onLayout={widthOf(setMenuWord)}>
          <AppText textRole="footnote" className={label(false)}>
            {grouped}
          </AppText>
        </View>
      </View>
    </View>
  );
}
