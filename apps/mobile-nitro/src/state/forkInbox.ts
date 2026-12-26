import { createForkInboxAtoms } from "@t3tools/client-runtime/state/fork-bots";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { type EnvironmentId, MessageId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { randomUUID } from "../platform/native.ts";
import { appAtomRegistry } from "./registry.ts";
import { readEnvironmentScope } from "./server.ts";
import { environmentThreadDetails, environmentThreadShells, threadEnvironment } from "./threads.ts";

export const forkInbox = createForkInboxAtoms(
  connectionAtomRuntime,
  environmentThreadShells.threadShellsAtom,
);

export function refreshInbox(environmentId: EnvironmentId) {
  appAtomRegistry.refresh(forkInbox.inboxList({ environmentId, input: {} }));
}

/** Writes to a bot in its own thread, about something its thread shows. */
export async function sendInboxMessage(ref: ScopedThreadRef, text: string) {
  const source = appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref))?.projection
    .thread;
  if (!source || !readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope))
    return false;
  const result = await runAtomCommand(appAtomRegistry, threadEnvironment.startTurn, {
    environmentId: ref.environmentId,
    input: {
      threadId: ref.threadId,
      message: { messageId: MessageId.make(randomUUID()), role: "user", text, attachments: [] },
      runtimeMode: source.runtimeMode,
      interactionMode: source.interactionMode,
      dispatchMode: "auto",
    },
  });
  return result._tag === "Success";
}
