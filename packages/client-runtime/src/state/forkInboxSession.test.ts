import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  createForkInboxSession,
  type ForkInboxOutcome,
  type ForkInboxSavedSubmission,
} from "./forkInboxSession.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const SENT: ForkInboxOutcome = { type: "sent" };

it("sends each answer once, takes back the last, and returns what did not go out", async () => {
  const sent: string[] = [];
  const registry = AtomRegistry.make();
  const session = createForkInboxSession({ registry, windowMs: 1_000 });
  const read = () => registry.get(session.stateAtom);
  const submit = (id: string, outcome: ForkInboxOutcome = SENT) =>
    session.submit({
      kind: "answer",
      label: id,
      closes: [id],
      dispatch: async () => {
        sent.push(id);
        return outcome;
      },
    });

  submit("kept");
  submit("undone");
  expect([...read().closed]).toEqual(["kept", "undone"]);
  expect(session.undoLatest()).toBe(true);
  expect(read()).toMatchObject({ returned: "undone" });
  submit("refused", { type: "refused", error: "This request changed or closed." });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sent).toEqual(["kept", "refused"]);
  expect([...read().closed]).toEqual([]);
  expect(read().errors.get("refused")).toBe("This request changed or closed.");
  // Only an undo changes what is open to read.
  expect(read().returned).toBeNull();
  expect(session.undoLatest()).toBe(false);

  submit("leaving");
  session.flush();
  session.flush();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sent).toEqual(["kept", "refused", "leaving"]);
  // Without a place to keep it, one that found no connection comes back with the reason.
  submit("offline", { type: "unreached", error: "Not connected." });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(read().errors.get("offline")).toBe("Not connected.");
});

/** A phone: a disk that outlives the app, a connection that comes and goes, a server that counts. */
function phone() {
  let disk: readonly ForkInboxSavedSubmission<string>[] = [];
  const network = { up: true, drops: false, open: new Set<string>() };
  const done: string[] = [];
  const attempts: string[] = [];
  const start = () => {
    const registry = AtomRegistry.make();
    let alive = true;
    const dispatch = async (job: string): Promise<ForkInboxOutcome> => {
      attempts.push(job);
      if (!network.up) return { type: "unreached", error: "Not connected." };
      // The server knows a repeated command and answers it from its receipt.
      if (!done.includes(job)) done.push(job);
      network.open.delete(job);
      return network.drops ? { type: "unknown", error: "Connection lost." } : SENT;
    };
    const session = createForkInboxSession<string>({
      registry,
      windowMs: 1_000,
      holding: {
        save: async (submissions) => {
          if (alive) disk = submissions;
        },
        reachable: () => network.up,
        replay: dispatch,
        stillOpen: (closes) => closes.some((id) => network.open.has(id)),
        retryMs: 5_000,
      },
    });
    return {
      session,
      state: () => registry.get(session.stateAtom),
      answer: (job: string) => {
        network.open.add(job);
        session.submit({
          kind: "answer",
          label: job,
          closes: [job],
          job,
          dispatch: () => dispatch(job),
        });
      },
      type: (job: string) =>
        session.submit({
          kind: "reply",
          label: job,
          closes: [],
          job,
          message: { about: "item", messageId: job, text: job, at: "2027-01-01T12:00:00.000Z" },
          dispatch: () => dispatch(job),
        }),
      words: () => registry.get(session.stateAtom).outgoing.map(({ text, phase }) => [text, phase]),
      /** The system ends the app: nothing it had in memory happens any more. */
      kill: () => {
        alive = false;
        vi.clearAllTimers();
      },
    };
  };
  return { start, network, done, attempts, disk: () => disk };
}

it("sends what the app was closed on at the next start, and only once", async () => {
  const device = phone();
  const first = device.start();
  first.answer("a");
  await vi.advanceTimersByTimeAsync(200);
  first.kill();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(device.done).toEqual([]);

  const second = device.start();
  second.session.restore(device.disk());
  expect([...second.state().closed]).toEqual(["a"]);
  await vi.advanceTimersByTimeAsync(0);
  expect(device.done).toEqual(["a"]);
  expect(device.disk()).toEqual([]);
  device.start().session.restore(device.disk());
  await vi.advanceTimersByTimeAsync(20_000);
  expect(device.attempts).toEqual(["a"]);
});

it("keeps an answer through a lost connection, and can still take back one that never left", async () => {
  const device = phone();
  const app = device.start();
  device.network.up = false;
  app.answer("a");
  app.answer("b");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(device.attempts).toEqual([]);
  expect(app.state().pending).toEqual([
    expect.objectContaining({ label: "a", held: true }),
    expect.objectContaining({ label: "b", held: true }),
  ]);
  expect([...app.state().closed]).toEqual(["a", "b"]);
  expect(app.session.undoLatest()).toBe(true);
  device.network.up = true;
  app.session.resume();
  await vi.advanceTimersByTimeAsync(0);
  expect(device.done).toEqual(["a"]);
  expect(app.state().pending).toEqual([]);
});

it("repeats an answer whose reply was lost as the same command, and never offers to undo it", async () => {
  const device = phone();
  const app = device.start();
  device.network.drops = true;
  app.answer("a");
  await vi.advanceTimersByTimeAsync(1_000);
  expect(app.state().pending).toEqual([]);
  expect(app.session.undoLatest()).toBe(false);
  expect(device.disk()).toMatchObject([{ job: "a", attempted: true }]);
  device.network.drops = false;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(device.attempts).toEqual(["a", "a"]);
  expect(device.done).toEqual(["a"]);
  expect(device.disk()).toEqual([]);
  expect(app.state().errors.size).toBe(0);
});

it("sends typed words once however the connection and the app behave, and shows them all along", async () => {
  const device = phone();
  const first = device.start();
  device.network.up = false;
  first.type("offer another show");
  expect(first.words()).toEqual([["offer another show", "held"]]);
  // Nothing about the item closes, and the answer's Undo stays with answers.
  expect(first.state()).toMatchObject({ closed: new Set(), pending: [] });
  expect(first.session.undoLatest()).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  first.kill();

  const second = device.start();
  second.session.restore(device.disk());
  expect(second.words()).toEqual([["offer another show", "held"]]);
  device.network.up = true;
  device.network.drops = true;
  second.session.resume();
  await vi.advanceTimersByTimeAsync(0);
  // The server has it, and the phone does not know. It may only repeat the same command.
  expect(second.state().outgoing[0]?.editable).toBe(false);
  device.network.drops = false;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(device.attempts).toEqual(["offer another show", "offer another show"]);
  expect(device.done).toEqual(["offer another show"]);
  expect(second.words()).toEqual([["offer another show", "sent"]]);
  expect(device.disk()).toEqual([]);
});

it("keeps words that were refused for the user to send again or take back", async () => {
  const registry = AtomRegistry.make();
  const session = createForkInboxSession({ registry });
  const outcomes: ForkInboxOutcome[] = [
    { type: "refused", error: "Not allowed." },
    { type: "refused", error: "Not allowed." },
  ];
  const read = () => registry.get(session.stateAtom).outgoing;
  session.submit({
    kind: "reply",
    label: "a",
    closes: [],
    message: { about: "item", messageId: "a", text: "a", at: "2027-01-01T12:00:00.000Z" },
    dispatch: async () => outcomes.shift() ?? SENT,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(read()).toMatchObject([{ phase: "failed", error: "Not allowed.", editable: true }]);
  session.retry(read()[0]!.id);
  await vi.advanceTimersByTimeAsync(0);
  expect(read()).toMatchObject([{ phase: "failed" }]);
  expect(session.recall(read()[0]!.id)).toBe("a");
  expect(read()).toEqual([]);
});

it("does not persist refused messages to disk or auto-replay them on relaunch", async () => {
  const device = phone();
  const first = device.start();
  const saved: Array<readonly ForkInboxSavedSubmission<string>[]> = [];
  const registry = AtomRegistry.make();
  let calls = 0;
  const session = createForkInboxSession<string>({
    registry,
    holding: {
      reachable: () => true,
      replay: async () => SENT,
      stillOpen: () => true,
      save: async (entries) => {
        saved.push(entries);
      },
    },
  });
  session.submit({
    kind: "reply",
    label: "a",
    closes: [],
    job: "job-1",
    message: { about: "item", messageId: "m1", text: "hi", at: "2027-01-01T12:00:00.000Z" },
    dispatch: async () => {
      calls += 1;
      return { type: "refused", error: "Already closed." };
    },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toBe(1);
  expect(registry.get(session.stateAtom).outgoing).toMatchObject([{ phase: "failed" }]);
  expect(saved.at(-1)).toEqual([]);
  first.kill();
});
