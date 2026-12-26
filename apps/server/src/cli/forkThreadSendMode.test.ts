import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { RunId, ThreadId } from "@t3tools/contracts";
import * as NetService from "@t3tools/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestConsole from "effect/testing/TestConsole";
import * as Command from "effect/cli/Command";

import type { McpToolSession } from "../mcp/AcpMcpStdioBridge.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";
import { threadCommand, ThreadToolSessionConnector } from "./thread.ts";

const provideToolSession = (call: McpToolSession["call"]) =>
  Effect.provideService(ThreadToolSessionConnector, () => Effect.succeed({ call }));

const threadId = ThreadId.make("thread-1");
const runId = RunId.make("run-1");

it.effect("t3 thread send --mode passes auto/queue/inbox without touching pending questions", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-thread-send-mode-" });
    yield* persistServerRuntimeState({
      path: path.join(baseDir, "userdata", "server-runtime.json"),
      state: yield* makePersistedServerRuntimeState({
        config: { host: "127.0.0.1", devUrl: undefined },
        port: 3_773,
      }),
    });

    const calls: Array<{ readonly tool: string; readonly args: unknown }> = [];
    let delivery: "started" | "queued" | "inbox" = "queued";
    const withSession = provideToolSession((tool, args) => {
      calls.push({ tool, args });
      if (tool === "t3_pending_request") {
        return Effect.die("explicit --mode must not query or answer pending questions");
      }
      if (tool !== "t3_thread_send") return Effect.die(`unexpected ${tool} call`);
      return Effect.succeed({
        structuredContent: {
          threadId,
          link: `[Chief of staff](t3-thread://v2/env/${threadId})`,
          messageId: "msg-1",
          delivery,
          ...(delivery === "inbox" ? {} : { runId, status: "queued" }),
        },
      });
    });

    for (const [mode, nextDelivery, expectedLine] of [
      ["queue", "queued", "Queued."],
      ["inbox", "inbox", "Inboxed."],
      ["auto", "started", "Sent."],
    ] as const) {
      delivery = nextDelivery;
      const sent = yield* Command.runWith(threadCommand, { version: "0.0.0" })([
        "send",
        threadId,
        `note via ${mode}`,
        "--mode",
        mode,
        "--base-dir",
        baseDir,
      ]).pipe(withSession, Effect.exit);
      assert.isTrue(Exit.isSuccess(sent), `--mode ${mode} was refused`);

      assert.deepStrictEqual(calls.at(-1), {
        tool: "t3_thread_send",
        args: { threadId, message: `note via ${mode}`, mode },
      });
      assert.strictEqual((yield* TestConsole.logLines).at(-1), expectedLine);
    }

    assert.strictEqual(calls.filter((call) => call.tool === "t3_pending_request").length, 0);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        NetService.layer,
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { T3CODE_PORT: "3773" } })),
      ),
    ),
  ),
);
