import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { MessageId } from "@t3tools/contracts";
import { uuidv4 } from "../../lib/uuid";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  forkMakeBotInput,
  forkOwnerChoices,
  forkOwnerMenuEdit,
  forkOwnerMenuId,
} from "@t3tools/client-runtime/thread-row-layout";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";

const liveThreads = () => appAtomRegistry.get(environmentThreadShells.threadShellsAtom);

/** fork: collab. A thread's Bots submenu; the bots that own it are on. Empty without any bot. */
export function useForkOwnerMenu(thread: EnvironmentThreadShell) {
  const gt = useGT();
  return useMemo<MenuAction[]>(() => {
    const bots = forkOwnerChoices(liveThreads(), thread);
    if (bots.length === 0) return [];
    return [
      {
        id: "bots",
        title: gt`Bots`,
        image: "person.2",
        subactions: [
          { id: "bot:collaborators", title: gt`Collaborators`, attributes: { disabled: true } },
          ...bots.map((bot) => ({
            id: forkOwnerMenuId(bot.id),
            title: bot.title,
            state: bot.owns ? ("on" as const) : ("off" as const),
          })),
          { id: "bot:make", title: gt`Make this thread a bot…`, image: "plus" },
        ],
      },
    ];
  }, [gt, thread]);
}

/** Adds or removes the bot a Bots submenu id names. False for any other id. */
export function editThreadOwner(thread: EnvironmentThreadShell, menuId: string): boolean {
  const { environmentId, id: threadId } = thread;
  const live = appAtomRegistry.get(
    environmentThreadShells.threadShellAtom({ environmentId, threadId }),
  );
  if (menuId === "bot:make") {
    if (live && !live.botId)
      void runAtomCommand(appAtomRegistry, threadEnvironment.startTurn, {
        environmentId,
        input: forkMakeBotInput(threadId, live, MessageId.make(uuidv4())),
      });
    return true;
  }
  const edit = forkOwnerMenuEdit(menuId, live ?? thread);
  if (edit === null) return false;
  void runAtomCommand(appAtomRegistry, threadEnvironment.editOwner, {
    environmentId,
    input: { threadId, ...edit },
  });
  return true;
}
