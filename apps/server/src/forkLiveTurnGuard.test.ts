import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { RunId, ThreadId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as NetService from "@t3tools/shared/Net";
import * as ServerConfig from "./config.ts";
import { resolveServerConfig, type CliServerFlags } from "./cli/config.ts";
import { isLiveProviderDisabled, isRestartContinuationDisabled } from "./forkLiveTurnGuard.ts";
import { continueRestartedRun } from "./orchestration-v2/RestartContinuation.ts";
import * as ThreadManagementService from "./orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "./serverSettings.ts";

const emptyFlags: CliServerFlags = {
  mode: Option.none(),
  port: Option.none(),
  host: Option.none(),
  baseDir: Option.none(),
  cwd: Option.none(),
  devUrl: Option.none(),
  noBrowser: Option.none(),
  bootstrapFd: Option.none(),
  autoBootstrapProjectFromCwd: Option.none(),
  logWebSocketEvents: Option.none(),
  tailscaleServeEnabled: Option.none(),
  tailscaleServePort: Option.none(),
  lan: Option.none(),
};

describe("forkLiveTurnGuard", () => {
  it("blocks non-replay providers and disables restart continuation under guard flags or env", () => {
    assert.strictEqual(isLiveProviderDisabled("claudeAgent", {}, {}), false);
    assert.strictEqual(isLiveProviderDisabled("claudeAgent", { disableProviders: true }, {}), true);
    assert.strictEqual(isLiveProviderDisabled("replay", { disableProviders: true }, {}), false);
    assert.strictEqual(
      isLiveProviderDisabled("codex", undefined, { T3CODE_DISABLE_PROVIDERS: "1" }),
      true,
    );
    assert.strictEqual(
      isLiveProviderDisabled("replay", undefined, { T3CODE_DISABLE_PROVIDERS: "1" }),
      false,
    );

    assert.strictEqual(isRestartContinuationDisabled({}, {}), false);
    assert.strictEqual(isRestartContinuationDisabled({ noRestartContinuation: true }, {}), true);
    assert.strictEqual(isRestartContinuationDisabled({ disableProviders: true }, {}), true);
    assert.strictEqual(
      isRestartContinuationDisabled(undefined, { T3CODE_NO_RESTART_CONTINUATION: "true" }),
      true,
    );
    assert.strictEqual(
      isRestartContinuationDisabled(undefined, { T3CODE_DISABLE_PROVIDERS: "1" }),
      true,
    );
  });

  it.effect(
    "resolves --disable-providers and T3CODE_NO_RESTART_CONTINUATION into ServerConfig",
    () =>
      Effect.gen(function* () {
        const fromFlags = yield* resolveServerConfig(
          { ...emptyFlags, disableProviders: Option.some(true) },
          Option.none(),
          { prepareDirectories: false, selectAutomaticPort: () => Effect.succeed(3773) },
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              NodeServices.layer,
              NetService.layer,
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            ),
          ),
        );
        assert.strictEqual(fromFlags.disableProviders, true);
        assert.strictEqual(fromFlags.noRestartContinuation, true);

        const fromEnv = yield* resolveServerConfig(emptyFlags, Option.none(), {
          prepareDirectories: false,
          selectAutomaticPort: () => Effect.succeed(3773),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              NodeServices.layer,
              NetService.layer,
              ConfigProvider.layer(
                ConfigProvider.fromEnv({ env: { T3CODE_NO_RESTART_CONTINUATION: "true" } }),
              ),
            ),
          ),
        );
        assert.strictEqual(fromEnv.disableProviders, undefined);
        assert.strictEqual(fromEnv.noRestartContinuation, true);
      }),
  );

  it.effect("skips continueRestartedRun before touching settings or threads when guarded", () =>
    Effect.gen(function* () {
      let touchedSettings = false;
      let touchedThreads = false;
      yield* continueRestartedRun({
        threadId: ThreadId.make("thread-1"),
        sourceRunId: RunId.make("run-1"),
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(ServerConfig.ServerConfig, {
              noRestartContinuation: true,
            } as ServerConfig.ServerConfig["Service"]),
            Layer.succeed(ServerSettings.ServerSettingsService, {
              getSettings: Effect.sync(() => {
                touchedSettings = true;
                return {} as never;
              }),
            } as unknown as ServerSettings.ServerSettingsService["Service"]),
            Layer.succeed(ThreadManagementService.ThreadManagementService, {
              getThreadRecords: () =>
                Effect.sync(() => {
                  touchedThreads = true;
                  return {} as never;
                }),
              recoverDelegatedTask: () =>
                Effect.sync(() => {
                  touchedThreads = true;
                }),
            } as unknown as ThreadManagementService.ThreadManagementService["Service"]),
          ),
        ),
      );
      assert.strictEqual(touchedSettings, false);
      assert.strictEqual(touchedThreads, false);
    }),
  );
});
