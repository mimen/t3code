import { assert, it } from "@effect/vitest";
import { CommandId, ProjectId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ForkBotItem } from "@t3tools/contracts/forkBots";
import { type ForkInboxAct, forkInboxItemRequestId } from "@t3tools/contracts/forkInbox";
import type { OrchestrationProjectShell } from "@t3tools/contracts";
import type {
  OrchestrationV2ServerCommand,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import {
  PullRequestOperationError,
  type PullRequestDetail,
  type PullRequestSummary,
} from "@t3tools/contracts";
import { SourceControlProviderKind } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { pullRequestServiceTestLayer } from "../../testkit/PullRequestFixtures.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { LandingHeadChecked } from "./ForkInboxLanding.ts";
import { checksLanding } from "./ForkInboxLandingCheck.ts";
import * as ForkInboxPullRequestReactor from "./ForkInboxPullRequestReactor.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const ASKED = "2026-12-03T10:00:00.000Z";
const BEFORE = "2026-12-03T09:00:00.000Z";
const AFTER = "2026-12-03T11:00:00.000Z";
const bot = ThreadId.make("engineer");
const app: OrchestrationProjectShell = {
  id: ProjectId.make("app"),
  title: "app",
  workspaceRoot: "/home/user/app",
  repositoryIdentity: {
    canonicalKey: "github.com/acme/app",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/acme/app.git",
    },
    provider: SourceControlProviderKind.make("github"),
    owner: "acme",
    name: "app",
  },
  defaultModelSelection: null,
  scripts: [],
  createdAt: ASKED,
  updatedAt: ASKED,
};
const merged = (number: number, mergedAt: string): PullRequestSummary => ({
  provider: SourceControlProviderKind.make("github"),
  projectId: app.id,
  repository: "acme/app",
  number,
  title: "Remind approvers",
  url: `https://github.com/acme/app/pull/${number}`,
  state: "merged",
  headBranch: "feat/reminder",
  baseBranch: "main",
  updatedAt: mergedAt,
  mergedAt,
  headSha: "0d4b0f79e2ce58761c0da328051489be04fa6254",
});

const summaries = new Map<number, PullRequestSummary>([
  [1, merged(1, AFTER)],
  [2, { ...merged(2, AFTER), state: "open", mergedAt: null }],
  [3, merged(3, BEFORE)],
  [4, merged(4, AFTER)],
  [5, merged(5, BEFORE)],
]);
const reported: ForkBotItem = {
  id: "ENG-5",
  kind: "decide",
  summary: "Merge the reminder",
  question: "Merge the reminder?",
  context: "I'd merge it.",
  options: [
    { label: "Merge", description: "Now" },
    { label: "Hold", description: "Later" },
  ],
  pullRequest: { repository: "acme/app", number: 5 },
};

const answers: Array<Extract<OrchestrationV2ServerCommand, { type: "runtime-request.respond" }>> =
  [];
const landed: Array<ForkInboxAct["change"]> = [];
const layerOrchestrator = Layer.effect(
  Orchestrator.OrchestratorV2,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return {
      streamDomainEvents: Stream.never,
      dispatch: (command: OrchestrationV2ServerCommand) =>
        Effect.gen(function* () {
          if (command.type === "fork.inbox.act") landed.push(command.change);
          if (command.type !== "runtime-request.respond") return { sequence: 1 };
          answers.push(command);
          yield* sql`UPDATE orchestration_v2_projection_runtime_requests SET status = 'resolved'
            WHERE runtime_request_id = ${command.requestId}`;
          yield* sql`UPDATE orchestration_v2_projection_threads
            SET payload_json = json_remove(payload_json, '$.botReport')
            WHERE ${command.requestId.startsWith("fork:inbox:item:") ? 1 : 0}`;
          return { sequence: 1 };
        }).pipe(Effect.orDie),
    } as unknown as Orchestrator.OrchestratorV2["Service"];
  }),
);

const readFake = (number: number): Effect.Effect<PullRequestSummary, PullRequestOperationError> => {
  const found = summaries.get(number);
  return found
    ? Effect.succeed(found)
    : Effect.fail(new PullRequestOperationError({ operation: "summary", detail: "Not found." }));
};

const layerHost = Layer.mergeAll(
  Layer.succeed(ProjectService.ProjectService, {
    listShells: () => Effect.succeed([app]),
  } as unknown as ProjectService.ProjectService["Service"]),
  pullRequestServiceTestLayer({
    withSharedProjectReads: (effect) => effect,
    // GitHub's summary has no head, only its detail does; polls must bypass stale cache (G1).
    summary: ({ number }, options) =>
      options?.bypassCache === true
        ? readFake(number).pipe(Effect.map(({ headSha: _head, ...summary }) => summary))
        : Effect.fail(
            new PullRequestOperationError({ operation: "summary", detail: "Stale cache read." }),
          ),
    detail: ({ number }) => readFake(number).pipe(Effect.map((pr) => pr as PullRequestDetail)),
    invalidate: () => Effect.void,
  }),
);
const layer = ForkInboxPullRequestReactor.layer.pipe(
  Layer.provide(layerOrchestrator),
  Layer.provide(layerHost),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

it.effect("a pull request that ended closes the request about it once, and no other", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { settleEnded } = yield* ForkInboxPullRequestReactor.ForkInboxPullRequestReactor;
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, archived_at, deleted_at, payload_json
      ) VALUES (${bot}, 'app', 'Engineer', 'codex', 'full-access', 'default', ${ASKED}, ${ASKED},
        NULL, NULL, ${JSON.stringify({
          botId: "engineer",
          botReport: { asks: 1, status: "", due: false, reportedAt: ASKED, items: [reported] },
        })})`;
    const ask = (id: string, question: Partial<OrchestrationV2UserInputQuestion>) =>
      Effect.all([
        sql`INSERT INTO orchestration_v2_projection_runtime_requests (
            runtime_request_id, thread_id, node_id, kind, status, created_at, payload_json
          ) VALUES (${id}, ${bot}, ${`node:${id}`}, 'user_input', 'pending', ${ASKED}, '{}')`,
        sql`INSERT INTO orchestration_v2_projection_turn_items (
            turn_item_id, thread_id, node_id, ordinal, type, status, updated_at, payload_json
          ) VALUES (${`item:${id}`}, ${bot}, ${`node:${id}`}, 1, 'user_input_request', 'waiting',
            ${ASKED}, ${JSON.stringify({
              type: "user_input_request",
              requestId: id,
              questions: [
                {
                  id: "decision-2",
                  header: "PR",
                  question: "Merge the PR?",
                  options: [],
                  forkRevision: 2,
                  ...question,
                },
              ],
            })})`,
      ]);
    const named = (number: number) => ({
      forkFacts: { pullRequest: { repository: "acme/app", number } },
    });
    const linked = (...numbers: number[]) => ({
      forkContext: numbers.map((n) => `See https://github.com/acme/app/pull/${n}.`).join(" "),
    });
    yield* ask("fork:inbox:named:0", named(1));
    yield* ask("fork:inbox:open:0", named(2));
    yield* ask("fork:inbox:unreadable:0", named(99));
    yield* ask("fork:inbox:linked:0", linked(4));
    // It was merged before the bot asked, so the question is about something else.
    yield* ask("fork:inbox:already-merged:0", linked(3));
    yield* ask("fork:inbox:two:0", linked(1, 4));
    // Approved to land, so its item is closed. One landed since and the other still waits.
    for (const [id, number] of [
      ["fork:inbox:approved:0", 1],
      ["fork:inbox:waits:0", 2],
    ] as const) {
      yield* ask(id, named(number));
      yield* sql`UPDATE orchestration_v2_projection_runtime_requests SET status = 'resolved'
        WHERE runtime_request_id = ${id}`;
      yield* sql`UPDATE orchestration_v2_projection_turn_items
        SET status = 'completed', payload_json = json_set(payload_json,
          '$.completedAt', ${ASKED}, '$.forkLanding', json(${JSON.stringify({ number, headSha: "0d4b0f79" })}))
        WHERE turn_item_id = ${`item:${id}`}`;
    }
    yield* TestClock.setTime(Date.parse(AFTER));

    yield* settleEnded;
    yield* settleEnded;

    const ended = (requestId: string, question: string, number: number) => ({
      requestId,
      said: {
        [question]: `Merged #${number}. It is done, so do not merge it or ask about it again. Carry on with what waited on it.`,
      },
      by: "system" as const,
    });
    assert.sameDeepMembers(
      answers.map(({ requestId, answers: said, createdBy: by }) => ({
        requestId: String(requestId),
        said,
        by,
      })),
      [
        ended("fork:inbox:named:0", "decision-2", 1),
        ended("fork:inbox:linked:0", "decision-2", 4),
        ended(forkInboxItemRequestId(bot, reported), "decision-1", 5),
      ],
    );
    assert.deepEqual(landed, [
      {
        type: "landed",
        requestId: RuntimeRequestId.make("fork:inbox:approved:0"),
        endedAs: "merged",
      },
    ]);
  }).pipe(Effect.provide(layer)),
);

it.effect("an approval to land goes on only for the head the host has now", () => {
  const head = "0d4b0f79e2ce58761c0da328051489be04fa6254";
  let receipt = false;
  const press = (number: number, headSha = head, host?: string) =>
    LandingHeadChecked.pipe(
      checksLanding({
        type: "runtime-request.respond",
        commandId: CommandId.make("press"),
        threadId: bot,
        requestId: RuntimeRequestId.make("fork:inbox:named:0"),
        forkLand: {
          repository: "acme/app",
          number,
          headSha,
          revision: 1,
          ...(host ? { host } : {}),
        },
      }),
      Effect.catchTags({ OrchestratorDispatchError: ({ cause }) => Effect.succeed(cause) }),
    );
  return Effect.gen(function* () {
    assert.isTrue(yield* press(2));
    assert.match(String(yield* press(2, "f".repeat(40))), /has new commits/);
    assert.match(String(yield* press(1)), /already merged/);
    assert.match(String(yield* press(99)), /Could not check/);
    // No project here reads it, so the landing command checks the pin alone.
    assert.isTrue(yield* press(7, head, "gitlab.com"));
    // The reply was lost on the way, and it landed before the client asked again.
    receipt = true;
    assert.isTrue(yield* press(1));
  }).pipe(
    Effect.provide(layerHost),
    Effect.provideService(ThreadManagementService.ThreadManagementService, {
      hasReceipt: () => Effect.succeed(receipt),
    } as unknown as ThreadManagementService.ThreadManagementService["Service"]),
  );
});
