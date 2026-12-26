import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  type ForkCalendar,
  FORK_OFFERS_MAX,
  ForkTimeWindow,
} from "@t3tools/contracts/forkCalendar";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { forkOfferedWindows, type ForkWindows, sameForkWindows } from "./forkCalendar.ts";
import type { ForkInboxQuestionItem } from "./forkInboxText.ts";

/**
 * Fork: the times as the user has changed them, until they are sent. They belong to one version of a
 * request, on this device, and outlive the page and the app. Only times are kept, no calendar.
 */

const Edit = Schema.Struct({
  windows: Schema.Array(ForkTimeWindow).check(Schema.isMaxLength(FORK_OFFERS_MAX)),
  /** As they were before the last change. */
  before: Schema.optional(Schema.Array(ForkTimeWindow)),
});
type Edit = typeof Edit.Type;
const Saved = Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Edit])));
const decodeSaved = Schema.decodeUnknownOption(Saved);
const encodeSaved = Schema.encodeSync(Saved);

/** Requests are answered in days, so the oldest changes go first. */
const KEPT = 40;

export interface ForkTimesStorage {
  readonly read: () => string | null | Promise<string | null>;
  readonly write: (saved: string) => void | Promise<void>;
}

const keyOf = (
  target: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  item: Pick<ForkInboxQuestionItem, "requestId" | "questions">,
) => [target.environmentId, target.threadId, item.requestId, item.questions[0]?.id].join("\n");

export function createForkTimes(options: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly storage: ForkTimesStorage;
}) {
  const { registry, storage } = options;
  const editsAtom = Atom.make<ReadonlyMap<string, Edit>>(new Map()).pipe(
    Atom.keepAlive,
    Atom.withLabel("fork-times:edits"),
  );
  const restore = (saved: string | null) => {
    const known = saved === null ? undefined : Option.getOrUndefined(decodeSaved(saved));
    // What was changed while the file was being read is newer than the file.
    if (known) registry.update(editsAtom, (edits) => new Map([...known, ...edits]));
  };
  let ready: Promise<void> | null = null;
  const first = storage.read();
  if (typeof first === "string" || first === null) restore(first);
  else ready = first.then(restore, () => undefined);
  let writing: Promise<void> = Promise.resolve();
  const save = () => {
    const write = () => storage.write(encodeSaved([...registry.get(editsAtom)]));
    if (!ready) return void write();
    // In turn, and never before the file was read, or it would be lost.
    writing = writing
      .then(() => ready)
      .then(write)
      .catch(() => undefined);
  };
  const set = (key: string, edit: Edit | undefined) => {
    registry.update(editsAtom, (edits) => {
      const next = new Map(edits);
      next.delete(key);
      if (edit) next.set(key, edit);
      return new Map([...next].slice(-KEPT));
    });
    save();
  };

  /** The times of one request, and what can be done to them. */
  const of = (
    target: Parameters<typeof keyOf>[0],
    item: ForkInboxQuestionItem,
    edits: ReadonlyMap<string, Edit> = registry.get(editsAtom),
  ) => {
    const calendar = item.questions[0]?.forkCalendar;
    const key = keyOf(target, item);
    const edit = edits.get(key);
    const offered = calendar ? forkOfferedWindows(calendar) : [];
    const windows = edit?.windows ?? offered;
    return {
      windows,
      /** Where they differ from what the bot suggested. */
      changed: edit !== undefined && !sameForkWindows(edit.windows, offered),
      canUndo: edit?.before !== undefined,
      set(next: ForkWindows) {
        if (!sameForkWindows(next, windows)) set(key, { windows: next, before: windows });
      },
      undo() {
        if (edit?.before) set(key, { windows: edit.before });
      },
    };
  };
  return { editsAtom, of, whenReady: () => ready ?? Promise.resolve() };
}
export type ForkTimes = ReturnType<typeof createForkTimes>;
export type ForkRequestTimes = ReturnType<ForkTimes["of"]>;

/** The calendar a question is asked on, unless this is a kind of item that has none. */
export const forkQuestionCalendar = (
  question: OrchestrationV2UserInputQuestion | null | undefined,
): ForkCalendar | null => question?.forkCalendar ?? null;
