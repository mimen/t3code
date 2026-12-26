import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";

import type { ThreadPreviewState } from "./previewStateStore";
import { appAtomRegistry } from "./rpc/atomRegistry";

/**
 * Creates a non-`keepAlive` per-thread preview state atom family backed by a sparse map so
 * unmounted idle threads are garbage-collected instead of pinning `AtomRegistry` nodes forever,
 * while non-evicted entries (including `listLoaded: true` written before mount) stay readable.
 */
export function forkCreatePreviewStateAtomFamily(
  emptyState: ThreadPreviewState,
  getPreviewThreadRefsAtom: () => Atom.Writable<ReadonlyMap<string, ScopedThreadRef>>,
  onClear: (threadKey: string) => void,
) {
  const states = new Map<string, ThreadPreviewState>();
  const family = Atom.family((threadKey: string) => {
    let rev = 0;
    const tick = Atom.make(0);
    return Atom.writable<ThreadPreviewState, ThreadPreviewState>(
      (get) => {
        get(tick);
        return states.get(threadKey) ?? emptyState;
      },
      (ctx, next) => {
        if (next === emptyState) states.delete(threadKey);
        else states.set(threadKey, next);
        rev += 1;
        ctx.set(tick, rev);
      },
    ).pipe(Atom.withLabel(`preview:thread:${threadKey}`));
  });
  const evict = (ref: ScopedThreadRef, onlyIfIdle: boolean) => {
    const threadKey = scopedThreadKey(ref);
    const current = appAtomRegistry.get(family(threadKey));
    if (onlyIfIdle && !isIdleEmptyPreviewState(current)) return;
    if (current !== emptyState) appAtomRegistry.set(family(threadKey), emptyState);
    appAtomRegistry.update(getPreviewThreadRefsAtom(), (refs) => {
      if (!refs.has(threadKey)) return refs;
      const next = new Map(refs);
      next.delete(threadKey);
      return next;
    });
    if (!onlyIfIdle) onClear(threadKey);
  };
  return {
    family,
    states,
    clearThread: (ref: ScopedThreadRef) => evict(ref, false),
    evictIdle: (ref: ScopedThreadRef) => evict(ref, true),
  };
}

function isIdleEmptyPreviewState(state: ThreadPreviewState): boolean {
  return (
    state.snapshot === null &&
    Object.keys(state.sessions).length === 0 &&
    state.suppressedTabIds.size === 0 &&
    state.closingTabIds.size === 0 &&
    state.activeTabId === null &&
    state.desktopOverlay === null &&
    Object.keys(state.desktopByTabId).length === 0 &&
    state.recentlySeenUrls.length === 0
  );
}

/**
 * Keeps a `followed` subscription map in sync with `previewThreadRefsAtom`: subscribes newly
 * added threads and unsubscribes threads evicted from the index so subscriptions cannot leak.
 */
export function forkPruneUnfollowedPreviewThreads(
  followed: Map<string, () => void>,
  refs: ReadonlyMap<string, ScopedThreadRef>,
): void {
  for (const [threadKey, stop] of followed) {
    if (!refs.has(threadKey)) {
      followed.delete(threadKey);
      stop();
    }
  }
}
