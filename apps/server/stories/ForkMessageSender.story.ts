import { assert, describe, it } from "@effect/vitest";
import type { ThreadId } from "@t3tools/contracts";
import type { OrchestrationV2MessageSender } from "@t3tools/contracts/forkMessageSender";
import * as Effect from "effect/Effect";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import type { CommandBuilder } from "../testkit/story/ThreadCommands.ts";

const phone: OrchestrationV2MessageSender = {
  label: "Pixel",
  deviceType: "mobile",
  os: "Android",
  surface: "mobile",
  sameMachine: false,
};

/** The same message, stamped as the server stamps one that a phone sends. */
const fromPhone = (send: CommandBuilder): CommandBuilder => {
  if (send.peerId !== undefined) throw new Error("Expected a single-thread send");
  return {
    ...send,
    build: (ctx, threadId) =>
      Effect.map(send.build(ctx, threadId), (command) =>
        command.type === "message.dispatch" ? { ...command, sender: phone } : command,
      ),
  };
};

describe("Spec: a stored message keeps the device it was sent from", () => {
  const story = Story.make({ name: "fork-message-sender" });
  const keepsPhone = (threadId: ThreadId, kind: string, text: string) =>
    Story.projection(threadId, (p) => {
      const stored = p.messages.find((message) => message.text === text);
      assert.isDefined(stored, `the ${kind} message is stored`);
      assert.deepEqual(stored?.sender, phone, `the ${kind} message lost its device`);
    });

  it.effect("on a new message", () => {
    const t1 = Thread.ref("sender-new");
    return story(
      Story.when(Thread.create(t1)),
      Story.when(fromPhone(Thread.send(t1, "Book the venue"))),
      Story.turnStarts(t1, /Book the venue/),
      keepsPhone(t1, "new", "Book the venue"),
    );
  });

  it.effect("on a queued message once its turn starts, and only on that one", () => {
    const t1 = Thread.ref("sender-queued");
    return story(
      Story.runningTurn(t1, "Book the venue"),
      Story.when(fromPhone(Thread.queue(t1, "Then invite the band"))),
      Story.runs(t1, ["running", "queued"]),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, /Then invite the band/),
      keepsPhone(t1, "queued", "Then invite the band"),
      Story.projection(t1, (p) => {
        assert.isUndefined(p.messages.find(({ text }) => text === "Book the venue")?.sender);
      }),
    );
  });

  it.effect("on a steered message", () => {
    const t1 = Thread.ref("sender-steered");
    return story(
      Story.runningTurn(t1, "Book the venue"),
      Story.when(fromPhone(Thread.steer(t1, "Take the small room"))),
      Story.call(Provider.steerTurn, { threadId: t1, text: /Take the small room/ }),
      Story.succeed(Provider.steerTurn),
      Story.runs(t1, ["running"]),
      keepsPhone(t1, "steered", "Take the small room"),
    );
  });

  // The promotion itself names no device: any client, or a scheduled task, may ask for it.
  it.effect("on a queued message promoted into the running turn", () => {
    const t1 = Thread.ref("sender-promoted");
    return story(
      Story.runningTurn(t1, "Book the venue"),
      Story.when(fromPhone(Thread.queue(t1, "Ask for a late slot"))),
      Story.when(Thread.promoteQueued(t1)),
      Story.call(Provider.steerTurn, { threadId: t1, text: /Ask for a late slot/ }),
      Story.succeed(Provider.steerTurn),
      Story.runs(t1, ["running", "cancelled"]),
      keepsPhone(t1, "promoted", "Ask for a late slot"),
    );
  });

  it.effect("on the first message in a forked thread", () => {
    const parent = Thread.ref("sender-fork-parent");
    const child = Thread.ref("sender-fork-child");
    return story(
      Story.runningTurn(parent, "Book the venue"),
      Story.emit(Provider.turnCompleted(parent)),
      Story.when(Thread.fork(parent, child, { title: "Another city" })),
      Story.when(fromPhone(Thread.send(child, "Try another city"))),
      Story.call(Provider.forkThread, { threadId: child }),
      Story.succeed(Provider.forkThread),
      Story.turnStarts(child, /Try another city/),
      keepsPhone(child, "forked thread's first", "Try another city"),
    );
  });
});
