import type { ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import {
  type OrchestratorMcpFailure,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadWaitResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Schedule from "effect/Schedule";
import type * as Schema from "effect/Schema";

import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { type AgentResult, WorkflowAgentError } from "./WorkflowAgents.ts";
import type * as WorkflowStore from "./WorkflowStore.ts";

export function forkStoppedDeletedThread(threadId: string): AgentResult {
  return {
    ending: "stopped",
    detail: `Thread ${threadId} no longer exists.`,
    reply: "",
  };
}

export function forkMakeLocalWorkflowWaiter(
  threads: ThreadManagement.ThreadManagementService["Service"],
  threadId: ThreadId,
  initialProjectId: ProjectId,
  failed: (what: string) => (error: unknown) => WorkflowAgentError,
) {
  let projectId = initialProjectId;
  return Effect.fnUntraced(function* (
    input: {
      readonly runId?: RunId;
      readonly untilOutput?: boolean;
      readonly timeoutMs: number;
    },
    what: string,
  ): Effect.fn.Return<
    Option.Option<ThreadManagement.ThreadManagementWaitResult>,
    WorkflowAgentError
  > {
    while (true) {
      const result = yield* threads
        .waitForThread({ ...input, projectId, threadId })
        .pipe(Effect.result);
      if (result._tag === "Success") return Option.some(result.success);
      if (result.failure._tag === "ThreadManagementThreadNotFoundError") {
        const shell = yield* threads
          .getThreadShell(threadId)
          .pipe(Effect.mapError(failed("Could not read the thread")));
        if (shell === null) return Option.none();
        if (shell.projectId !== projectId) {
          projectId = shell.projectId;
          continue;
        }
      }
      return yield* failed(what)(result.failure);
    }
  });
}

export function forkMakeLinkedCallOrGone(
  callPeer: <S extends Schema.Decoder<unknown>>(
    environment: string,
    tool: string,
    success: S,
    args: Record<string, unknown>,
  ) => Effect.Effect<S["Type"], OrchestratorMcpFailure>,
  retried: {
    readonly schedule: Schedule.Schedule<unknown, unknown>;
    readonly times: number;
    readonly while: (error: OrchestratorMcpFailure) => boolean;
  },
  refused: (environment: string, tool: string, error: OrchestratorMcpFailure) => string,
) {
  const callOrGone = <S extends Schema.Decoder<unknown>>(
    environment: string,
    tool: string,
    success: S,
    args: Record<string, unknown>,
  ): Effect.Effect<Option.Option<S["Type"]>, WorkflowAgentError> =>
    callPeer(environment, tool, success, args).pipe(
      Effect.retry(retried),
      Effect.asSome,
      Effect.catchIf(
        (error) => error.code === "thread_not_found" || error.code === "run_not_found",
        () => Effect.succeedNone,
      ),
      Effect.mapError(
        (error) => new WorkflowAgentError({ reason: refused(environment, tool, error) }),
      ),
    );
  return Object.assign(callOrGone, {
    waitTurn: (
      environment: string,
      turn: { readonly threadId: string; readonly turnId: string },
      timeoutMs: number,
    ) =>
      callOrGone(environment, "t3_thread_wait", OrchestratorMcpThreadWaitResult, {
        threadId: turn.threadId,
        runId: turn.turnId,
        timeoutMs,
      }),
    readActivity: (environment: string, threadId: string) =>
      callOrGone(environment, "t3_thread_read", OrchestratorMcpThreadReadResult, {
        threadId,
        view: "activity",
        limit: 10,
        runLimit: 50,
      }),
  });
}

export const forkPrunedWebhookRunId = Effect.fnUntraced(function* (
  store: WorkflowStore.WorkflowStore["Service"],
  engine:
    | {
        readonly executionId: (payload: {
          readonly idempotencyKey: string;
          readonly input: null;
        }) => Effect.Effect<string>;
      }
    | undefined,
  workflow: string,
  idempotencyKey: string,
) {
  if (engine === undefined) return undefined;
  if ((yield* store.runByKey(workflow, idempotencyKey)) !== undefined) return undefined;
  if (!(yield* store.runPruned(workflow, idempotencyKey))) return undefined;
  return yield* engine.executionId({ idempotencyKey, input: null });
});

export const forkMakePrunedWebhookLookup =
  (
    store: WorkflowStore.WorkflowStore["Service"],
    latest: (name: string) =>
      | readonly [
          unknown,
          {
            readonly executionId: (payload: {
              readonly idempotencyKey: string;
              readonly input: null;
            }) => Effect.Effect<string>;
          },
        ]
      | undefined,
  ) =>
  (workflow: string, idempotencyKey: string) =>
    forkPrunedWebhookRunId(store, latest(workflow)?.[1], workflow, idempotencyKey);
