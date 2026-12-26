import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import { canonicalJsonDigest } from "@t3tools/contracts";
import { type ForkBotItem, forkBotResolution } from "@t3tools/contracts/forkBots";
import {
  forkInboxItemRequestId,
  forkInboxRequestId,
  ForkInboxUpdate,
  type ForkInboxCommand,
} from "@t3tools/contracts/forkInbox";
import { forkPullRequestEnding } from "@t3tools/contracts/forkInboxPullRequest";
import { ForkPreparedAction, forkPreparedActionData } from "@t3tools/contracts/forkPreparedAction";
import type { TerminalWriteInput } from "@t3tools/contracts";
import type { OrchestrationV2AppThread, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { writeInboxAction } from "../src/terminal/ForkInboxAction.ts";
import * as Stream from "effect/Stream";
import {
  recentInboxAnswers,
  duplicateInboxQuestion,
} from "../src/orchestration-v2/ForkInboxDecisions.ts";
import { inboxRequestIds, recordInbox } from "../src/orchestration-v2/ForkInbox.ts";
import { actOnInbox } from "../src/orchestration-v2/ForkInboxAct.ts";
import { waitForInboxSignIn } from "../src/provider/ForkInboxSignIn.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import { projectionOf, type CommandBuilder } from "../testkit/story/ThreadCommands.ts";

const story = Story.make({ name: "fork-inbox", continueThreadsAfterServerUpdate: false });
const decodeForkInboxUpdate = Schema.decodeEffect(ForkInboxUpdate);

const threadId = Thread.ref("inbox");
const question = {
  question: "Which version?",
  header: "Mix",
  context: "Compare **both** versions.",
  options: [],
};
type Change = ForkInboxCommand["change"];
type Items = ReadonlyArray<OrchestrationV2TurnItem>;
const messageProof = (items: Items, quote: string) => {
  const item = items.find((i) => i.type === "user_message" && i.text.includes(quote));
  assert.ok(item);
  return { itemId: item.id, quote };
};
const command = (id: CommandId, change: Change | ((items: Items) => Change)): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId,
  label: id,
  build: Effect.fn("ForkInbox.command")(function* (ctx, tid) {
    const p = yield* projectionOf(ctx.orchestrator, tid);
    return {
      type: "fork.inbox.record" as const,
      threadId: tid,
      commandId: id,
      session: `mcp-test:${tid}`,
      change: typeof change === "function" ? change(p.turnItems) : change,
    };
  }),
});
it("lists only recent human decisions and looks up older revisions by request ID", () => {
  const q = {
    ...question,
    id: "decision-2",
    forkRevision: 2,
    forkReportItemId: "mix",
    forkContext: question.context,
    multiSelect: true,
    options: ["A", "B"].map((label) => ({ label, description: "Mix " + label })),
  };
  const history = Array.from({ length: 14 }, (_, i) => {
    const requestId = forkInboxRequestId(CommandId.make("history"), i);
    const at = DateTime.makeUnsafe(i);
    return {
      type: "user_input_request",
      id: TurnItemId.make("item:" + requestId),
      threadId,
      requestId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: i,
      status: "completed",
      title: null,
      startedAt: at,
      completedAt: at,
      updatedAt: at,
      forkResolvedBy: "user",
      questions: [q],
      questionAnswer: {
        requestId,
        answers: { "decision-1": "obsolete", "decision-2": ["A", "B"] },
        attachmentsByQuestionId: {},
      },
    } as const satisfies OrchestrationV2TurnItem;
  });
  const first = history[0]!;
  const results = recentInboxAnswers(threadId, history);
  assert.deepEqual(
    results.map((r) => r.requestId),
    history
      .slice(-12)
      .reverse()
      .map((r) => r.requestId),
  );
  assert.deepEqual(recentInboxAnswers(threadId, history, first.requestId), [
    {
      requestId: first.requestId,
      reportItemId: "mix",
      revision: 2,
      question: q.question,
      answer: "A, B",
      answeredAt: DateTime.formatIso(first.completedAt),
    },
  ]);
  assert.deepEqual(
    recentInboxAnswers(threadId, [
      { ...first, threadId: Thread.ref("other") },
      { ...first, questions: [{ ...q, forkSignInInstanceId: ProviderInstanceId.make("demo") }] },
      { ...first, questions: [{ ...q, forkManualAuth: true }] },
      {
        ...first,
        questionAnswer: { ...first.questionAnswer, answers: { "decision-1": "obsolete" } },
      },
      {
        ...first,
        questionAnswer: {
          ...first.questionAnswer,
          answers: { "decision-2": { token: "private" } },
        },
      },
    ]),
    [],
  );
  // A merge closes the question for the user. Nothing else that closed by itself is their answer.
  const closedBySystem = (answer: string) =>
    recentInboxAnswers(threadId, [
      {
        ...first,
        forkResolvedBy: "system",
        questionAnswer: { ...first.questionAnswer, answers: { "decision-2": answer } },
      },
    ]);
  assert.lengthOf(closedBySystem(forkPullRequestEnding({ state: "merged", number: 42 })), 1);
  assert.isEmpty(closedBySystem("Signed in."));
  assert.ok(
    duplicateInboxQuestion(threadId, history, {
      ...q,
      header: "Changed",
      question: "Which mixes?",
      options: q.options.toReversed(),
    }),
  );
  assert.isUndefined(
    duplicateInboxQuestion(threadId, history, {
      ...q,
      options: [{ label: "C", description: "New quote" }],
    }),
  );
  assert.isUndefined(
    duplicateInboxQuestion(threadId, history, { ...q, forkContext: "New quotes arrived." }),
  );
});

it.effect(
  "reordered and partial retries preserve a resolved question and the original open request",
  () => {
    const pair = {
      type: "ask" as const,
      clientRequestId: "pair",
      questions: [question, { ...question, header: "Photo" }],
    };
    const pairId = CommandId.make("pair");

    const [first, second] = inboxRequestIds(threadId, pairId, pair);
    return story(
      Story.runningTurn(threadId, "Prepare a mix"),
      Story.when(
        command(CommandId.make("bad-batch"), { type: "ask", questions: [question, question] }),
      ),
      Story.rejected("OrchestratorDispatchError", /once in this batch/),
      Story.when(command(pairId, pair)),
      Story.when(command(CommandId.make("new-key"), { ...pair, clientRequestId: "new-key" })),
      Story.rejected("OrchestratorDispatchError", /Already open/),
      Story.when(Thread.respond(threadId, first!, { answers: { "decision-1": "Original" } })),
      Story.call(Provider.steerTurn, { threadId }),
      Story.succeed(Provider.steerTurn),
      Story.when(
        command(CommandId.make("pair-retry"), { ...pair, questions: pair.questions.toReversed() }),
      ),
      Story.when(command(CommandId.make("partial"), { ...pair, questions: [question] })),
      Story.projection(threadId, (p) => {
        assert.lengthOf(p.runtimeRequests, 2);
        assert.deepEqual(
          p.runtimeRequests.filter((r) => r.status === "pending").map((r) => r.id),
          [second],
        );
        assert.lengthOf(
          p.messages.filter((m) => m.id === "async-answer:" + first),
          1,
        );
      }),
    );
  },
);

const upload = { ...question, question: "Upload artwork", task: true };
const personal = "I'll upload artwork.";
const permission = "You can upload artwork.";
const rejectedCommitment = () => Story.rejected("OrchestratorDispatchError", /commitment/i);

it.effect("requires a fresh human commitment in this thread for each new task", () => {
  const ask = (id: string, quote: string, tasks = [upload]) =>
    Story.when(
      command(CommandId.make(id), (items) => ({
        type: "ask",
        questions: tasks.map((task) => ({ ...task, commitment: messageProof(items, quote) })),
      })),
    );
  const linked = "I will upload artwork.";
  const agent = "I'll upload artwork!";
  const stale = "Add a task for me to upload artwork.";
  const instruction = "Create a task for me to upload artwork.";
  const update = {
    type: "update" as const,
    requestId: forkInboxRequestId(CommandId.make("explicit"), 0),
    revision: 1,
  };
  const other = Thread.ref("other");
  let foreignId: TurnItemId;
  return story(
    Story.runningTurn(other, personal),
    Story.projection(other, (p) => {
      foreignId = messageProof(p.turnItems, personal).itemId;
    }),
    Story.emit(Provider.turnCompleted(other)),
    Story.runningTurn(threadId, stale),
    Story.when(
      command(CommandId.make("foreign"), () => ({
        type: "ask",
        questions: [{ ...upload, commitment: { itemId: foreignId, quote: personal } }],
      })),
    ),
    rejectedCommitment(),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.when(
      Thread.send(threadId, linked, {
        linkedSender: {
          environmentId: EnvironmentId.make("remote"),
          threadId: other,
          title: "Other",
        },
      }),
    ),
    Story.turnStarts(threadId),
    ask("linked", linked),
    rejectedCommitment(),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.when(Thread.send(threadId, agent, { createdBy: "agent", creationSource: "mcp" })),
    Story.turnStarts(threadId),
    ask("agent", agent),
    rejectedCommitment(),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.when(Thread.send(threadId, permission)),
    Story.turnStarts(threadId),
    ask("permission", permission),
    rejectedCommitment(),
    ask("stale", stale),
    rejectedCommitment(),
    Story.when(command(CommandId.make("missing"), { type: "ask", questions: [question, upload] })),
    rejectedCommitment(),
    Story.when(
      command(CommandId.make("forged"), (items) => ({
        type: "ask",
        questions: [
          { ...upload, commitment: { ...messageProof(items, permission), quote: personal } },
        ],
      })),
    ),
    rejectedCommitment(),
    Story.projection(threadId, (p) => assert.isEmpty(p.runtimeRequests)),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.when(Thread.send(threadId, instruction)),
    Story.turnStarts(threadId),
    ask("wrong-action", instruction, [{ ...upload, question: "Publish the album" }]),
    rejectedCommitment(),
    ask("duplicate", instruction, [upload, { ...upload, header: "Another task" }]),
    rejectedCommitment(),
    ask("explicit", instruction),
    Story.when(
      command(CommandId.make("reassign"), {
        ...update,
        replacement: { ...upload, question: "Publish the album" },
      }),
    ),
    rejectedCommitment(),
    Story.when(
      command(CommandId.make("clarify"), {
        ...update,
        replacement: { ...upload, context: "Use the final cover art." },
      }),
    ),
    Story.projection(threadId, (p) => {
      assert.lengthOf(p.runtimeRequests, 1);
      const item = p.turnItems.find((i) => i.type === "user_input_request");
      assert.ok(item?.type === "user_input_request");
      assert.isTrue(item.questions[0]?.forkTask);
      assert.equal(item.questions[0]?.forkRevision, 2);
    }),
  );
});

it.effect.each([
  { createdBy: "user", answer: personal, accepted: true },
  { createdBy: "user", answer: permission, accepted: false },
  { createdBy: "agent", answer: personal, accepted: false },
] as const)(
  "checks the decision responder and chosen action ($createdBy, $answer)",
  ({ createdBy, answer, accepted }) => {
    const askId = CommandId.make("ownership");
    const requestId = forkInboxRequestId(askId, 0);
    const task = (id: string, quote: string) =>
      Story.when(
        command(CommandId.make(id), (items) => {
          const item = items.find(
            (i) => i.type === "user_input_request" && i.requestId === requestId,
          );
          assert.ok(item);
          return {
            type: "ask",
            questions: [{ ...upload, commitment: { itemId: item.id, quote } }],
          };
        }),
      );
    return story(
      Story.runningTurn(threadId, "Prepare the artwork"),
      Story.when(
        command(askId, {
          type: "ask",
          questions: [
            {
              ...question,
              question: "Who should upload the artwork?",
              options: [personal, permission].map((label) => ({ label, description: label })),
            },
          ],
        }),
      ),
      Story.when(
        command(CommandId.make("assign"), {
          type: "update",
          requestId,
          revision: 1,
          replacement: upload,
        }),
      ),
      rejectedCommitment(),
      Story.when({
        _tag: "CommandBuilder",
        threadId,
        label: "answer ownership",
        build: (ctx, tid) =>
          Effect.succeed({
            type: "runtime-request.respond",
            commandId: ctx.nextCommandId("respond"),
            threadId: tid,
            requestId,
            createdBy,
            creationSource: createdBy === "user" ? "web" : "mcp",
            answers: { "decision-1": answer },
          }),
      }),
      Story.call(Provider.steerTurn, { threadId }),
      Story.succeed(Provider.steerTurn),
      Story.emit(Provider.steerUpdated(threadId, { status: "pending" })),
      Story.emit(Provider.steerUpdated(threadId, { status: "completed" })),
      Story.projection(threadId, (p) => {
        assert.deepEqual(
          recentInboxAnswers(p.thread.id, p.turnItems).map((row) => row.answer),
          createdBy === "user" ? [answer] : [],
        );
      }),
      task("selected", answer),
      ...(accepted ? [] : [rejectedCommitment()]),
      task("reuse-or-unselected", personal),
      rejectedCommitment(),
      Story.projection(threadId, (p) => assert.lengthOf(p.runtimeRequests, accepted ? 2 : 1)),
    );
  },
);

it.effect(
  "keeps a revised task distinct from sign-in and delivers a reply without claiming completion",
  () => {
    const askId = CommandId.make("sleeve");
    const requestId = forkInboxRequestId(askId, 0);
    const task = {
      ...question,
      header: "Sleeve",
      question: "Sign into the proof portal.",
      task: true,
      manualAuth: true,
    };
    const revised = { ...question, header: task.header, question: "Sign into the printer portal." };
    const update = { type: "update" as const, requestId, revision: 1 };
    const reply = "Which printer has the proof?";
    return story(
      Story.runningTurn(threadId, "Prepare the sleeve"),
      Story.when(
        command(CommandId.make("invalid-task"), {
          type: "ask",
          questions: [question, { ...task, options: [{ label: "Done", description: "Done" }] }],
        }),
      ),
      Story.rejected("OrchestratorDispatchError", /empty options/i),
      Story.when(
        command(CommandId.make("invalid-auth"), {
          type: "ask",
          questions: [{ ...question, manualAuth: true }],
        }),
      ),
      Story.rejected("OrchestratorDispatchError", /requires a task/i),
      Story.when(command(askId, { type: "ask", questions: [task] })),
      Story.when(
        command(CommandId.make("invalid-sign-in"), {
          ...update,
          replacement: { ...revised, signInInstanceId: ProviderInstanceId.make("demo") },
        }),
      ),
      Story.rejected("OrchestratorDispatchError", /sign-in/i),
      Story.when(command(CommandId.make("revise-task"), { ...update, replacement: revised })),
      Story.projection(threadId, (p) => {
        assert.lengthOf(p.runtimeRequests, 1);
        const item = p.turnItems.find((i) => i.type === "user_input_request");
        assert.ok(item?.type === "user_input_request");
        assert.isTrue(item.forkPriorQuestions?.[0]?.forkTask);
        assert.isTrue(item.questions[0]?.forkTask);
        assert.isTrue(item.questions[0]?.forkManualAuth);
        assert.isUndefined(item.questions[0]?.forkSignInInstanceId);
        assert.isTrue(item.questions[0]?.allowCustomAnswer);
      }),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.when(Thread.respond(threadId, requestId, { answers: { "decision-2": reply } })),
      Story.turnStarts(
        threadId,
        `[Task reply · Sleeve · v2 · ${requestId}]\n${revised.question}\n${reply}`,
      ),
    );
  },
);

it.effect.each(["command_execution", "file_change"] as const)(
  "links an answer once to successful later work without copying private contents (%s)",
  (kind) => {
    const selected = kind === "command_execution" ? "verified" : "edit";
    const other = kind === "command_execution" ? "edit" : "verified";
    const askId = CommandId.make("ask-version");
    const requestId = forkInboxRequestId(askId, 0);
    const summary = "Checked the selected mix.";
    const link = (id: string, revision = 1) =>
      Story.when(
        command(CommandId.make(`link-${id}-${revision}`), {
          type: "update",
          requestId,
          revision,
          work: { itemId: TurnItemId.make(id), summary },
        }),
      );
    const check = (id: string, exitCode = 0) =>
      Story.emit(
        Provider.turnItem(threadId, {
          id,
          type: "command_execution",
          status: "completed",
          input: "private command",
          output: "private output",
          exitCode,
        }),
      );
    return story(
      Story.runningTurn(threadId, "Prepare a mix"),
      Story.when(command(askId, { type: "ask", questions: [question] })),
      check("early"),
      Story.advance("1 second"),
      Story.when({
        _tag: "CommandBuilder",
        threadId,
        label: "human answer",
        build: (ctx, tid) =>
          Effect.succeed({
            type: "runtime-request.respond",
            commandId: ctx.nextCommandId("answer"),
            threadId: tid,
            requestId,
            createdBy: "user",
            creationSource: "mobile",
            answers: { "decision-1": "Original" },
          }),
      }),
      Story.call(Provider.steerTurn, { threadId }),
      Story.succeed(Provider.steerTurn),
      Story.emit(Provider.steerUpdated(threadId, { status: "pending" })),
      Story.emit(Provider.steerUpdated(threadId, { status: "completed" })),
      Story.when(command(CommandId.make("repeat"), { type: "ask", questions: [question] })),
      Story.rejected("OrchestratorDispatchError", /Already answered: fork:inbox:ask-version:0/),
      Story.when(
        command(CommandId.make("follow-up"), {
          type: "ask",
          questions: [{ ...question, context: "The original is no longer licensed." }],
        }),
      ),
      check("simultaneous"),
      link("simultaneous"),
      Story.rejected("OrchestratorDispatchError", /completed work/i),
      Story.advance("1 second"),
      link("early"),
      Story.rejected("OrchestratorDispatchError", /completed work/i),
      check("failed", 1),
      link("failed"),
      Story.rejected("OrchestratorDispatchError", /completed work/i),
      check("previous"),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.when(Thread.send(threadId, "Check the mix")),
      Story.turnStarts(threadId, "Check the mix"),
      link("previous"),
      Story.rejected("OrchestratorDispatchError", /completed work/i),
      check("verified"),
      Story.emit(
        Provider.turnItem(threadId, {
          id: "edit",
          type: "file_change",
          status: "completed",
          fileName: "credits.txt",
          diffStr: "private diff",
        }),
      ),
      link(selected, 2),
      Story.rejected("OrchestratorDispatchError", /revision/i),
      link(selected),
      link(other),
      Story.rejected("OrchestratorDispatchError", /once/i),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.reconcile("shutdown"),
      Story.reconcile("startup"),
      Story.projection(threadId, (p) => {
        const item = p.turnItems.find(
          (i) => i.type === "user_input_request" && i.requestId === requestId,
        );
        const work = p.turnItems.find((i) => i.id === selected);
        assert.ok(item?.type === "user_input_request" && work?.completedAt);
        assert.ok(item.completedAt && item.forkWork);
        assert.deepEqual(recentInboxAnswers(p.thread.id, p.turnItems), [
          {
            requestId,
            revision: 1,
            question: question.question,
            answer: "Original",
            answeredAt: DateTime.formatIso(item.completedAt),
            work: item.forkWork,
          },
        ]);
        assert.deepEqual(
          recentInboxAnswers(p.thread.id, p.turnItems, forkInboxRequestId(askId, 1)),
          [],
        );
        assert.equal(item.questionAnswer?.answers["decision-1"], "Original");
        assert.ok(work.runId && p.providerThreads[0]);
        assert.deepEqual(item.forkWork, {
          itemId: work.id,
          runId: work.runId,
          kind,
          at: DateTime.formatIso(work.completedAt),
          driver: p.providerThreads[0].driver,
          summary,
        });
        assert.lengthOf(
          p.messages.filter((m) => m.id === "async-answer:" + requestId),
          1,
        );
      }),
    );
  },
);

it.effect.each(["active", "unread", "recovered"] as const)(
  "delivers an Inbox answer once and rejects a competing submission (%s turn)",
  (delivery) => {
    const askId = CommandId.make("ask-four");
    const ask = command(askId, {
      type: "ask",
      questions: [
        question,
        { ...question, header: "Timing" },
        { ...question, header: "Intro", replyConversationId: "j57sk123abc45d67e89fg012h3ij456k" },
        {
          ...question,
          header: "Sign in",
          question: "Connect demo?",
          signInInstanceId: ProviderInstanceId.make("demo"),
        },
      ],
    });
    const third = forkInboxRequestId(askId, 2);
    const snooze = (snoozedUntil: string | null, revision = 1): CommandBuilder => ({
      _tag: "CommandBuilder",
      threadId,
      label: "snooze",
      build: (ctx, tid) =>
        Effect.succeed({
          type: "thread.user-input.snooze",
          commandId: ctx.nextCommandId("snooze"),
          threadId: tid,
          requestId: third,
          revision,
          snoozedUntil,
        }),
    });
    const verified: CommandBuilder = {
      _tag: "CommandBuilder",
      label: "provider confirms sign-in",
      threadId,
      build: Effect.fn("ForkInbox.verified")(function* (_, tid) {
        const state = {
          instanceId: ProviderInstanceId.make("demo"),
          flowId: "flow",
          authorizationUrl: null,
          expiresAt: null,
          message: null,
          phase: "waiting" as const,
        };
        const response = yield* waitForInboxSignIn(
          { threadId: tid, requestId: forkInboxRequestId(askId, 3), questionId: "decision-1" },
          state,
          Stream.make({ ...state, phase: "succeeded" as const }),
        ).pipe(Effect.orDie);
        assert.ok(response);
        return response;
      }),
    };
    const until = "2038-01-01T00:00:00.000Z";
    const checkWake = (expected: string | null | undefined) =>
      Story.projection(threadId, (p) => {
        const item = p.turnItems.find(
          (i) => i.type === "user_input_request" && i.requestId === third,
        );
        assert.ok(item?.type === "user_input_request");
        assert.equal(item.questions[0]?.forkSnoozedUntil, expected);
        assert.equal(
          item.questions[0]?.forkFacts?.replyConversationId,
          "j57sk123abc45d67e89fg012h3ij456k",
        );
        assert.equal(
          item.questions[0]?.forkFacts?.replySince,
          DateTime.toEpochMillis(item.startedAt!),
        );
      });
    const open = (...indices: number[]) =>
      Story.projection(threadId, (projection) => {
        const ids = indices.map((i) => forkInboxRequestId(askId, i)).toSorted();
        assert.deepEqual(
          projection.runtimeRequests
            .filter((r) => r.status === "pending")
            .map((r) => r.id)
            .toSorted(),
          ids,
        );
        assert.deepEqual(
          projection.visibleTurnItems
            .flatMap(({ item }) =>
              item.type === "user_input_request" && item.status === "waiting"
                ? [item.requestId]
                : [],
            )
            .toSorted(),
          ids,
        );
      });
    let beforeRevision = 0;
    return story(
      Story.runningTurn(threadId, "Prepare a mix"),
      Story.when(ask),
      Story.when(ask),
      open(0, 1, 2, 3),
      Story.when(
        Thread.respond(threadId, forkInboxRequestId(askId, 3), {
          answers: { "decision-1": "Signed in to demo." },
        }),
      ),
      Story.rejected("OrchestratorDispatchError", /sign-in/i),
      open(0, 1, 2, 3),
      Story.when(snooze(until)),
      checkWake(until),
      open(0, 1, 2, 3),
      Story.when(snooze(null)),
      checkWake(null),
      Story.when(snooze(until)),
      Story.when(Thread.steer(threadId, "Also check the track lengths.")),
      Story.call(Provider.steerTurn, { threadId }),
      Story.succeed(Provider.steerTurn),
      Story.emit(Provider.steerUpdated(threadId, { status: "pending" })),
      Story.emit(Provider.steerUpdated(threadId, { status: "completed" })),
      Story.runs(threadId, ["running"]),
      Story.shell(threadId, (shell) => {
        assert.equal(shell.pendingRuntimeRequest?.kind, "user_input");
        assert.equal(shell.pendingRuntimeRequest?.blocking, false);
        beforeRevision = DateTime.toEpochMillis(shell.updatedAt);
      }),
      Story.advance("100 millis"),
      Story.when(
        command(CommandId.make("revise"), {
          type: "update",
          requestId: third,
          revision: 1,
          replacement: { ...question, question: "Which intro?" },
        }),
      ),
      Story.shell(threadId, (shell) =>
        assert.isAbove(DateTime.toEpochMillis(shell.updatedAt), beforeRevision),
      ),
      checkWake(until),
      Story.when(snooze(until)),
      Story.rejected("OrchestratorDispatchError", /revision/i),
      Story.when(Thread.respond(threadId, third, { decision: "cancel" })),
      Story.rejected("OrchestratorDispatchError", /revision/i),
      Story.when(Thread.respond(threadId, third, { answers: { "decision-1": "First" } })),
      Story.rejected("OrchestratorDispatchError", /answer|question/i),
      Story.when(
        command(CommandId.make("withdraw"), {
          type: "update",
          requestId: forkInboxRequestId(askId, 0),
          revision: 1,
          withdrawReason: "Found the original.",
        }),
      ),
      open(1, 2, 3),
      ...(delivery !== "recovered"
        ? [
            Story.when(Thread.respond(threadId, third, { answers: { "decision-2": "Second" } })),
            Story.call(Provider.steerTurn, { threadId }),
            Story.succeed(Provider.steerTurn),
            Story.emit(Provider.steerUpdated(threadId, { status: "pending" })),
            ...(delivery === "active"
              ? [Story.emit(Provider.steerUpdated(threadId, { status: "completed" }))]
              : []),
            Story.runs(threadId, ["running"]),
          ]
        : [
            Story.emit(Provider.turnCompleted(threadId)),
            Story.reconcile("shutdown"),
            Story.reconcile("startup"),
            Story.projection(threadId, (p) =>
              assert.lengthOf(
                p.runtimeRequests.filter((r) => r.status === "pending"),
                3,
              ),
            ),
            Story.when(Thread.respond(threadId, third, { answers: { "decision-2": "Second" } })),
            Story.turnStarts(
              threadId,
              `[Inbox answer · Mix · v2 · ${third}]\nWhich intro?\nSecond`,
            ),
          ]),
      Story.when(Thread.respond(threadId, third, { answers: { "decision-2": "Other device" } })),
      Story.rejected("OrchestratorDispatchError", /resolved/i),
      Story.emit(Provider.turnCompleted(threadId)),
      ...(delivery === "unread"
        ? [
            Story.turnStarts(
              threadId,
              `[Inbox answer · Mix · v2 · ${third}]\nWhich intro?\nSecond`,
            ),
            Story.emit(Provider.turnCompleted(threadId)),
          ]
        : []),
      open(1, 3),
      Story.projection(threadId, (p) => {
        const revised = p.turnItems.find(
          (i) => i.type === "user_input_request" && i.requestId === third,
        );
        assert.ok(revised?.type === "user_input_request");
        assert.equal(revised.forkPriorQuestions?.[0]?.question, "Which version?");
        assert.equal(revised.questions[0]?.question, "Which intro?");
        assert.equal(
          revised.forkPriorQuestions?.[0]?.forkAuthor?.at,
          DateTime.formatIso(revised.startedAt!),
        );
        assert.equal(revised.questions[0]?.forkAuthor?.driver, p.providerThreads[0]?.driver);
        assert.isDefined(revised.questions[0]?.forkAuthor?.at);
        assert.lengthOf(
          p.messages.filter(
            (m) => m.text === `[Inbox answer · Mix · v2 · ${third}]\nWhich intro?\nSecond`,
          ),
          1,
        );
      }),
      ...(delivery === "active"
        ? [
            Story.when(verified),
            Story.projection(threadId, (p) => {
              const signIn = p.turnItems.find(
                (i) =>
                  i.type === "user_input_request" && i.requestId === forkInboxRequestId(askId, 3),
              );
              assert.ok(signIn?.type === "user_input_request");
              assert.equal(signIn.forkResolvedBy, "system");
            }),
            Story.projection(threadId, (p) =>
              assert.equal(
                p.messages.find((m) => m.id === `async-answer:${forkInboxRequestId(askId, 3)}`)
                  ?.createdBy,
                "system",
              ),
            ),
            Story.turnStarts(
              threadId,
              `[Verified sign-in · Sign in · v1 · ${forkInboxRequestId(askId, 3)}]\nConnect demo?\nSigned in to demo.`,
            ),
            Story.emit(Provider.turnCompleted(threadId)),
            Story.when(verified),
          ]
        : [
            Story.when(
              Thread.respond(threadId, forkInboxRequestId(askId, 3), { decision: "cancel" }),
            ),
          ]),
      open(1),
    );
  },
);

it.effect(
  "closes reported items on dispatch, rejects stale devices and ignores a late report",
  () => {
    const threadId = Thread.ref("bot-inbox");
    const taskReply = "upload: I cannot upload it. Can you check the file size?";
    const task = { kind: "do" as const, id: "upload", summary: "Upload artwork" };
    const proof = {
      kind: "do" as const,
      id: "proof",
      summary: "Sign into the proof portal",
      manualAuth: true,
    };
    const decide = {
      kind: "decide" as const,
      id: "mix",
      quiet: true as const,
      summary: "Pick the mix",
      due: "2038-01-01",
    };
    const bot: CommandBuilder = {
      _tag: "CommandBuilder",
      threadId,
      label: "bot",
      build: (ctx, tid) =>
        Effect.succeed({
          type: "thread.bot.set",
          commandId: ctx.nextCommandId("bot"),
          threadId: tid,
          botId: "artist",
        }),
    };
    const report = (
      evidence?: "upload" | "reuse",
      summary = decide.summary,
      taskSummary = task.summary,
    ): CommandBuilder => ({
      _tag: "CommandBuilder",
      threadId,
      label: "report",
      build: Effect.fn("ForkInbox.report")(function* (ctx, tid) {
        const { turnItems } = yield* projectionOf(ctx.orchestrator, tid);
        const artwork = {
          ...task,
          summary: taskSummary,
          ...(evidence ? { commitment: messageProof(turnItems, personal) } : {}),
          ...(evidence === "reuse" ? { id: "duplicate" } : {}),
        };
        const items = [artwork, { ...decide, summary }, proof];
        return {
          type: "thread.bot.report" as const,
          commandId: ctx.nextCommandId("report"),
          threadId: tid,
          asks: 1,
          owed: items.length - 1,
          due: false,
          status: "Preparing",
          items,
        };
      }),
    });
    const reply = (stale = false, createdBy: "agent" | "user" = "user"): CommandBuilder => ({
      _tag: "CommandBuilder",
      threadId,
      label: "reply",
      build: (ctx, tid) =>
        Effect.succeed({
          type: "message.dispatch",
          commandId: ctx.nextCommandId("reply"),
          threadId: tid,
          messageId: ctx.nextMessageId("reply"),
          text: taskReply,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy,
          creationSource: "mobile",
          sender: { deviceType: "mobile", sameMachine: false },
          forkBotResolutions: [
            forkBotResolution(stale ? { ...task, summary: "Upload a track" } : task),
          ],
        }),
    });
    const until = "2037-12-30T00:00:00.000Z";
    const snooze = (itemId: string): CommandBuilder => ({
      _tag: "CommandBuilder",
      threadId,
      label: "later",
      build: (ctx, tid) =>
        Effect.succeed({
          type: "thread.bot.item.snooze",
          threadId: tid,
          commandId: ctx.nextCommandId("later"),
          itemId,
          snoozedUntil: until,
        }),
    });
    const promote = (session?: string): CommandBuilder => ({
      _tag: "CommandBuilder",
      threadId,
      label: "present",
      build: (ctx, tid) =>
        Effect.succeed({
          type: "fork.inbox.record" as const,
          threadId: tid,
          commandId: ctx.nextCommandId("present"),
          session: session ?? `mcp-test:${tid}`,
          change: {
            type: "ask" as const,
            questions: [
              {
                reportItemId: decide.id,
                header: "Release",
                question: "Which version?",
                context: "One version is shorter.",
                options: [],
              },
              { ...question, reportItemId: proof.id, question: proof.summary },
            ],
          },
        }),
    });
    const pending = (ids: string[]) =>
      Story.projection(threadId, (p) =>
        assert.deepEqual(
          p.thread.botReport?.items?.map((i) => i.id),
          ids,
        ),
      );
    return story(
      Story.runningTurn(threadId, personal),
      Story.when(bot),
      Story.when(report()),
      rejectedCommitment(),
      Story.when(report("upload")),
      pending(["upload", "mix", "proof"]),
      Story.when(report(undefined, decide.summary, "Publish the album")),
      rejectedCommitment(),
      Story.when(report("reuse")),
      rejectedCommitment(),
      pending(["upload", "mix", "proof"]),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.when(report()),
      pending(["upload", "mix", "proof"]),
      Story.when(reply(false, "agent")),
      Story.rejected("OrchestratorDispatchError", /only a user reply/i),
      pending(["upload", "mix", "proof"]),
      Story.when(reply(true)),
      Story.rejected("OrchestratorDispatchError", /changed|closed/i),
      pending(["upload", "mix", "proof"]),
      Story.when(reply()),
      Story.turnStarts(
        threadId,
        `<user_device>The user sent this message from a device (mobile) on another machine (unknown host).</user_device>\n\n${taskReply}`,
      ),
      pending(["mix", "proof"]),
      Story.when(snooze(decide.id)),
      Story.when(snooze(proof.id)),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.when(promote()),
      Story.rejected("OrchestratorDispatchError", /no longer running/),
      // Nobody checked in: another agent started this run.
      Story.when(Thread.send(threadId, "Sweep", { createdBy: "agent", creationSource: "mcp" })),
      Story.turnStarts(threadId),
      Story.when(promote("revoked-credential")),
      Story.rejected("OrchestratorDispatchError", /no longer running/),
      pending(["mix", "proof"]),
      Story.when(promote()),
      pending([]),
      Story.when(promote()),
      Story.rejected("OrchestratorDispatchError", /open report item/i),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.when(report()),
      pending([]),
      Story.when(report(undefined, "Which mix should we release?", "Upload the final cover art")),
      pending([]),
      Story.projection(threadId, (p) => {
        const questions = p.turnItems.flatMap((i) =>
          i.type === "user_input_request" ? i.questions : [],
        );
        assert.lengthOf(questions, 2);
        const decision = questions.find((q) => q.forkReportItemId === decide.id);
        assert.equal(decision?.forkReportDue, decide.due);
        assert.equal(decision?.forkSnoozedUntil, until);
        const promoted = questions.find((q) => q.forkReportItemId === proof.id);
        assert.isTrue(promoted?.forkTask);
        assert.isTrue(promoted?.forkManualAuth);
        assert.equal(promoted?.forkSnoozedUntil, until);
      }),
      Story.when(reply()),
      Story.rejected("OrchestratorDispatchError", /changed|closed/i),
      Story.projection(threadId, (p) =>
        assert.equal(p.messages.filter((m) => m.text === taskReply).length, 1),
      ),
    );
  },
);

it.effect("only launches a reviewed, current sign-in in its own fresh terminal", () =>
  Effect.gen(function* () {
    const id = CommandId.make("printer-access");
    const requestId = forkInboxRequestId(id, 0);
    const action = {
      command: "printer login",
      cwd: "/tmp/artist's files",
      verify: "printer status",
    };
    const access = { ...question, preparedAction: action, task: true, manualAuth: true };
    const valid = Schema.is(ForkPreparedAction);
    for (const command of [
      "cli --token=abcd",
      "cli login\r",
      "cli\u202elogin",
      "cli login\nother",
    ]) {
      assert.isFalse(valid({ ...action, command }));
    }
    let saved: OrchestrationV2TurnItem | null = null;
    yield* story(
      Story.runningTurn(threadId, "Connect the printer"),
      Story.when(
        command(CommandId.make("not-sign-in"), {
          type: "ask",
          questions: [{ ...question, preparedAction: action }],
        }),
      ),
      Story.rejected("OrchestratorDispatchError", /manualAuth/i),
      Story.when(
        command(CommandId.make("expired"), {
          type: "ask",
          questions: [
            { ...access, preparedAction: { ...action, expiresAt: "1969-12-31T12:00:00Z" } },
          ],
        }),
      ),
      Story.rejected("OrchestratorDispatchError", /expired/i),
      Story.when(command(id, { type: "ask", questions: [access] })),
      Story.projection(threadId, (p) => {
        const record = p.turnItems.find((i) => i.type === "user_input_request");
        assert.ok(record?.type === "user_input_request");
        assert.deepEqual(record.questions[0]?.forkPreparedAction, action);
        saved = record;
      }),
    );
    const terminal = {
      threadId,
      terminalId: "new",
      pid: 12,
      status: "running" as const,
      label: "zsh",
      cwd: action.cwd,
      worktreePath: null,
      exitCode: null,
      exitSignal: null,
      hasRunningSubprocess: false,
      updatedAt: "now",
    };
    const input = {
      threadId,
      terminalId: terminal.terminalId,
      expectedPid: terminal.pid,
      data: forkPreparedActionData(action),
      forkInboxAction: { requestId, revision: 1 },
    };
    const writes: string[] = [];
    const terminals: Parameters<typeof writeInboxAction>[1] = {
      listMetadata: Effect.succeed([terminal]),
      writeAuthorized: Effect.fn("ForkInbox.writeAuthorized")(function* ({ data }, allowed) {
        if (!(yield* allowed)) return false;
        writes.push(data);
        return true;
      }),
    };
    const launch = (override: Partial<TerminalWriteInput> = {}) =>
      writeInboxAction({ ...input, ...override }, terminals, {
        getTurnItem: () => Effect.succeed({ item: saved }),
      });
    assert.notInclude(input.data, action.command);
    let current = true;
    yield* Effect.flip(
      writeInboxAction(
        input,
        {
          ...terminals,
          writeAuthorized: (payload, allowed) => {
            current = false;
            return terminals.writeAuthorized(payload, allowed);
          },
        },
        { getTurnItem: () => Effect.succeed({ item: current ? saved : null }) },
      ),
    );
    yield* Effect.flip(
      launch({ data: forkPreparedActionData({ ...action, verify: "different" }) }),
    );
    yield* Effect.flip(launch({ forkInboxAction: { requestId, revision: 2 } }));
    yield* Effect.flip(launch({ threadId: "other" }));
    yield* Effect.flip(launch({ expectedPid: 11 }));
    assert.isEmpty(writes);
    yield* launch();
    yield* Effect.flip(launch());
    assert.lengthOf(writes, 1);
    assert.include(writes[0]!, action.command);
    assert.include(writes[0]!, action.verify);
    assert.include(writes[0]!, "artist'\\''s files");

    // A non-fork-inbox terminal with an active subprocess rejects immediately.
    const busyDefault = { ...terminal, terminalId: "default", hasRunningSubprocess: true };
    yield* Effect.flip(
      writeInboxAction(
        { ...input, terminalId: busyDefault.terminalId },
        { ...terminals, listMetadata: Effect.succeed([busyDefault]) },
        { getTurnItem: () => Effect.succeed({ item: saved }) },
      ),
    );

    // A freshly opened fork-inbox shell running rc startup subprocesses succeeds once settled.
    let checks = 0;
    const startupWrites: string[] = [];
    const startupTerminal = { ...terminal, terminalId: "fork-inbox-startup", pid: 24 };
    const startupFiber = yield* Effect.forkChild(
      writeInboxAction(
        { ...input, terminalId: startupTerminal.terminalId, expectedPid: startupTerminal.pid },
        {
          listMetadata: Effect.sync(() => {
            checks += 1;
            return [{ ...startupTerminal, hasRunningSubprocess: checks === 1 }];
          }),
          writeAuthorized: Effect.fn("ForkInbox.startupWriteAuthorized")(function* (
            { data },
            allowed,
          ) {
            if (!(yield* allowed)) return false;
            startupWrites.push(data);
            return true;
          }),
        },
        { getTurnItem: () => Effect.succeed({ item: saved }) },
      ),
    );
    yield* TestClock.adjust("150 millis");
    yield* Fiber.join(startupFiber);
    assert.equal(checks, 2);
    assert.lengthOf(startupWrites, 1);
  }).pipe(Effect.provideService(HostProcess.Platform, "darwin")),
);

it.effect("answers a reported item once, on the version shown, and never acts on silence", () => {
  const threadId = Thread.ref("reported");
  const mix = {
    kind: "decide" as const,
    id: "mix",
    quiet: true as const,
    summary: "Pick the mix",
    question: "Which mix?",
    context: "One is shorter.",
    options: ["A", "B"].map((label) => ({
      label,
      description: `Mix ${label}`,
      preview: `![${label}](/home/user/${label}.png)`,
    })),
  };
  // The test clock starts in 1970.
  const hold = { ...mix, id: "hold", due: "1969-12-30", afterDue: "The studio lets it go" };
  const later = { ...hold, id: "later", due: "2038-01-01" };
  const page = {
    report: "Plays",
    takeaway: "Up a third this week.",
    attachmentId: "plays-html",
    height: 900,
  };
  type Built = Effect.Success<ReturnType<CommandBuilder["build"]>>;
  const send = (
    label: string,
    build: (tid: ThreadId, commandId: CommandId) => Built,
  ): CommandBuilder => ({
    _tag: "CommandBuilder",
    threadId,
    label,
    build: (ctx, tid) => Effect.succeed(build(tid, ctx.nextCommandId(label))),
  });
  const report = send("report", (tid, commandId) => ({
    type: "thread.bot.report",
    commandId,
    threadId: tid,
    asks: 0,
    due: false,
    status: "Mixing",
    items: [mix, hold, later],
    updates: [{ text: "The studio confirmed Friday" }],
    briefings: [{ ...page, requests: [forkInboxItemRequestId(tid, mix)] }],
  }));
  const answer = (item: ForkBotItem) =>
    send("answer", (tid, commandId) => ({
      type: "runtime-request.respond",
      commandId,
      threadId: tid,
      requestId: forkInboxItemRequestId(tid, item),
      answers: { "decision-1": "A" },
    }));
  const expire = (item: ForkBotItem) =>
    send("expire", (tid, commandId) => ({
      type: "fork.inbox.act",
      commandId,
      threadId: tid,
      change: { type: "expire", requestId: forkInboxItemRequestId(tid, item) },
    }));
  const news = canonicalJsonDigest(["the studio confirmed friday", null]);
  const rate = (label: string, rating: "less" | null) =>
    send(label, (tid, commandId) => ({
      type: "fork.inbox.act",
      commandId,
      threadId: tid,
      change: { type: "rate", updateId: news, rating, ...(rating ? { reason: "Bookings" } : {}) },
    }));
  const reopen = (label: string) =>
    send(label, (tid, commandId) => ({
      type: "fork.inbox.act",
      commandId,
      threadId: tid,
      change: { type: "reopen", requestId: forkInboxItemRequestId(tid, mix) },
    }));
  const bot = (check: (thread: OrchestrationV2AppThread) => void) =>
    Story.projection(threadId, (p) => check(p.thread));
  let beforeHandOff = 0;
  return story(
    Story.runningTurn(threadId, "Mix the album"),
    Story.when(
      send("bot", (tid, commandId) => ({
        type: "thread.bot.set",
        commandId,
        threadId: tid,
        botId: "artist",
      })),
    ),
    Story.when(report),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.when(answer({ ...mix, question: "Which master?" })),
    Story.rejected("OrchestratorDispatchError", /changed or closed/),
    Story.when(answer(mix)),
    Story.turnStarts(threadId),
    Story.when(answer(mix)),
    Story.rejected("OrchestratorDispatchError", /is resolved/),
    Story.projection(threadId, (p) => {
      const answers = p.messages.filter((m) => m.id.startsWith("async-answer:"));
      assert.lengthOf(answers, 1);
      assert.match(answers[0]!.text, /^\[Inbox answer · mix · v1 · .+\]\nWhich mix\?\nA$/);
    }),
    Story.when(expire(later)),
    Story.rejected("OrchestratorDispatchError", /no hard date that has passed/),
    Story.when(expire(hold)),
    Story.when(answer(hold)),
    Story.rejected("OrchestratorDispatchError", /is cancelled/),
    Story.projection(threadId, (p) => {
      const expired = p.turnItems.find((i) => i.type === "user_input_request" && i.forkExpired);
      assert.equal(expired?.status, "cancelled");
      assert.match(p.thread.botInbox?.[0]?.text ?? "", /nothing was done/);
      assert.lengthOf(
        p.messages.filter((m) => m.id.startsWith("async-answer:")),
        1,
      );
    }),
    Story.when(reopen("reopen")),
    Story.projection(threadId, (p) => {
      const old = p.turnItems.find((i) => i.type === "user_input_request" && i.forkReopenedAs);
      assert.equal(old?.status, "completed");
      const again = p.turnItems.find(
        (i) =>
          i.type === "user_input_request" &&
          old?.type === "user_input_request" &&
          i.requestId === old.forkReopenedAs,
      );
      assert.equal(again?.status, "waiting");
      assert.equal(
        again?.type === "user_input_request" && again.questions[0]?.question,
        "Which mix?",
      );
      assert.equal(
        again?.type === "user_input_request" && again.questions[0]?.options[1]?.preview,
        "![B](/home/user/B.png)",
      );
      assert.lengthOf(
        p.runtimeRequests.filter((r) => again?.nodeId === r.nodeId && r.status === "pending"),
        1,
      );
    }),
    bot((thread) => {
      // The report follows the question to the one the user can answer now.
      const [moved] = thread.botReport?.briefings?.[0]?.requests ?? [];
      assert.match(moved ?? "", /^fork:inbox:.*reopen/);
    }),
    Story.when(reopen("reopen-again")),
    Story.rejected("OrchestratorDispatchError", /no longer be taken back/),
    // The page reads the Inbox again when the thread moves, so telling the bot must not hide that.
    Story.shell(threadId, (shell) => {
      beforeHandOff = DateTime.toEpochMillis(shell.updatedAt);
    }),
    Story.advance("100 millis"),
    Story.when(
      send("hand-off", (tid, commandId) => ({
        type: "fork.inbox.act",
        commandId,
        threadId: tid,
        change: {
          type: "hand_off",
          requestId: forkInboxItemRequestId(tid, later),
          startedThreadId: ThreadId.make("own-thread"),
        },
      })),
    ),
    Story.shell(threadId, (shell) =>
      assert.isAbove(DateTime.toEpochMillis(shell.updatedAt), beforeHandOff),
    ),
    // A late report brings back neither what was answered nor what expired.
    Story.when(report),
    bot((thread) => {
      // The refused `later` stays asked rather than going back to the report.
      assert.deepEqual(thread.botReport?.items, []);
      assert.lengthOf(thread.botReport?.updates ?? [], 1);
    }),
    // A rating clears the update, outlives the bot's next report, and stays out of the shell.
    Story.when(rate("less", "less")),
    Story.when(report),
    bot((thread) => {
      assert.isUndefined(thread.botReport?.updates);
      assert.deepInclude(thread.botReport?.ratedUpdates?.[0], {
        id: news,
        text: "The studio confirmed Friday",
        botId: "artist",
        rating: "less",
        reason: "Bookings",
      });
    }),
    Story.shell(threadId, (shell) => assert.notProperty(shell.botReport, "ratedUpdates")),
    Story.when(rate("undo-less", null)),
    bot((thread) => {
      assert.isUndefined(thread.botReport?.ratedUpdates);
      assert.deepEqual(
        thread.botReport?.updates?.map(({ id }) => id),
        [news],
      );
    }),
    Story.when(
      send("read", (tid, commandId) => ({
        type: "fork.inbox.act",
        commandId,
        threadId: tid,
        change: {
          type: "acknowledge",
          updateIds: [news, canonicalJsonDigest([page.report, page.attachmentId])],
        },
      })),
    ),
    Story.when(report),
    bot((thread) => {
      assert.isUndefined(thread.botReport?.updates);
      assert.lengthOf(thread.botReport?.briefings ?? [], 1);
      assert.isDefined(thread.botReport?.briefings?.[0]?.doneAt);
    }),
    Story.shell(threadId, (shell) => {
      assert.isUndefined(shell.botReport?.briefings);
      assert.isUndefined(shell.botReport?.briefingCount);
    }),
  );
});

it.effect(
  "backfills unset reportItemId once, blocks changing a set reportItemId, clears expired snooze on revision, and strips legacy (Recommended) task titles",
  () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe("2026-12-21T12:00:00.000Z");
      yield* TestClock.setTime(DateTime.toEpochMillis(now));
      const expired = "2026-12-20T12:00:00.000Z";
      const tid = ThreadId.make("thread:update-fixes");
      const runId = RunId.make("run:1");
      const nodeId = NodeId.make("node:1");
      const requestId = forkInboxRequestId(CommandId.make("legacy"), 0);
      const baseItem = (
        overrides: Partial<
          Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>["questions"][number]
        >,
      ): Extract<OrchestrationV2TurnItem, { type: "user_input_request" }> => ({
        type: "user_input_request",
        id: TurnItemId.make("item:" + requestId),
        threadId: tid,
        requestId,
        runId,
        nodeId,
        providerThreadId: ProviderThreadId.make("pt:1"),
        providerTurnId: ProviderTurnId.make("turn:1"),
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "waiting",
        title: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
        questions: [
          {
            id: "decision-1",
            header: "Legacy",
            question: "Confirm venue slot (Recommended)",
            options: [],
            forkRevision: 1,
            forkContext: "Old context.",
            ...overrides,
          },
        ],
      });

      const runUpdate = (
        item: Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>,
        replacement: Extract<ForkInboxCommand["change"], { type: "update" }>["replacement"],
        pendingIds: ReadonlyArray<string> = [],
      ) =>
        recordInbox(
          {
            type: "fork.inbox.record",
            commandId: CommandId.make("cmd:update"),
            threadId: tid,
            session: "sess:1",
            change: {
              type: "update",
              requestId,
              revision: 1,
              replacement,
            },
          },
          {
            getRunningTurnContext: () =>
              Effect.succeed({
                run: { id: runId, rootNodeId: nodeId } as never,
                providerThread: {
                  driver: "claudeAgent",
                  providerSessionId: ProviderSessionId.make("ps:1"),
                } as never,
                providerTurn: { id: ProviderTurnId.make("turn:1") } as never,
              }),
            getThread: () =>
              Effect.succeed({
                id: tid,
                botId: "ads",
                providerInstanceId: ProviderInstanceId.make("claude"),
              } as never),
            getThreadRecords: () => Effect.succeed({ turnItems: [] } as never),
            pendingReportItems: () => Effect.succeed(new Set(pendingIds)),
            getTurnItem: () => Effect.succeed(null),
            getRuntimeResponseContext: () =>
              Effect.succeed({
                request: {
                  id: requestId,
                  status: "pending",
                  responseCapability: { type: "message" },
                },
                node: { id: nodeId, threadId: tid, runId },
                item,
              } as never),
            getNextTurnItemOrdinal: () => Effect.succeed(2),
          },
          { ownsMcpCredential: () => Effect.succeed(true) },
        );

      // 1) Backfill null -> ADS-24, clear expired forkSnoozedUntil, and strip legacy (Recommended) task title.
      const updated = yield* runUpdate(baseItem({ forkTask: true, forkSnoozedUntil: expired }), {
        header: "Legacy",
        question: "Confirm venue slot",
        context: "Cleaned context.",
        options: [],
        task: true,
        reportItemId: "ADS-24",
      });
      const updatedEvent = updated.find((e) => e.type === "turn-item.updated");
      const updatedItem =
        updatedEvent && "payload" in updatedEvent && updatedEvent.type === "turn-item.updated"
          ? (updatedEvent.payload as OrchestrationV2TurnItem)
          : undefined;
      assert.ok(updatedItem && updatedItem.type === "user_input_request");
      assert.strictEqual(updatedItem.questions[0]?.forkReportItemId, "ADS-24");
      assert.strictEqual(updatedItem.questions[0]?.question, "Confirm venue slot");
      assert.strictEqual(updatedItem.questions[0]?.forkSnoozedUntil, undefined);

      // 2) Changing an already-set reportItemId stays blocked.
      const changedId = yield* Effect.flip(
        runUpdate(baseItem({ forkReportItemId: "ADS-24" }), {
          header: "Legacy",
          question: "Confirm venue slot (Recommended)",
          context: "Updated.",
          options: [],
          reportItemId: "ADS-99",
        }),
      );
      assert.match(String(changedId), /cannot change which report item/i);

      // 3) Arbitrary task title rewrite without a new commitment stays blocked.
      const rewrittenTask = yield* Effect.flip(
        runUpdate(baseItem({ forkTask: true }), {
          header: "Legacy",
          question: "Book a different venue",
          context: "Changed.",
          options: [],
          task: true,
        }),
      );
      assert.match(String(rewrittenTask), /commitment/i);

      // 4) replacement.due updates, clears (null), or preserves (omitted) forkReportDue.
      const extractQuestion = (
        events: ReadonlyArray<
          Awaited<ReturnType<typeof recordInbox>> extends never ? never : unknown
        >,
      ) => {
        const updatedEvent = (events as ReadonlyArray<{ type: string; payload?: unknown }>).find(
          (e) => e.type === "turn-item.updated",
        );
        const item = updatedEvent?.payload as OrchestrationV2TurnItem | undefined;
        assert.ok(item && item.type === "user_input_request");
        return item.questions[0];
      };
      const keptDue = extractQuestion(
        yield* runUpdate(baseItem({ forkReportDue: "2026-12-24" }), {
          header: "Legacy",
          question: "Confirm venue slot (Recommended)",
          context: "Wording tweak only.",
          options: [],
        }),
      );
      assert.strictEqual(keptDue?.forkReportDue, "2026-12-24");

      const refreshedDue = extractQuestion(
        yield* runUpdate(baseItem({ forkReportDue: "2026-12-24" }), {
          header: "Legacy",
          question: "Confirm venue slot (Recommended)",
          context: "Moved deadline.",
          options: [],
          due: "2026-12-28",
        }),
      );
      assert.strictEqual(refreshedDue?.forkReportDue, "2026-12-28");
      assert.isFalse("due" in (refreshedDue ?? {}));

      const clearedDue = extractQuestion(
        yield* runUpdate(baseItem({ forkReportDue: "2026-12-24" }), {
          header: "Legacy",
          question: "Confirm venue slot (Recommended)",
          context: "No longer time-sensitive.",
          options: [],
          due: null,
        }),
      );
      assert.strictEqual(clearedDue?.forkReportDue, undefined);

      // Invalid calendar date in replacement.due is rejected by schema.
      const invalidDue = yield* Effect.flip(
        decodeForkInboxUpdate({
          requestId,
          revision: 1,
          replacement: {
            header: "Legacy",
            question: "Confirm venue slot",
            context: "Bad date.",
            options: [],
            due: "2026-02-31",
          },
        }),
      );
      assert.match(String(invalidDue), /Not a real date/i);
    }),
);

it.effect("hands off an open Comma draft card to a user thread and clears it on take-back", () =>
  Effect.gen(function* () {
    const now = DateTime.makeUnsafe("2026-12-22T23:10:00.000Z");
    yield* TestClock.setTime(DateTime.toEpochMillis(now));
    const botThreadId = ThreadId.make("thread:bot-accountant");
    const ownThreadId = ThreadId.make("thread:erin-topup");
    const draftTurnItemId = TurnItemId.make("comma-draft:erin");
    const runId = RunId.make("run:1");
    const nodeId = NodeId.make("node:1");
    const openDraft: Extract<OrchestrationV2TurnItem, { type: "comma_draft" }> = {
      type: "comma_draft",
      id: draftTurnItemId,
      threadId: botThreadId,
      runId,
      nodeId,
      providerThreadId: ProviderThreadId.make("pt:1"),
      providerTurnId: ProviderTurnId.make("turn:1"),
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "completed",
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      conversationId: "conv-erin",
      draftId: "draft-1",
      draftUpdatedAt: 1,
      platform: "imessage",
      recipientName: "Erin Williams",
      recipientAddress: "(555) 555-0100",
      text: "Hey Erin",
      attachments: [],
      url: "https://comma.example/c/conv-erin",
      draftStatus: "open",
    };
    const botThread = {
      id: botThreadId,
      botId: "auf-accountant",
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    } as unknown as OrchestrationV2AppThread;
    let currentDraft = openDraft;
    const store = {
      getThread: () => Effect.succeed(botThread),
      getThreadRecords: () => Effect.die("unused"),
      getTurnItem: ({ itemId }: { readonly itemId: TurnItemId }) =>
        Effect.succeed(itemId === draftTurnItemId ? currentDraft : null),
      getMessagesById: () => Effect.die("unused"),
      getRuntimeResponseContext: () => Effect.die("unused"),
      getNextTurnItemOrdinal: () => Effect.succeed(2),
    };

    const handOffEvents = yield* actOnInbox(
      {
        type: "fork.inbox.act",
        commandId: CommandId.make("cmd:hand-off-draft"),
        threadId: botThreadId,
        change: {
          type: "hand_off",
          requestId: draftTurnItemId as unknown as ReturnType<typeof forkInboxRequestId>,
          startedThreadId: ownThreadId,
        },
      },
      store,
    );
    const botNotified = handOffEvents.find((event) => event.type === "thread.bot-set");
    assert.ok(botNotified);
    const handedOff = handOffEvents.find((event) => event.type === "turn-item.updated")?.payload as
      | OrchestrationV2TurnItem
      | undefined;
    if (handedOff?.type !== "comma_draft") assert.fail("expected comma_draft update");
    assert.strictEqual(handedOff.forkThreadId, ownThreadId);

    currentDraft = handedOff;
    const takeBackEvents = yield* actOnInbox(
      {
        type: "fork.inbox.act",
        commandId: CommandId.make("cmd:take-back-draft"),
        threadId: botThreadId,
        change: {
          type: "hand_off",
          requestId: draftTurnItemId as unknown as ReturnType<typeof forkInboxRequestId>,
          startedThreadId: null,
        },
      },
      store,
    );
    const takenBack = takeBackEvents.find((event) => event.type === "turn-item.updated")
      ?.payload as OrchestrationV2TurnItem | undefined;
    if (takenBack?.type !== "comma_draft") assert.fail("expected comma_draft update");
    assert.isUndefined(takenBack.forkThreadId);
  }),
);

it.effect.each(["into a running turn", "to an idle thread"] as const)(
  "delivers an answer sent %s that a restart cut off",
  (sent) => {
    const askId = CommandId.make("before-restart");
    const running = sent === "into a running turn";
    return Story.make({ name: "fork-inbox-restart", continueThreadsAfterServerUpdate: true })(
      Story.runningTurn(threadId, "Prepare the mix"),
      Story.when(command(askId, { type: "ask", questions: [question] })),
      ...(running ? [] : [Story.emit(Provider.turnCompleted(threadId))]),
      Story.when(
        Thread.respond(threadId, forkInboxRequestId(askId, 0), {
          answers: { "decision-1": "The second mix" },
        }),
      ),
      Story.call(running ? Provider.steerTurn : Provider.startTurn, { threadId }),
      ...(running
        ? [
            Story.succeed(Provider.steerTurn),
            Story.emit(Provider.steerUpdated(threadId, { status: "pending" })),
          ]
        : []),
      Story.reconcile("startup", { abortInFlightCalls: true }),
      ...(running
        ? [Story.turnStarts(threadId), Story.emit(Provider.turnCompleted(threadId))]
        : []),
      Story.turnStarts(threadId, /The second mix/),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.projection(threadId, (p) =>
        assert.isFalse(p.runs.some((run) => run.status === "queued")),
      ),
    );
  },
);
