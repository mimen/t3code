// fork: comma-drafts
import { ForkCommaDraftPlatform } from "@t3tools/contracts/forkCommaDrafts";
import { RuntimeRequestId, TrimmedNonEmptyString } from "@t3tools/contracts";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as CommaDrafts from "../../../forkCommaDrafts/CommaDrafts.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const CommaDraftInput = Schema.Struct({
  to: TrimmedNonEmptyString.annotate({
    description:
      "A phone number or email in any format, a Comma chat GUID, or a Comma conversation id.",
  }),
  text: Schema.String.annotate({ description: "The message, exactly as it would be sent." }),
  context: TrimmedNonEmptyString.check(Schema.isMaxLength(8000)).annotate({
    description:
      "Private Inbox Markdown. Explain this recipient's request and why this reply fits. Never sent.",
  }),
  title: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(80)).annotate({
      description:
        'How the Inbox lists it: the act and what it is about, like "Tell Maya who to find Friday". Never sent.',
    }),
  ),
  requestId: Schema.optional(RuntimeRequestId).annotate({
    description: "The answered request this carries out. The draft takes its place in the Inbox.",
  }),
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
  wakeOnSend: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Queue one run with the sent text and conversation id when sent. Leave off unless you must act right after.",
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
      "Prepare an iMessage, Gmail or Slack draft in Comma for the user to edit and send. to takes the conversation id if you have one, never a bare name. Include context so they can review it independently in T3 Inbox. Without a thread card it waits in Comma Drafts. Nothing is sent.",
    parameters: CommaDraftInput,
    success: CommaDraftResult,
  }).annotate(Tool.Destructive, false),
  Tool.make("t3_comma_register", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      CommaDrafts.CommaDrafts,
      McpInvocationContext.McpInvocationContext,
      ThreadManagementService.ThreadManagementService,
    ],
    description:
      "Show an existing Comma agent draft in this thread's Inbox without rewriting or sending it. Use the exact saved updatedAt in milliseconds and recipient address as displayed by Comma. On mismatch stop. Never retry with t3_comma_draft.",
    parameters: Schema.Struct({
      conversationId: TrimmedNonEmptyString,
      draftId: TrimmedNonEmptyString,
      updatedAt: Schema.Int.check(Schema.isGreaterThan(0)),
      recipientAddress: TrimmedNonEmptyString,
      context: CommaDraftInput.fields.context,
      title: CommaDraftInput.fields.title,
      wakeOnSend: CommaDraftInput.fields.wakeOnSend,
    }),
    success: CommaDraftResult,
  })
    .annotate(Tool.Destructive, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
);
