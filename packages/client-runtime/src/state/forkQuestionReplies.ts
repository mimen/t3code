import type { RuntimeRequestId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { scopedThreadKey } from "../environment/index.ts";
import type { PendingUserInputDraftAnswer } from "./pendingUserInput.ts";
import {
  type HeldReply,
  keepHeldReplies,
  NO_QUESTION_REPLY,
  type OpenQuestions,
  type QuestionReply,
  questionReply,
  questionReplyConflict,
  type QuestionReplyEvent,
  questionReplyPosition,
  snoozedQuestionUntil,
  splitQuestions,
} from "./forkQuestionReply.ts";
import {
  type ThreadPendingUserInput,
  type ThreadRequestsResolved,
  userInputDraftKey,
} from "./threadRequests.ts";

/** Typed answers these requests hold, each trimmed, without the empty ones. */
export function unsentCustomAnswers(
  draftsByRequestKey: Record<string, Record<string, PendingUserInputDraftAnswer>>,
  environmentId: string,
  threadId: string,
  requestIds: ReadonlyArray<string>,
): string[] {
  return requestIds.flatMap((requestId) =>
    Object.values(draftsByRequestKey[userInputDraftKey(environmentId, threadId, requestId)] ?? {})
      .map((draft) => draft.customAnswer?.trim() ?? "")
      .filter((answer) => answer.length > 0),
  );
}

/** The composer text with unsent answers after it, each in its own paragraph. */
export function appendUnsentAnswers(draftText: string, answers: ReadonlyArray<string>): string {
  const text = draftText.trimEnd();
  return [...(text ? [text] : []), ...answers].join("\n\n");
}

/** Someone who just emptied a message to retype it is still writing to the thread. */
const MESSAGE_TYPING_IDLE_MS = 1_500;

const Passed = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Array(Schema.String)));
const decodePassed = Schema.decodeUnknownOption(Passed);
const encodePassed = Schema.encodeSync(Passed);

/** Where an app keeps what the person typed, attached or is dictating. */
export interface QuestionReplyDrafts {
  /** Whether this version of the question holds text, files or dictation. */
  readonly holdsReply: (ref: ScopedThreadRef, reply: HeldReply) => boolean;
  /** Whether the thread's own message holds any. */
  readonly holdsMessage: (ref: ScopedThreadRef) => boolean;
  readonly heldReplies: (ref: ScopedThreadRef) => readonly HeldReply[];
  readonly discard: (ref: ScopedThreadRef, requestId: RuntimeRequestId) => void;
  readonly nowMs: () => number;
  /** Reads and writes the questions the person cleared, which outlive the app. */
  readonly load: () => Promise<string | null | undefined>;
  readonly save: (passed: string) => void;
}

export interface OpenThreadQuestions extends OpenQuestions {
  readonly composerTaken: boolean;
  readonly sending: ReadonlySet<RuntimeRequestId>;
}

/** What each thread's composer is answering, for clients that keep their state in atoms. */
export function createForkQuestionReplies(
  registry: AtomRegistry.AtomRegistry,
  drafts: QuestionReplyDrafts,
) {
  const repliesAtom = Atom.make<Readonly<Record<string, QuestionReply>>>({}).pipe(Atom.keepAlive);
  /** Answers this client got accepted, until the server reports the request closed. */
  const sentAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(Atom.keepAlive);
  /** False until the cleared questions are read, so none of them attaches again before that. */
  const readyAtom = Atom.make(false).pipe(Atom.keepAlive);
  const replyAtom = Atom.family((threadKey: string) =>
    Atom.map(repliesAtom, (replies) => replies[threadKey] ?? NO_QUESTION_REPLY),
  );
  const kept = new Map<string, { readonly thread: string; readonly requestId: RuntimeRequestId }>();
  const messageTypedAt = new Map<string, number>();
  const resolutions = new WeakMap<ThreadRequestsResolved, ThreadRequestsResolved>();
  let saved = "";
  let loading: Promise<void> | undefined;

  const read = (ref: ScopedThreadRef) =>
    registry.get(repliesAtom)[scopedThreadKey(ref)] ?? NO_QUESTION_REPLY;
  const draftKey = (ref: ScopedThreadRef, requestId: RuntimeRequestId) =>
    userInputDraftKey(ref.environmentId, ref.threadId, requestId);

  const load = () =>
    (loading ??= drafts
      .load()
      .catch(() => null)
      .then((raw) => {
        const decoded = decodePassed(raw);
        if (decoded._tag === "Some") {
          const stored = Object.fromEntries(
            Object.entries(decoded.value).map(([key, passed]) => [
              key,
              { ...NO_QUESTION_REPLY, passed: passed as readonly RuntimeRequestId[] },
            ]),
          );
          registry.set(repliesAtom, { ...stored, ...registry.get(repliesAtom) });
        }
        registry.set(readyAtom, true);
      }));

  const holds = (ref: ScopedThreadRef) => {
    const { attached } = read(ref);
    return {
      reply:
        attached !== null &&
        drafts.holdsReply(ref, {
          requestId: attached.requestId,
          questionId: attached.questions[0]!.id,
        }),
      message: drafts.holdsMessage(ref),
    };
  };

  const send = (ref: ScopedThreadRef, event: QuestionReplyEvent) => {
    const current = read(ref);
    const next = questionReply(current, event);
    if (next === current) return next;
    const replies = { ...registry.get(repliesAtom), [scopedThreadKey(ref)]: next };
    registry.set(repliesAtom, replies);
    const passed = encodePassed(
      Object.fromEntries(
        Object.entries(replies).flatMap(([key, reply]) =>
          reply.passed.length > 0 ? [[key, reply.passed]] : [],
        ),
      ),
    );
    if (passed !== saved) {
      saved = passed;
      drafts.save(passed);
    }
    return next;
  };

  const discard = (ref: ScopedThreadRef, requestId: RuntimeRequestId) => {
    kept.delete(draftKey(ref, requestId));
    drafts.discard(ref, requestId);
  };

  return {
    replyAtom,
    sentAtom,
    readyAtom,
    load,
    read,
    discard,
    holdsReply: (ref: ScopedThreadRef) => holds(ref).reply,

    /** Tells the composer about questions that arrived, changed or closed. */
    sync: (ref: ScopedThreadRef, open: OpenThreadQuestions) => {
      const { reply, message } = holds(ref);
      const typing =
        drafts.nowMs() - (messageTypedAt.get(scopedThreadKey(ref)) ?? -Infinity) <
        MESSAGE_TYPING_IDLE_MS;
      send(ref, { type: "questions", ...open, holds: { reply, message: message || typing } });
    },
    /** False when the composer holds text for something else, which it never lets go of. */
    attach: (ref: ScopedThreadRef, question: ThreadPendingUserInput) =>
      send(ref, { type: "attach", question, holds: holds(ref) }).attached?.requestId ===
      question.requestId,
    /** The question previous or next landed on, which may be ahead of the attached one. */
    step: (ref: ScopedThreadRef, by: 1 | -1, open: OpenQuestions) =>
      send(ref, { type: "step", by, ...open, holds: holds(ref) }).at,
    clear: (ref: ScopedThreadRef, open: OpenQuestions) =>
      void send(ref, { type: "clear", ...open }),

    noteMessageTyping: (ref: ScopedThreadRef, typing: boolean) => {
      if (typing) messageTypedAt.set(scopedThreadKey(ref), drafts.nowMs());
      else messageTypedAt.delete(scopedThreadKey(ref));
    },

    /** Closed questions whose unsent reply is still here. */
    keptRequests: (ref: ScopedThreadRef) =>
      [...kept.values()].flatMap(({ thread, requestId }) =>
        thread === scopedThreadKey(ref) ? [requestId] : [],
      ),
    /** The question closed while this client's answer was on its way, so the reply is still here. */
    wasKept: (ref: ScopedThreadRef, requestId: RuntimeRequestId) =>
      kept.has(draftKey(ref, requestId)),
    /** The server can report the request closed before or after it accepts this client's answer. */
    settleSent: (ref: ScopedThreadRef, requestId: RuntimeRequestId) => {
      const key = draftKey(ref, requestId);
      if (kept.has(key)) discard(ref, requestId);
      else registry.set(sentAtom, new Set(registry.get(sentAtom)).add(key));
    },
    /** Every pruner of the app's drafts must read the event through this, in any order. */
    keepUnsent: (event: ThreadRequestsResolved): ThreadRequestsResolved => {
      const known = resolutions.get(event);
      if (known) return known;
      const ref = { environmentId: event.environmentId, threadId: event.threadId };
      const sent = registry.get(sentAtom);
      const result = keepHeldReplies(event, {
        attached: read(ref).attached,
        stored: drafts.heldReplies(ref),
        sent: (requestId) => sent.has(draftKey(ref, requestId)),
        holds: (reply) => drafts.holdsReply(ref, reply),
      });
      for (const requestId of result.kept)
        kept.set(draftKey(ref, requestId), { thread: scopedThreadKey(ref), requestId });
      const threadPrefix = JSON.stringify([ref.environmentId, ref.threadId]).slice(0, -1) + ",";
      const pending = new Set(event.pendingRequestIds.map((id) => draftKey(ref, id)));
      const open = [...sent].filter((key) => !key.startsWith(threadPrefix) || pending.has(key));
      if (open.length !== sent.size) registry.set(sentAtom, new Set(open));
      resolutions.set(event, result.event);
      return result.event;
    },
  };
}

export type ForkQuestionReplies = ReturnType<typeof createForkQuestionReplies>;

/** A thread's open questions as its conversation and its composer show them. */
export function openThreadQuestions(input: {
  readonly ref: ScopedThreadRef;
  readonly requests: readonly ThreadPendingUserInput[];
  readonly reply: QuestionReply;
  readonly sent: ReadonlySet<string>;
  readonly responding: (requestId: RuntimeRequestId) => boolean;
  /** An approval or an edited queued message has the composer. */
  readonly composerTaken: boolean;
  readonly nowMs: number;
}) {
  const { ref, reply } = input;
  const { inline, forms } = splitQuestions(input.requests);
  const awake = inline.filter(
    (request) => !snoozedQuestionUntil(request.questions[0], input.nowMs),
  );
  const { attached } = reply;
  const sending = new Set(
    [...inline, ...(attached ? [attached] : [])].flatMap(({ requestId }) =>
      input.responding(requestId) ||
      input.sent.has(userInputDraftKey(ref.environmentId, ref.threadId, requestId))
        ? [requestId]
        : [],
    ),
  );
  return {
    pending: inline,
    awake,
    forms,
    sending,
    composerTaken: input.composerTaken || forms.length > 0,
    attached,
    conflict:
      attached && !sending.has(attached.requestId) ? questionReplyConflict(reply, inline) : null,
    position: questionReplyPosition(reply, awake),
  };
}

/** Changes whenever the server changes something about the open questions. */
export function openQuestionsKey(open: OpenThreadQuestions): string {
  return JSON.stringify([
    open.pending.map((request) => [request.requestId, request.questions[0]?.id]),
    open.awake.map((request) => request.requestId),
    [...open.sending],
    open.composerTaken,
  ]);
}
