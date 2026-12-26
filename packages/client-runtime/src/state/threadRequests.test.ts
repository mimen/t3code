import { presentThreadShell } from "./models.ts";
import { threadKey } from "./entities.ts";
import {
  EnvironmentId,
  EventId,
  MessageId,
  ThreadId,
  type ScopedThreadRef,
  NodeId,
  ProviderSessionId,
  RuntimeRequestId,
  TurnItemId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import {
  applyOrchestrationV2ProjectionEvent,
  getProjectionArrayReplacementIndex,
} from "./orchestrationV2Projection.ts";
import { v2Now, v2Projection, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import {
  createQuestionHistoryProjector,
  createChildThreadApprovalsAtom,
  type PendingThreadRequests,
  derivePendingThreadRequests,
  approvalTextParts,
  declinePendingApprovals,
  sendApprovalFeedback,
  makeThreadRequestsResolvedAnnouncer,
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  seedUserInputDraftAnswers,
  userInputDraftKey,
  type ApprovalResponder,
  type ThreadRequestsResolved,
  type ThreadPendingApproval,
  type ThreadPendingUserInput, // fork: inbox
} from "./threadRequests.ts";
import {
  forkInboxSelection,
  resolveQuestionCursor,
  NO_QUESTION_REPLY,
  createForkQuestionReplies,
  questionReply,
  type QuestionReply,
  questionReplyConflict,
  questionReplyPosition,
} from "./threadRequests.ts"; // fork: inbox

const requestId = RuntimeRequestId.make("async-question");
const nodeId = NodeId.make("async-question-node");

describe("declining approvals before sending", () => {
  const approval: ThreadPendingApproval = {
    requestId,
    requestKind: "command",
    createdAt: "2026-10-19T00:00:00Z",
    responseCapability: "live",
  };
  const second: ThreadPendingApproval = {
    ...approval,
    requestId: RuntimeRequestId.make("second-approval"),
  };

  it("declines every pending approval before the send continues", async () => {
    let resolve!: (value: Awaited<ReturnType<ApprovalResponder>>) => void;
    const firstResponse = new Promise<Awaited<ReturnType<ApprovalResponder>>>((done) => {
      resolve = done;
    });
    const respond = vi.fn<ApprovalResponder>(async (id) =>
      id === requestId ? firstResponse : AsyncResult.success(undefined),
    );
    const send = vi.fn();
    const submission = (async () => {
      if (await declinePendingApprovals([approval, second], respond)) send();
    })();
    expect(respond).toHaveBeenCalledWith(requestId, "decline");
    expect(send).not.toHaveBeenCalled();
    resolve(AsyncResult.success(undefined));
    await submission;
    expect(respond).toHaveBeenCalledWith(second.requestId, "decline");
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([AsyncResult.failure(Cause.fail("decline failed"))])(
    "does not send when a decline is unsuccessful: %s",
    async (response) => {
      const send = vi.fn();
      if (await declinePendingApprovals([approval], async () => response)) send();
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("skips approvals the provider can no longer answer", async () => {
    const respond = vi.fn(async () => AsyncResult.success(undefined));
    expect(
      await declinePendingApprovals(
        [{ ...approval, responseCapability: "not_resumable" }],
        respond,
      ),
    ).toBe(true);
    expect(respond).not.toHaveBeenCalled();
  });

  it("sends feedback only to the displayed request, leaving other approvals pending", async () => {
    const respond = vi.fn<ApprovalResponder>(async () => AsyncResult.success(undefined));
    const pending = derivePendingThreadRequests({
      runtimeRequests: [
        {
          ...projection.runtimeRequests[0]!,
          kind: "command",
          responseCapability: {
            type: "live",
            providerSessionId: ProviderSessionId.make("claude-session"),
            supportsFeedback: true,
          },
        },
        { ...projection.runtimeRequests[0]!, id: second.requestId, kind: "command" },
      ],
      turnItems: [],
    });
    expect(await sendApprovalFeedback(pending.approvals[0]!, "  Safer please.  ", respond)).toBe(
      true,
    );
    expect(respond.mock.calls).toEqual([[approval.requestId, "decline", "Safer please."]]);
  });
});

describe("pruning resolved user input drafts", () => {
  const answered = userInputDraftKey("env", "thread", "answered");
  const pending = userInputDraftKey("env", "thread", "pending");
  const otherThread = userInputDraftKey("env", "thread-2", "answered");
  const otherEnvironment = userInputDraftKey("env-2", "thread", "answered");
  const drafts = {
    [answered]: 1,
    [pending]: 2,
    [otherThread]: 3,
    [otherEnvironment]: 4,
  };

  it("drops only the thread's requests that are no longer pending", () => {
    expect(pruneResolvedUserInputDrafts(drafts, "env", "thread", ["pending"])).toEqual({
      [pending]: 2,
      [otherThread]: 3,
      [otherEnvironment]: 4,
    });
  });
});

describe("announcing resolved thread requests", () => {
  const environmentId = EnvironmentId.make("env");
  const threadId = v2Projection.thread.id;
  const first = RuntimeRequestId.make("first");
  const second = RuntimeRequestId.make("second");

  function record() {
    const events: ThreadRequestsResolved[] = [];
    const unsubscribe = onThreadRequestsResolved((event) => events.push(event));
    return { events, [Symbol.dispose]: unsubscribe };
  }

  it("announces the first projection, then only when a request leaves pending", () => {
    using recorder = record();
    const announce = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);

    const pending = (id: RuntimeRequestId) => ({ id, status: "pending" as const });
    announce([pending(first)]);
    announce([pending(first), pending(second)]);
    announce([pending(first), pending(second)]);
    announce([{ id: first, status: "cancelled" }, pending(second)]);
    announce([
      { id: first, status: "cancelled" },
      { id: second, status: "resolved" },
    ]);

    expect(recorder.events).toEqual([
      { environmentId, threadId, pendingRequestIds: [first], unansweredRequestIds: [] },
      { environmentId, threadId, pendingRequestIds: [second], unansweredRequestIds: [first] },
      { environmentId, threadId, pendingRequestIds: [], unansweredRequestIds: [first] },
    ]);
  });
});

describe("initial user input drafts", () => {
  const questions = [
    { id: "editor", initialAnswer: "  Proposed commit\n\n" },
    { id: "empty", initialAnswer: "" },
    { id: "ordinary" },
    { id: "choices", initialAnswer: "Ignore this", allowCustomAnswer: false },
  ];

  it("seeds editable answers and preserves edits and selections on later snapshots", () => {
    const seeded = seedUserInputDraftAnswers(questions, {});
    expect(seeded).toEqual({
      editor: { customAnswer: "  Proposed commit\n\n" },
      empty: { customAnswer: "" },
    });
    const edits = {
      ...seeded,
      editor: { customAnswer: "" },
      empty: { selectedOptionValues: ["empty"], customAnswer: "" },
    };
    expect(seedUserInputDraftAnswers(questions, edits)).toEqual(edits);
    expect(
      seedUserInputDraftAnswers(questions, { editor: { customAnswer: "Edited commit" } }).editor,
    ).toEqual({ customAnswer: "Edited commit" });
    expect(seedUserInputDraftAnswers(questions, {}).editor).toEqual({
      customAnswer: "  Proposed commit\n\n",
    });
  });
});
const projection: OrchestrationV2ThreadProjection = {
  ...v2Projection,
  runtimeRequests: [
    {
      id: requestId,
      nodeId,
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input",
      status: "pending",
      responseCapability: { type: "message" },
      createdAt: v2Now,
      resolvedAt: null,
    },
  ],
  turnItems: [
    {
      id: TurnItemId.make("async-question-item"),
      threadId: v2Projection.thread.id,
      runId: null,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: v2Now,
      completedAt: v2Now,
      updatedAt: v2Now,
      type: "user_input_request",
      requestId,
      responseMode: "message",
      questions: [
        {
          id: "next",
          header: "Next",
          question: "What should happen next?",
          required: true,
          allowCustomAnswer: false,
          options: [{ label: "Continue", value: "  continue  ", description: "Resume work" }],
        },
      ],
    },
  ],
};

describe("pending v2 questions", () => {
  // fork: inbox
  it("leaves chat available until a decision is selected and prioritizes a live callback", () => {
    const first = derivePendingThreadRequests(projection).userInputs[0]!;
    const second = { ...first, requestId: RuntimeRequestId.make("second") };
    const requests = [first, second];
    const bundle = {
      ...first,
      questions: [...first.questions, { ...first.questions[0]!, id: "follow-up" }],
    };
    expect(forkInboxSelection([bundle, second], second.requestId)).toEqual({
      choices: [],
      active: [bundle],
    });
    expect(forkInboxSelection(requests, null)).toEqual({ choices: requests, active: [] });
    expect(forkInboxSelection(requests, second.requestId).active).toEqual([second]);
    expect(forkInboxSelection([first], second.requestId).active).toEqual([]);
    const live = {
      requestId,
      questions: first.questions,
      createdAt: first.createdAt,
      dismissible: false,
      responseCapability: "live" as const,
    };
    expect(forkInboxSelection([live, second], second.requestId)).toEqual({
      choices: [],
      active: [live],
    });
  });
  describe("question replies", () => {
    const ask = (id: string, version = 1, extra = {}): ThreadPendingUserInput => ({
      requestId: RuntimeRequestId.make(id),
      createdAt: "2026-07-13T00:00:00.000Z",
      questions: [
        {
          id: `decision-${version}`,
          header: id,
          question: id,
          options: [],
          multiSelect: false,
          ...extra,
        },
      ],
      responseMode: "message",
      responseCapability: "message",
      dismissible: true,
    });
    const empty = { reply: false, message: false };
    const typed = { reply: true, message: false };
    const see = (
      state: QuestionReply,
      pending: readonly ThreadPendingUserInput[],
      holds = empty,
      rest: { awake?: readonly ThreadPendingUserInput[]; sending?: string; form?: boolean } = {},
    ) =>
      questionReply(state, {
        type: "questions",
        pending,
        awake: rest.awake ?? pending,
        holds,
        composerTaken: rest.form ?? false,
        sending: new Set(rest.sending ? [RuntimeRequestId.make(rest.sending)] : []),
      });
    const a = ask("a");
    const b = ask("b");
    const c = ask("c");

    it("keeps chat separate from PR approval until the user explicitly replies", () => {
      const approval = ask("land", 1, {
        forkFacts: { pullRequest: { repository: "acme/app", number: 42, botLands: true } },
      });
      const state = see(NO_QUESTION_REPLY, [approval]);
      expect(state.attached).toBeNull();
      expect(see(state, [approval, a]).attached).toBe(a);
      const reply = questionReply(state, { type: "attach", question: approval, holds: empty });
      expect(see(reply, [approval]).attached).toBe(approval);
    });

    it("never attaches by itself to a pull request the user merges", () => {
      const merge = ask("merge", 1, {
        forkFacts: { pullRequest: { repository: "acme/app", number: 42 } },
      });
      expect(see(NO_QUESTION_REPLY, [merge]).attached).toBeNull();
      expect(see(NO_QUESTION_REPLY, [merge, a]).attached).toBe(a);
    });

    it("attaches a new question once, and never over an ordinary message", () => {
      const first = see(NO_QUESTION_REPLY, [a]);
      expect(first.attached).toBe(a);
      const cleared = questionReply(first, { type: "clear", pending: [a], awake: [a] });
      expect(cleared.attached).toBeNull();
      expect(see(cleared, [a]).attached).toBeNull();
      expect(see(cleared, [a, b]).attached).toBe(b);

      const typing = see(NO_QUESTION_REPLY, [a], { reply: false, message: true });
      expect(typing.attached).toBeNull();
      // Deleting or sending the message must not hand the next words to the question.
      expect(see(typing, [a]).attached).toBeNull();
      expect(questionReply(typing, { type: "attach", question: a, holds: empty }).attached).toBe(a);
    });

    it("keeps a held reply on the version it was started on", () => {
      const state = see(NO_QUESTION_REPLY, [a, b]);
      const revised = ask("a", 2);
      const held = see(state, [revised, b], typed);
      expect(held.attached).toBe(a);
      expect(questionReplyConflict(held, [revised, b])).toBe("revised");
      expect(questionReply(held, { type: "attach", question: b, holds: typed }).attached).toBe(a);
      expect(
        questionReply(held, { type: "attach", question: revised, holds: empty }).attached,
      ).toBe(revised);

      const closed = see(state, [b], typed);
      expect(closed.attached).toBe(a);
      expect(questionReplyConflict(closed, [b])).toBe("closed");
      expect(see(closed, [b], typed, { form: true }).attached).toBe(a);
      expect(see(closed, [b]).attached).toBe(b);

      expect(see(state, [revised, b]).attached).toBe(revised);
      expect(see(state, [b], empty, { sending: "a" }).attached).toBe(a);
      expect(see(state, [a, b], empty, { awake: [b] }).attached).toBe(b);
      expect(see(state, [a, b], empty, { form: true }).attached).toBeNull();
    });

    it("moves past held text without moving the reply", () => {
      const signIn = ask("sign-in", 1, { forkSignInInstanceId: "codex" });
      const pending = [a, signIn, b, c];
      const step = (state: QuestionReply, by: 1 | -1, holds = empty) =>
        questionReply(state, { type: "step", by, pending, awake: pending, holds });
      const start = see(NO_QUESTION_REPLY, pending);
      expect(step(start, 1).attached).toBe(b);
      expect(step(start, -1).attached).toBe(c);
      const looking = step(step(start, 1, typed), 1, typed);
      expect(looking.attached).toBe(a);
      expect(questionReplyPosition(looking, pending)).toEqual({ index: 2, total: 3 });
      expect(step(looking, 1).attached).toBe(a);
    });

    it("keeps a reply its question closed on, and drops one the server took", async () => {
      const ref = {
        environmentId: EnvironmentId.make("environment"),
        threadId: ThreadId.make("thread"),
      };
      const written = new Set<string>();
      const saved: string[] = [];
      const make = (stored: string | null) =>
        createForkQuestionReplies(AtomRegistry.make(), {
          holdsReply: (_ref, { requestId }) => written.has(requestId),
          holdsMessage: () => false,
          heldReplies: () => [],
          discard: (_ref, requestId) => void written.delete(requestId),
          nowMs: () => 0,
          load: () => Promise.resolve(stored),
          save: (passed) => void saved.push(passed),
        });
      const replies = make(null);
      const sync = (store: typeof replies, pending: readonly ThreadPendingUserInput[]) =>
        store.sync(ref, { pending, awake: pending, composerTaken: false, sending: new Set() });

      sync(replies, [a, b]);
      written.add(a.requestId);
      const elsewhere = replies.keepUnsent({
        ...ref,
        pendingRequestIds: [b.requestId],
        unansweredRequestIds: [a.requestId],
      });
      expect(elsewhere.unansweredRequestIds).toEqual([]);
      expect(elsewhere.pendingRequestIds).toContain(a.requestId);
      sync(replies, [b]);
      expect(replies.read(ref).attached).toBe(a);

      // This device's own answer won after all.
      replies.settleSent(ref, a.requestId);
      expect(written.size).toBe(0);
      expect(replies.keptRequests(ref)).toEqual([]);
      sync(replies, [b]);
      expect(replies.read(ref).attached).toBe(b);

      replies.settleSent(ref, b.requestId);
      written.add(b.requestId);
      const accepted = { ...ref, pendingRequestIds: [], unansweredRequestIds: [b.requestId] };
      expect(replies.keepUnsent(accepted).unansweredRequestIds).toEqual([b.requestId]);
      // A second pruner asks after the first has forgotten that the answer was sent.
      expect(replies.keepUnsent(accepted).unansweredRequestIds).toEqual([b.requestId]);

      written.clear();
      replies.clear(ref, { pending: [a], awake: [a] });
      const restarted = make(saved.at(-1)!);
      await restarted.load();
      sync(restarted, [a]);
      expect(restarted.read(ref).attached).toBeNull();
    });
  });
  it("keeps the preview on the same question and continues review when it closes", () => {
    const a = { requestId: RuntimeRequestId.make("a") };
    const b = { requestId: RuntimeRequestId.make("b") };
    const c = { requestId: RuntimeRequestId.make("c") };
    const cursor = { id: b.requestId, index: 1, reviewing: true };
    expect(resolveQuestionCursor([b, c], cursor)).toEqual({ ...cursor, index: 0 });
    expect(resolveQuestionCursor([a, c], cursor)).toEqual({ ...cursor, id: c.requestId });
    expect(resolveQuestionCursor([a], cursor)).toEqual({
      id: a.requestId,
      index: 0,
      reviewing: true,
    });
    const closed = resolveQuestionCursor([], cursor);
    expect(resolveQuestionCursor([c], closed)).toEqual({
      id: c.requestId,
      index: 0,
      reviewing: false,
    });
  });
  it("lists questions in the order they were asked", () => {
    const request = projection.runtimeRequests[0]!;
    const item = projection.turnItems.find((entry) => entry.type === "user_input_request")!;
    const ids = ["third", "first", "second"].map((id) => RuntimeRequestId.make(id));
    const ordinals = [3, 1, 2];
    const listed = derivePendingThreadRequests({
      runtimeRequests: ids.map((id) => ({ ...request, id })),
      turnItems: ids.map((id, index) => ({
        ...item,
        requestId: id,
        ordinal: ordinals[index]!,
      })) as typeof projection.turnItems,
    });
    expect(listed.userInputs.map((entry) => entry.requestId)).toEqual(["first", "second", "third"]);
  });
  it("keeps message responses available after the originating runtime exits", () => {
    expect(projection.providerSessions).toEqual([]);
    expect(derivePendingThreadRequests(projection).userInputs).toEqual([
      {
        requestId,
        createdAt: "2026-06-20T00:00:00.000Z",
        responseCapability: "message",
        responseMode: "message",
        dismissible: true,
        questions: [
          {
            id: "next",
            header: "Next",
            question: "What should happen next?",
            required: true,
            allowCustomAnswer: false,
            multiSelect: false,
            options: [{ label: "Continue", value: "  continue  ", description: "Resume work" }],
          },
        ],
      },
    ]);
  });
});

type QuestionItem = Extract<
  OrchestrationV2ThreadProjection["turnItems"][number],
  { readonly type: "user_input_request" }
>;

describe("question history through exact row replacements", () => {
  const baseItem = {
    threadId: v2Projection.thread.id,
    runId: null,
    nodeId,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    status: "running" as const,
    title: null,
    startedAt: v2Now,
    completedAt: null,
    updatedAt: v2Now,
  };
  const assistantItem = (ordinal: number, text = "Hel") => ({
    ...baseItem,
    id: TurnItemId.make(`assistant-${ordinal}`),
    ordinal,
    type: "assistant_message" as const,
    messageId: MessageId.make(`message-${ordinal}`),
    text,
    streaming: true,
  });
  const localRow = (
    item: OrchestrationV2ThreadProjection["turnItems"][number],
    position: number,
  ) => ({
    item,
    position,
    sourceItemId: item.id,
    sourceThreadId: item.threadId,
    visibility: "local" as const,
  });
  const updated = (
    current: OrchestrationV2ThreadProjection,
    item: OrchestrationV2ThreadProjection["turnItems"][number],
  ) =>
    applyOrchestrationV2ProjectionEvent(current, {
      id: EventId.make(`event-${item.id}`),
      type: "turn-item.updated",
      threadId: current.thread.id,
      occurredAt: v2Now,
      payload: item,
    })!;

  it("matches a full projection through streamed rows, request changes and answers", () => {
    const question = projection.turnItems[0] as QuestionItem;
    const resolved = (answers: Record<string, string>) => ({
      ...projection.runtimeRequests[0]!,
      status: "resolved" as const,
      answers,
    });
    const explicitRequestId = RuntimeRequestId.make("explicit-question");
    const explicitAnswer = {
      requestId: explicitRequestId,
      answers: { next: "Explicit" },
      attachmentsByQuestionId: {},
      questionTextById: { next: "What should happen next?" },
    };
    const unanswered: QuestionItem = {
      ...question,
      id: TurnItemId.make("explicit-question-item"),
      ordinal: 1,
      requestId: explicitRequestId,
    };
    const explicit: QuestionItem = { ...unanswered, questionAnswer: explicitAnswer };
    const explicitRequest = {
      ...resolved({ next: "From request" }),
      id: explicitRequestId,
    };
    const stream = assistantItem(2);
    const inherited = {
      ...localRow({ ...question, id: TurnItemId.make("inherited-question-item") }, 3),
      visibility: "inherited" as const,
      sourceThreadId: ThreadId.make("parent-thread"),
    };
    const turnItems = [question, explicit, stream];
    let current: OrchestrationV2ThreadProjection = {
      ...v2Projection,
      turnItems,
      visibleTurnItems: [...turnItems.map(localRow), inherited],
      runtimeRequests: [projection.runtimeRequests[0]!, explicitRequest],
    };
    const project = createQuestionHistoryProjector();
    const step = (next: OrchestrationV2ThreadProjection) => {
      current = next;
      const result = project(next);
      expect(result).toEqual(createQuestionHistoryProjector()(next));
      return result;
    };
    const answerOf = (rows: ReadonlyArray<{ readonly item: unknown }>, index: number) =>
      (rows[index]!.item as { readonly questionAnswer?: { readonly answers: unknown } })
        .questionAnswer?.answers;

    expect(step(current)).toBe(current.visibleTurnItems);
    expect(step(updated(current, assistantItem(2, "Hello")))).toBe(current.visibleTurnItems);

    // The last duplicate request wins, and every row asking it gets the answer.
    const answered = step({
      ...current,
      runtimeRequests: [
        projection.runtimeRequests[0]!,
        resolved({ next: "Continue" }),
        explicitRequest,
      ],
    });
    expect(answerOf(answered, 0)).toEqual({ next: "Continue" });
    expect(answerOf(answered, 1)).toEqual({ next: "Explicit" });
    expect(answerOf(answered, 3)).toEqual({ next: "Continue" });

    const whileOverlaid = step(updated(current, assistantItem(2, "Hello there")));
    expect(whileOverlaid[0]).toBe(answered[0]);
    expect(whileOverlaid[3]).toBe(answered[3]);
    expect(getProjectionArrayReplacementIndex(answered, whileOverlaid)).toBe(2);

    const changedAnswer = step({
      ...current,
      runtimeRequests: [resolved({ next: "Stop" }), explicitRequest],
    });
    expect(answerOf(changedAnswer, 0)).toEqual({ next: "Stop" });

    const reopened = step({
      ...current,
      runtimeRequests: [projection.runtimeRequests[0]!, explicitRequest],
    });
    expect(reopened).toBe(current.visibleTurnItems);

    // Dropping an explicit answer falls back to its resolved request.
    const restored = step(updated(current, unanswered));
    expect(answerOf(restored, 1)).toEqual({ next: "From request" });

    const retitled: QuestionItem = {
      ...unanswered,
      questions: [{ ...question.questions[0]!, question: "Now what?" }],
    };
    const retitledRows = step(updated(current, retitled));
    expect(retitledRows[1]!.item).toMatchObject({
      questionAnswer: { questionTextById: { next: "Now what?" } },
    });
  });
});

it("loads only child approvals and retains their destination across environments", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const parent = { environmentId: local, threadId: ThreadId.make("parent") };
  const childId = ThreadId.make("child");
  const children = Atom.make(
    [local, remote].map((environmentId) => ({
      ...presentThreadShell(environmentId, v2ThreadShell),
      id: childId,
      title: environmentId,
      hasPendingApprovals: true,
    })),
  );
  const details = Atom.family((key: string) =>
    Atom.make<PendingThreadRequests | null>({
      approvals: [
        {
          requestId: RuntimeRequestId.make(key),
          requestKind: "command",
          createdAt: "2026-10-19T00:00:00Z",
          responseCapability: "live",
        },
      ],
      userInputs: [],
    }),
  );
  const readDetails = vi.fn((ref: ScopedThreadRef) => details(threadKey(ref)));
  const approvalsAtom = createChildThreadApprovalsAtom({
    childThreadInputsAtom: () => children,
    pendingRequestsAtom: readDetails,
  });
  const registry = AtomRegistry.make();
  const unmount = registry.mount(approvalsAtom(parent));
  const pending = registry.get(approvalsAtom(parent));
  expect(pending.map((entry) => entry.thread)).toEqual(
    [local, remote].map((environmentId) => ({ environmentId, threadId: childId })),
  );
  expect(pending.map((entry) => entry.title)).toEqual(["local", "remote"]);
  registry.set(details(threadKey({ environmentId: remote, threadId: childId })), {
    approvals: [],
    userInputs: [],
  });
  expect(registry.get(approvalsAtom(parent))).toEqual([pending[0]]);
  readDetails.mockClear();
  registry.set(
    children,
    registry
      .get(children)
      .map((child) => ({ ...child, hasPendingApprovals: false, hasPendingUserInput: true })),
  );
  expect(registry.get(approvalsAtom(parent))).toEqual([]);
  expect(readDetails).not.toHaveBeenCalled();
  unmount();
  registry.dispose();
});

it("names the characters of an approval that a screen would not draw", () => {
  const named = (text: string) =>
    approvalTextParts(text)
      .parts.map((part) => (part.named ? `<${part.text}>` : part.text))
      .join("");
  expect(named("echo one\rtwo\r\n\tthree")).toBe("echo one<\\r>two<\\r>\n\tthree");
  expect(named("a\b\u001B[2K\u0000\u007F\u0085\u000B\u000C")).toBe(
    "a<\\b\\e>[2K<U+0000U+007FU+0085U+000BU+000C>",
  );
  expect(named("a b c‮d⁧e​f‍g\u{E0072}")).toBe(
    "a<U+2028>b<U+2029>c<U+202E>d<U+2067>e<U+200B>f<U+200D>g<U+E0072>",
  );
  expect(named("a︀ a\u{E0100} é͏ ㅤ a᠋ ᠎ ؜")).toBe(
    "a<U+FE00> a<U+E0100> é<U+034F> <U+3164> a<U+180B> <U+180E> <U+061C>",
  );
  // Every drawn character stays: plain text, accents, a line feed and a tab.
  const drawn = "git commit -m 'café é 漢字 نمی'\n\tgit push";
  expect(approvalTextParts(drawn).parts).toEqual([{ text: drawn }]);
  expect(approvalTextParts("")).toEqual({
    parts: [],
    tail: [],
    shownLength: 0,
    hiddenLength: 0,
    length: 0,
  });
});

it("shows the beginning and the end of approval text that passes its limit", () => {
  const limit = { length: 8, namedRuns: 2, tailLength: 3, tailNamedRuns: 1 };
  const read = (parts: ReadonlyArray<{ text: string; named?: true }>) =>
    parts.map((part) => (part.named ? `<${part.text}>` : part.text)).join("");
  const scan = (text: string) => {
    const { parts, tail, hiddenLength } = approvalTextParts(text, limit);
    return [read(parts), hiddenLength, read(tail)];
  };
  // Under the limit or at it, all of the text.
  expect(scan("abcdefg")).toEqual(["abcdefg", 0, ""]);
  expect(scan("abcdefgh")).toEqual(["abcdefgh", 0, ""]);
  expect(scan("a\r\rb\rc")).toEqual(["a<\\r\\r>b<\\r>c", 0, ""]);
  // Over it, the beginning and the end, which together are as long as the limit.
  expect(scan("abcdefghi")).toEqual(["abcde", 1, "ghi"]);
  expect(scan("abcdefghijklmnop sh x")).toEqual(["abcde", 13, "h x"]);
  // Neither cut falls inside a code point.
  expect(scan("abcd\u{1F469}fgh")).toEqual(["abcd", 2, "fgh"]);
  expect(scan("abcdefg\u{1F469}h")).toEqual(["abcde", 2, "\u{1F469}h"]);
  expect(scan("abcdef\u{1F469}hi")).toEqual(["abcde", 3, "hi"]);
  // Characters in the end are named like those in the beginning, and its runs are the last ones.
  expect(scan("abcdefg\r‮")).toEqual(["abcde", 1, "g<\\rU+202E>"]);
  expect(scan("abcdefg\ra\r")).toEqual(["abcde", 3, "a<\\r>"]);
  // Past the runs of the beginning, the text up to the next run and then the end.
  expect(scan("\ra\rb\rcde")).toEqual(["<\\r>a<\\r>b", 1, "cde"]);
  // An end that starts where the beginning stopped leaves nothing out, so the text is whole.
  expect(scan("a\rb\rc\rd")).toEqual(["a<\\r>b<\\r>c<\\r>d", 0, ""]);

  // Whatever the length, the two parts are the two ends of the text and no code point is split.
  const unit = "a\u{1F469}bc\u{1F4BB}";
  for (let length = 0; length <= 3 * unit.length; length += 1) {
    const text = unit
      .repeat(3)
      .slice(0, length)
      .replace(/[\uD800-\uDBFF]$/, "");
    const { parts, tail, shownLength, hiddenLength } = approvalTextParts(text, limit);
    expect(read(parts)).toBe(text.slice(0, shownLength));
    expect(read(tail)).toBe(hiddenLength > 0 ? text.slice(shownLength + hiddenLength) : "");
    expect(hiddenLength > 0).toBe(text.length > limit.length);
    expect(`${read(parts)}|${read(tail)}`).not.toMatch(/\p{Cs}/u);
  }
});
