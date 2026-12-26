import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { vi } from "vite-plus/test";

import { createForkMacPrepareInstall } from "./forkMacPrepareInstall.ts";

describe("createForkMacPrepareInstall", () => {
  const makeFakeUpdaters = (autoInstallOnAppQuit: boolean) => {
    const NodeEvents = process.getBuiltinModule("node:events");
    let stagingActive = false;
    const native = Object.assign(new NodeEvents.EventEmitter(), {
      checkForUpdates: vi.fn(() => {
        if (stagingActive) {
          native.emit("error", new Error("The command is disabled and cannot be executed"));
          return;
        }
        stagingActive = true;
      }),
    });
    const finishNativeStage = () => {
      stagingActive = false;
      native.emit("update-downloaded");
    };
    const failNativeStage = (message: string) => {
      stagingActive = false;
      native.emit("error", new Error(message));
    };
    const auto = Object.assign(new NodeEvents.EventEmitter(), {
      autoInstallOnAppQuit,
    });
    const simulateDownloadComplete = () => {
      auto.emit("update-downloaded", { version: "1.0.1" });
      if (auto.autoInstallOnAppQuit) {
        native.checkForUpdates();
      }
    };
    const failure = (cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause)));
    return { auto, native, finishNativeStage, failNativeStage, simulateDownloadComplete, failure };
  };

  it.effect(
    "awaits MacUpdater's automatic staging when install is clicked right after download",
    () =>
      Effect.gen(function* () {
        const { auto, native, finishNativeStage, simulateDownloadComplete, failure } =
          makeFakeUpdaters(true);
        const prepareInstall = createForkMacPrepareInstall({
          autoUpdater: auto,
          native,
          failure,
        });

        simulateDownloadComplete();
        assert.equal(native.checkForUpdates.mock.calls.length, 1);

        const preparing = yield* prepareInstall().pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        assert.equal(native.checkForUpdates.mock.calls.length, 1);
        finishNativeStage();
        yield* Fiber.join(preparing);
      }),
  );

  it.effect(
    "succeeds immediately when MacUpdater already finished background staging and tracks a second download",
    () =>
      Effect.gen(function* () {
        const { auto, native, finishNativeStage, simulateDownloadComplete, failure } =
          makeFakeUpdaters(true);
        const prepareInstall = createForkMacPrepareInstall({
          autoUpdater: auto,
          native,
          failure,
        });

        simulateDownloadComplete();
        finishNativeStage();
        yield* prepareInstall();
        assert.equal(native.checkForUpdates.mock.calls.length, 1);

        simulateDownloadComplete();
        assert.equal(native.checkForUpdates.mock.calls.length, 2);
        const second = yield* prepareInstall().pipe(Effect.forkChild({ startImmediately: true }));
        assert.equal(native.checkForUpdates.mock.calls.length, 2);
        finishNativeStage();
        yield* Fiber.join(second);
      }),
  );

  it.effect("retries cleanly if automatic staging failed before install was clicked", () =>
    Effect.gen(function* () {
      const {
        auto,
        native,
        finishNativeStage,
        failNativeStage,
        simulateDownloadComplete,
        failure,
      } = makeFakeUpdaters(true);
      const prepareInstall = createForkMacPrepareInstall({
        autoUpdater: auto,
        native,
        failure,
      });

      simulateDownloadComplete();
      failNativeStage("Local feed unavailable");

      const retry = yield* prepareInstall().pipe(Effect.forkChild({ startImmediately: true }));
      assert.equal(native.checkForUpdates.mock.calls.length, 2);
      finishNativeStage();
      yield* Fiber.join(retry);
    }),
  );
});
