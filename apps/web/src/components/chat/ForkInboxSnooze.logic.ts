export { snoozedQuestionUntil } from "@t3tools/client-runtime/state/thread-requests";

export function snoozedDraftUntil(
  draft: { readonly forkSnoozedUntil?: string | null | undefined } | undefined,
  nowMs: number,
) {
  const until = draft?.forkSnoozedUntil;
  return until && Date.parse(until) > nowMs ? until : null;
}
