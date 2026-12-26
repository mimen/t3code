import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadTakesListActions } from "@t3tools/client-runtime/state/thread-list";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { isSettleComposerCommand } from "@t3tools/shared/composerTrigger";
import { msg, useMessages } from "gt-react";
import type { RefObject } from "react";

import {
  type ComposerThreadTarget,
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadActions } from "../../hooks/useThreadActions";
import { settleAndAdvance } from "../../settleAndAdvance";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { countPreparingComposerImages } from "./preparingComposerImages";

/** What `/settle` runs on the open thread. Undefined where the thread cannot be settled. */
export function useForkSettle(
  threadRef: ScopedThreadRef | null,
  thread: Parameters<typeof threadTakesListActions>[0] | null,
): (() => void) | undefined {
  const m = useMessages();
  const { settleThread } = useThreadActions();
  const settle = useStableCallback(() => {
    if (!threadRef || settleAndAdvance(threadRef)) return;
    void settleThread(threadRef).then((result) => {
      if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to settle thread")),
          description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
        }),
      );
    });
  });
  return thread && threadTakesListActions(thread) ? settle : undefined;
}

/**
 * Settles the thread for a typed `/settle` and empties its composer. False leaves the text to send,
 * as when the draft also holds a file. `shown` is the composer on screen, or null for another one.
 */
export function runForkSettle(
  prompt: string,
  target: ComposerThreadTarget,
  shown: {
    readonly promptRef: RefObject<string>;
    readonly composerRef: RefObject<{ readonly resetCursorState: () => void } | null>;
  } | null,
  settle: (() => void) | undefined,
): boolean {
  if (!settle || !isSettleComposerCommand(prompt)) return false;
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(target);
  if (draft && composerDraftHasUserContent({ ...draft, prompt: "" })) return false;
  if (countPreparingComposerImages(composerTargetKey(target)) > 0) return false;
  store.setPrompt(target, "");
  if (shown) {
    shown.promptRef.current = "";
    shown.composerRef.current?.resetCursorState();
  }
  settle();
  return true;
}
