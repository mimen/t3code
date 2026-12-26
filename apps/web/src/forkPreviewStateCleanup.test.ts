import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { draftFanoutSelectionsAtom, draftSendState } from "./components/chat/chatViewSend";
import { forkPruneUnfollowedPreviewThreads } from "./forkPreviewStateCleanup";
import {
  clearThreadPreviewState,
  evictIdleThreadPreviewState,
  previewThreadRefsAtom,
  readThreadPreviewState,
  reconcilePreviewServerSessions,
  resetPreviewStateForTests,
} from "./previewStateStore";
import { appAtomRegistry } from "./rpc/atomRegistry";

const envId = EnvironmentId.make("env-1");

describe("forkPreviewStateCleanup and draft send cache", () => {
  afterEach(() => {
    resetPreviewStateForTests();
  });

  it("keeps listLoaded readable without mount, evicts idle empty threads, and unsubscribes followed listeners", () => {
    const ref = scopeThreadRef(envId, ThreadId.make("thread-empty"));
    const key = scopedThreadKey(ref);

    reconcilePreviewServerSessions(ref, {
      sessions: [],
      serverEpoch: "epoch-1",
      revision: 1,
    });
    expect(readThreadPreviewState(ref).listLoaded).toBe(true);
    expect(appAtomRegistry.get(previewThreadRefsAtom).has(key)).toBe(true);

    const stop = vi.fn();
    const followed = new Map<string, () => void>([[key, stop]]);

    evictIdleThreadPreviewState(ref);
    expect(appAtomRegistry.get(previewThreadRefsAtom).has(key)).toBe(false);
    expect(readThreadPreviewState(ref).listLoaded).toBe(false);

    forkPruneUnfollowedPreviewThreads(followed, appAtomRegistry.get(previewThreadRefsAtom));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(followed.size).toBe(0);
  });

  it("evicts a cleared thread from previewThreadRefsAtom", () => {
    const ref = scopeThreadRef(envId, ThreadId.make("thread-cleared"));
    const key = scopedThreadKey(ref);
    reconcilePreviewServerSessions(ref, {
      sessions: [],
      serverEpoch: "epoch-1",
      revision: 1,
    });
    clearThreadPreviewState(ref);
    expect(appAtomRegistry.get(previewThreadRefsAtom).has(key)).toBe(false);
  });

  it("persists non-null fanout selections across reads and sweeps idle draftSendState entries", () => {
    const atom = draftFanoutSelectionsAtom("route-1");
    expect(appAtomRegistry.get(atom)).toBeNull();
    const selection = [{ instanceId: "codex", model: "gpt-5.4" }] as never;
    appAtomRegistry.set(atom, selection);
    expect(appAtomRegistry.get(atom)).toBe(selection);
    appAtomRegistry.set(atom, null);
    expect(appAtomRegistry.get(atom)).toBeNull();

    const active = draftSendState("route-active");
    active.sendInFlight.current = true;
    for (let i = 0; i < 70; i++) {
      draftSendState(`route-idle-${i}`);
    }
    expect(draftSendState("route-active")).toBe(active);
    active.sendInFlight.current = false;
  });
});
