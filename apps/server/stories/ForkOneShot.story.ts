import { assert, describe, it } from "@effect/vitest";
import type { ThreadId } from "@t3tools/contracts";
import { withOneShotContext } from "@t3tools/shared/forkOneShot";
import * as Effect from "effect/Effect";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import type { CommandBuilder } from "../testkit/story/ThreadCommands.ts";

/** The same message, sent with the composer's one-shot switch on. */
const oneShot = (send: CommandBuilder): CommandBuilder => {
  if (send.peerId !== undefined) throw new Error("Expected a single-thread send");
  return {
    ...send,
    build: (ctx, threadId) =>
      Effect.map(send.build(ctx, threadId), (command) =>
        command.type === "message.dispatch"
          ? { ...command, context: withOneShotContext(command.context) }
          : command,
      ),
  };
};

describe("Spec: a one-shot thread settles by itself", () => {
  const story = Story.make({ name: "fork-one-shot", forkBots: true });
  const settled = (threadId: ThreadId, expected: "settled" | null) =>
    Story.projection(threadId, (p) =>
      assert.strictEqual(p.thread.settledOverride ?? null, expected),
    );

  it.effect("tells the agent nobody will answer, then settles when it is done", () => {
    const t1 = Thread.ref("one-shot");
    return story(
      Story.when(Thread.create(t1)),
      Story.when(oneShot(Thread.send(t1, "Rename the folder"))),
      Story.turnStarts(
        t1,
        /one-shot task\. No follow-up messages[\s\S]*Rename the folder|Rename the folder[\s\S]*one-shot task\. No follow-up messages/,
      ),
      settled(t1, null),
      Story.emit(Provider.turnCompleted(t1)),
      settled(t1, "settled"),
      Story.call(Provider.unloadThread, { threadId: t1 }),
      Story.succeed(Provider.unloadThread),
    );
  });

  it.effect("leaves an ordinary thread, and one that failed, open", () => {
    const ordinary = Thread.ref("not-one-shot");
    const failed = Thread.ref("one-shot-failed");
    return story(
      Story.runningTurn(ordinary, "Rename the folder"),
      Story.emit(Provider.turnCompleted(ordinary)),
      settled(ordinary, null),
      Story.when(Thread.create(failed)),
      Story.when(oneShot(Thread.send(failed, "Rename the folder"))),
      Story.turnStarts(failed),
      Story.emit(Provider.turnFailed(failed, { message: "Prompt is too long." })),
      settled(failed, null),
    );
  });
});
