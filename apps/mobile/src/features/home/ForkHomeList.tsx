import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { useForkInboxCounts } from "../../state/fork-inbox-list";
import type { ThreadListShelfSpacerItem } from "../threads/thread-list-shelf-anchor";
import type { ThreadListRowItem } from "../threads/threadList";
import {
  type ForkBotsTabItem,
  forkBotsTabItemsEqual,
  isForkBotsTabItem,
  useForkBotsTab,
} from "./ForkBotsTabList";
import { ForkNeedsYouHeader, type ForkNeedsYouItem, type useForkThreadList } from "./ForkNeedsYou";

type Listed = { readonly type: string };
type BotsInput = Parameters<typeof useForkBotsTab>[0];

/** The rows only the fork puts in Chats: its bots, and the heading over what waits on the user. */
export type ForkHomeItem = ForkBotsTabItem | ForkNeedsYouItem;

const isNeedsYou = (item: Listed): item is ForkNeedsYouItem => item.type === "list-fork-needs-you";
export const isForkHomeItem = (item: Listed): item is ForkHomeItem =>
  isForkBotsTabItem(item) || isNeedsYou(item);

export const forkHomeItemsEqual = (previous: Listed, item: Listed) =>
  isNeedsYou(previous) && isNeedsYou(item)
    ? previous.count === item.count && previous.expanded === item.expanded
    : forkBotsTabItemsEqual(previous, item);

/** fork: bots-tab, bots, inbox. Upstream's list with the fork's rows in it, or the bots tab's own. */
export function useForkHomeList(
  home: Pick<BotsInput, "threads" | "bulkActions"> & {
    readonly selectedEnvironmentId: BotsInput["environmentId"];
  },
  list: {
    readonly needsYou: ReturnType<typeof useForkThreadList>["needsYou"];
    readonly threadListItems: ReadonlyArray<ThreadListRowItem>;
    readonly spaced: ReadonlyArray<ThreadListRowItem | ThreadListShelfSpacerItem>;
  },
  shown: Pick<BotsInput, "now" | "queuedThreadKeys"> & {
    readonly selectedThreadKey: string | null;
    readonly scopedProjectGroup: unknown;
    readonly hasSearchQuery: boolean;
  },
  rows: Pick<BotsInput, "resolvedSnoozePresets"> & {
    readonly sidebarSurface: boolean;
    readonly selectThread: (thread: EnvironmentThreadShell) => void;
    readonly handlePinThread: BotsInput["onPinThread"];
    readonly handleUnpinThread: BotsInput["onUnpinThread"];
  },
) {
  const { needsYou, threadListItems, spaced } = list;
  const inboxCount = useForkInboxCounts();
  const pane = rows.sidebarSurface ? "sidebar" : "screen";
  const { items, inlineItems, header, renderItem, frame, extraData } = useForkBotsTab({
    routeThreadKey: shown.selectedThreadKey,
    waitingElsewhere: needsYou.waiting,
    projectFiltered: shown.scopedProjectGroup !== null,
    inboxCount,
    threads: home.threads,
    environmentId: home.selectedEnvironmentId,
    searching: shown.hasSearchQuery,
    now: shown.now,
    queuedThreadKeys: shown.queuedThreadKeys,
    resolvedSnoozePresets: rows.resolvedSnoozePresets,
    pane,
    onSelectThread: rows.selectThread,
    onPinThread: rows.handlePinThread,
    onUnpinThread: rows.handleUnpinThread,
    bulkActions: home.bulkActions,
  });
  const homeListItems: ReadonlyArray<ThreadListRowItem | ThreadListShelfSpacerItem | ForkHomeItem> =
    items ??
    (inlineItems || needsYou.header.length > 0
      ? [...(inlineItems ?? []), ...needsYou.header, ...spaced]
      : spaced);
  return {
    homeListItems,
    hasShelves: items !== null || spaced !== threadListItems,
    inboxCount,
    header,
    frame,
    extraData,
    renderItem: (item: ForkHomeItem) =>
      isNeedsYou(item) ? (
        <ForkNeedsYouHeader item={item} pane={pane} onToggle={needsYou.toggle} />
      ) : (
        renderItem(item)
      ),
  };
}
