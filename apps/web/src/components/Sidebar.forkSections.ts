import {
  forkNoProjectLayout,
  forkShownProject,
  type SidebarRowLayout,
} from "@t3tools/client-runtime/thread-row-layout";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ComponentProps } from "react";

import { useForkBotMenu } from "../state/forkBotMenu";
import { useBotsSection } from "./Sidebar.forkBots";
import { splitBotThreads } from "./Sidebar.forkBots.logic";
import { useNeedsYou } from "./Sidebar.forkNeedsYou";
import type { SidebarListItem, SidebarSection } from "./Sidebar.logic";
import type { SortableThreadRow } from "./sidebar/SidebarThreadRow";

type Threads = readonly EnvironmentThreadShell[];
type RowProps = ComponentProps<typeof SortableThreadRow>;

const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
/** Chats with a bot stay eligible for Needs you and Snoozed; its other threads move to Bots. */
const withoutBots = (threads: Threads) => splitBotThreads(threads).others;

/**
 * Upstream's sections with the fork's two on top. Threads waiting on the user, then those nested
 * under their bot, leave the sections they would otherwise sit in.
 */
export function useSections<
  Partition extends {
    readonly visibleThreads: Threads;
    readonly pinnedThreads: Threads;
    readonly activeThreads: Threads;
    readonly workingThreads: Threads;
    readonly snoozedThreads: Threads;
    readonly settledThreads: Threads;
  },
>(partition: Partition, routeThreadKey: string | null) {
  const botThreads = splitBotThreads(partition.visibleThreads).bots;
  const lists = {
    pinnedThreads: withoutBots(partition.pinnedThreads),
    activeThreads: withoutBots(partition.activeThreads),
    workingThreads: withoutBots(partition.workingThreads),
  };
  const snoozedThreads = withoutBots(partition.snoozedThreads);
  const settledThreads = withoutBots(partition.settledThreads);
  const needsYou = useNeedsYou(lists, routeThreadKey);
  const botsSection = useBotsSection(botThreads, routeThreadKey, needsYou.others);
  const forkItems: SidebarListItem[] = [];
  if (needsYou.threads.length > 0) {
    forkItems.push({ kind: "marker", marker: "needs-header" });
    for (const thread of needsYou.visible)
      forkItems.push({ kind: "thread", key: keyOf(thread), section: "needs" });
  }
  if (botsSection.threads.length > 0) {
    forkItems.push({ kind: "marker", marker: "bots-header" });
    forkItems.push(...botsSection.listItems);
    forkItems.push({ kind: "marker", marker: "bots-end" });
  }
  return {
    ...partition,
    pinnedThreads: botsSection.withoutNested(needsYou.pinnedThreads),
    activeThreads: botsSection.withoutNested(needsYou.activeThreads),
    workingThreads: botsSection.withoutNested(needsYou.workingThreads),
    snoozedThreads,
    settledThreads,
    needsYou,
    botsSection,
    /** Everything the list shows above Pinned. */
    forkItems,
    /** Changes when opening one of these sections moves the rows below it. */
    forkLayoutKey: [
      needsYou.expanded,
      botsSection.expanded,
      botsSection.showAll,
      botsSection.groupsKey,
    ].join(":"),
    forkOrdered: [...needsYou.visible, ...botsSection.ordered],
    /** Which section each thread lists in. A later list wins, upstream's included. */
    forkSectionLists: [
      [botThreads, "bots"],
      [botsSection.nested, "bots"],
      [needsYou.threads, "needs"],
    ] as ReadonlyArray<readonly [Threads, SidebarSection]>,
  };
}

type Sections = Pick<ReturnType<typeof useSections>, "needsYou" | "botsSection">;

/** Settling or snoozing moves on to a bot's thread only from another one. */
export const passedOver = (
  keys: ReadonlySet<string>,
  sections: ReadonlyMap<string, SidebarSection>,
  fromKey: string,
): ReadonlySet<string> =>
  sections.get(fromKey) === "bots"
    ? keys
    : new Set([
        ...keys,
        ...[...sections].flatMap(([key, section]) => (section === "bots" ? [key] : [])),
      ]);

// One layout object for every such row, however often the sidebar renders, so memoized rows keep still.
const noProjectLayouts = new WeakMap<SidebarRowLayout, SidebarRowLayout>();
function noProjectLayout(layout: SidebarRowLayout) {
  const known = noProjectLayouts.get(layout) ?? forkNoProjectLayout(layout);
  noProjectLayouts.set(layout, known);
  return known;
}

/** What a row draws differently in the fork: the last word on the props upstream worked out. */
function rowProps({
  botsSection,
  projectByKey,
  rowLayout,
}: Pick<Sections, "botsSection"> & {
  readonly projectByKey: ReadonlyMap<string, Parameters<typeof forkShownProject>[0]>;
  readonly rowLayout: SidebarRowLayout;
}) {
  return (thread: EnvironmentThreadShell, section: SidebarSection): Partial<RowProps> => {
    if (section === "bots") {
      const bot = Boolean(thread.botId);
      return {
        variant: "card",
        bot: botsSection.rowView(thread),
        inbox: bot ? undefined : botsSection.inboxCounts.get(keyOf(thread)),
        layout: botsSection.layout,
        sortableDisabled: true,
        navigationParent: "shelf:bots",
        ...(thread.settledOverride === "settled" ? { variantAction: "unsettle" as const } : {}),
        ...(thread.botId === null ? {} : { snoozeSupported: false, pinningSupported: false }),
      };
    }
    const project = projectByKey.get(`${thread.environmentId}:${thread.projectId}`);
    return {
      inbox: botsSection.inboxCounts.get(keyOf(thread)),
      ...(forkShownProject(project) ? {} : { layout: noProjectLayout(rowLayout) }),
      ...(section === "needs"
        ? {
            variant: "card" as const,
            sortableDisabled: true,
            navigationParent: "shelf:needs",
          }
        : {}),
    };
  };
}

/**
 * What the sidebar's rows and their handlers read. It is a hook so React Compiler treats its results
 * as fixed: a plain call here would keep the row handlers from being cached, and every row would
 * render again with the sidebar.
 */
export function useRows(
  row: Parameters<typeof rowProps>[0] & Sections,
  listed: { readonly threads: Threads; readonly dropping: boolean },
) {
  const withForkBotMenu = useForkBotMenu();
  const { needsYou, botsSection, projectByKey, rowLayout } = row;
  // While a drop settles, the sidebar searches only its own lists, which leave the fork's out.
  const searchableThreads: Threads = listed.dropping
    ? [...needsYou.threads, ...botsSection.home, ...botsSection.nested, ...listed.threads]
    : listed.threads;
  return {
    withForkBotMenu,
    searchableThreads,
    forkRow: rowProps({ botsSection, projectByKey, rowLayout }),
  };
}

/** The names rows show for their projects. A thread without a project shows none. */
export const projectNames =
  (projectByKey: ReadonlyMap<string, Parameters<typeof forkShownProject>[0]>) =>
  (names: Iterable<readonly [string, string]>): Map<string, string> =>
    new Map(
      [...names].filter(([key]) => {
        const project = projectByKey.get(key);
        return !project || forkShownProject(project) !== null;
      }),
    );
