import { describe, expect, it } from "@effect/vitest";
import type { PullRequestSummary } from "@t3tools/contracts";
import type { ThreadPullRequestKey } from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ThreadId } from "@t3tools/contracts";
import { DEFAULT_TERMINAL_ID } from "@t3tools/contracts";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as TestClock from "effect/testing/TestClock";

import { forkResolveIdentityDefaultOrigin } from "../project/forkDefaultOriginIdentity.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkMakeShutdownHistoryFlusher } from "../terminal/forkTerminalReliability.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import {
  forkMakeServeHeld,
  forkMakeSummaryReader,
  forkPublishActionStateChange,
} from "./forkPullRequestReliability.ts";

class FakePrOpError extends Schema.TaggedError<FakePrOpError>()("PullRequestOperationError", {
  cause: Schema.Struct({ reason: Schema.String }),
}) {}

const sampleSummary = (
  state: "open" | "merged" | "closed",
  updatedAt: string,
): PullRequestSummary =>
  ({
    number: 7,
    title: "PR 7",
    url: "https://github.com/mimen/sproutcode/pull/7",
    state,
    isDraft: false,
    updatedAt,
  }) as unknown as PullRequestSummary;

describe("Area 3 PR, origin, and terminal reliability fixes (M1-M5)", () => {
  it.effect(
    "M1: summary refreshes open PRs instead of serving held forever and falls back only within window",
    () =>
      Effect.gen(function* () {
        let recorded: PullRequestSummary | undefined;
        const readSummary = forkMakeSummaryReader(
          (cause): cause is { readonly reason: string } =>
            typeof (cause as { reason?: unknown })?.reason === "string",
          600_000,
          () => true,
          (_key, value) =>
            Effect.sync(() => {
              recorded = value;
            }),
        );

        // Open held PR must execute fresh read after fresh TTL instead of serving forever.
        const fresh = sampleSummary("closed", "2026-12-24T12:05:00Z");
        const openHeld = { at: 0, value: sampleSummary("open", "2026-12-24T12:00:00Z") };
        yield* TestClock.adjust("61 seconds");
        const res = yield* readSummary("k", openHeld, {}, Effect.succeed(fresh));
        expect(res.state).toBe("closed");
        expect(recorded?.state).toBe("closed");

        // Transient failure within window falls back to held snapshot.
        const fallback = yield* readSummary(
          "k",
          openHeld,
          {},
          Effect.fail(new FakePrOpError({ cause: { reason: "failed" } })),
        );
        expect(fallback.state).toBe("open");

        // Transient failure past window fails instead of serving stale data.
        yield* TestClock.adjust("10 minutes");
        const expired = yield* Effect.exit(
          readSummary(
            "k",
            openHeld,
            {},
            Effect.fail(new FakePrOpError({ cause: { reason: "failed" } })),
          ),
        );
        expect(expired._tag).toBe("Failure");
      }),
  );

  it.effect("M3: serveHeld returns held detail within window and bypasses once expired", () =>
    Effect.gen(function* () {
      let freshCalls = 0;
      let revalidates = 0;
      const fresh = () =>
        Effect.sync(() => {
          freshCalls += 1;
          return "fresh";
        });
      const revalidate = () =>
        Effect.sync(() => {
          revalidates += 1;
        });

      const held = new Map([["k", { at: 0, value: "held" }]]);
      const serveHeld = forkMakeServeHeld<string, never, never>(
        held,
        (_key, effect) => effect,
        revalidate,
        60_000,
      );

      const within = yield* serveHeld("k", fresh());
      expect(within).toBe("held");
      expect(revalidates).toBe(1);
      expect(freshCalls).toBe(0);

      yield* TestClock.adjust("61 seconds");
      const after = yield* serveHeld("k", fresh());
      expect(after).toBe("fresh");
      expect(freshCalls).toBe(1);
    }),
  );

  it.effect(
    "M4: forkPublishActionStateChange emits on stateChanges PubSub when host is present",
    () =>
      Effect.gen(function* () {
        const pubsub = yield* PubSub.sliding<ThreadPullRequestKey>(8);
        const sub = yield* PubSub.subscribe(pubsub);
        yield* forkPublishActionStateChange(pubsub, {
          host: "github.com",
          repository: "mimen/sproutcode",
          number: 99,
        });
        const item = yield* PubSub.take(sub);
        expect(item).toEqual({
          host: "github.com",
          repository: "mimen/sproutcode",
          number: 99,
        });
      }),
  );

  it.live(
    "M2: forkResolveIdentityDefaultOrigin appends remote.<Origin>.gh-resolved for unmarked FORK.md repos",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-fork-origin-" });
        yield* fs.writeFileString(path.join(dir, "FORK.md"), "# Fork\n");

        const remotes = new Map([
          ["Origin", "git@github.com:mimen/sproutcode.git"],
          ["upstream", "git@github.com:pingdotgg/t3code.git"],
        ]);
        const baseConfig = "remote.Origin.url git@github.com:mimen/sproutcode.git";
        const out = yield* forkResolveIdentityDefaultOrigin(dir, remotes, baseConfig, fs);
        expect(out).toContain("remote.Origin.gh-resolved base");
        expect(out).toContain(baseConfig);

        // Existing gh-resolved mark is preserved untouched.
        const marked = `${baseConfig}\nremote.upstream.gh-resolved base`;
        const outMarked = yield* forkResolveIdentityDefaultOrigin(dir, remotes, marked, fs);
        expect(outMarked).toBe(marked);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    "M5: forkMakeShutdownHistoryFlusher writes only unpersisted data and skips already-persisted history",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-term-flush-" });
        const file = path.join(dir, "hist.log");
        const writes = yield* Semaphore.make(1);
        let content = "hello tail\n";
        const history = {
          persistenceUpdate: (cursor: number | undefined) => {
            const start = cursor ?? 0;
            return {
              append: cursor !== undefined,
              data: content.slice(start),
              cursor: content.length,
            };
          },
        };
        const persisted = new WeakMap<typeof history, number>();
        const closed = new WeakSet<typeof history>();
        const flush = forkMakeShutdownHistoryFlusher(fs, writes, persisted, closed);

        yield* flush(file, history);
        expect(yield* fs.readFileString(file)).toBe("hello tail\n");

        // Second flush with no new data is a no-op.
        yield* flush(file, history);
        expect(yield* fs.readFileString(file)).toBe("hello tail\n");

        // New tail appends cleanly.
        content += "more\n";
        yield* flush(file, history);
        expect(yield* fs.readFileString(file)).toBe("hello tail\nmore\n");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("M5: a terminal keeps the output it had not saved when the server stops", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const logsDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-term-stop-" });
      const saved: Array<string> = [];
      let print = (_data: string) => {};
      const server = yield* Scope.make();
      const manager = yield* TerminalManager.makeWithOptions({
        logsDir,
        ptyAdapter: {
          spawn: () =>
            Effect.succeed({
              pid: 9000,
              write: () => {},
              resize: () => {},
              kill: () => {},
              onData: (listener) => {
                print = listener;
                return () => {};
              },
              onExit: () => () => {},
            }),
        },
        foregroundProcessGroup: (pid) => Effect.succeed(pid),
        processTable: Effect.succeed([]),
        processKillGraceMs: 0,
      }).pipe(
        Scope.provide(server),
        Effect.provideService(SpawnExecutableResolution, (command) => command),
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          writeFileString: (file, data, options) =>
            Effect.sync(() => void saved.push(data)).pipe(
              Effect.andThen(fs.writeFileString(file, data, options)),
            ),
        }),
      );
      const printed = yield* Deferred.make<void>();
      yield* manager.subscribe((event) =>
        event.type === "output" ? Deferred.succeed(printed, undefined) : Effect.void,
      );
      yield* manager.open({
        threadId: ThreadId.make("thread-1"),
        terminalId: DEFAULT_TERMINAL_ID,
        cwd: logsDir,
      });
      // A save waits for a pause, which the test clock never gives it.
      print("build finished\n");
      yield* Deferred.await(printed);
      expect(saved.join("")).not.toContain("build finished");
      yield* Scope.close(server, Exit.void);
      expect(saved.join("")).toContain("build finished");
    }).pipe(
      Effect.provide(
        ProcessRunner.layer.pipe(
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  );
});
