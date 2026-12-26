import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { isWaitingOnUser } from "@t3tools/client-runtime/state/fork-bots-section";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { useLocalStorage } from "../hooks/useLocalStorage";
import { SortableSidebarMarker } from "./sidebar/SidebarListMarkers";
import { CollapsibleSectionHeader } from "./ui/collapsible-section-header";

const NEEDS_YOU_EXPANDED_KEY = "t3code:sidebar:needs-you-expanded";

type Threads = readonly EnvironmentThreadShell[];

const notWaiting = (threads: Threads) => threads.filter((thread) => !isWaitingOnUser(thread));

/** Lifts the open threads that wait on the user out of the lists they would otherwise sit in. */
export function useNeedsYou(
  lists: {
    readonly pinnedThreads: Threads;
    readonly activeThreads: Threads;
    readonly workingThreads: Threads;
  },
  routeThreadKey: string | null,
) {
  const [expanded, setExpanded] = useLocalStorage(NEEDS_YOU_EXPANDED_KEY, true, Schema.Boolean);
  const pinnedThreads = notWaiting(lists.pinnedThreads);
  const activeThreads = notWaiting(lists.activeThreads);
  const workingThreads = notWaiting(lists.workingThreads);
  const threads = [...lists.pinnedThreads, ...lists.activeThreads, ...lists.workingThreads].filter(
    isWaitingOnUser,
  );
  return {
    threads,
    visible: expanded
      ? threads
      : threads.filter(
          (thread) =>
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) === routeThreadKey,
        ),
    pinnedThreads,
    activeThreads,
    workingThreads,
    others: [...pinnedThreads, ...activeThreads, ...workingThreads],
    expanded,
    toggle: () => setExpanded((value) => !value),
  };
}

export function NeedsYouHeader(props: { readonly section: ReturnType<typeof useNeedsYou> }) {
  const { section } = props;
  const gt = useGT();
  return (
    <SortableSidebarMarker
      marker="needs-header"
      data-testid="sidebar-needs-header"
      className="relative mx-0.5 h-8"
    >
      <CollapsibleSectionHeader
        data-sidebar-row="shelf:needs"
        data-testid="sidebar-needs-shelf-toggle"
        onClick={section.toggle}
        expanded={section.expanded}
        accessory={<span className="font-normal tabular-nums">{section.threads.length}</span>}
      >
        {gt({ context: "sidebar section, threads waiting on the user" })`Needs you`}
      </CollapsibleSectionHeader>
    </SortableSidebarMarker>
  );
}
