import * as Schema from "effect/Schema";

import { AuthClientMetadataDeviceType } from "./auth.ts";
import { ClientSurface, TrimmedNonEmptyString } from "./baseSchemas.ts";

// The device a user typed a message from, stamped by the server from the sending socket's
// session. The agent runs on the server's machine, which may not be the user's.
export const OrchestrationV2MessageSender = Schema.Struct({
  label: Schema.optional(TrimmedNonEmptyString),
  deviceType: AuthClientMetadataDeviceType,
  os: Schema.optional(TrimmedNonEmptyString),
  surface: Schema.optional(ClientSurface),
  sameMachine: Schema.Boolean,
  hostName: Schema.optional(TrimmedNonEmptyString),
});
export type OrchestrationV2MessageSender = typeof OrchestrationV2MessageSender.Type;
