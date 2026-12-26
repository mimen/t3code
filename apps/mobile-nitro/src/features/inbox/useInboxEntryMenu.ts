import { useAtomValue } from "@effect/atom-react";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxEntryMenu,
  type ForkInboxMenuItem,
} from "@t3tools/client-runtime/state/fork-inbox-phone";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";

import { useMessages } from "../../i18n/messages.ts";
import { inboxActions, type InboxBots } from "../../state/forkInboxList.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import type { MenuEntry } from "../../ui/ContextMenu.tsx";
import { alert } from "../../ui/uikit.ts";
import { chooseCustomSnooze } from "../home/threadListActions.ts";

const toEntry = (item: ForkInboxMenuItem): MenuEntry => ({
  id: item.id,
  title: item.title,
  ...(item.subtitle ? { subtitle: item.subtitle } : {}),
  ...(item.icon ? { systemImage: item.icon } : {}),
  disabled: item.disabled === true,
  ...(item.items ? { children: item.items.map(toEntry) } : {}),
});

/** The shared menu of an entry, as the native menus take it. */
export function useInboxEntryMenu(props: {
  readonly entry: ForkInboxEntry;
  readonly bots: InboxBots;
  readonly nowMs: number;
  readonly onShowInChat: (entry: ForkInboxEntry) => void;
  /** It left the list by the user's hand. */
  readonly onClosed: (entry: ForkInboxEntry) => void;
}) {
  const { entry } = props;
  const { environmentId } = entry;
  const menu = forkInboxEntryMenu({
    ...props,
    bot: props.bots.name(forkInboxBotKey(entry)),
    canOperate: useEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
    presets: useAtomValue(
      serverEnvironment.configValueAtom(environmentId),
      (config) => config?.settings.snoozePresets,
    ),
    actions: inboxActions,
    m: useMessages(),
    alert,
    onCustomSnooze: () =>
      void chooseCustomSnooze().then((until) => {
        if (!until) return;
        void inboxActions.snoozeEntry(entry, until);
        props.onClosed(entry);
      }),
  });
  const snooze = [...menu.snooze, ...(menu.customSnooze ? [menu.customSnooze] : [])].map(toEntry);
  const dismiss = menu.dismiss ? toEntry(menu.dismiss) : null;
  return {
    canOperate: menu.canOperate,
    run: menu.run,
    snooze,
    dismiss,
    entries: [
      ...menu.items.map((item) =>
        item.id === "snooze" ? { ...toEntry(item), children: snooze } : toEntry(item),
      ),
      ...(dismiss ? [dismiss] : []),
    ],
  };
}
