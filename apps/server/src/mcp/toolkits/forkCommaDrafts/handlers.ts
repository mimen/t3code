// fork: comma-drafts
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as CommaDrafts from "../../../forkCommaDrafts/CommaDrafts.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { CommaDraftToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(CommaDraftToolkit, {
  t3_comma_register: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { thread } = yield* McpInvocationContext.McpInvocationContext;
      if (!thread || thread.subagent) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Register this draft from its owning thread.",
        });
      }
      const drafts = yield* CommaDrafts.CommaDrafts;
      const result = yield* drafts
        .register(input, thread.threadId)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
      return {
        ...result,
        note: "The existing draft is on a card in this thread. Nothing was sent.",
      };
    }),
  ),
  t3_comma_draft: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const drafts = yield* CommaDrafts.CommaDrafts;
      const result = yield* drafts
        .prepare(input, { threadId: scope.thread?.threadId })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
      return {
        ...result,
        note: result.card
          ? input.wakeOnSend === true
            ? "The draft is in Comma and on a card in this thread. The user sends it; a run will be queued with the sent text when it goes out."
            : "The draft is in Comma and on a card in this thread. The user sends it; you are told when it goes out."
          : "The draft is waiting in Comma's Drafts for the user to send.",
      };
    }),
  ),
});
