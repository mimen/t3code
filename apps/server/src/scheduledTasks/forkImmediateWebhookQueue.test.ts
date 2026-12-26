import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import { ScheduledTaskUpsertInput } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import {
  makeScheduledTaskServiceLayer,
  makeStubLaunchResult,
} from "../../testkit/ScheduledTaskHarness.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";

const decodeUpsertInput = Schema.decodeUnknownEffect(ScheduledTaskUpsertInput);

const captureWorkers = (workers: Map<string, Effect.Effect<void>>) => ({
  register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
    Effect.gen(function* () {
      const context = yield* Effect.context<R>();
      workers.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
    }),
});

it.effect(
  "recovers an accepted immediate webhook across a server restart without marking pendingWindow",
  () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const firstStarted = yield* Deferred.make<void>();
      const firstWorkers = new Map<string, Effect.Effect<void>>();
      let firstLaunchCount = 0;

      const firstLayer = makeScheduledTaskServiceLayer({
        scheduler: captureWorkers(firstWorkers),
        decorateLaunch: (real) => ({
          ...real,
          launch: (input: ThreadLaunchService.ThreadLaunchInput) =>
            Effect.gen(function* () {
              firstLaunchCount += 1;
              yield* Deferred.succeed(firstStarted, undefined);
              yield* Deferred.await(gate);
              return makeStubLaunchResult(ThreadId.make(`thread-first-${firstLaunchCount}`), input);
            }),
        }),
      });

      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const { task } = yield* service.upsert(
          yield* decodeUpsertInput({
            id: "scheduled-task:imm-restart",
            title: "Immediate restart",
            prompt: "Handle {{body.id}}",
            enabled: true,
            schedule: { type: "webhook" },
            projectId: "project-webhook",
            workspaceStrategy: { type: "root" },
            modelSelection: { instanceId: "codex", model: "gpt-5.4" },
            runtimeMode: "full-access",
            interactionMode: "default",
          }),
        );
        const token = task.webhook?.path.split("/").at(-1) ?? "";
        const req = (id: string): ScheduledTaskService.WebhookTriggerRequest => {
          const bodyText = JSON.stringify({ id });
          return {
            hookId: task.id,
            token,
            method: "POST",
            path: `/api/hooks/${task.id}`,
            query: "",
            headers: { "content-type": "application/json" },
            body: new TextEncoder().encode(bodyText),
            bodyText,
          };
        };

        // First immediate delivery parks in launch holding the per-task permit.
        const first = yield* service.triggerWebhook(req("first"));
        assert.isTrue(first._tag === "accepted" && first.outcome === "accepted");
        yield* Deferred.await(firstStarted);

        // Second immediate delivery queues behind the permit with state='dispatching' in SQLite.
        const second = yield* service.triggerWebhook(req("second"));
        assert.isTrue(second._tag === "accepted" && second.outcome === "accepted");

        const deliveries = yield* service.listWebhookDeliveries({ id: task.id });
        // Immediate webhooks must never report pendingWindow: true.
        assert.isTrue(deliveries.deliveries.every((d) => !d.pendingWindow));

        const pendingRows = yield* sql<{ readonly coalesce_key: string; readonly state: string }>`
          SELECT coalesce_key, state FROM scheduled_task_webhook_pending
          WHERE task_id = ${task.id}
        `;
        assert.isTrue(
          pendingRows.some((row) => row.coalesce_key === "" && row.state === "dispatching"),
        );

        // Simulate restart: new ScheduledTaskService on the same SQLite DB recovers queued delivery.
        const restartedLaunches = yield* Queue.unbounded<ThreadLaunchService.ThreadLaunchInput>();
        const restartedWorkers = new Map<string, Effect.Effect<void>>();
        let restartLaunchCount = 0;

        const restartedLayer = makeScheduledTaskServiceLayer({
          sql,
          scheduler: captureWorkers(restartedWorkers),
          decorateLaunch: (real) => ({
            ...real,
            launch: (input: ThreadLaunchService.ThreadLaunchInput) =>
              Effect.gen(function* () {
                restartLaunchCount += 1;
                yield* Queue.offer(restartedLaunches, input);
                return makeStubLaunchResult(
                  ThreadId.make(`thread-restarted-${restartLaunchCount}`),
                  input,
                );
              }),
          }),
        });

        yield* Effect.gen(function* () {
          yield* ScheduledTaskService.ScheduledTaskService;
          yield* restartedWorkers.get("webhook-coalescing")!;
          const recoveredFirst = yield* Queue.take(restartedLaunches);
          const recoveredSecond = yield* Queue.take(restartedLaunches);
          assert.isTrue(recoveredFirst.initialMessage?.text.includes("first") === true);
          assert.isTrue(recoveredSecond.initialMessage?.text.includes("second") === true);
        }).pipe(Effect.provide(Layer.fresh(restartedLayer)));
      }).pipe(Effect.ensuring(Deferred.succeed(gate, undefined)), Effect.provide(firstLayer));
    }),
);
