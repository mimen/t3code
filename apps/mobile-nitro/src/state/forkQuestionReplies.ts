import { setPendingUserInputCustomAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import {
  createForkQuestionReplies,
  type HeldReply,
  onThreadRequestsResolved,
  type ThreadPendingUserInput,
  unsentCustomAnswers,
  appendUnsentAnswers,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { RuntimeRequestId } from "@t3tools/contracts";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { queueComposerDraft, writeComposerDraft } from "../features/thread/Composer.tsx";
import { globalVoiceSession } from "../features/voice/voiceSession.ts";
import { t3Platform } from "../platform/native.ts";
import {
  clearDraftAttachments,
  draftImportsPending,
  forkAttachmentDraftsAtom,
  readDraftAttachments,
} from "./composerAttachments.ts";
import {
  clearComposerDraft,
  forkComposerDraftsAtom,
  readComposerDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "./composerDrafts.ts";
import { answerDraftPrefix } from "./forkAnswerKey.ts";
import { setAttachedReplyReader } from "./forkAttachedReply.ts";
import { appAtomRegistry } from "./registry.ts";
import { selectUserInputOption, userInputDraftsAtom } from "./threadRequests.ts";

const decodeQuestionKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);
const decodeAnswerKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
);
const CLEARED_FILE = "fork-question-replies.json";
let writes: Promise<void> = Promise.resolve();

const threadKey = (ref: ScopedThreadRef) => `${ref.environmentId}:${ref.threadId}`;
const requestKey = (ref: ScopedThreadRef, requestId: RuntimeRequestId) =>
  userInputDraftKey(ref.environmentId, ref.threadId, requestId);
const replyTo = (request: ThreadPendingUserInput): HeldReply => ({
  requestId: request.requestId,
  questionId: request.questions[0]!.id,
});

/** The composer draft a reply to this exact version is typed in, which also keys its files. */
export const replyDraftKey = (ref: ScopedThreadRef, reply: HeldReply) =>
  answerDraftPrefix(ref) + encodeURIComponent(JSON.stringify([reply.requestId, reply.questionId]));

const storedAnswer = (ref: ScopedThreadRef, reply: HeldReply) =>
  appAtomRegistry.get(userInputDraftsAtom)[requestKey(ref, reply.requestId)]?.[reply.questionId];

/** Puts `from`'s files behind `to`'s. One still being copied in stays with `from`. */
function moveDraftAttachments(from: string, to: string, environmentId: EnvironmentId) {
  const moved = readDraftAttachments(from);
  if (moved.length === 0) return;
  appAtomRegistry.update(forkAttachmentDraftsAtom, ({ [from]: _, ...rest }) => ({
    ...rest,
    [to]: { environmentId, attachments: [...(rest[to]?.attachments ?? []), ...moved] },
  }));
}

function draftHoldsMore(draftKey: string) {
  const voice = globalVoiceSession.getSnapshot();
  return (
    readDraftAttachments(draftKey).length > 0 ||
    draftImportsPending(draftKey) ||
    (voice.ownerKey === draftKey && voiceInputBlocksSubmission(voice.state))
  );
}

export function holdsReply(ref: ScopedThreadRef, reply: HeldReply): boolean {
  const key = replyDraftKey(ref, reply);
  // A reply saved by an earlier run of the app is only in the composer's store until it is adopted.
  const text = storedAnswer(ref, reply)?.customAnswer ?? readComposerDraft(key).text;
  return text.trim().length > 0 || draftHoldsMore(key);
}

function heldReplies(ref: ScopedThreadRef): HeldReply[] {
  const replies: HeldReply[] = [];
  for (const [key, answers] of Object.entries(appAtomRegistry.get(userInputDraftsAtom))) {
    const decoded = decodeAnswerKey(key);
    if (decoded._tag === "None") continue;
    const [environment, thread, requestId] = decoded.value;
    if (environment === ref.environmentId && thread === ref.threadId)
      for (const questionId of Object.keys(answers))
        replies.push({ requestId: RuntimeRequestId.make(requestId), questionId });
  }
  const prefix = answerDraftPrefix(ref);
  for (const key of new Set([
    ...Object.keys(appAtomRegistry.get(forkComposerDraftsAtom).drafts),
    ...Object.keys(appAtomRegistry.get(forkAttachmentDraftsAtom)),
  ])) {
    if (!key.startsWith(prefix)) continue;
    const decoded = decodeQuestionKey(decodeURIComponent(key.slice(prefix.length)));
    if (decoded._tag === "Some")
      replies.push({
        requestId: RuntimeRequestId.make(decoded.value[0]),
        questionId: decoded.value[1],
      });
  }
  return replies;
}

function discard(ref: ScopedThreadRef, requestId: RuntimeRequestId) {
  for (const reply of heldReplies(ref)) {
    if (reply.requestId !== requestId) continue;
    const key = replyDraftKey(ref, reply);
    clearDraftAttachments(key, ref.environmentId);
    writeComposerDraft(ref, key, "");
    clearComposerDraft(key);
  }
  appAtomRegistry.update(
    userInputDraftsAtom,
    ({ [requestKey(ref, requestId)]: _, ...rest }) => rest,
  );
}

export const questionReplies = createForkQuestionReplies(appAtomRegistry, {
  holdsReply,
  holdsMessage: (ref) =>
    readComposerDraft(threadKey(ref)).text.trim().length > 0 || draftHoldsMore(threadKey(ref)),
  heldReplies,
  discard,
  nowMs: () => Date.now(),
  load: async () => {
    // What is typed decides whether a question may take the composer, so read that first.
    await waitForComposerDraftsLoaded();
    return t3Platform().readCacheFile(CLEARED_FILE);
  },
  save: (passed) => {
    writes = writes
      .then(() => t3Platform().writeCacheFile(CLEARED_FILE, passed))
      .catch(() => undefined);
  },
});

// A reply is typed in the composer's store as well, which the answer and file pruners do not know.
onThreadRequestsResolved((event) => {
  const open = new Set(questionReplies.keepUnsent(event).pendingRequestIds);
  for (const reply of heldReplies(event)) {
    if (!open.has(reply.requestId)) clearComposerDraft(replyDraftKey(event, reply));
  }
});

setAttachedReplyReader((ref) => {
  const { attached } = questionReplies.read(ref);
  return attached && replyDraftKey(ref, replyTo(attached));
});

function setAnswerText(ref: ScopedThreadRef, request: ThreadPendingUserInput, text: string) {
  const question = request.questions[0]!;
  const key = requestKey(ref, request.requestId);
  appAtomRegistry.update(userInputDraftsAtom, (drafts) => ({
    ...drafts,
    [key]: {
      ...drafts[key],
      [question.id]: setPendingUserInputCustomAnswer(question, drafts[key]?.[question.id], text),
    },
  }));
}

/** Takes over a reply that an earlier run of the app saved with the composer's drafts. */
export function adoptSavedReply(ref: ScopedThreadRef, request: ThreadPendingUserInput) {
  const reply = replyTo(request);
  const { text } = readComposerDraft(replyDraftKey(ref, reply));
  if (text.trim() && !storedAnswer(ref, reply)?.customAnswer) setAnswerText(ref, request, text);
}

/**
 * The composer edits the attached reply as a draft of its own, while its card, the Inbox page and
 * the server read it as the question's answer. Keeps the two the same while it is attached.
 */
export function mirrorReply(ref: ScopedThreadRef, request: ThreadPendingUserInput): () => void {
  const reply = replyTo(request);
  const key = replyDraftKey(ref, reply);
  const answer = () => storedAnswer(ref, reply)?.customAnswer ?? "";
  const show = () => {
    if (readComposerDraft(key).text !== answer()) writeComposerDraft(ref, key, answer());
  };
  adoptSavedReply(ref, request);
  show();
  const stops = [
    appAtomRegistry.subscribe(userInputDraftsAtom, show),
    appAtomRegistry.subscribe(forkComposerDraftsAtom, () => {
      const { text } = readComposerDraft(key);
      if (text !== answer()) setAnswerText(ref, request, text);
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

/** Selects an option. Words and files it replaces are the person's, so they become a message. */
export function selectReplyOption(
  ref: ScopedThreadRef,
  request: ThreadPendingUserInput,
  value: string,
) {
  const key = replyDraftKey(ref, replyTo(request));
  moveDraftAttachments(key, threadKey(ref), ref.environmentId);
  selectUserInputOption(ref, request, request.questions[0]!, value);
  writeComposerDraft(ref, key, "");
}

/** Moves a held reply to the question's new version, unless that version already has one. */
export function carryReply(
  ref: ScopedThreadRef,
  from: ThreadPendingUserInput,
  to: ThreadPendingUserInput,
) {
  const source = replyTo(from);
  if (holdsReply(ref, replyTo(to))) return;
  const text = storedAnswer(ref, source)?.customAnswer ?? "";
  const sourceKey = replyDraftKey(ref, source);
  moveDraftAttachments(sourceKey, replyDraftKey(ref, replyTo(to)), ref.environmentId);
  const key = requestKey(ref, to.requestId);
  appAtomRegistry.update(userInputDraftsAtom, (drafts) => {
    const { [source.questionId]: _, ...rest } = drafts[key] ?? {};
    return { ...drafts, [key]: rest };
  });
  setAnswerText(ref, to, text);
  clearComposerDraft(sourceKey);
}

export function moveReplyToMessage(ref: ScopedThreadRef, requestId: RuntimeRequestId) {
  const answers = unsentCustomAnswers(
    appAtomRegistry.get(userInputDraftsAtom),
    ref.environmentId,
    ref.threadId,
    [requestId],
  );
  for (const reply of heldReplies(ref))
    if (reply.requestId === requestId)
      moveDraftAttachments(replyDraftKey(ref, reply), threadKey(ref), ref.environmentId);
  questionReplies.discard(ref, requestId);
  if (answers.length > 0)
    queueComposerDraft(
      ref,
      appendUnsentAnswers(readComposerDraft(threadKey(ref)).text, answers),
      "append",
    );
}

/** Adds to the thread's message without disturbing a reply the composer is showing. */
export function appendToMessage(ref: ScopedThreadRef, text: string) {
  const current = readComposerDraft(threadKey(ref)).text;
  setComposerDraftText(threadKey(ref), current + (/(^|\s)$/.test(current) ? "" : " ") + text);
}
