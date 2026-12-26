import { MessageId } from "@t3tools/contracts/baseSchemas";
import { randomUUID } from "../../platform/native.ts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  forkMakeBotInput,
  forkOwnerChoices,
  forkOwnerMenuEdit,
  forkOwnerMenuId,
} from "@t3tools/client-runtime/thread-row-layout";
import { msg } from "gt-i18n";

import type { MessageResolver } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadShells, threadEnvironment } from "../../state/threads.ts";

const liveThreads = () => appAtomRegistry.get(environmentThreadShells.threadShellsAtom);

/** fork: collab. A thread's Bots submenu; the bots that own it are on. Empty without any bot. */
export function forkOwnerActions(thread: EnvironmentThreadShell, m: MessageResolver) {
  const owners = forkOwnerChoices(liveThreads(), thread);
  if (owners.length === 0) return [];
  return [
    {
      id: "bots",
      title: m(msg("Bots")),
      image: "person.2",
      subactions: [
        { id: "bot:collaborators", title: m(msg("Collaborators")), disabled: true },
        ...owners.map((bot) => ({
          id: forkOwnerMenuId(bot.id),
          title: bot.title,
          on: bot.owns,
        })),
        { id: "bot:make", title: m(msg("Make this thread a bot…")), image: "plus" },
      ],
    },
  ];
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
        input: forkMakeBotInput(threadId, live, MessageId.make(randomUUID())),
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
