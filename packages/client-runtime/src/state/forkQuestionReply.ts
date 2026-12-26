import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import type { RuntimeRequestId } from "@t3tools/contracts";
import type { ThreadPendingUserInput, ThreadRequestsResolved } from "./threadRequests.ts";

export interface QuestionReply {
  readonly attached: ThreadPendingUserInput | null;
  readonly at: RuntimeRequestId | null;
  readonly passed: readonly RuntimeRequestId[];
}

export interface ComposerHolds {
  readonly reply: boolean;
  readonly message: boolean;
}

export interface OpenQuestions {
  readonly pending: readonly ThreadPendingUserInput[];
  readonly awake: readonly ThreadPendingUserInput[];
}

export type QuestionReplyEvent =
  | (OpenQuestions & {
      readonly type: "questions";
      readonly holds: ComposerHolds;
      readonly composerTaken: boolean;
      readonly sending: ReadonlySet<RuntimeRequestId>;
    })
  | {
      readonly type: "attach";
      readonly question: ThreadPendingUserInput;
      readonly holds: ComposerHolds;
    }
  | (OpenQuestions & {
      readonly type: "step";
      readonly by: 1 | -1;
      readonly holds: ComposerHolds;
    })
  | (OpenQuestions & { readonly type: "clear" });

export type QuestionReplyConflict = "revised" | "closed";

export const NO_QUESTION_REPLY: QuestionReply = { attached: null, at: null, passed: [] };

/** Provider forms block their run and are sent as one bundle, so they keep the composer. */
export function splitQuestions(requests: readonly ThreadPendingUserInput[]) {
  const inline: ThreadPendingUserInput[] = [];
  const forms: ThreadPendingUserInput[] = [];
  for (const request of requests)
    (request.responseMode === "message" && request.questions.length === 1 ? inline : forms).push(
      request,
    );
  return { inline, forms };
}

/** Whether typed text can answer it. A sign-in and a fixed choice are answered on their card. */
export function takesReply(request: ThreadPendingUserInput) {
  const question = request.questions[0];
  return (
    question !== undefined &&
    request.responseCapability !== "not_resumable" &&
    question.allowCustomAnswer !== false &&
    !question.forkSignInInstanceId
  );
}

// A revision replaces the question id, and an answer is keyed by it.
const sameVersion = (a: ThreadPendingUserInput, b: ThreadPendingUserInput) =>
  a.requestId === b.requestId && a.questions[0]?.id === b.questions[0]?.id;

const holdsText = (state: QuestionReply, holds: ComposerHolds) =>
  state.attached ? holds.reply : holds.message;

const attach = (state: QuestionReply, question: ThreadPendingUserInput): QuestionReply => ({
  ...state,
  attached: question,
  at: question.requestId,
});

const sameIds = (a: readonly RuntimeRequestId[], b: readonly RuntimeRequestId[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

function reconcile(
  state: QuestionReply,
  event: Extract<QuestionReplyEvent, { type: "questions" }>,
): QuestionReply {
  const { pending, holds } = event;
  const pendingIds = new Set(pending.map((request) => request.requestId));
  let attached = state.attached;
  if (attached) {
    const { requestId } = attached;
    const live = pending.find((request) => request.requestId === requestId);
    const current = live && sameVersion(live, attached);
    if (current) attached = live;
    if (!holds.reply && !event.sending.has(requestId)) {
      const awake = event.awake.some((request) => request.requestId === requestId);
      attached = live && awake && takesReply(live) && !event.composerTaken ? live : null;
    }
  }
  let passed = state.passed.filter((id) => pendingIds.has(id));
  if (!attached) {
    const waiting = event.awake.filter(
      (request) => takesReply(request) && !passed.includes(request.requestId),
    );
    if (holds.message) passed = [...passed, ...waiting.map((request) => request.requestId)];
    else if (!event.composerTaken) {
      // A chat message cannot approve or merge a commit. Only attach feedback after an explicit Reply.
      attached = waiting.find((request) => !request.questions[0]?.forkFacts?.pullRequest) ?? null;
    }
  }
  const at =
    attached && attached !== state.attached && attached.requestId !== state.attached?.requestId
      ? attached.requestId
      : state.at !== null && pendingIds.has(state.at)
        ? state.at
        : (attached?.requestId ?? null);
  return attached === state.attached && at === state.at && sameIds(passed, state.passed)
    ? state
    : { attached, at, passed };
}

/**
 * What the composer is answering. `attached` is the exact version the reply was started on and
 * stays while it holds text, whatever happens to the question. `at` is where previous and next
 * are, which runs ahead of `attached` while there is text. `passed` had its turn or was cleared,
 * so it never attaches by itself again.
 */
export function questionReply(state: QuestionReply, event: QuestionReplyEvent): QuestionReply {
  switch (event.type) {
    case "questions":
      return reconcile(state, event);
    case "attach": {
      const { question } = event;
      if (state.attached && sameVersion(state.attached, question))
        return state.at === question.requestId ? state : { ...state, at: question.requestId };
      if (!takesReply(question)) return state;
      return holdsText(state, event.holds) ? state : attach(state, question);
    }
    case "step": {
      const choices = event.awake.filter(takesReply);
      if (choices.length === 0) return state;
      const from = choices.findIndex((request) => request.requestId === state.at);
      const next = choices[(Math.max(from, 0) + event.by + choices.length) % choices.length]!;
      return holdsText(state, event.holds) ? { ...state, at: next.requestId } : attach(state, next);
    }
    case "clear":
      return {
        attached: null,
        at: state.at,
        passed: [...new Set([...state.passed, ...event.pending.map((r) => r.requestId)])],
      };
  }
}

/** Why the held reply cannot be sent as it is, or null while its version is still open. */
export function questionReplyConflict(
  state: QuestionReply,
  pending: readonly ThreadPendingUserInput[],
): QuestionReplyConflict | null {
  const { attached } = state;
  if (!attached) return null;
  const live = pending.find((request) => request.requestId === attached.requestId);
  if (!live) return "closed";
  return sameVersion(live, attached) ? null : "revised";
}

export function questionReplyPosition(
  state: QuestionReply,
  awake: readonly ThreadPendingUserInput[],
) {
  const choices = awake.filter(takesReply);
  return {
    index: Math.max(
      choices.findIndex((request) => request.requestId === state.at),
      0,
    ),
    total: choices.length,
  };
}

/** When a snoozed question comes back, or null while it is awake. */
export function snoozedQuestionUntil(
  question: Pick<OrchestrationV2UserInputQuestion, "forkRevision" | "forkSnoozedUntil"> | undefined,
  nowMs: number,
) {
  const until = question?.forkSnoozedUntil;
  return question?.forkRevision && until && Date.parse(until) > nowMs ? until : null;
}

/** One question version this client holds an answer or files for. */
export interface HeldReply {
  readonly requestId: RuntimeRequestId;
  readonly questionId: string;
}

/**
 * A question can close while this client holds an unsent reply to it. The reply stays with the
 * question instead of being pruned, or moved into a message the person may be writing.
 */
export function keepHeldReplies(
  event: ThreadRequestsResolved,
  input: {
    readonly attached: ThreadPendingUserInput | null;
    readonly stored: readonly HeldReply[];
    /** Whether this client's answer to it was already accepted. */
    readonly sent: (requestId: RuntimeRequestId) => boolean;
    readonly holds: (reply: HeldReply) => boolean;
  },
): { readonly event: ThreadRequestsResolved; readonly kept: ReadonlySet<RuntimeRequestId> } {
  const { attached } = input;
  const pending = new Set(event.pendingRequestIds);
  const kept = new Set<RuntimeRequestId>();
  for (const reply of [
    ...input.stored,
    ...(attached ? [{ requestId: attached.requestId, questionId: attached.questions[0]!.id }] : []),
  ]) {
    const { requestId } = reply;
    if (pending.has(requestId) || kept.has(requestId)) continue;
    if (attached?.requestId !== requestId && !requestId.startsWith("fork:inbox:")) continue;
    if (!input.sent(requestId) && input.holds(reply)) kept.add(requestId);
  }
  return {
    kept,
    event: {
      ...event,
      pendingRequestIds: [...event.pendingRequestIds, ...kept],
      unansweredRequestIds: event.unansweredRequestIds.filter((id) => !kept.has(id)),
    },
  };
}
