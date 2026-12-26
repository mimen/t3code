import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  type EnvironmentThreadShell,
  threadRuntimeIsActive,
} from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type * as Atom from "effect/reactivity/Atom";
import { getMessages, msg } from "gt-react";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { appAtomRegistry, subscribeAtomChanges } from "../rpc/atomRegistry";
import { liveShellEnvironmentIdsAtom } from "./shell";
import { environmentThreadShells } from "./threads";

export const FORK_CHECK_IN_LIMIT = 3;

type Start = (thread: EnvironmentThreadShell) => Promise<boolean>;
interface CheckIn {
  readonly target: Pick<EnvironmentThreadShell, "environmentId" | "id" | "botId">;
  readonly start: Start;
  readonly unsubscribe: () => void;
  phase: "pending" | "sending" | "accepted";
  previousRun?: string | undefined;
}

export function createForkCheckInQueue(
  liveEnvironments: Atom.Atom<ReadonlySet<EnvironmentId>>,
  shell: (ref: ScopedThreadRef) => Atom.Atom<EnvironmentThreadShell | null>,
  reportFailure: (failed: number, total: number) => void,
) {
  const queue = new Map<string, CheckIn>();
  let scheduled = false;

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(drain);
  }

  function finish(key: string) {
    queue.get(key)?.unsubscribe();
    queue.delete(key);
  }

  async function send(key: string, job: CheckIn, thread: EnvironmentThreadShell) {
    job.phase = "sending";
    job.previousRun = thread.latestRun?.runId;
    const accepted = await job.start(thread).catch(() => false);
    if (accepted) job.phase = "accepted";
    else {
      finish(key);
      reportFailure(1, 1);
    }
    schedule();
  }

  function drain() {
    scheduled = false;
    const live = appAtomRegistry.get(liveEnvironments);
    const now = new Date().toISOString();
    const total = queue.size;
    let failed = 0;
    let available = FORK_CHECK_IN_LIMIT;
    const ready: [string, CheckIn, EnvironmentThreadShell][] = [];
    for (const [key, job] of queue) {
      const { environmentId, id, botId } = job.target;
      const thread = appAtomRegistry.get(shell(scopeThreadRef(environmentId, id)));
      if (job.phase === "sending" || (job.phase === "accepted" && !live.has(environmentId))) {
        available--;
        continue;
      }
      if (!thread || thread.deletedAt !== null) {
        finish(key);
        if (job.phase === "pending") failed++;
        continue;
      }
      const busy =
        threadRuntimeIsActive(thread.runtime) ||
        thread.runtime?.activeRunId != null ||
        (thread.latestRun != null &&
          ["preparing", "queued", "starting", "running", "waiting"].includes(
            thread.latestRun.status,
          ));
      if (job.phase === "accepted") {
        // A command receipt precedes the new run's shell, and a reconnect can replay stale idle rows.
        if (busy || !thread.latestRun || thread.latestRun.runId === job.previousRun) available--;
        else finish(key);
        continue;
      }
      if (
        !live.has(environmentId) ||
        !botId ||
        thread.botId !== botId ||
        thread.archivedAt !== null ||
        thread.settledOverride === "settled" ||
        effectiveSnoozed(thread, { now })
      ) {
        finish(key);
        failed++;
      } else if (!busy) ready.push([key, job, thread]);
    }
    if (failed) reportFailure(failed, total);
    for (const [key, job, thread] of ready.slice(0, available)) void send(key, job, thread);
  }

  return function enqueue(threads: readonly EnvironmentThreadShell[], start: Start) {
    for (const { environmentId, id, botId } of threads) {
      const ref = scopeThreadRef(environmentId, id);
      const key = scopedThreadKey(ref);
      if (queue.has(key)) continue;
      const stopThread = subscribeAtomChanges(shell(ref), schedule);
      const stopLive = subscribeAtomChanges(liveEnvironments, schedule);
      queue.set(key, {
        target: { environmentId, id, botId },
        start,
        phase: "pending",
        unsubscribe() {
          stopThread();
          stopLive();
        },
      });
    }
    schedule();
  };
}

function reportFailure(failed: number, total: number) {
  void getMessages().then((m) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg`Couldn't start /here with ${{ count: failed }} of ${{ total }} bots`),
      }),
    ),
  );
}

export const enqueueForkCheckIns = createForkCheckInQueue(
  liveShellEnvironmentIdsAtom,
  environmentThreadShells.quietThreadShellAtom,
  reportFailure,
);
