import { CommandId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { ForkBotReport } from "@t3tools/contracts/forkBots";
import { forkInboxItemRequestId } from "@t3tools/contracts/forkInbox";
import {
  forkInboxPullRequest,
  type ForkInboxPullRequest,
  forkPullRequestEnding,
  forkPullRequestEnds,
} from "@t3tools/contracts/forkInboxPullRequest";
import {
  type OrchestrationV2DomainEvent,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import { forkParked } from "../serverActivation.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import { reportItemRequest } from "./ForkInboxAct.ts";
import {
  inboxItemCategory,
  inboxItemTitle,
  inboxQuestionCategory,
  inboxQuestionTitle,
} from "./ForkInboxTitles.ts";
import { pullRequestReference } from "./ForkInboxLandingCheck.ts";
import * as Orchestrator from "./Orchestrator.ts";

/** How often a pull request nobody reported a change to is read again. */
const LOOK_AGAIN = Duration.minutes(5);
/** A client that merged says so itself, as the user. This speaks up only when none did. */
const CLIENT_FIRST = Duration.seconds(10);

const decodeReport = Schema.decodeUnknownOption(Schema.fromJsonString(ForkBotReport));
const decodeQuestion = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2UserInputQuestion),
);

interface OpenReview {
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
  readonly questionId: string;
  readonly askedAt: string;
  readonly pullRequest: ForkInboxPullRequest;
  /** The user approved it, so its item is closed and only the history still has to say how it ended. */
  readonly approved?: boolean;
}

/** How long an approved pull request is followed to its end. */
const FOLLOW_APPROVED = Duration.days(14);

/** What bots ask now about a pull request, whether posted or still in a report. */
const readOpenReviews = Effect.fn("ForkInboxPullRequestReactor.read")(function* (
  sql: SqlClient.SqlClient,
) {
  const since = DateTime.formatIso(DateTime.subtractDuration(yield* DateTime.now, FOLLOW_APPROVED));
  const [asked, reports] = yield* Effect.all([
    sql<{
      readonly threadId: string;
      readonly requestId: string;
      readonly status: string;
      readonly askedAt: string;
      readonly question: string;
    }>`
      SELECT r.thread_id AS "threadId", r.runtime_request_id AS "requestId", r.status AS status,
        r.created_at AS "askedAt", json_extract(i.payload_json, '$.questions[0]') AS question
      FROM orchestration_v2_projection_runtime_requests r
      JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
      JOIN orchestration_v2_projection_turn_items i
        ON i.thread_id = r.thread_id AND i.node_id = r.node_id AND i.type = 'user_input_request'
      WHERE r.kind = 'user_input'
        AND (r.status = 'pending' OR (r.status = 'resolved'
          AND json_extract(i.payload_json, '$.forkLanding') IS NOT NULL
          AND json_extract(i.payload_json, '$.forkLanding.endedAs') IS NULL
          AND json_extract(i.payload_json, '$.forkReopenedAs') IS NULL
          AND json_extract(i.payload_json, '$.completedAt') > ${since}))
        AND r.runtime_request_id GLOB 'fork:inbox:*'
        AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND json_extract(t.payload_json, '$.handoff.state') IS NOT 'departed'
        AND json_extract(t.payload_json, '$.handoff.state') IS NOT 'departing'
        AND json_extract(t.payload_json, '$.botId') IS NOT NULL
        AND json_array_length(i.payload_json, '$.questions') = 1`,
    sql<{ readonly threadId: string; readonly report: string }>`
      SELECT thread_id AS "threadId", json_extract(payload_json, '$.botReport') AS report
      FROM orchestration_v2_projection_threads
      WHERE archived_at IS NULL AND deleted_at IS NULL
        AND json_extract(payload_json, '$.handoff.state') IS NOT 'departed'
        AND json_extract(payload_json, '$.handoff.state') IS NOT 'departing'
        AND json_extract(payload_json, '$.botId') IS NOT NULL
        AND json_extract(payload_json, '$.settledOverride') IS NOT 'settled'
        AND json_array_length(payload_json, '$.botReport.items') > 0`,
  ]).pipe(NodeSqliteClient.readOnly);
  return [
    ...asked.flatMap((row): OpenReview[] => {
      const question = Option.getOrUndefined(decodeQuestion(row.question));
      if (!question) return [];
      const category = inboxQuestionCategory(question, inboxQuestionTitle(question));
      const pullRequest = forkInboxPullRequest(question, category, sourceControlDefinitions);
      return pullRequest
        ? [
            {
              threadId: ThreadId.make(row.threadId),
              requestId: RuntimeRequestId.make(row.requestId),
              questionId: question.id,
              askedAt: row.askedAt,
              pullRequest,
              approved: row.status !== "pending",
            },
          ]
        : [];
    }),
    ...reports.flatMap(({ threadId: id, report }) => {
      const threadId = ThreadId.make(id);
      const botReport = Option.getOrUndefined(decodeReport(report));
      return (botReport?.items ?? []).flatMap((entry): OpenReview[] => {
        const requestId = forkInboxItemRequestId(threadId, entry);
        const question = reportItemRequest({ id: threadId, botReport }, requestId)?.item
          .questions[0];
        if (!question) return [];
        const category = inboxItemCategory(entry, inboxItemTitle(entry));
        const pullRequest = forkInboxPullRequest(question, category, sourceControlDefinitions);
        return pullRequest
          ? [
              {
                threadId,
                requestId,
                questionId: question.id,
                askedAt: entry.since ?? botReport!.reportedAt,
                pullRequest,
              },
            ]
          : [];
      });
    }),
  ];
});

/** Whether an event can bring a request about another pull request. */
const mayAskAboutOne = (event: OrchestrationV2DomainEvent) =>
  event.type === "thread.bot-set"
    ? (event.payload.botReport?.items?.length ?? 0) > 0
    : event.type === "turn-item.updated" &&
      event.payload.type === "user_input_request" &&
      event.payload.status === "waiting" &&
      event.payload.requestId.startsWith("fork:inbox:");

/** Fork: closes an Inbox request once its pull request is merged or closed, wherever that happened. */
export class ForkInboxPullRequestReactor extends Context.Service<
  ForkInboxPullRequestReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Closes every open request whose pull request has ended. */
    readonly settleEnded: Effect.Effect<void>;
  }
>()("t3/orchestration-v2/ForkInboxPullRequestReactor") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projects = yield* ProjectService.ProjectService;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const sql = yield* SqlClient.SqlClient;
  const changed = yield* Queue.sliding<void>(1);
  /** When each open request's pull request was last read, so new requests do not reread the rest. */
  let readAt = new Map<string, { readonly ms: number; readonly number: number }>();

  const settle = Effect.fn("ForkInboxPullRequestReactor.settle")(
    function* (review: OpenReview, known: ReadonlyArray<ProjectShell>) {
      const reference = pullRequestReference(review.pullRequest.url, known);
      // A machine that can read it tells this one when someone looks at the request there.
      if (!reference) return;
      const summary = yield* pullRequests.summary(reference, { bypassCache: true }).pipe(
        // The next look tries again, so a host that is down says so once a look and no louder.
        Effect.tapError((cause) => Effect.logDebug("inbox: pull request not read", { cause })),
        Effect.option,
        Effect.map(Option.getOrUndefined),
      );
      if (
        !summary ||
        !forkPullRequestEnds(summary, {
          named: review.pullRequest.named,
          askedAt: review.askedAt,
        })
      )
        return;
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      if (review.approved) {
        yield* orchestrator.dispatch({
          type: "fork.inbox.act",
          commandId: CommandId.make(`server:fork-inbox-landed:${review.requestId}:${now}`),
          threadId: review.threadId,
          change: {
            type: "landed",
            requestId: review.requestId,
            endedAs: summary.state === "merged" ? "merged" : "closed",
          },
        });
        return;
      }
      yield* orchestrator.dispatch({
        type: "runtime-request.respond",
        // The request itself closes once. A refused try must not keep a later one from running.
        commandId: CommandId.make(`server:fork-inbox-pull-request:${review.requestId}:${now}`),
        threadId: review.threadId,
        requestId: review.requestId,
        answers: { [review.questionId]: forkPullRequestEnding(summary) },
        createdBy: "system",
        creationSource: "server",
      });
    },
    (effect, review) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("inbox: could not close a request for its pull request", {
            requestId: review.requestId,
            cause,
          }),
        ),
      ),
  );

  const settleEnded = Effect.gen(function* () {
    const open = yield* readOpenReviews(sql);
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const reviews = open.filter(({ requestId }) => {
      const last = readAt.get(requestId);
      return !last || nowMs - last.ms >= Duration.toMillis(LOOK_AGAIN);
    });
    readAt = new Map(
      open.flatMap(({ requestId, pullRequest }) => {
        const last = readAt.get(requestId);
        if (last && nowMs - last.ms < Duration.toMillis(LOOK_AGAIN)) return [[requestId, last]];
        const link = sourceControlDefinitions.parseChangeRequestUrl(pullRequest.url)?.link;
        return link ? [[requestId, { ms: nowMs, number: link.number }]] : [];
      }),
    );
    if (reviews.length === 0) return;
    const known = yield* projects.listShells();
    yield* pullRequests.withSharedProjectReads(
      Effect.forEach(reviews, (review) => settle(review, known), {
        concurrency: 4,
        discard: true,
      }),
    );
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("inbox: pull request check failed", { cause })),
    Effect.withSpan("ForkInboxPullRequestReactor.settleEnded"),
  );

  const start: ForkInboxPullRequestReactor["Service"]["start"] = Effect.fn(
    "ForkInboxPullRequestReactor.start",
  )(function* () {
    const states = yield* pullRequests.subscribeStateChanges;
    const asked = orchestrator.streamDomainEvents.pipe(Stream.filter(mayAskAboutOne));
    // A pull request someone just saw change is read again at once.
    const moved = states.pipe(
      Stream.filter(({ number }) => {
        const of = [...readAt].filter(([, last]) => last.number === number);
        for (const [requestId] of of) readAt.delete(requestId);
        return of.length > 0;
      }),
    );
    yield* forkParked(
      Stream.runForEach(Stream.merge(asked, moved), () => Queue.offer(changed, undefined)).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("inbox: pull request stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(
      settleEnded.pipe(
        Effect.andThen(
          Effect.raceFirst(
            // A moment past it, so a request read on the last look is due again.
            Effect.sleep(Duration.sum(LOOK_AGAIN, Duration.seconds(1))),
            Queue.take(changed).pipe(Effect.andThen(Effect.sleep(CLIENT_FIRST))),
          ),
        ),
        Effect.forever,
      ),
    );
  });

  return ForkInboxPullRequestReactor.of({ start, settleEnded });
});

type ProjectShell = Effect.Success<
  ReturnType<ProjectService.ProjectService["Service"]["listShells"]>
>[number];

export const layer = Layer.effect(ForkInboxPullRequestReactor, make);
