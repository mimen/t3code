import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { type StackNavigationProp, useNavigation, useRoute } from "nitro-ui-navigation";

import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadShells } from "../../state/threads.ts";

type Place = Pick<ForkInboxEntry, "environmentId" | "threadId" | "key" | "type"> & {
  readonly reported?: true | undefined;
  readonly startedThreadId?: ForkInboxEntry["startedThreadId"];
};

export function useInboxNavigation() {
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const onItem = useRoute().name === "ForkInboxItem";
  const openThread = ({ environmentId, threadId }: ScopedThreadRef, forkDecisionId?: string) =>
    navigation.push("Thread", {
      environmentId,
      threadId,
      title:
        appAtomRegistry.get(environmentThreadShells.threadShellAtom({ environmentId, threadId }))
          ?.title ?? "",
      subtitle: "",
      ...(forkDecisionId ? { forkDecisionId } : {}),
    });
  return {
    navigation,
    openThread,
    /** From an entry's own page the next one takes its place, so Back still leads to the list. */
    openEntry: (item: string) => {
      if (onItem) navigation.setParams({ item, past: false });
      else navigation.push("ForkInboxItem", { item });
    },
    openPast: (item: string) => navigation.push("ForkInboxItem", { item, past: true }),
    openUpdates: (only: string | null) =>
      navigation.push("ForkInboxUpdates", only === null ? {} : { only }),
    /** Opens the bot's thread where this was asked, or at `itemId`, what the bot did about it. */
    showInChat(entry: Place, itemId?: string) {
      const { environmentId, threadId } = entry;
      if (entry.startedThreadId && itemId === undefined)
        return openThread({ environmentId, threadId: entry.startedThreadId });
      // A reported item was never a message. Its thread opens where the bot last spoke.
      openThread(
        { environmentId, threadId },
        entry.reported || entry.type === "wait"
          ? undefined
          : (itemId ?? (entry.type === "question" ? `item:${entry.key}` : entry.key)),
      );
    },
  };
}
