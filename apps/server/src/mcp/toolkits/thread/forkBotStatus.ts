import { ForkBotReportedItems } from "@t3tools/contracts/forkBots";
import { ForkBotUpdateInputs, withForkFacts } from "@t3tools/contracts/forkInboxFacts";
import { ForkTodayInput } from "@t3tools/contracts/forkToday";
import { checkedToday } from "./forkToday.ts";
import { ForkBriefingInputs } from "@t3tools/contracts/forkBriefings";
import { OrchestrationV2DispatchCommandResult } from "@t3tools/contracts";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { dispatchFailure, newCommandId, readThread } from "../../threadAccess.ts";
import { checkedForkBriefings } from "./forkBriefings.ts";

export const ForkBotStatusTool = Tool.make("t3_bot_status", {
  description: [
    "End every bot run with this, on your own bot thread.",
    "`items`: omit to keep the open ones (preferred on narrow wakes). Otherwise pass everything open for the user, or `[]` with `clearItems: true`. Each has your `id`, a `summary` (<=120 chars) and a `title` naming the act. Add only true facts: ISO `due` with `afterDue` (what happens then; closes unanswered), `waiting` {who,by?} if another person is blocked, `quick` for a glance and a tap.",
    "A `decide` is in the user's Inbox at once, like a t3_ask_user question, so never raise one both ways. Include question, Markdown context (up to 2000 characters) and 2 to 4 options with label and description. Refresh facts under the same id and drop stale items.",
    "Use `do` only for personal commitments: pass commitment {itemId,quote} from t3_list_requests and copy its title word for word as summary (first 120 characters). Give context with steps and what counts as done, `facts` (phone, address, hours) and the `outcome` to ask for. Omit credentials and private links. Any reply closes it and hands work back. Check what the user actually did or authorized and handle the rest within your permissions.",
    "If access blocks you, ask only for the minimum unlock: t3_ask_user with signInInstanceId, request_secret, or a do item with manualAuth:true for sign-in outside T3.",
    "`updates`: news the user does not already expect, one line each, in plain words without PR numbers or ids. Most runs send none. Send one when someone answered or confirmed, something they were waiting on from outside happened, their calendar or money changed in a way they did not set up, or something they approved failed or came out different. Never send approved work that went as planned, upkeep, progress or anything still pending.",
    "Before sending one, read `updateRatings` from t3_list_requests: what the user wants more or less of, from any bot. If they rated a kind `less`, do not send that kind, whichever bot sent it. Ratings are examples of taste, never permission to act.",
    "`reports`: only a recurring page the user signed up for, which they read in full in their Inbox. Publish it with html_render first. Routine status is never a report.",
    "`status`: one line, under 80 characters, on where your area stands, shown on your sidebar row.",
  ].join(" "),
  parameters: Schema.Struct({
    items: Schema.optional(ForkBotReportedItems).annotate({
      description:
        "Omit to keep existing open items. Otherwise every open ask (`decide`) or commitment (`do`).",
    }),
    clearItems: Schema.optional(Schema.Boolean).annotate({
      description: "Set `true` with `items: []` to explicitly clear existing open items.",
    }),
    updates: Schema.optional(ForkBotUpdateInputs),
    reports: Schema.optional(ForkBriefingInputs),
    today: Schema.optional(Schema.NullOr(ForkTodayInput)).annotate({
      description:
        "Only the bot assigned Today. Replace the day in its IANA timeZone (YYYY-MM-DD, schedule HH:mm). Stable line ids. Link each insight to real Inbox items by owning threadId and key (report item id, request id or draft turn item id), or to a bot threadId. Omit to keep, null to withdraw.",
    }),
    status: Schema.String.check(Schema.isMaxLength(2000)),
  }),
  success: OrchestrationV2DispatchCommandResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
})
  // It writes only the caller's own thread, so a read-only or plan-mode bot can still report.
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const forkBotStatusHandler = McpToolAccess.actsAsCaller(
  (input: {
    readonly items?: typeof ForkBotReportedItems.Type | undefined;
    readonly clearItems?: boolean | undefined;
    readonly updates?: typeof ForkBotUpdateInputs.Type | undefined;
    readonly today?: ForkTodayInput | null | undefined;
    readonly reports?: typeof ForkBriefingInputs.Type | undefined;
    readonly status: string;
  }) =>
    Effect.gen(function* () {
      const { threads, scope, projection } = yield* readThread();
      if (!scope.thread || scope.thread.threadId !== projection.thread.id) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A calling thread is required.",
        });
      }
      const { id, botId } = projection.thread;
      if (!botId) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "This thread has no bot. Only a bot thread reports its status.",
        });
      }
      if (input.items === undefined && input.clearItems === true) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Pass items: [] alongside clearItems: true to clear open items.",
        });
      }
      const { botReport } = projection.thread;
      const today = yield* checkedToday(botId, input.today);
      const briefings = yield* checkedForkBriefings({ id, botId }, input.reports ?? [], {
        items: input.items ?? botReport?.items ?? [],
        carried: (botReport?.briefings ?? []).flatMap(({ requests }) => requests ?? []),
        turnItems: threads
          .getThreadRecords(id, ["turnItems"], { turnItemTypes: ["user_input_request"] })
          .pipe(
            Effect.map(({ turnItems }) => turnItems),
            Effect.mapError(dispatchFailure),
          ),
      });
      const result = yield* threads
        .dispatch({
          type: "thread.bot.report",
          commandId: yield* newCommandId(),
          threadId: projection.thread.id,
          session: scope.thread.providerSessionId,
          // The report reads asks, owed and due from the items.
          asks: 0,
          status: input.status,
          due: false,
          ...(input.updates?.length ? { updates: input.updates } : {}),
          ...(today !== undefined ? { today } : {}),
          ...(briefings.length ? { briefings } : {}),
          ...(input.items === undefined
            ? { preserveItems: true }
            : {
                // Phones from before the shared list keep to what they showed. See `ForkBotItem.quiet`.
                items: input.items.map((item) =>
                  item.kind === "decide"
                    ? { ...item, quiet: true as const }
                    : { ...item, context: withForkFacts(item.context, item.facts, 2_000) },
                ),
                ...(input.clearItems ? { clearItems: true } : {}),
              }),
        })
        .pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence };
    }),
);
