import { useAtomValue } from "@effect/atom-react";
import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ForkInboxQuestionItem } from "@t3tools/client-runtime/state/fork-inbox-text";
import { createForkTimes } from "@t3tools/client-runtime/state/fork-times";

import { appAtomRegistry } from "../rpc/atomRegistry";

const KEY = "t3code:inbox:times";

/** Times the user changed on a calendar and has not sent. A browser that stores nothing keeps them until it closes. */
const forkTimes = createForkTimes({
  registry: appAtomRegistry,
  storage: {
    read: () => {
      try {
        return window.localStorage.getItem(KEY);
      } catch {
        return null;
      }
    },
    write: (saved) => {
      try {
        window.localStorage.setItem(KEY, saved);
      } catch {
        // The change is on screen all the same.
      }
    },
  },
});

export const readForkTimes = forkTimes.of;
export const useForkTimes = (entry: ForkInboxEntry, item: ForkInboxQuestionItem) =>
  forkTimes.of(entry, item, useAtomValue(forkTimes.editsAtom));
