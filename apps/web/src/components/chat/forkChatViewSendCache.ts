import type { ThreadId } from "@t3tools/contracts";
import type { ModelSelection } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";

interface DraftSendStateEntry {
  readonly sendInFlight: { current: boolean };
  readonly uncertainSubmissions: { current: Map<string, ThreadId> };
}

const MAX_IDLE_DRAFT_SEND_ENTRIES = 64;

/**
 * Non-`keepAlive` fanout selection atom family backed by a sparse map of non-null selections.
 * Active multi-model draft selections still survive remounts, while ordinary threads (`null`)
 * pin zero `AtomRegistry` nodes and zero map entries.
 */
export function forkCreateDraftFanoutSelectionsAtomFamily() {
  const selections = new Map<string, ReadonlyArray<ModelSelection>>();
  return Atom.family((routeKey: string) => {
    let rev = 0;
    const tick = Atom.make(0);
    return Atom.writable<
      ReadonlyArray<ModelSelection> | null,
      ReadonlyArray<ModelSelection> | null
    >(
      (get) => {
        get(tick);
        return selections.get(routeKey) ?? null;
      },
      (ctx, next) => {
        if (next === null) selections.delete(routeKey);
        else selections.set(routeKey, next);
        rev += 1;
        ctx.set(tick, rev);
      },
    );
  });
}

/**
 * Returns or creates the send-state entry for `routeKey`, sweeping idle entries once the map
 * exceeds `MAX_IDLE_DRAFT_SEND_ENTRIES` so long-lived sessions do not leak unboundedly.
 */
export function forkGetDraftSendState(
  map: Map<string, DraftSendStateEntry>,
  routeKey: string,
): DraftSendStateEntry {
  let state = map.get(routeKey);
  if (state) return state;
  if (map.size >= MAX_IDLE_DRAFT_SEND_ENTRIES) {
    for (const [key, entry] of map) {
      if (!entry.sendInFlight.current && entry.uncertainSubmissions.current.size === 0) {
        map.delete(key);
      }
    }
  }
  state = { sendInFlight: { current: false }, uncertainSubmissions: { current: new Map() } };
  map.set(routeKey, state);
  return state;
}
