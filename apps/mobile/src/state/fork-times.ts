import { useAtomValue } from "@effect/atom-react";
import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import type { ForkInboxQuestionItem } from "@t3tools/client-runtime/state/fork-inbox-text";
import { createForkTimes } from "@t3tools/client-runtime/state/fork-times";

import { writeFileAtomically } from "../lib/atomic-file";
import { appAtomRegistry } from "./atom-registry";

async function savedFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, "fork-inbox-times.json");
}

/** Times the user changed on a calendar and has not sent. */
const forkTimes = createForkTimes({
  registry: appAtomRegistry,
  storage: {
    read: async () => {
      const file = await savedFile();
      return file.exists ? file.text() : null;
    },
    write: async (saved) => writeFileAtomically(await savedFile(), saved),
  },
});

export const readForkTimes = forkTimes.of;
export const useForkTimes = (entry: ForkInboxEntry, item: ForkInboxQuestionItem) =>
  forkTimes.of(entry, item, useAtomValue(forkTimes.editsAtom));
