import { CommandId, TurnItemId, RuntimeRequestId } from "@t3tools/contracts";
import { canonicalJsonDigest } from "@t3tools/contracts";
import {
  ForkInboxQuestion,
  ForkInboxEvidence,
  ForkInboxWork,
  ForkInboxUpdate,
  forkInboxRequestId,
  type ForkInboxCommand,
} from "@t3tools/contracts/forkInbox";
import { ForkTaskCommitment, ForkBotItem } from "@t3tools/contracts/forkBots";
import { ForkInboxFacts } from "@t3tools/contracts/forkInboxFacts";
import { OrchestratorMcpFailure } from "@t3tools/contracts";

import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import {
  recentInboxAnswers,
  recentUserMessages,
} from "../../../orchestration-v2/ForkInboxDecisions.ts";
import { availableTaskCommitments } from "../../../orchestration-v2/ForkTaskGate.ts";
import { inboxRequestIds, inboxEvidence } from "../../../orchestration-v2/ForkInbox.ts";
import { talkRevision, unansweredWords } from "../../../orchestration-v2/ForkInboxTalk.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ForkUpdateRatings, RatedUpdateForBots } from "../../forkUpdateRatings.ts";
import { dispatchFailure, newCommandId, readThread } from "../../threadAccess.ts";

/** An agent cannot answer for the user: a message-mode answer is delivered as a human message. */
export const refuseInboxAnswer = (
  questions: ReadonlyArray<{ readonly forkRevision?: number | undefined }>,
) =>
  questions.some((question) => question.forkRevision !== undefined)
    ? new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "Only the user can answer this Inbox request.",
      })
    : Effect.succeed({});

const common = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
};
const ask = Schema.Struct({
  questions: Schema.Array(ForkInboxQuestion).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  clientRequestId: Schema.optional(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
  ),
});
const { quiet: _quiet, since: _since, ...reportedFields } = ForkBotItem.fields;
const ReportedItem = Schema.Struct(reportedFields);
export const inboxTools = [
  Tool.make("t3_ask_user", {
    ...common,
    parameters: ask,
    description:
      "Ask async any time, here and in a bot's Inbox. Give each decision its own Markdown context and recommendation. title names the act. True facts only: due with afterDue (what happens then; closes unanswered), waiting {who,by?} if another person is blocked, quick if a tap settles it. Empty options: free text or sign-in (exact signInInstanceId). For task:true pass commitment {itemId,quote} from t3_list_requests, its exact title as question, steps in context, facts (phone, address, hours), outcome to ask for. For other sign-ins use task:true, manualAuth:true and, for a command, preparedAction {command,cwd,verify?,expiresAt?}: one-line POSIX, absolute cwd, UTC expiry. A reply returns work. Done confirms only the task. Never bundle later approvals, include login URLs or secrets, or ask for credentials or permissions. reportItemId asks a reported item. Reuse clientRequestId only for retries.",
    success: Schema.Struct({ requestIds: Schema.Array(RuntimeRequestId), note: Schema.String }),
  })
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("t3_list_requests", {
    ...common,
    parameters: Schema.Struct({ requestId: Schema.optional(RuntimeRequestId) }),
    description:
      "List open requests, reported items and unused human commitments in this thread. Revise or withdraw requests by ID and revision. For reported items, t3_bot_status replaces them all when items is passed (omit items to keep them). Keep the same IDs for those that remain. `updateRatings` is what the user thought of updates from any bot. After an answer, pass requestId for linked or eligible work.",
    success: Schema.Struct({
      commitments: Schema.optional(
        Schema.Array(
          Schema.Struct({
            ...ForkTaskCommitment.fields,
            title: Schema.String,
            sourceQuestion: Schema.optional(Schema.String),
          }),
        ),
      ),
      recentAnswers: Schema.optional(
        Schema.Array(
          Schema.Struct({
            requestId: RuntimeRequestId,
            reportItemId: Schema.optional(Schema.String),
            revision: Schema.Number,
            question: Schema.String,
            answer: Schema.String,
            answeredAt: Schema.String,
            work: Schema.optional(ForkInboxWork),
          }),
        ),
      ),
      recentMessages: Schema.optional(
        Schema.Array(Schema.Struct({ text: Schema.String, sentAt: Schema.String })),
      ),
      updateRatings: Schema.optional(Schema.Array(RatedUpdateForBots)),
      answered: Schema.optional(
        Schema.Struct({
          revision: Schema.Number,
          work: Schema.optional(ForkInboxWork),
          eligible: Schema.Array(ForkInboxEvidence),
        }),
      ),
      reported: Schema.optional(Schema.Array(ReportedItem)),
      requests: Schema.Array(
        Schema.Struct({
          requestId: RuntimeRequestId,
          revision: Schema.Number,
          question: Schema.String,
          task: Schema.optional(Schema.Boolean),
          manualAuth: ForkInboxQuestion.fields.manualAuth,
          preparedAction: ForkInboxQuestion.fields.preparedAction,
          header: Schema.String,
          context: Schema.optional(Schema.String),
          options: Schema.optional(ForkInboxQuestion.fields.options),
          multiSelect: Schema.optional(Schema.Boolean),
          signInInstanceId: ForkInboxQuestion.fields.signInInstanceId,
          due: Schema.optional(Schema.String),
          snoozedUntil: Schema.optional(Schema.String),
          reportItemId: Schema.optional(Schema.String),
          facts: Schema.optional(ForkInboxFacts),
          startedThreadId: Schema.optional(Schema.String),
          unanswered: Schema.optional(Schema.String),
        }),
      ),
      drafts: Schema.optional(
        Schema.Array(
          Schema.Struct({
            requestId: Schema.String,
            to: Schema.String,
            unanswered: Schema.optional(Schema.String),
            question: Schema.optional(Schema.String),
            replyConversationId: Schema.optional(Schema.String),
            replySince: Schema.optional(Schema.Number),
            revision: Schema.optional(Schema.Number),
          }),
        ),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
  Tool.make("t3_update_request", {
    ...common,
    parameters: ForkInboxUpdate,
    description:
      "Use replacement (keeps task, due and facts you omit; due null clears it) or withdrawReason while open. After an [Inbox reply], do one: replacement rewrites the request, or asks the user something back on it; settledAs closes it when their words settle it, saying in one plain sentence how you read them; reply alone answers and leaves it open. Add a one-sentence reply to the first two. requestId may be a comma-draft id. Its text changes via t3_comma_draft. After an answer, link work once via work {itemId from t3_list_requests, summary}. Public summaries only, no logs or secrets.",
    success: Schema.Struct({ requestId: RuntimeRequestId, open: Schema.Boolean }),
  })
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients),
] as const;

const record = Effect.fn("ForkInbox.recordForCaller")(function* (
  change: ForkInboxCommand["change"],
  key?: string,
) {
  const { threads, scope, projection } = yield* readThread();
  if (!scope.thread || scope.thread.threadId !== projection.thread.id)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "A calling thread is required.",
    });
  const threadId = projection.thread.id;
  const commandId = key
    ? CommandId.make("fork:ask:" + canonicalJsonDigest([threadId, key, change]))
    : yield* newCommandId();
  if (key && change.type === "ask") {
    if (change.questions.length > 1) {
      // Older batches used positional IDs. Preserve exact retries across an upgrade.
      const legacy = change.questions.map((_, i) => forkInboxRequestId(commandId, i));
      const { item } = yield* threads
        .getTurnItem({ threadId, itemId: TurnItemId.make("item:" + legacy[0]) })
        .pipe(Effect.mapError(dispatchFailure));
      if (item) return legacy;
    }
    change = { ...change, clientRequestId: key };
  }
  yield* threads
    .dispatch({
      type: "fork.inbox.record",
      threadId,
      commandId,
      session: scope.thread.providerSessionId,
      change,
    })
    .pipe(Effect.mapError(dispatchFailure));
  return change.type === "ask" ? inboxRequestIds(threadId, commandId, change) : [];
});

export const inboxHandlers = {
  t3_ask_user: McpToolAccess.actsAsCaller((input: typeof ask.Type) =>
    Effect.gen(function* () {
      const requestIds = yield* record(
        { type: "ask", questions: input.questions },
        input.clientRequestId,
      );
      return {
        requestIds,
        note: "Posted. Answers arrive as messages. Continue independent work. Silence is not consent.",
      };
    }),
  ),
  t3_list_requests: McpToolAccess.actsAsCaller(
    (input: { readonly requestId?: RuntimeRequestId | undefined }) =>
      Effect.gen(function* () {
        const { projection, threads } = yield* readThread(
          undefined,
          ["turnItems", "runtimeRequests"],
          { turnItemTypes: ["user_input_request", "user_message", "comma_draft"] },
        );
        const commitments = availableTaskCommitments(projection).filter(
          (c) => !input.requestId || c.itemId === "item:" + input.requestId,
        );
        const recentAnswers = recentInboxAnswers(
          projection.thread.id,
          projection.turnItems,
          input.requestId,
        );
        const available = {
          ...(commitments.length ? { commitments } : {}),
          ...(recentAnswers.length ? { recentAnswers } : {}),
        };
        if (input.requestId?.startsWith("fork:inbox:")) {
          const item = projection.turnItems.find(
            (t) => t.type === "user_input_request" && t.requestId === input.requestId,
          );
          if (
            item?.type === "user_input_request" &&
            !item.forkReopenedAs &&
            item.status === "completed" &&
            item.questionAnswer &&
            item.questions[0]?.forkRevision
          ) {
            const tid = projection.thread.id;
            const runId = item.forkWork
              ? null
              : (yield* threads.getThreadShell(tid).pipe(Effect.mapError(dispatchFailure)))
                  ?.activeRunId;
            const items = runId
              ? (yield* threads
                  .getThreadRecords(tid, ["turnItems"], {
                    turnItemRunId: runId,
                    turnItemTypes: ["file_change", "command_execution"],
                  })
                  .pipe(Effect.mapError(dispatchFailure))).turnItems
              : [];
            return {
              ...available,
              requests: [],
              answered: {
                revision: item.questions[0].forkRevision,
                work: item.forkWork,
                eligible: items.flatMap((t) => inboxEvidence(item, t) ?? []).slice(-8),
              },
            };
          }
        }
        const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
        const open = new Set(
          projection.runtimeRequests.filter((r) => r.status === "pending").map((r) => r.id),
        );
        const reported =
          !input.requestId && projection.thread.botId
            ? (projection.thread.botReport?.items ?? []).map(
                ({ quiet: _quiet, since: _since, snoozedUntil, ...item }) => ({
                  ...item,
                  ...(snoozedUntil && Date.parse(snoozedUntil) > nowMs ? { snoozedUntil } : {}),
                }),
              )
            : [];
        const recentMessages = input.requestId
          ? []
          : recentUserMessages(projection.thread.id, projection.turnItems);
        const drafts = projection.turnItems.flatMap((item) => {
          if (item.type !== "comma_draft" || item.draftStatus !== "open" || item.forkSettledAs)
            return [];
          const unanswered = unansweredWords(item);
          const replyConversationId =
            item.forkThreadId ||
            (item.forkSnoozedUntil && Date.parse(item.forkSnoozedUntil) > nowMs)
              ? undefined
              : item.forkQuestion?.forkFacts?.replyConversationId;
          if (!unanswered && !replyConversationId) return [];
          return [
            {
              requestId: item.id,
              to: item.recipientName,
              ...(unanswered ? { unanswered } : {}),
              ...(replyConversationId && item.forkQuestion
                ? {
                    replyConversationId,
                    question: item.forkQuestion.question,
                    revision: talkRevision(item),
                    replySince: item.forkQuestion.forkFacts?.replySince,
                  }
                : {}),
            },
          ];
        });
        const updateRatings =
          input.requestId || !projection.thread.botId
            ? []
            : yield* (yield* ForkUpdateRatings).recent;
        return {
          ...available,
          ...(drafts.length ? { drafts } : {}),
          ...(recentMessages.length ? { recentMessages } : {}),
          ...(updateRatings.length ? { updateRatings } : {}),
          ...(reported.length ? { reported } : {}),
          requests: projection.turnItems.flatMap((item) => {
            if (
              item.type !== "user_input_request" ||
              !open.has(item.requestId) ||
              (input.requestId && input.requestId !== item.requestId)
            )
              return [];
            const q = item.questions[0];
            return q?.forkRevision
              ? [
                  {
                    requestId: item.requestId,
                    revision: q.forkRevision,
                    question: q.question,
                    header: q.header,
                    ...(q.forkContext ? { context: q.forkContext } : {}),
                    ...(q.options ? { options: q.options } : {}),
                    ...(q.multiSelect ? { multiSelect: true } : {}),
                    ...(q.forkSignInInstanceId ? { signInInstanceId: q.forkSignInInstanceId } : {}),
                    ...(q.forkReportDue ? { due: q.forkReportDue } : {}),
                    ...(q.forkSnoozedUntil && Date.parse(q.forkSnoozedUntil) > nowMs
                      ? { snoozedUntil: q.forkSnoozedUntil }
                      : {}),
                    ...(q.forkPreparedAction ? { preparedAction: q.forkPreparedAction } : {}),
                    ...(q.forkManualAuth ? { manualAuth: true } : {}),
                    ...(q.forkTask ? { task: true } : {}),
                    ...(q.forkReportItemId ? { reportItemId: q.forkReportItemId } : {}),
                    ...(q.forkThreadId ? { startedThreadId: q.forkThreadId } : {}),
                    ...(q.forkFacts ? { facts: q.forkFacts } : {}),
                    ...(unansweredWords(item) ? { unanswered: unansweredWords(item)! } : {}),
                  },
                ]
              : [];
          }),
        };
      }),
  ),
  t3_update_request: McpToolAccess.actsAsCaller((input: typeof ForkInboxUpdate.Type) =>
    Effect.gen(function* () {
      yield* record({ ...input, type: "update" });
      return {
        requestId: input.requestId,
        open: input.withdrawReason === undefined && input.settledAs === undefined && !input.work,
      };
    }),
  ),
};
