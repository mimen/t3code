import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useMemo } from "react";
import { Platform } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells } from "../../state/threads";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import { useWorkspaceTabsSelector } from "../layout/workspace/WorkspaceTabsContext";
import { forkBotsTabThreads, type ForkBotsTabView } from "../layout/workspace/forkBotsTabState";
import type { WorkspaceSelectionCheck } from "../layout/workspace/workspace-tab-navigation";

const NO_PENDING_TASKS: readonly never[] = [];

/** fork: bots-tab. Home's props for the tab it is drawn in. */
export function useForkBotsTabProps<
  Props extends {
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    readonly pendingTasks: ReadonlyArray<unknown>;
    readonly searchQuery: string;
  },
>(props: Props): Props {
  const botsTab = useWorkspaceTabsSelector((state) => state.selectedTab === "bots") === true;
  const split = useEnabledNavigationTabs().includes("bots");
  const searching = props.searchQuery.trim().length > 0;
  const view: ForkBotsTabView = botsTab ? "bots" : split && !searching ? "chats" : "all";
  const threads = useMemo(() => forkBotsTabThreads(props.threads, view), [props.threads, view]);
  if (view === "all") return props;
  return { ...props, threads, ...(botsTab ? { pendingTasks: NO_PENDING_TASKS } : {}) };
}

/** Chats should never restore a bot selected in a separate Bots tab. */
function forkChatsSelectionCheck(
  check: WorkspaceSelectionCheck,
  split: boolean,
): WorkspaceSelectionCheck {
  if (!split || Platform.OS !== "ios") return check;
  return {
    ...check,
    thread: (selection) => {
      const thread = appAtomRegistry
        .get(
          environmentThreadShells.environmentThreadIndexAtom(
            selection.environmentId as EnvironmentId,
          ),
        )
        .get(selection.threadId as ThreadId);
      return check.thread(selection) && thread?.botId == null;
    },
  };
}

/** That check as an option to spread after upstream's own `check`. */
export const forkChatsSelection = (
  check: WorkspaceSelectionCheck,
  split: boolean,
): { readonly check?: WorkspaceSelectionCheck } => ({
  check: forkChatsSelectionCheck(check, split),
});
