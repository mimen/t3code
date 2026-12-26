import type { RunId } from "@t3tools/contracts";
import { useRef, useState } from "react";

/**
 * Scopes `<QueuedRunsControl>` transient busy/steer/expand state by `scopedThreadKey` so
 * unkeyed server-to-server thread switches never disable another thread's queue controls or
 * leak expanded rows, while preserving an in-flight RPC lock across quick round-trip switches.
 */
export function useForkQueuedRunsThreadState(threadKey: string) {
  const [busyByThread, setBusyByThread] = useState<Readonly<Record<string, RunId>>>({});
  const [expandedThreadKey, setExpandedThreadKey] = useState<string | null>(null);
  const steerInFlightRef = useRef(new Set<string>());

  const busyRunId = busyByThread[threadKey] ?? null;
  const showAll = expandedThreadKey === threadKey;

  const setShowAll = (next: boolean | ((previous: boolean) => boolean)) => {
    setExpandedThreadKey((previousKey) => {
      const resolved = typeof next === "function" ? next(previousKey === threadKey) : next;
      return resolved ? threadKey : previousKey === threadKey ? null : previousKey;
    });
  };

  const setBusyRunIdForThread = (targetKey: string, runId: RunId | null) => {
    setBusyByThread((current) => {
      if (runId === null) {
        if (!(targetKey in current)) return current;
        const next = { ...current };
        delete next[targetKey];
        return next;
      }
      if (current[targetKey] === runId) return current;
      return { ...current, [targetKey]: runId };
    });
  };

  const isSteerInFlight = (targetKey: string) => steerInFlightRef.current.has(targetKey);
  const setSteerInFlight = (targetKey: string, inFlight: boolean) => {
    if (inFlight) steerInFlightRef.current.add(targetKey);
    else steerInFlightRef.current.delete(targetKey);
  };

  return {
    showAll,
    setShowAll,
    busyRunId,
    setBusyRunIdForThread,
    isSteerInFlight,
    setSteerInFlight,
  };
}
