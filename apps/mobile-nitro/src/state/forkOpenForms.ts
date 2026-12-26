import {
  type PendingThreadRequests,
  splitQuestions,
} from "@t3tools/client-runtime/state/thread-requests";
import * as Atom from "effect/reactivity/Atom";

/** fork: inbox. A question in the conversation does not hold the thread, so only forms count. */
export const openFormsAtom = Atom.family((requests: Atom.Atom<PendingThreadRequests | null>) =>
  Atom.make((get) => {
    const pending = get(requests);
    return pending && { ...pending, userInputs: splitQuestions(pending.userInputs).forms };
  }),
);
