import {
  userInputDraftKey,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts";

export const answerDraftPrefix = (ref: ScopedThreadRef) =>
  "inbox:" + JSON.stringify([ref.environmentId, ref.threadId]) + ":";

export const answerDraftKey = (ref: ScopedThreadRef, request: ThreadPendingUserInput) =>
  userInputDraftKey(ref.environmentId, ref.threadId, request.requestId);
