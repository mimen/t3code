import type { ForkCommaDraftVersion } from "@t3tools/contracts/forkCommaDrafts";
import { create } from "zustand";

export interface CommaDraftSource {
  readonly environmentId: string;
  readonly threadId: string;
  readonly turnItemId: string;
  readonly version?: ForkCommaDraftVersion | undefined;
  readonly text: string;
  readonly recipientAddress?: string | undefined;
  readonly platform?: string | undefined;
  readonly subject?: string | undefined;
}

export interface CommaDraftEdit {
  readonly text: string;
  readonly subject?: string;
}

/** Everything that would make an edit belong to another message: who it goes to, and its version. */
export const commaDraftKey = (draft: CommaDraftSource) =>
  JSON.stringify([
    draft.environmentId,
    draft.threadId,
    draft.turnItemId,
    draft.version?.draftId,
    draft.version?.draftUpdatedAt,
    draft.platform,
    draft.recipientAddress,
    draft.subject,
  ]);

/** What the user changed in a draft and has not sent, shared by its thread and the Inbox. */
export const useCommaDraftEdits = create<{
  readonly edits: ReadonlyMap<string, CommaDraftEdit & { readonly base: string }>;
}>(() => ({ edits: new Map() }));

/** The user's edit of this draft. A new text from Comma starts it over. */
export function commaDraftEdit(
  edits: ReadonlyMap<string, CommaDraftEdit & { readonly base: string }>,
  draft: CommaDraftSource,
): CommaDraftEdit {
  const stored = edits.get(commaDraftKey(draft));
  return stored?.base === draft.text ? stored : { text: draft.text };
}

export function editCommaDraft(draft: CommaDraftSource, change: Partial<CommaDraftEdit>) {
  useCommaDraftEdits.setState(({ edits }) => ({
    edits: new Map(edits).set(commaDraftKey(draft), {
      ...commaDraftEdit(edits, draft),
      ...change,
      base: draft.text,
    }),
  }));
}
