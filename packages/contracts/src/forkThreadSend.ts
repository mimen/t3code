import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { RunId } from "./baseSchemas.ts";
import { OrchestrationV2RunStatus } from "./orchestrationV2.ts";

/** What `t3_thread_send` returns. A message left in a bot's inbox starts no run, so it has none. */
export const forkThreadSendResult = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct(fields).mapFields(
    Struct.assign({
      runId: Schema.optional(RunId),
      status: Schema.optional(OrchestrationV2RunStatus),
      delivery: Schema.Literals(["started", "queued", "steered", "restarted", "inbox"]),
    }),
  );
