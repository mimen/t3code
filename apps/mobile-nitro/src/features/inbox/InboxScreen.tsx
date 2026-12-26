import { useAtom } from "@effect/atom-react";
import {
  type ForkInboxLess,
  forkInboxStanding,
} from "@t3tools/client-runtime/state/fork-inbox-atoms";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxGrouping,
  matchesForkInboxSearch,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  type ForkInboxPhoneLine,
  forkInboxPhoneLines,
} from "@t3tools/client-runtime/state/fork-inbox-phone";
import { forkInboxStamp } from "@t3tools/client-runtime/state/fork-inbox-text";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { themeColorWithAlpha } from "@t3tools/shared/mobileTheme";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { createContext, use, useLayoutEffect, useState } from "react";
import { List, ListDataSource, type ListRenderers, Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { useIsFocused } from "../../lib/screenState.ts";
import { environmentCatalog } from "../../state/environments.ts";
import {
  inboxActions,
  inboxAtoms,
  type InboxBots,
  useForkInboxView,
  useInboxBots,
} from "../../state/forkInboxList.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { useListBottomPadding } from "../../ui/forkBottomInsets.ts";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { useInboxKinds, useInboxTime } from "./InboxFacts.tsx";
import { InboxEntryRow, InboxFold, InboxHeading, InboxLine, InboxPill } from "./InboxRow.tsx";
import { InboxLessRow, InboxUpdateRow, type SetInboxLess } from "./InboxUpdateRow.tsx";
import { useInboxNavigation } from "./useInboxNavigation.ts";

/** How the list is grouped, which is also the order the arrows on an entry follow. */
export const inboxGroupingAtom = Atom.make<ForkInboxGrouping>("priority").pipe(Atom.keepAlive);

interface Controls {
  readonly total: number;
  readonly quick: number;
  readonly quickOnly: boolean;
  readonly grouping: ForkInboxGrouping;
}
type Rows = { controls: Controls; line: ForkInboxPhoneLine };

/** What the rows share, so a row is drawn again only when its own line changed. */
interface Shared {
  readonly bots: InboxBots;
  readonly nowMs: number;
  readonly grouping: ForkInboxGrouping;
  readonly onQuickOnly: (quick: boolean) => void;
  readonly onGrouping: (grouping: ForkInboxGrouping) => void;
  readonly onToggle: (set: "folds" | "asides", id: string) => void;
  readonly onLess: SetInboxLess;
}
const SharedContext = createContext<Shared | null>(null);

const renderers: ListRenderers<Rows> = {
  controls: ({ item }) => <InboxListControls {...item.data} />,
  line: ({ item }) => <Line line={item.data} />,
};

/** Two lines a list read made again with nothing new in them. */
function sameLine(left: ForkInboxPhoneLine, right: ForkInboxPhoneLine) {
  if (left.type === "entry" && right.type === "entry" && left.entry === right.entry) return true;
  return JSON.stringify(left) === JSON.stringify(right);
}

/** fork: inbox. Everything bots need the user for, in one list. */
export function InboxScreen() {
  const m = useMessages();
  const theme = useTheme();
  const insets = useSafeArea("left", "right");
  const bottom = useListBottomPadding(16);
  const inbox = useForkInboxView();
  const bots = useInboxBots();
  const { navigation } = useInboxNavigation();
  const [grouping, setGrouping] = useAtom(inboxGroupingAtom);
  const [query, setQuery] = useState("");
  const [quickOnly, setQuickOnly] = useState(false);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [openAsides, setOpenAsides] = useState<ReadonlySet<string>>(new Set());
  const [less, setLess] = useState<ForkInboxLess | null>(null);
  // Opening anything else is moving on.
  if (!useIsFocused() && less) setLess(null);
  const [rows] = useState(
    () =>
      new ListDataSource<Rows>({
        isContentEqualByType: {
          controls: (left, right) =>
            left.data.total === right.data.total &&
            left.data.quick === right.data.quick &&
            left.data.quickOnly === right.data.quickOnly &&
            left.data.grouping === right.data.grouping,
          line: (left, right) => sameLine(left.data, right.data),
        },
      }),
  );
  const search = query.trim();
  const quick = inbox.open.filter((entry) => entry.quick);
  const visible = (quickOnly ? quick : inbox.open).filter(
    (entry) =>
      search === "" || matchesForkInboxSearch(entry, bots.name(forkInboxBotKey(entry)), search),
  );
  const standing = forkInboxStanding(inbox);
  const lines = forkInboxPhoneLines(inbox, {
    visible,
    grouping,
    searching: search !== "",
    quickOnly,
    unfolded,
    openAsides,
    less,
  });
  const controls =
    standing === "open" || quickOnly
      ? { total: inbox.open.length, quick: quick.length, quickOnly, grouping }
      : null;
  // The native list owns its rows outside React, so each render hands it the current ones.
  useLayoutEffect(() => {
    rows.replaceData([
      ...(controls ? [{ type: "controls" as const, key: "controls", data: controls }] : []),
      ...lines.map((line) => ({ type: "line" as const, key: line.id, data: line })),
    ]);
  });
  const nothing =
    standing === "loading" ? (
      <ActivityIndicator />
    ) : standing === "clear" ? (
      <>
        <Icon name="checkmark" size={26} color={theme.online} />
        <Text fontSize={20} fontWeight="medium" color={theme.foreground}>
          {m(msg("Inbox cleared"))}
        </Text>
      </>
    ) : standing === "open" && visible.length === 0 && (search !== "" || quickOnly) ? (
      <Text fontSize={16} color={theme.muted}>
        {m(msg("No results"))}
      </Text>
    ) : null;
  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: m(msg("Inbox")) }}
        search={{ placeholder: m(msg("Search the Inbox")), onChange: setQuery }}
        actions={{
          items: [
            { id: "history", title: m(msg("History")), systemImage: "clock.arrow.circlepath" },
          ],
          onSelect: () => navigation.push("ForkInboxHistory"),
        }}
      />
      <SharedContext
        value={{
          bots,
          nowMs: inbox.nowMs,
          grouping,
          onQuickOnly: setQuickOnly,
          onGrouping: setGrouping,
          onLess: setLess,
          onToggle: (set, id) =>
            (set === "folds" ? setUnfolded : setOpenAsides)((current) => {
              const next = new Set(current);
              if (!next.delete(id)) next.add(id);
              return next;
            }),
        }}
      >
        <List
          dataSource={rows}
          renderers={renderers}
          estimatedItemSize={56}
          contentPadding={{ left: insets.left, right: insets.right, top: 0, bottom }}
          layout={{ flex: 1 }}
        />
      </SharedContext>
      {nothing ? (
        <View
          isUserInteractionEnabled={false}
          layout={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          {nothing}
        </View>
      ) : null}
    </View>
  );
}

function Line({ line }: { readonly line: ForkInboxPhoneLine }) {
  const m = useMessages();
  const theme = useTheme();
  const locale = useFormattingLocale();
  const kinds = useInboxKinds();
  const formatTime = useInboxTime();
  const { openEntry, openUpdates, showInChat } = useInboxNavigation();
  const { bots, nowMs, grouping, onToggle, onLess } = use(SharedContext)!;
  const divider = (
    <View
      layout={{ height: 1, marginTop: 6, marginBottom: 4 }}
      style={{ background: theme.border }}
    />
  );
  switch (line.type) {
    case "group": {
      const { key } = line;
      const label =
        key === "other"
          ? m(msg({ context: "group of single items" })`Other`)
          : grouping === "kind"
            ? kinds(key).many
            : grouping === "bot"
              ? bots.name(key)
              : key === "today"
                ? m(msg("Today"))
                : key === "week"
                  ? m(msg("This week"))
                  : m(msg("Whenever"));
      return <InboxHeading label={label} count={line.count} />;
    }
    case "fold": {
      const bot = bots.name(line.bot);
      return (
        <InboxFold
          label={
            line.open
              ? m(msg`Show fewer from ${{ bot }}`)
              : m(msg`${{ count: line.count }} more from ${{ bot }}`)
          }
          icon={line.open ? "chevron.up" : "chevron.down"}
          onPress={() => onToggle("folds", line.id)}
        />
      );
    }
    case "entry":
      return (
        <InboxEntryRow
          entry={line.entry}
          bots={bots}
          nowMs={nowMs}
          onOpen={(entry: ForkInboxEntry) => openEntry(forkInboxEntryId(entry))}
          onShowInChat={showInChat}
        />
      );
    case "machine": {
      const { machine } = line;
      const at = machine.reachedAt;
      const iso = at === undefined ? "" : new Date(at).toISOString();
      const time =
        at === undefined
          ? ""
          : new Date(at).toDateString() === new Date(nowMs).toDateString()
            ? formatTime(iso)
            : forkInboxStamp(iso, { nowMs, locale, formatTime, m });
      return (
        <View>
          <InboxLine
            icon={<Icon name="server-off" size={18} color={theme.iconMuted} />}
            title={m(msg`Could not reach ${{ machines: machine.names }}`)}
            subtitle={time ? m(msg`Last reached ${{ time }}`) : ""}
            trailing={
              <InboxPill
                label={m(msg("Try again"))}
                onPress={() => {
                  for (const environmentId of machine.environmentIds)
                    void runAtomCommand(
                      appAtomRegistry,
                      environmentCatalog.retryNow,
                      environmentId,
                    ).then(() => inboxAtoms.refresh(appAtomRegistry, environmentId));
                }}
              />
            }
          />
          {divider}
        </View>
      );
    }
    case "update": {
      const { update } = line;
      const bot = bots.name(forkInboxBotKey(update));
      return (
        <View>
          {line.less ? (
            <InboxLessRow less={line.less} onLess={onLess} />
          ) : (
            <InboxUpdateRow
              update={update}
              bot={bot}
              thumbs="beside"
              background={theme.screen}
              onPress={() => openUpdates(line.id)}
              onRead={(reply) => inboxActions.acknowledge([update], update.text, reply)}
              onRate={(rating) => {
                inboxActions.rate(update, rating);
                onLess(rating === "less" ? { update } : null);
              }}
            >
              <InboxLine
                small
                icon={<Icon name="bubble.left" size={18} color={theme.iconMuted} />}
                title={update.text}
                subtitle={bot}
              />
            </InboxUpdateRow>
          )}
          {line.last ? divider : null}
        </View>
      );
    }
    case "updates":
      return (
        <View>
          <InboxFold
            label={m(msg("More updates"))}
            count={line.count}
            icon="chevron.right"
            onPress={() => openUpdates(null)}
          />
          {divider}
        </View>
      );
    case "more":
      return (
        <Text
          fontSize={14}
          color={theme.muted}
          layout={{ paddingHorizontal: 20, paddingVertical: 12 }}
        >
          {m(msg`${{ count: line.count }} more are not shown.`)}
        </Text>
      );
    case "aside":
      return (
        <View>
          {line.first ? divider : null}
          <InboxFold
            leading
            label={
              line.id === "bots"
                ? m(msg("Waiting on bots"))
                : line.id === "snoozed"
                  ? m(msg({ context: "sidebar section" })`Snoozed`)
                  : m(msg("Waiting on others"))
            }
            count={line.count}
            icon={line.open ? "chevron.down" : "chevron.right"}
            onPress={() => onToggle("asides", line.id)}
          />
        </View>
      );
  }
}

const PILL = {
  height: 32,
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
  paddingHorizontal: 12,
} as const;

/** All or only the quick ones, and what the list is grouped by. */
function InboxListControls(props: Controls) {
  const m = useMessages();
  const theme = useTheme();
  const { onQuickOnly, onGrouping } = use(SharedContext)!;
  const { quickOnly } = props;
  const groupings = [
    ["priority", m(msg("Priority"))],
    ["kind", m(msg("Kind"))],
    ["bot", m(msg("Bot"))],
  ] as const;
  const filter = (quick: boolean, label: string, count: number) => {
    const selected = quick === quickOnly;
    const color = selected ? theme.foreground : theme.muted;
    return (
      <View
        layout={PILL}
        style={{
          // The theme's own quiet fills hardly show on a light screen.
          background: selected ? themeColorWithAlpha(theme.foreground, 0.1) : theme.subtle,
          cornerRadius: 16,
        }}
      >
        {quick ? <Icon name="bolt.fill" size={12} color={color} /> : null}
        <Text fontSize={14} fontWeight="medium" color={color}>
          {label}
        </Text>
        <Text fontSize={14} color={theme.muted}>
          {String(count)}
        </Text>
        <MenuOverlay
          items={[]}
          onSelect={() => {}}
          accessibilityTitle={
            selected ? m(msg`${{ title: label }} (selected)`) : `${label}, ${count}`
          }
          onPress={() => onQuickOnly(quick)}
        />
      </View>
    );
  };
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 16,
        paddingTop: 4,
        paddingBottom: 8,
      }}
    >
      {filter(false, m(msg({ context: "every inbox item" })`All`), props.total)}
      {props.quick > 0 || quickOnly ? filter(true, m(msg("Quick")), props.quick) : null}
      <View layout={{ flex: 1 }} />
      <View layout={PILL} style={{ background: theme.subtle, cornerRadius: 16 }}>
        <Icon name="square.3.layers.3d" size={16} color={theme.muted} />
        <Text fontSize={14} fontWeight="medium" color={theme.muted}>
          {groupings.find(([id]) => id === props.grouping)![1]}
        </Text>
        <Icon name="chevron.down" size={9} color={theme.muted} />
        <MenuOverlay
          accessibilityTitle={m(msg("Group by"))}
          items={groupings.map(([id, title]) => ({
            id,
            title,
            on: id === props.grouping,
            group: m(msg("Group by")),
          }))}
          onSelect={(id) => {
            const picked = groupings.find(([each]) => each === id);
            if (picked) onGrouping(picked[0]);
          }}
        />
      </View>
    </View>
  );
}
