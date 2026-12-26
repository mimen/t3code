import { useAtomValue } from "@effect/atom-react";
import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ForkInboxQuestionItem } from "@t3tools/client-runtime/state/fork-inbox-text";
import { createForkTimes } from "@t3tools/client-runtime/state/fork-times";

import { t3Platform } from "../platform/native.ts";
import { appAtomRegistry } from "./registry.ts";

const SAVED_FILE = "fork-inbox-times.json";

/** Times the user changed on a calendar and has not sent. */
const forkTimes = createForkTimes({
  registry: appAtomRegistry,
  storage: {
    read: async () => (await t3Platform().readCacheFile(SAVED_FILE)) ?? null,
    write: async (saved) => {
      await t3Platform().writeCacheFile(SAVED_FILE, saved);
    },
  },
});

export const readForkTimes = forkTimes.of;
export const useForkTimes = (entry: ForkInboxEntry, item: ForkInboxQuestionItem) =>
  forkTimes.of(entry, item, useAtomValue(forkTimes.editsAtom));
