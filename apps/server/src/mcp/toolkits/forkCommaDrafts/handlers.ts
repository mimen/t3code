// fork: comma-drafts
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as CommaDrafts from "../../../forkCommaDrafts/CommaDrafts.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { CommaDraftToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(CommaDraftToolkit, {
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
          ? "The draft is in Comma and on a card in this thread. The user sends it; you are told when it goes out."
          : "The draft is waiting in Comma's Drafts for the user to send.",
      };
    }),
  ),
});
