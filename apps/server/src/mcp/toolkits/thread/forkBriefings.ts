import type { ForkBotItem } from "@t3tools/contracts/forkBots";
import type { ForkBriefingInput, ForkBriefingIssue } from "@t3tools/contracts/forkBriefings";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ForkBots from "../../../orchestration-v2/ForkBots.ts";

const seriesKey = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();
const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/**
 * The questions a report may name, by every id that reaches one, as the id that stays with it: the
 * bot's own, or else the request's. Closed ones count too: the user can answer before the report
 * goes out, and sending it again must still work. So do those a stored report `carried`, even once
 * the bot has dropped them.
 */
function linkableRequests(
  items: readonly Pick<ForkBotItem, "id" | "kind">[],
  turnItems: readonly OrchestrationV2TurnItem[],
  carried: readonly string[],
) {
  const ids = new Map(carried.map((id) => [id, id]));
  const open: string[] = [];
  const reopened = new Map<string, string>();
  for (const item of turnItems) {
    const question = item.type === "user_input_request" ? item.questions[0] : undefined;
    if (
      item.type !== "user_input_request" ||
      !question?.forkRevision ||
      question.forkTask ||
      question.forkSignInInstanceId
    )
      continue;
    const id = question.forkReportItemId ?? item.requestId;
    ids.set(item.requestId, id);
    ids.set(id, id);
    if (item.forkReopenedAs && id === item.requestId) reopened.set(id, item.forkReopenedAs);
    if (item.status === "waiting") open.push(id);
  }
  for (const { id, kind } of items) {
    if (kind !== "decide") ids.delete(id);
    else if (!open.includes(id)) {
      ids.set(id, id);
      open.push(id);
    }
  }
  return {
    open,
    find(requestId: string) {
      let id = ids.get(requestId);
      // Taken back and asked anew: the new one is what the user can still answer.
      for (let next = id; next !== undefined; next = reopened.get(next)) id = next;
      return id;
    },
  };
}

/** A bot sends only reports the user signed up for, each with a page it rendered in its thread. */
export const checkedForkBriefings = Effect.fn("ForkBriefings.checked")(function* (
  thread: { readonly id: ThreadId; readonly botId: string },
  reports: readonly ForkBriefingInput[],
  /** What the bot has open once this call is through, and what it asked before. */
  asks: {
    readonly items: readonly Pick<ForkBotItem, "id" | "kind">[];
    readonly carried: readonly string[];
    readonly turnItems: Effect.Effect<readonly OrchestrationV2TurnItem[], OrchestratorMcpFailure>;
  },
) {
  if (!reports.length) return [];
  const bots = yield* ForkBots.ForkBots;
  const signedUp = new Map(
    (yield* bots.readReports(thread.botId)).map((name) => [seriesKey(name), name]),
  );
  const linkable = reports.some(({ requests }) => requests?.length)
    ? linkableRequests(asks.items, yield* asks.turnItems, asks.carried)
    : undefined;
  return yield* Effect.forEach(reports, ({ report: name, takeaway, attachmentId, requests }) =>
    Effect.gen(function* () {
      const report = signedUp.get(seriesKey(name));
      if (!report)
        return yield* refuse(
          `The user has not signed up for a report named "${name}". Signed up: ${[...signedUp.values()].join(", ") || "none"}. A new report needs the user's yes and its name under \`reports\` in your brief.`,
        );
      const render = yield* bots.findRender(thread.id, attachmentId);
      if (!render)
        return yield* refuse(
          `${attachmentId} is not a page html_render returned in this thread. Publish the report with html_render here and pass its attachmentId.`,
        );
      const named = new Set<string>();
      for (const requestId of requests ?? []) {
        const id = linkable?.find(requestId);
        if (!id)
          return yield* refuse(
            `"${requestId}" is not a question of yours that a report can carry. Use the id of a \`decide\` in \`items\`, or a requestId t3_ask_user returned in this thread. Open now: ${linkable?.open.join(", ") || "none"}. Tasks, sign-ins, secrets and drafts stay out of \`requests\`.`,
          );
        named.add(id);
      }
      return {
        report,
        takeaway: takeaway.replace(/\s+/g, " "),
        attachmentId,
        height: render.height,
        ...(render.heights ? { heights: render.heights } : {}),
        ...(requests ? { requests: [...named] } : {}),
      } satisfies ForkBriefingIssue;
    }),
  );
});
