import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeMcpTestBaseLayer } from "../../testkit/McpToolkitSupport.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";

// Keep the relay fixture's transport and secrets. Only the thread store comes from the in-memory server.
export const pickerThreads = Layer.effect(
  ThreadManagementService,
  ThreadManagementService.pipe(Effect.provide(makeMcpTestBaseLayer())),
);
