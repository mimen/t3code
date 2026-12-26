import { readComposerDraft, setComposerDraftText } from "../../state/composerDrafts.ts";
import { forkDraftLoaders } from "./Composer.tsx";
import { useDictation } from "./dictation.ts";
import type { ForkComposerReply } from "./ForkReplyBar.tsx";

/** Dictates into the thread's draft, or into the answer of the question the composer is on. */
export function useForkDictation({
  reply,
  ...draft
}: Parameters<typeof useDictation>[0] & { readonly reply: ForkComposerReply | null }) {
  const ownerKey = reply?.draftKey ?? null;
  // An answer's words stay with its question wherever the composer went since.
  const open = () => {
    const loader = forkDraftLoaders.get(draft.ownerKey);
    return loader?.draftKey === ownerKey ? loader : undefined;
  };
  return useDictation(
    ownerKey === null
      ? draft
      : {
          ...draft,
          ownerKey,
          readDraft: () => {
            const loader = open();
            const live = loader?.editor.current?.readDocument();
            const text = live?.text ?? readComposerDraft(ownerKey).text;
            return {
              ownerKey,
              text,
              selection: live
                ? { start: live.selectionStart, end: live.selectionEnd }
                : (loader?.selection.current ?? { start: text.length, end: text.length }),
            };
          },
          commitDraft: (text, selection) => {
            const loader = open();
            if (loader) loader.replace(text, selection.start, selection.end);
            else setComposerDraftText(ownerKey, text);
          },
        },
  );
}
