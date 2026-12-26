import type { ForkInboxJob } from "@t3tools/client-runtime/state/fork-inbox-actions";
import { createForkInboxSession } from "@t3tools/client-runtime/state/fork-inbox-session";
import { create } from "zustand";

import { appAtomRegistry } from "../../rpc/atomRegistry";

/** What this tab answered and has not sent. Leaving the page sends it, so nothing is stored. */
export const inboxSession = createForkInboxSession<ForkInboxJob>({ registry: appAtomRegistry });

/** What the user typed as a task's outcome, by request, until it goes out. */
export const useInboxOutcomes = create<Record<string, string>>(() => ({}));
