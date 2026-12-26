import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ForkInboxRow } from "@t3tools/contracts/forkInboxList";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import { forkToday } from "./forkToday.ts";
import { createForkInboxListAtoms, forkInboxStanding, viewForkInbox } from "./forkInboxAtoms.ts";
import { type ForkInboxBriefingEntry, forkInboxStopsAround } from "./forkInboxBriefings.ts";
import { type ForkInboxEntry, forkInboxNeighbors, forkInboxVersionId } from "./forkInboxList.ts";

const NOW = Date.parse("2027-01-11T12:00:00");
const row = (key: string, facts: Partial<ForkInboxRow> = {}): ForkInboxRow => ({
  key,
  threadId: ThreadId.make("bot"),
  botId: "bot",
  type: "question",
  title: key,
  category: "decision",
  createdAt: "2027-01-01T12:00:00.000Z",
  ...facts,
});

type Read = "answered" | "loading" | "failed" | readonly ForkInboxRow[];
type Machine = { readonly read: Read; readonly connection?: string; readonly enabled?: boolean };

const query = (read: Read) =>
  Atom.make(
    read === "loading"
      ? AsyncResult.initial(true)
      : read === "failed"
        ? AsyncResult.failure(Cause.die("Unknown request tag: fork.inbox.list"))
        : AsyncResult.success({ rows: read === "answered" ? [] : read, updates: [], more: 0 }),
  );

function inbox(machines: Readonly<Record<string, Machine>>) {
  const registry = AtomRegistry.make();
  const lists = new Map(Object.entries(machines).map(([id, { read }]) => [id, query(read)]));
  const atoms = createForkInboxListAtoms({
    queries: {
      inboxList: ({ environmentId }: { environmentId: string }) => lists.get(environmentId)!,
    } as never,
    machinesAtom: Atom.make(
      Object.entries(machines).map(([id, { connection, enabled }]) => ({
        environmentId: EnvironmentId.make(id),
        environmentLabel: id,
        connectionState: connection ?? "connected",
        isEnabled: enabled ?? true,
      })),
    ) as never,
    shellsAtom: Atom.make([]),
  });
  return viewForkInbox(registry.get(atoms.inboxAtom), new Set(), NOW);
}

it("calls itself clear only once every machine has answered", () => {
  const standing = (machines: Readonly<Record<string, Machine>>) =>
    forkInboxStanding(inbox(machines));
  expect(standing({ mini: { read: "answered" }, m5: { read: "answered" } })).toBe("clear");
  expect(standing({ mini: { read: "answered" }, m5: { read: "loading" } })).toBe("loading");
  // A server from before the list fails the read.
  expect(standing({ old: { read: "failed" } })).toBe("unreached");
  // A machine the user switched off is not waited for.
  expect(standing({ mini: { read: "answered" }, off: { read: "loading", enabled: false } })).toBe(
    "clear",
  );
  // An empty list read before the connection dropped says nothing about now.
  const dropped = inbox({
    mini: { read: "answered" },
    m5: { read: "answered", connection: "offline" },
  });
  expect(forkInboxStanding(dropped)).toBe("unreached");
  expect(dropped.reach.unreached).toMatchObject([{ label: "m5" }]);
  // What the others show stays, beside the machine that is missing.
  const partly = inbox({ mini: { read: [row("a")] }, m5: { read: "failed" } });
  expect(forkInboxStanding(partly)).toBe("open");
  expect(partly.reach.unreached).toHaveLength(1);
});

it("steps through the list without skipping", () => {
  const { open } = inbox({
    mini: {
      read: [
        row("whenever"),
        row("today", { due: "2027-01-11" }),
        row("week", { due: "2027-01-13" }),
      ],
    },
  });
  const [today, week, whenever] = open as [ForkInboxEntry, ForkInboxEntry, ForkInboxEntry];
  expect(open.map(({ key }) => key)).toEqual(["today", "week", "whenever"]);
  expect(forkInboxNeighbors(open, week)).toEqual({ previous: today, next: whenever });
  expect(forkInboxNeighbors(open, today).previous).toBeUndefined();
  // Nothing below the last one: it never wraps to what the user passed over.
  expect(forkInboxNeighbors(open, whenever)).toEqual({ previous: week, next: undefined });
  expect(forkInboxNeighbors([week, whenever], today)).toEqual({ previous: undefined, next: week });
  // One closed from elsewhere gives way to the one below it, not to the top.
  expect(forkInboxNeighbors([today, whenever], week, 1)).toEqual({
    previous: today,
    next: whenever,
  });
  // Closing one version leaves the next version of the same entry in the list.
  const data = {
    entries: [{ ...week, version: "2" }],
    updates: [],
    briefings: [],
    more: 0,
    reach: { pending: false, unreached: [] },
  };
  const closed = new Set([forkInboxVersionId({ ...week, version: "1" })]);
  expect(viewForkInbox(data, closed, NOW).open).toHaveLength(1);
});

it("goes on from the requests to the reports, and never back to the top", () => {
  const entry = (key: string): ForkInboxEntry => ({
    ...row(key),
    environmentId: EnvironmentId.make("mini"),
  });
  const report = (id: string): ForkInboxBriefingEntry => ({
    environmentId: EnvironmentId.make("mini"),
    threadId: ThreadId.make("bot"),
    botId: "bot",
    id,
    report: id,
    takeaway: "",
    attachmentId: `${id}-html`,
    height: 900,
    at: "2027-01-01T12:00:00.000Z",
  });
  const [first, last] = [entry("first"), entry("last")];
  const [newer, older] = [report("newer"), report("older")];
  const around = (stop: ForkInboxEntry | ForkInboxBriefingEntry) =>
    forkInboxStopsAround([first, last], [newer, older], stop);
  expect(around(first)).toEqual({ previous: undefined, next: last });
  expect(around(last)).toEqual({ previous: first, next: newer });
  expect(around(newer)).toEqual({ previous: last, next: older });
  expect(around(older)).toEqual({ previous: newer, next: undefined });
  // Closed already, the last request still leads down.
  expect(forkInboxStopsAround([first], [newer], last, 1).next).toBe(newer);
  // A report finished elsewhere leads back to the unread ones.
  expect(around(report("gone"))).toEqual({ previous: undefined, next: newer });
});

it("keeps Today links on the publishing machine, follows the item and only crosses off confirmed answers", () => {
  const view = inbox({
    mini: { read: [row("hold")] },
    m5: { read: [row("next", { itemId: "hold" })] },
  });
  const environmentId = EnvironmentId.make("m5");
  const ref = { threadId: ThreadId.make("bot"), key: "hold" };
  const issue = {
    threadId: ThreadId.make("chief"),
    botId: "chief",
    environmentId,
    day: "2027-01-11",
    timeZone: "UTC",
    at: "2027-01-11T08:00:00Z",
    headline: "Your morning",
    closed: [],
    lines: [
      {
        id: "check",
        section: "priority" as const,
        title: "Make a call",
        project: "Festival",
        why: "The hold expires",
        links: [ref],
      },
    ],
  };
  const today = { ...view, nowMs: Date.parse("2027-01-11T12:00:00Z"), issues: [issue] };
  const page = forkToday(today, "projects");
  expect(page.sections[0]?.lines[0]?.entries.map((e) => e.key)).toEqual(["next"]);
  const missing = { ...today, open: today.open.filter((e) => e.environmentId !== environmentId) };
  expect(forkToday(missing, "overview").sections[0]?.lines[0]).toMatchObject({
    done: false,
    missing: 1,
  });
  expect(
    forkToday({ ...missing, issues: [{ ...issue, closed: [ref] }] }, "overview").sections[0]
      ?.lines[0],
  ).toMatchObject({ done: true, missing: 0 });
  expect(
    forkToday({ ...today, nowMs: Date.parse("2027-01-12T00:00:00Z") }, "overview").source,
  ).toBeUndefined();
});
