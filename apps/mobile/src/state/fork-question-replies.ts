import {
  createForkQuestionReplies,
  type HeldReply,
  type ThreadPendingUserInput,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import { setPendingUserInputCustomAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import { RuntimeRequestId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import * as Schema from "effect/Schema";
import { writeFileAtomically } from "../lib/atomic-file";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import { hasComposerDraftOperations } from "./composerDraftOperations";
import { resolveQuestionImagePreparations } from "./question-attachment-preparation";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
  questionAttachmentPreparationAtom,
} from "./question-attachments";
import {
  appendComposerDraftAttachments,
  clearComposerDraft,
  composerContextImportsAtom,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";
import {
  setUserInputDraftCustomAnswer,
  userInputDraftsByRequestKeyAtom,
} from "./fork-answer-drafts";

const decodeQuestionKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);
const decodeAnswerKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String])),
);

async function passedFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, "fork-question-replies.json");
}
let writes: Promise<void> = Promise.resolve();

/** The composer draft a reply to this exact version of the question is typed in. */
export const replyDraftKey = (ref: ScopedThreadRef, reply: HeldReply) =>
  questionAttachmentDraftKey(ref.environmentId, ref.threadId, reply.requestId, reply.questionId);

const replyTo = (request: ThreadPendingUserInput): HeldReply => ({
  requestId: request.requestId,
  questionId: request.questions[0]!.id,
});

const storedAnswer = (ref: ScopedThreadRef, reply: HeldReply) =>
  appAtomRegistry.get(userInputDraftsByRequestKeyAtom)[
    userInputDraftKey(ref.environmentId, ref.threadId, reply.requestId)
  ]?.[reply.questionId];

let isDictatingInto = (_draftKey: string) => false;
/** The recorder lives with the screens, so they tell this store which draft it writes to. */
export function setDictationReader(read: (draftKey: string) => boolean) {
  isDictatingInto = read;
}

function draftHoldsMore(draftKey: string) {
  return (
    getComposerDraftSnapshot(draftKey).attachments.length > 0 ||
    hasComposerDraftOperations(draftKey) ||
    appAtomRegistry.get(composerContextImportsAtom)[draftKey] === true ||
    isDictatingInto(draftKey)
  );
}

export function holdsReply(ref: ScopedThreadRef, reply: HeldReply): boolean {
  const key = replyDraftKey(ref, reply);
  // A reply saved by an earlier run of the app is only in the composer's store until it is adopted.
  const text = storedAnswer(ref, reply)?.customAnswer ?? getComposerDraftSnapshot(key).text;
  return (
    text.trim().length > 0 ||
    (appAtomRegistry.get(questionAttachmentPreparationAtom)[key] ?? 0) > 0 ||
    draftHoldsMore(key)
  );
}

function heldReplies({ environmentId, threadId }: ScopedThreadRef): HeldReply[] {
  const replies: HeldReply[] = [];
  for (const [key, answers] of Object.entries(
    appAtomRegistry.get(userInputDraftsByRequestKeyAtom),
  )) {
    const decoded = decodeAnswerKey(key);
    if (decoded._tag === "None") continue;
    const [environment, thread, requestId] = decoded.value;
    if (environment === environmentId && thread === threadId)
      for (const questionId of Object.keys(answers))
        replies.push({ requestId: RuntimeRequestId.make(requestId), questionId });
  }
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  for (const key of new Set([
    ...Object.keys(appAtomRegistry.get(composerDraftsAtom)),
    ...Object.keys(appAtomRegistry.get(questionAttachmentPreparationAtom)),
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
    resolveQuestionImagePreparations(key, null);
    clearComposerDraft(key);
  }
  appAtomRegistry.update(
    userInputDraftsByRequestKeyAtom,
    ({ [userInputDraftKey(ref.environmentId, ref.threadId, requestId)]: _, ...rest }) => rest,
  );
}

export const questionReplies = createForkQuestionReplies(appAtomRegistry, {
  holdsReply,
  holdsMessage: (ref) => {
    const key = scopedThreadKey(ref.environmentId, ref.threadId);
    return getComposerDraftSnapshot(key).text.trim().length > 0 || draftHoldsMore(key);
  },
  heldReplies,
  discard,
  nowMs: () => Date.now(),
  load: async () => {
    // What is typed decides whether a question may take the composer, so read that first.
    await waitForComposerDraftsLoaded().catch(() => undefined);
    const file = await passedFile();
    return file.exists ? file.text() : null;
  },
  save: (passed) => {
    writes = writes
      .then(async () => writeFileAtomically(await passedFile(), passed))
      .catch(() => undefined);
  },
});

let mirroring = true;
const mirrors = new Set<() => void>();

/** Runs an edit that reads the typed answer after clearing the draft it was typed in. */
export function withoutReplyMirror(run: () => void) {
  mirroring = false;
  try {
    run();
  } finally {
    mirroring = true;
    for (const show of mirrors) show();
  }
}

/** Takes over a reply that an earlier run of the app saved with the composer's drafts. */
export function adoptSavedReply(ref: ScopedThreadRef, request: ThreadPendingUserInput) {
  const reply = replyTo(request);
  const { text } = getComposerDraftSnapshot(replyDraftKey(ref, reply));
  if (!text.trim() || storedAnswer(ref, reply)?.customAnswer) return;
  // Restoring a draft names its files in the text, which an answer sends beside it instead.
  const typed = replaceComposerContextReferences(text, () => "").trimEnd();
  setUserInputDraftCustomAnswer(
    userInputDraftKey(ref.environmentId, ref.threadId, request.requestId),
    request.questions[0]!,
    typed,
  );
}

/**
 * The composer edits the attached reply as a draft of its own, while its card, the Inbox page and
 * the server read it as the question's answer. Keeps the two the same while it is attached.
 */
export function mirrorReply(ref: ScopedThreadRef, request: ThreadPendingUserInput): () => void {
  const reply = replyTo(request);
  const question = request.questions[0]!;
  const key = replyDraftKey(ref, reply);
  const requestKey = userInputDraftKey(ref.environmentId, ref.threadId, request.requestId);
  const answer = () => storedAnswer(ref, reply)?.customAnswer ?? "";
  const show = () => {
    if (mirroring && getComposerDraftSnapshot(key).text !== answer())
      setComposerDraftText(key, answer());
  };
  adoptSavedReply(ref, request);
  show();
  mirrors.add(show);
  const stops = [
    appAtomRegistry.subscribe(userInputDraftsByRequestKeyAtom, show),
    appAtomRegistry.subscribe(composerDraftsAtom, () => {
      const { text } = getComposerDraftSnapshot(key);
      if (mirroring && text !== answer()) setUserInputDraftCustomAnswer(requestKey, question, text);
    }),
  ];
  return () => {
    mirrors.delete(show);
    for (const stop of stops) stop();
  };
}

/** Moves a held reply to the question's new version, unless that version already has one. */
export function carryReply(
  ref: ScopedThreadRef,
  from: ThreadPendingUserInput,
  to: ThreadPendingUserInput,
) {
  const question = to.questions[0]!;
  const source = replyTo(from);
  const target = replyTo(to);
  if (holdsReply(ref, target)) return;
  const text = storedAnswer(ref, source)?.customAnswer ?? "";
  const requestKey = userInputDraftKey(ref.environmentId, ref.threadId, to.requestId);
  const { attachments } = getComposerDraftSnapshot(replyDraftKey(ref, source));
  if (
    attachments.length > 0 &&
    appendComposerDraftAttachments(replyDraftKey(ref, target), attachments, {
      allOrNothing: true,
    }) > 0
  )
    return;
  appAtomRegistry.update(userInputDraftsByRequestKeyAtom, (drafts) => {
    const { [source.questionId]: _, ...rest } = drafts[requestKey] ?? {};
    return {
      ...drafts,
      [requestKey]: {
        ...rest,
        [question.id]: setPendingUserInputCustomAnswer(question, undefined, text),
      },
    };
  });
  clearComposerDraft(replyDraftKey(ref, source));
}
