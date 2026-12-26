import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ThreadManagementThreadNotFoundError } from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { WorkflowAgentError, WorkflowAgents } from "./WorkflowAgents.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import { unavailable, WorkflowForge } from "./WorkflowForge.ts";
import * as WorkflowStore from "./WorkflowStore.ts";
import {
  forkMakeLinkedCallOrGone,
  forkMakeLocalWorkflowWaiter,
  forkPrunedWebhookRunId,
  forkStoppedDeletedThread,
} from "./forkWorkflowReliability.ts";

it.effect("local workflow waiter returns None when the thread was deleted", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:deleted");
    const projectId = ProjectId.make("project:1");
    const waitLocal = forkMakeLocalWorkflowWaiter(
      {
        waitForThread: () =>
          Effect.fail(new ThreadManagementThreadNotFoundError({ threadId, projectId })),
        getThreadShell: () => Effect.succeed(null),
      } as never,
      threadId,
      projectId,
      (what) => (error) => new WorkflowAgentError({ reason: `${what}: ${String(error)}` }),
    );
    const result = yield* waitLocal({ runId: RunId.make("run:1"), timeoutMs: 1_000 }, "wait");
    assert.isTrue(Option.isNone(result));
    assert.strictEqual(forkStoppedDeletedThread(threadId).ending, "stopped");
  }),
);

it.effect("local workflow waiter updates projectId and retries when a thread moves projects", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:moved");
    const oldProject = ProjectId.make("project:scratch");
    const newProject = ProjectId.make("project:real");
    const seenProjects: Array<ProjectId> = [];
    const waitLocal = forkMakeLocalWorkflowWaiter(
      {
        waitForThread: (input: { readonly projectId: ProjectId }) => {
          seenProjects.push(input.projectId);
          if (input.projectId === oldProject) {
            return Effect.fail(
              new ThreadManagementThreadNotFoundError({ threadId, projectId: oldProject }),
            );
          }
          return Effect.succeed({ timedOut: false, run: null } as never);
        },
        getThreadShell: () => Effect.succeed({ id: threadId, projectId: newProject } as never),
      } as never,
      threadId,
      oldProject,
      (what) => (error) => new WorkflowAgentError({ reason: `${what}: ${String(error)}` }),
    );
    const result = yield* waitLocal({ timeoutMs: 1_000 }, "wait");
    assert.isTrue(Option.isSome(result));
    assert.deepStrictEqual(seenProjects, [oldProject, newProject]);
  }),
);

it.effect(
  "linked callOrGone maps thread_not_found/run_not_found to None and keeps other errors",
  () =>
    Effect.gen(function* () {
      const makeCaller = (code: OrchestratorMcpFailure["code"]) =>
        forkMakeLinkedCallOrGone(
          () => Effect.fail(new OrchestratorMcpFailure({ code, message: code })),
          { schedule: Schedule.recurs(0), times: 0, while: () => false },
          (_env, _tool, error) => error.message,
        );

      const notFound = yield* makeCaller("thread_not_found")(
        "env-1",
        "t3_thread_wait",
        Schema.Unknown,
        {},
      );
      const runGone = yield* makeCaller("run_not_found")(
        "env-1",
        "t3_thread_wait",
        Schema.Unknown,
        {},
      );
      const denied = yield* makeCaller("capability_denied")(
        "env-1",
        "t3_thread_wait",
        Schema.Unknown,
        {},
      ).pipe(Effect.result);

      assert.isTrue(Option.isNone(notFound));
      assert.isTrue(Option.isNone(runGone));
      assert.strictEqual(denied._tag, "Failure");
    }),
);

it.effect("pruned webhook helper returns deterministic runId only for pruned skipped keys", () =>
  Effect.gen(function* () {
    const engine = {
      executionId: ({ idempotencyKey }: { readonly idempotencyKey: string }) =>
        Effect.succeed(`run:${idempotencyKey}`),
    };
    const pruned = yield* forkPrunedWebhookRunId(
      {
        runByKey: () => Effect.undefined,
        runPruned: () => Effect.succeed(true),
      } as never,
      engine,
      "triage",
      "hook:h1:d1",
    );
    const notPruned = yield* forkPrunedWebhookRunId(
      {
        runByKey: () => Effect.undefined,
        runPruned: () => Effect.succeed(false),
      } as never,
      engine,
      "triage",
      "hook:h1:d2",
    );
    assert.strictEqual(pruned, "run:hook:h1:d1");
    assert.isUndefined(notPruned);
  }),
);

it.effect("WorkflowEngine with pruneTriggers=false preserves persisted workflow_triggers", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO workflow_triggers (trigger_id, next_at)
      VALUES ('triage:daily', '2026-12-24T00:00:00.000Z')
    `;
    const engineLayer = WorkflowEngine.layer([], WorkflowStore.layer, false).pipe(
      Layer.provide(Layer.succeed(WorkflowAgents, {} as never)),
      Layer.provide(Layer.succeed(WorkflowForge, unavailable)),
      Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
      Layer.provide(NodeCrypto.layer),
    );
    yield* Effect.scoped(Effect.void.pipe(Effect.provide(engineLayer)));
    const rows = yield* sql<{ readonly trigger_id: string }>`
      SELECT trigger_id FROM workflow_triggers WHERE trigger_id = 'triage:daily'
    `;
    assert.strictEqual(rows.length, 1);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
