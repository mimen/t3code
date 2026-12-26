import type { ScopedThreadRef } from "@t3tools/contracts";

let read = (_ref: ScopedThreadRef): string | null => null;

/** Set by the reply store, which needs the composer that thread state cannot import. */
export function setAttachedReplyReader(next: typeof read) {
  read = next;
}

/** The draft the thread's composer edits instead of its message, while a question is attached. */
export const attachedReplyDraftKey = (ref: ScopedThreadRef) => read(ref);
