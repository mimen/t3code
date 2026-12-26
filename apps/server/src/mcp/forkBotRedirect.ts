// fork: bots -- forwards t3_thread_send calls targeting a departed bot thread to its new machine.
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpThreadSendInput,
} from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import type * as McpInvocationContext from "./McpInvocationContext.ts";
import { OrchestratorToolkit } from "./toolkits/orchestrator/tools.ts";

/**
 * If `input.threadId` is a bot thread that moved to a linked environment, forwards the send there
 * so sibling bots and sensor scripts holding the old id keep working without interruption.
 */
export const forkRedirectDepartedBotSend = Effect.fn("ForkBotRedirect.send")(function* (
  scope: McpInvocationContext.McpInvocationScope,
  input: OrchestratorMcpThreadSendInput,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const target = yield* threads
    .getThreadShell(input.threadId)
    .pipe(Effect.orElseSucceed(() => null));
  if (
    target === null ||
    target.deletedAt !== null ||
    target.botId == null ||
    target.handoff?.state !== "departed"
  ) {
    return undefined;
  }
  const { handoff } = target;
  if (
    scope.client?.linked === true &&
    scope.client.senderThread?.environmentId === handoff.environmentId
  ) {
    return yield* new OrchestratorMcpFailure({
      code: "thread_not_sendable",
      message: `Bot thread ${input.threadId} moved to ${handoff.label} (${handoff.environmentId}) as ${handoff.threadId}.`,
    });
  }
  const forwardingOpt = yield* Effect.serviceOption(PeerForwarding.PeerForwarding);
  if (Option.isNone(forwardingOpt)) {
    return yield* new OrchestratorMcpFailure({
      code: "thread_not_sendable",
      message: `Bot thread ${input.threadId} moved to ${handoff.label} (${handoff.environmentId}) as ${handoff.threadId}. Pass that environmentId and threadId directly.`,
    });
  }
  const { environmentId: _ignored, ...rest } = input;
  return yield* forwardingOpt.value.call(
    scope,
    OrchestratorToolkit.tools.t3_thread_send,
    handoff.environmentId,
    {
      ...rest,
      threadId: handoff.threadId,
    },
  );
});
