import { forkLandingApproval } from "@t3tools/contracts/forkInboxPullRequest";
import type {
  OrchestrationV2Command,
  OrchestrationV2DomainEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import type { RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/**
 * Fork: a pull request its bot lands itself. The user presses Approve to land, which merges nothing.
 * It closes the item with the pull request number and the head on screen, once, and the bot hands
 * that pin to its landing command. Typed words never do this.
 */

type Respond = Extract<OrchestrationV2Command, { type: "runtime-request.respond" }>;
/** The transport asked the host for the head. Without it the orchestrator takes no approval. */
export const LandingHeadChecked = Context.Reference<boolean>(
  "t3/orchestration-v2/ForkLandingHeadChecked",
  { defaultValue: () => false },
);

const sameText = (a: string | undefined, b: string | undefined, none = "") =>
  (a ?? none).toLowerCase() === (b ?? none).toLowerCase();

/** The approval an answer carries, checked against the item it answers, or undefined for any other. */
export const readLanding = Effect.fn("ForkInboxLanding.read")(function* (
  { forkLand: land, createdBy, decision }: Respond,
  item: OrchestrationV2TurnItem | null | undefined,
) {
  if (!land) return undefined;
  if (createdBy !== "user" || decision !== undefined)
    return yield* Effect.fail("Only the user can approve a pull request to land.");
  if (!(yield* LandingHeadChecked))
    return yield* Effect.fail("Could not check the pull request, so nothing was approved.");
  const question = item?.type === "user_input_request" ? item.questions[0] : undefined;
  const pullRequest = question?.forkFacts?.pullRequest;
  if (!question?.forkRevision || !pullRequest?.botLands)
    return yield* Effect.fail("This request does not take an approval to land.");
  if (
    question.forkRevision !== land.revision ||
    pullRequest.number !== land.number ||
    !sameText(pullRequest.repository, land.repository) ||
    !sameText(pullRequest.host, land.host, "github.com")
  )
    return yield* Effect.fail("This request changed. Open the current version and approve that.");
  const landing = { number: land.number, headSha: land.headSha };
  return { landing, answers: { [question.id]: forkLandingApproval(landing) } };
});

/** Notes how an approved pull request ended. Its item stays closed and its bot is told nothing. */
export const recordLanded = Effect.fn("ForkInboxLanding.landed")(function* (
  threadId: ThreadId,
  change: { readonly requestId: RuntimeRequestId; readonly endedAs: "merged" | "closed" },
  store: Pick<ProjectionStoreV2Shape, "getRuntimeResponseContext">,
  now: DateTime.Utc,
) {
  const { item } = yield* store.getRuntimeResponseContext(threadId, change.requestId);
  if (item?.type !== "user_input_request" || !item.forkLanding || item.forkLanding.endedAs)
    return [];
  return [
    {
      type: "turn-item.updated",
      threadId,
      ...(item.nodeId ? { nodeId: item.nodeId } : {}),
      ...(item.runId ? { runId: item.runId } : {}),
      occurredAt: now,
      payload: {
        ...item,
        forkLanding: { ...item.forkLanding, endedAs: change.endedAs },
        updatedAt: now,
      },
    },
  ] satisfies Array<Omit<OrchestrationV2DomainEvent, "id">>;
});
