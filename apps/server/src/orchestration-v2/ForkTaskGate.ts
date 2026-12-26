import { canonicalJsonDigest } from "@t3tools/contracts";
import { forkBotReport, type ForkTaskCommitment } from "@t3tools/contracts/forkBots";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ServerCommand,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { commitmentAction, taskCommitments } from "./ForkTaskCommitment.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import type { ProviderSessionManagerV2Shape } from "./ProviderSessionManager.ts";

type Store = Pick<ProjectionStoreV2Shape, "getThreadRecords">;

function claimKey({ itemId, quote }: ForkTaskCommitment) {
  return canonicalJsonDigest([itemId, quote]);
}

export function availableTaskCommitments(projection: {
  readonly thread: OrchestrationV2AppThread;
  readonly turnItems: readonly OrchestrationV2TurnItem[];
}) {
  const candidates = taskCommitments(projection);
  if (!candidates.length) return [];
  const used = new Set(projection.thread.botReport?.usedCommitments);
  for (const item of projection.turnItems) {
    if (item.type !== "user_input_request") continue;
    for (const q of item.questions) if (q.forkTaskClaim) used.add(q.forkTaskClaim);
    for (const q of item.forkPriorQuestions ?? []) if (q.forkTaskClaim) used.add(q.forkTaskClaim);
  }
  return candidates
    .filter((c) => !used.has(claimKey(c)))
    .map((c) => ({
      ...c,
      title: commitmentAction(c.quote),
    }));
}

const missing =
  "A new task needs a matching human commitment. Use t3_list_requests and copy a commitment's itemId, quote and exact title, or offer a decision with a specific “I'll …” option first.";

// Each claim is consumed in the same command as its task. Keep only a digest in projections.
export function taskGate(store: Store, thread: OrchestrationV2AppThread) {
  const claimed = new Set<string>();
  let available: ReturnType<typeof availableTaskCommitments> | undefined;
  const saidAt = new Map<string, string>();
  const claim = Effect.fn("ForkTaskGate.claim")(function* (
    title: string,
    commitment: ForkTaskCommitment | undefined,
    reported = false,
  ) {
    if (!commitment) return yield* Effect.fail(missing);
    if (!available) {
      const { turnItems } = yield* store.getThreadRecords(thread.id, ["turnItems"], {
        turnItemTypes: ["user_message", "user_input_request"],
      });
      available = availableTaskCommitments({ thread, turnItems });
      for (const item of turnItems) {
        const at = item.completedAt ?? item.startedAt;
        if (at) saidAt.set(item.id, DateTime.formatIso(at));
      }
    }
    const key = claimKey(commitment);
    const match = available.find(
      (c) => c.itemId === commitment.itemId && c.quote === commitment.quote,
    );
    if (!match || claimed.has(key))
      return yield* Effect.fail("This commitment is stale, invalid or already used. " + missing);
    const expected = reported ? match.title.slice(0, 120).trimEnd() : match.title;
    if (title.replace(/[.!]$/, "").toLowerCase() !== expected.toLowerCase())
      return yield* Effect.fail("Use the matching commitment title: " + expected);
    claimed.add(key);
    return { key, agreedAt: saidAt.get(commitment.itemId) };
  });
  return { claim, claimed };
}

type Report = Extract<OrchestrationV2ServerCommand, { type: "thread.bot.report" }>;

export const checkedBotReport = Effect.fn("ForkTaskGate.report")(function* (
  command: Report,
  thread: OrchestrationV2AppThread,
  store: Store & Pick<ProjectionStoreV2Shape, "pendingReportItems" | "getRunningTurnContext">,
  sessions: Pick<ProviderSessionManagerV2Shape, "ownsMcpCredential">,
  now: DateTime.Utc,
) {
  if (command.session !== undefined) {
    const { run, providerThread, providerTurn } = yield* store.getRunningTurnContext(
      command.threadId,
    );
    if (
      !run?.rootNodeId ||
      !providerTurn ||
      !providerThread?.providerSessionId ||
      !(yield* sessions.ownsMcpCredential(
        providerThread.providerSessionId,
        command.threadId,
        command.session,
      ))
    ) {
      return yield* Effect.fail("The requesting session is no longer running.");
    }
  }
  const previous = thread.botReport;
  if (command.preserveItems) {
    if (command.items !== undefined) {
      return yield* Effect.fail("Pass either items or preserveItems, not both.");
    }
    const report = forkBotReport({ ...command, items: previous?.items ?? [] }, now, previous);
    const used = previous?.usedCommitments ?? [];
    return used.length ? { ...report, usedCommitments: used.slice(-32) } : report;
  }
  if (command.items !== undefined && command.items.length === 0 && !command.clearItems) {
    const existing = previous?.items ?? [];
    if (existing.length > 0) {
      const ids = existing.map((item) => item.id).join(", ");
      return yield* Effect.fail(
        `Refusing to clear ${existing.length} open report item(s) (${ids}) with items: []. Omit items for a status-only update, pass the still-open items, or pass clearItems: true to clear them.`,
      );
    }
  }
  const pending = command.items?.length
    ? yield* store.pendingReportItems(command.threadId)
    : undefined;
  const proofs = new Map<string, ForkTaskCommitment | undefined>();
  const items = [];
  for (const { commitment, ...item } of command.items ?? []) {
    if (pending?.has(item.id)) continue;
    if (proofs.has(item.id)) return yield* Effect.fail("Use each report ID once.");
    proofs.set(item.id, commitment);
    items.push(item);
  }
  const report = forkBotReport(
    { ...command, items: command.items ? items : undefined },
    now,
    previous,
  );
  const gate = taskGate(store, thread);
  for (const item of report.items ?? []) {
    if (item.kind !== "do") continue;
    const prior = previous?.items?.find((x) => x.id === item.id);
    const strippedPrior = prior?.summary.replace(/\s*\(recommended\)[.!]?$/i, "");
    if (
      prior?.kind === "do" &&
      !prior.manualAuth &&
      !item.manualAuth &&
      (prior.summary === item.summary ||
        (strippedPrior !== prior.summary && strippedPrior === item.summary))
    )
      continue;
    const commitment = proofs.get(item.id);
    if (!item.manualAuth || commitment) yield* gate.claim(item.summary, commitment, true);
  }
  const used = [...(previous?.usedCommitments ?? []), ...gate.claimed];
  return used.length ? { ...report, usedCommitments: used.slice(-32) } : report;
});
