import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { appAtomRegistry } from "./registry.ts";
import { readEnvironmentScope } from "./server.ts";
import { environmentThreadDetails } from "./threads.ts";

/** fork: inbox. A stale native tap must not answer a revised or sleeping question. */
export function currentInput(ref: ScopedThreadRef, request: ThreadPendingUserInput) {
  if (!readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)) return false;
  const revision = request.questions[0]?.forkRevision;
  if (revision === undefined) return true;
  const current = appAtomRegistry
    .get(environmentThreadDetails.pendingRequestsAtom(ref))
    ?.userInputs.find((entry) => entry.requestId === request.requestId)?.questions[0];
  return (
    current?.forkRevision === revision &&
    (!current.forkSnoozedUntil || Date.parse(current.forkSnoozedUntil) <= Date.now())
  );
}

export const forkRevisionOf = (request: ThreadPendingUserInput) => ({
  forkRevision: request.questions[0]?.forkRevision,
});
