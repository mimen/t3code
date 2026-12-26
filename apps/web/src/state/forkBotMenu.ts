import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ContextMenuItem, LocalApi } from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { type ForkBotMenuPlace, withForkBotItems } from "../components/threadActionMenu.forkBots";
import type { ThreadActionMenuId } from "../components/threadActionMenu.logic";
import type { MessageResolver } from "../i18n/messages";
import { readThreadShell } from "./entities";
import { readForkBotMenuState, useForkBotMenuHandler } from "./forkBots";
import { readEnvironmentScope } from "./session";

const canOperate = (target: ScopedThreadRef) =>
  readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);

/** A thread's menu with its bot entries. */
const forkThreadMenuItems = (
  items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
  target: ScopedThreadRef,
  thread: Pick<EnvironmentThreadShell, "botId">,
  resolve: MessageResolver,
  place: ForkBotMenuPlace,
) =>
  withForkBotItems(
    items,
    readForkBotMenuState(target.environmentId, thread.botId, target.threadId),
    { canOperate: canOperate(target), place, resolve },
  );

/** The header's and palette's menu, with the bot entries and what they do. */
export function useForkHeaderMenu() {
  const resolve = useMessages();
  const handle = useForkBotMenuHandler();
  return (
    menu: {
      readonly items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>;
      readonly run: (action: ThreadActionMenuId) => Promise<void>;
    },
    target: ScopedThreadRef,
    thread: Pick<EnvironmentThreadShell, "botId" | "runtimeMode" | "interactionMode">,
  ) => ({
    items: forkThreadMenuItems(menu.items, target, thread, resolve, "header"),
    run: async (action: ThreadActionMenuId) => {
      // Without permission the pick goes on to upstream's menu, which says so.
      if (canOperate(target) && (await handle(target, thread, action))) return;
      await menu.run(action);
    },
  });
}

/**
 * The sidebar row's menu. It opens through the local API, so the API it gets adds the bot entries
 * and answers them itself: the sidebar reads a bot pick as a menu closed without one.
 */
export function useForkBotMenu() {
  const resolve = useMessages();
  const handle = useForkBotMenuHandler();
  return (api: LocalApi | undefined, target: ScopedThreadRef): LocalApi | undefined => {
    const thread = readThreadShell(target);
    if (!api || !thread) return api;
    const show = async (
      items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>,
      ...rest: [
        position?: { x: number; y: number },
        source?: Parameters<LocalApi["contextMenu"]["show"]>[2],
      ]
    ) => {
      const clicked = await api.contextMenu.show(
        forkThreadMenuItems(items, target, thread, resolve, "sidebar"),
        ...rest,
      );
      // Without permission the pick goes on to the sidebar, which says so.
      return clicked !== null && canOperate(target) && (await handle(target, thread, clicked))
        ? null
        : clicked;
    };
    return {
      ...api,
      contextMenu: { ...api.contextMenu, show: show as LocalApi["contextMenu"]["show"] },
    };
  };
}
