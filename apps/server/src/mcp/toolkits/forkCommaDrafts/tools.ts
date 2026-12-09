// fork: comma-drafts
import {
  ForkCommaDraftPlatform,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as CommaDrafts from "../../../forkCommaDrafts/CommaDrafts.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const CommaDraftInput = Schema.Struct({
  to: TrimmedNonEmptyString.annotate({
    description:
      "A phone number or email in any format, a Comma chat GUID, or a Comma conversation id.",
  }),
  text: Schema.String.annotate({ description: "The message, exactly as it would be sent." }),
  note: Schema.optional(
    Schema.String.annotate({
      description: "Private context shown above the draft in Comma's own composer. Never sent.",
    }),
  ),
  attachments: Schema.optional(
    Schema.Array(Schema.String).annotate({ description: "Absolute paths of files to attach." }),
  ),
  force: Schema.optional(
    Schema.Boolean.annotate({
      description: "Replace an unsent draft the user typed in Comma. Only when the user asked.",
    }),
  ),
});

export const CommaDraftResult = Schema.Struct({
  conversationId: Schema.String,
  recipient: Schema.String,
  platform: ForkCommaDraftPlatform,
  card: Schema.Boolean,
  note: Schema.String,
});

export const CommaDraftToolkit = Toolkit.make(
  Tool.make("t3_comma_draft", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      CommaDrafts.CommaDrafts,
      McpInvocationContext.McpInvocationContext,
      ThreadManagementService.ThreadManagementService,
    ],
    description:
      "Put a message draft in Comma, the user's messaging app (iMessage, Gmail, Slack), for the user to send. Nothing is sent. When the user is working with you in this thread, the draft also shows here as a card they edit and send from, and you are told when it goes out; otherwise it waits in Comma's Drafts. Before calling, write in your reply what the draft answers and why; the card shows only the message.",
    parameters: CommaDraftInput,
    success: CommaDraftResult,
  }).annotate(Tool.Destructive, false),
);
