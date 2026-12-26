import { assert, describe, it } from "@effect/vitest";
import type { ThreadId } from "@t3tools/contracts";
import type { HostPressure } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as ForkCrashResumeReactor from "../src/orchestration-v2/ForkCrashResumeReactor.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import type { CommandBuilder } from "../testkit/story/ThreadCommands.ts";

const RESUMED = /process stopped unexpectedly[\s\S]*Continue where you left off/;
const CALM = { memory: "none", cpu: "none" } as const;

const snooze = (threadId: ThreadId): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId,
  label: "thread.snooze",
  build: (ctx, tid) =>
    Effect.map(DateTime.now, (now) => ({
      type: "thread.snooze" as const,
      commandId: ctx.nextCommandId("snooze"),
      threadId: tid,
      snoozedUntil: DateTime.formatIso(DateTime.add(now, { hours: 4 })),
    })),
});

describe("Spec: an agent whose process dies carries on by itself", () => {
  const story = Story.make({ name: "fork-crash-resume", forkBots: true });

  /** What a killed Claude process leaves behind. */
  const crash = (threadId: ThreadId) =>
    Story.emit(
      Provider.turnFailed(threadId, {
        message: "Claude Code process exited with code 143.",
        class: "transport_error",
        code: "process_exited_nonzero",
      }),
    );
  /** Longer than any wait for a turn to resume. */
  const later = Story.advance("5 minutes");
  const staysDown = (threadId: ThreadId, runs: Parameters<typeof Story.runs>[1]) => [
    later,
    Story.runs(threadId, runs),
  ];

  it.effect("resumes once, says why, and finishes the work", () => {
    const t1 = Thread.ref("crash-once");
    return story(
      Story.runningTurn(t1, "Fix the login page"),
      crash(t1),
      Story.advance("5 seconds"),
      Story.turnStarts(t1, RESUMED),
      Story.projection(t1, (p) =>
        assert.strictEqual(
          p.messages.at(-1)?.notification?.summary,
          "The agent stopped unexpectedly, so T3 Code resumed it (1 of 3)",
        ),
      ),
      Story.emit(Provider.turnCompleted(t1)),
      ...staysDown(t1, ["failed", "completed"]),
    );
  });

  it.effect("brings back 20 agents killed at once within a minute, each exactly once", () => {
    const killed = Array.from({ length: 20 }, (_, index) => Thread.ref(`crash-many-${index}`));
    return story(
      ...killed.map((thread, index) => Story.runningTurn(thread, `Work ${index}`)),
      ...killed.map(crash),
      Story.advance("60 seconds"),
      ...killed.flatMap((thread) => Story.turnStarts(thread, RESUMED)),
      ...killed.map((thread) => Story.emit(Provider.turnCompleted(thread))),
      ...killed.flatMap((thread) => staysDown(thread, ["failed", "completed"])),
    );
  });

  it.effect("names what was under way, so nothing outside is done twice", () => {
    const t1 = Thread.ref("crash-mid-action");
    return story(
      Story.runningTurn(t1, "Send the invoice"),
      Story.emit(
        Provider.commandItem(t1, { id: "send", command: "curl -X POST https://example.com/send" }),
      ),
      crash(t1),
      Story.advance("5 seconds"),
      Story.turnStarts(
        t1,
        /nobody knows whether they took effect:\n- command: curl -X POST https:\/\/example\.com\/send\n[\s\S]*do not repeat it: stop/,
      ),
    );
  });

  it.effect("still names it when the resumed agent dies before doing anything", () => {
    const t1 = Thread.ref("crash-twice-mid-action");
    const named = /took effect:\n- command: curl -X POST https:\/\/example\.com\/pay\n/;
    return story(
      Story.runningTurn(t1, "Pay the invoice"),
      Story.emit(
        Provider.commandItem(t1, { id: "pay", command: "curl -X POST https://example.com/pay" }),
      ),
      crash(t1),
      Story.advance("5 seconds"),
      Story.turnStarts(t1, named),
      crash(t1),
      Story.advance("5 seconds"),
      Story.turnStarts(t1, named),
      crash(t1),
      Story.advance("5 seconds"),
      Story.turnStarts(t1, named),
    );
  });

  it.effect("tells a lost connection from a dead agent by its session", () => {
    const alive = Thread.ref("crash-stream-only");
    const dead = Thread.ref("crash-session-died");
    return story(
      Story.runningTurn(alive, "Codex gave up on its stream"),
      Story.emit(
        Provider.turnFailed(alive, { message: "Stream disconnected.", class: "transport_error" }),
      ),
      ...staysDown(alive, ["failed"]),
      Story.runningTurn(dead, "The connection closed with the agent"),
      Story.emit(Provider.streamFailed(dead, { cause: "connection closed" })),
      Story.call(Provider.interruptTurn, { threadId: dead }),
      Story.fail(Provider.interruptTurn, Provider.interruptError("the agent is gone")),
      Story.advance("5 seconds"),
      Story.turnStarts(dead, RESUMED),
    );
  });

  it.effect("does not turn /compact into work", () => {
    const t1 = Thread.ref("crash-compact");
    return story(
      Story.runningTurn(t1, "Start"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.when(Thread.send(t1, "/compact")),
      Story.call(Provider.compactThread, { threadId: t1, text: "/compact" }),
      Story.succeed(Provider.compactThread),
      Story.emit(Provider.turnRunning(t1)),
      crash(t1),
      ...staysDown(t1, ["completed", "failed"]),
    );
  });

  it.effect("waits while the machine is out of memory or swamped", () =>
    Effect.gen(function* () {
      const pressure = yield* Ref.make<Pick<HostPressure, "memory" | "cpu">>({
        ...CALM,
        memory: "severe",
      });
      const waiting = yield* Effect.forkChild(
        ForkCrashResumeReactor.hostHasRoom(Ref.get(pressure)),
      );
      yield* TestClock.adjust("10 minutes");
      yield* Ref.set(pressure, { ...CALM, cpu: "severe" });
      yield* TestClock.adjust("10 minutes");
      assert.isUndefined(waiting.pollUnsafe());
      yield* Ref.set(pressure, CALM);
      yield* TestClock.adjust("30 seconds");
      assert.isTrue(yield* Fiber.join(waiting));
      assert.isFalse(
        yield* Effect.forkChild(
          ForkCrashResumeReactor.hostHasRoom(Effect.succeed({ ...CALM, memory: "severe" })),
        ).pipe(Effect.tap(TestClock.adjust("3 hours")), Effect.flatMap(Fiber.join)),
      );
    }),
  );

  it.effect("keeps resumes apart when pressure clears just as another agent is due", () =>
    Effect.gen(function* () {
      const wait = yield* ForkCrashResumeReactor.makeResumeGate();
      const pressure = yield* Ref.make<Pick<HostPressure, "memory" | "cpu">>({
        ...CALM,
        cpu: "severe",
      });
      const first = yield* Effect.forkChild(wait(Ref.get(pressure)));
      yield* TestClock.adjust("30 seconds");
      const second = yield* Effect.forkChild(wait(Ref.get(pressure)));
      yield* Ref.set(pressure, CALM);
      yield* TestClock.adjust("5 seconds");
      assert.isTrue(yield* Fiber.join(first));
      assert.isUndefined(second.pollUnsafe());
      yield* TestClock.adjust("1500 millis");
      assert.isTrue(yield* Fiber.join(second));
    }),
  );

  it.effect("gives up after three tries", () => {
    const t1 = Thread.ref("crash-loop");
    const again = [Story.advance("5 seconds"), Story.turnStarts(t1, RESUMED), crash(t1)];
    return story(
      Story.runningTurn(t1, "Crashes every time"),
      crash(t1),
      ...again,
      ...again,
      ...again,
      ...staysDown(t1, ["failed", "failed", "failed", "failed"]),
      // The user's own next message starts over.
      Story.when(Thread.send(t1, "Try it another way")),
      Story.turnStarts(t1, "Try it another way"),
      crash(t1),
      ...again,
    );
  });

  it.effect("stays down when the user pressed Stop", () => {
    const stopped = Thread.ref("crash-stopped");
    const diedOnStop = Thread.ref("crash-died-on-stop");
    return story(
      Story.runningTurn(stopped, "Long job"),
      Story.when(Thread.stop(stopped)),
      Story.turnInterrupts(stopped),
      ...staysDown(stopped, ["interrupted"]),
      // The process went away before it could confirm the stop.
      Story.runningTurn(diedOnStop, "Another long job"),
      Story.when(Thread.stop(diedOnStop)),
      Story.call(story.providers.codex.interruptTurn, { threadId: diedOnStop }),
      Story.succeed(story.providers.codex.interruptTurn),
      crash(diedOnStop),
      later,
      Story.projection(diedOnStop, (p) => assert.lengthOf(p.runs, 1)),
    );
  });

  it.effect("stays down when the thread is settled, archived or snoozed first", () => {
    const settled = Thread.ref("crash-settled");
    const archived = Thread.ref("crash-archived");
    const snoozed = Thread.ref("crash-snoozed");
    return story(
      Story.runningTurn(settled, "Settle me"),
      Story.runningTurn(archived, "Archive me"),
      Story.runningTurn(snoozed, "Snooze me"),
      crash(settled),
      crash(archived),
      crash(snoozed),
      Story.when(Thread.settle(settled)),
      Story.when(Thread.archive(archived)),
      Story.when(snooze(snoozed)),
      ...staysDown(settled, ["failed"]),
      ...staysDown(archived, ["failed"]),
      ...staysDown(snoozed, ["failed"]),
    );
  });

  it.effect("stays down while it waits for the user's answer", () => {
    const t1 = Thread.ref("crash-asked");
    return story(
      Story.runningTurn(t1, "Ask before you delete"),
      Story.emit(Provider.approvalRequest(t1, { id: "may-i-delete" })),
      crash(t1),
      ...staysDown(t1, ["failed"]),
    );
  });

  it.effect("leaves the thread alone once the user has written again", () => {
    const t1 = Thread.ref("crash-followed");
    return story(
      Story.runningTurn(t1, "First try"),
      crash(t1),
      Story.when(Thread.send(t1, "Never mind, do this")),
      Story.turnStarts(t1, "Never mind, do this"),
      Story.emit(Provider.turnCompleted(t1)),
      ...staysDown(t1, ["failed", "completed"]),
    );
  });

  it.effect("does not resume a turn that failed for another reason", () => {
    const refused = Thread.ref("crash-refused");
    const offline = Thread.ref("crash-offline");
    return story(
      Story.runningTurn(refused, "Too long"),
      Story.emit(Provider.turnFailed(refused, { message: "Prompt is too long." })),
      Story.runningTurn(offline, "No network"),
      Story.emit(
        Provider.turnFailed(offline, {
          message: "Network error.",
          class: "transport_error",
          code: "NETWORK_ERROR",
        }),
      ),
      ...staysDown(refused, ["failed"]),
      ...staysDown(offline, ["failed"]),
    );
  });
});
