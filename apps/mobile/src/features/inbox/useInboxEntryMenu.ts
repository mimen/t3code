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
import type { MenuAction } from "@react-native-menu/menu";
import { useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { inboxActions, type InboxBots } from "../../state/fork-inbox-list";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";

const toAction = (item: ForkInboxMenuItem): MenuAction => ({
  id: item.id,
  title: item.title,
  ...(item.subtitle ? { subtitle: item.subtitle } : {}),
  ...(item.icon ? { image: item.icon } : {}),
  attributes: { disabled: item.disabled === true },
  ...(item.items ? { subactions: item.items.map(toAction) } : {}),
});

/** The shared menu of an entry, as the native menu takes it. */
export function useInboxEntryMenu(props: {
  readonly entry: ForkInboxEntry;
  readonly bots: InboxBots;
  readonly nowMs: number;
  readonly onShowInChat: (entry: ForkInboxEntry) => void;
  readonly onCustomSnooze: (entry: ForkInboxEntry) => void;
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
    alert: Dialog.alert,
  });
  const { customSnooze } = menu;
  const snooze: MenuAction[] = [
    ...menu.snooze.map(toAction),
    ...(customSnooze
      ? [{ id: "custom", title: "", displayInline: true, subactions: [toAction(customSnooze)] }]
      : []),
  ];
  return {
    canOperate: menu.canOperate,
    run: menu.run,
    snooze,
    dismiss: menu.dismiss ? [toAction(menu.dismiss)] : [],
    actions: menu.items.map((item) =>
      item.id === "snooze" ? { ...toAction(item), subactions: snooze } : toAction(item),
    ),
  };
}
