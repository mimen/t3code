import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { EnvironmentId, MessageId, ScheduledTaskId, ThreadId } from "./baseSchemas.ts";
import { OrchestrationV2Command, withMessageSenderNote } from "./orchestrationV2.ts";
import { FORK_BRIEFINGS_KEPT, pastForkBriefings, unreadForkBriefings } from "./forkBriefings.ts";
import {
  acknowledgeForkBotUpdates,
  type ForkBotItem,
  ForkBotItems,
  type ForkBotReport,
  ForkBotReportedItems,
  forkBotDueNow,
  forkBotItemDueMs,
  forkBotOpenAsks,
  forkBotOpenTasks,
  isForkBotAskItem,
  isForkBotChatMessage,
  isForkBotItemSnoozed,
  forkBotReport,
  forkBotResolution,
  resolveForkBotItems,
  forkBotShellReport,
  forkBotSnoozeItem,
  forkBotWireReport,
} from "./forkBots.ts";

describe("isForkBotChatMessage", () => {
  const typed = { id: MessageId.make("m1"), createdBy: "user", text: "Any news?" } as const;

  it("counts what the user typed", () => {
    for (const text of ["Any news?", "", "here you go", "Re: the 3 drafts", "/goal ship it"])
      expect(isForkBotChatMessage({ ...typed, text }), text).toBe(true);
  });

  it("counts no schedule, wake, agent, answer or check-in", () => {
    const others = {
      agent: { createdBy: "agent" },
      schedule: { scheduledTaskId: ScheduledTaskId.make("nightly") },
      bot: { senderThreadId: ThreadId.make("finance") },
      wake: { notification: {} },
      "delegated result": { delegatedCompletion: {} },
      "Inbox answer": { id: MessageId.make("async-answer:fork:inbox:1") },
      "report answer": { forkBotResolutions: [] },
      "older report answer": { text: "ADS-3: Ship it" },
      "older dated answer": { text: "AR-1204-2: Hold" },
      "draft note": { text: "Draft to Lee (Slack) — do not send yet: ask about Friday" },
      "check-in": { text: "/here" },
      "Codex check-in": { text: "$here invoices" },
      questions: { text: "/q" },
      compaction: { text: "/compact" },
    } as const;
    for (const [name, other] of Object.entries(others))
      expect(isForkBotChatMessage({ ...typed, ...other }), name).toBe(false);
  });
});

it("keeps nonhuman check-ins attributed while preserving human commands", () => {
  const agent = { createdBy: "agent", creationSource: "mcp" } as const;
  const human = { createdBy: "user", creationSource: "web" } as const;
  const linkedSender = {
    environmentId: EnvironmentId.make("remote"),
    threadId: ThreadId.make("finance"),
    title: "Finance",
  };
  const scheduled = { ...human, scheduledTaskId: ScheduledTaskId.make("nightly") };
  const sender = { ...agent, senderThreadId: ThreadId.make("finance") };
  const system = { createdBy: "system", creationSource: "server" } as const;
  for (const text of ["/here", "  $HERE invoices", "/Here\nreceipts"]) {
    expect(withMessageSenderNote(human, text)).toBe(text);
    expect(withMessageSenderNote(system, text)).toContain("not a user check-in");
    expect(withMessageSenderNote({ ...human, linkedSender }, text)).toContain(
      "not a user check-in",
    );
    for (const source of [sender, { ...agent, linkedSender }, scheduled, agent]) {
      expect(withMessageSenderNote(source, text)).toBe(
        withMessageSenderNote(source, "") + "\n\n" + text,
      );
    }
  }
  expect(withMessageSenderNote(sender, "/here-after")).toBe("/here-after");
});

const NOW = DateTime.makeUnsafe("2026-12-03T12:00:00.000Z");
const item = (id: string, kind: ForkBotItem["kind"], due?: string): ForkBotItem => ({
  id,
  kind,
  summary: id,
  ...(due === undefined ? {} : { due }),
});

describe("forkBotReport", () => {
  it("reads asks, owed and due from the items when it has them", () => {
    const report = forkBotReport(
      {
        asks: 9,
        owed: 9,
        due: false,
        status: "Three for you",
        items: [item("A", "decide"), item("B", "do", "2026-12-05T10:00:00Z"), item("C", "do")],
      },
      NOW,
    );
    expect(report).toMatchObject({ asks: 1, owed: 2, due: true });
    expect(forkBotShellReport(report)).not.toHaveProperty("items");
  });

  it("keeps a count-only report as sent, and calls a later date not due", () => {
    expect(forkBotReport({ asks: 2, owed: 1, due: true, status: "" }, NOW)).toMatchObject({
      asks: 2,
      owed: 1,
      due: true,
    });
    expect(
      forkBotReport(
        { asks: 0, due: false, status: "", items: [item("A", "do", "2026-12-09")] },
        NOW,
      ).due,
    ).toBe(false);
    // Due at the end of Dec 4: 36 hours out, so within 48.
    expect(
      forkBotReport(
        { asks: 0, due: false, status: "", items: [item("A", "do", "2026-12-04")] },
        NOW,
      ).due,
    ).toBe(true);
  });

  it("ends a bare due date at the end of that local day, not the UTC day", () => {
    const localEnd = DateTime.toEpochMillis(
      DateTime.makeZonedUnsafe("2026-12-05T23:59:59.999", {
        timeZone: DateTime.zoneMakeLocal(),
        adjustForTimeZone: true,
      }),
    );
    expect(forkBotItemDueMs("2026-12-05")).toBe(localEnd);
    const utcEnd = Date.parse("2026-12-05T23:59:59.999Z");
    if (localEnd !== utcEnd) {
      expect(forkBotItemDueMs("2026-12-05")).not.toBe(utcEnd);
    }
  });
});

const decodeCommand = Schema.decodeSync(OrchestrationV2Command);
const decodeReported = Schema.decodeUnknownResult(ForkBotReportedItems);
const decodeStored = Schema.decodeUnknownSync(ForkBotItems);

describe("briefings", () => {
  it("keeps Today through other reports, off thread updates, and retracts it explicitly", () => {
    const status = { asks: 0, due: false, status: "Running" };
    const today = { day: "2026-12-03", timeZone: "UTC", headline: "Clear morning", lines: [] };
    const command = decodeCommand({
      type: "thread.bot.report",
      commandId: "publish-today",
      threadId: "briefing",
      ...status,
      today,
    });
    if (command.type !== "thread.bot.report") throw new Error("Expected a bot report");
    const sent = forkBotReport(command, NOW);
    const later = forkBotReport(status, DateTime.add(NOW, { hours: 2 }), sent);
    expect(later.today).toEqual({ ...today, at: DateTime.formatIso(NOW) });
    expect(forkBotShellReport(later)).not.toHaveProperty("today");
    expect(forkBotWireReport(later)).not.toHaveProperty("today");
    expect(forkBotReport({ ...status, today: null }, NOW, later)).not.toHaveProperty("today");
  });

  const at = (day: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, day));
  const issue = (page: string, report = "AI plan usage") => ({
    report,
    takeaway: `See ${page}`,
    attachmentId: page,
    height: 900,
  });
  const send = (
    previous: ReturnType<typeof forkBotReport> | null,
    day: number,
    ...briefings: ReturnType<typeof issue>[]
  ) => forkBotReport({ asks: 0, status: "Sent", due: false, briefings }, at(day), previous);
  const pages = (briefings: ReturnType<typeof unreadForkBriefings>) =>
    briefings.map(({ attachmentId }) => attachmentId);

  it("keeps only the newest issue of a series unread, and counts it on the wire", () => {
    const first = send(null, 1, issue("mon"), issue("charges", "Renewals"));
    const second = send(first, 4, issue("thu"));
    expect(pages(unreadForkBriefings(second.briefings))).toEqual(["thu", "charges"]);
    expect(pages(pastForkBriefings(second.briefings))).toEqual(["mon"]);
    for (const report of [forkBotShellReport(second), forkBotWireReport(second)]) {
      expect(report.briefingCount).toBe(2);
      expect(report).not.toHaveProperty("briefings");
    }
  });

  it("does not bring a finished issue back when its bot sends it again", () => {
    const sent = send(null, 1, issue("mon"));
    const { id } = sent.briefings![0]!;
    const done = acknowledgeForkBotUpdates(sent, [id], at(2));
    expect(done.briefings).toEqual([{ ...sent.briefings![0], doneAt: "2026-12-02T00:00:00.000Z" }]);
    expect(acknowledgeForkBotUpdates(done, [id], at(3))).toBe(done);
    const again = send(done, 3, issue("mon"));
    expect(again.briefings).toEqual(done.briefings);
    expect(forkBotShellReport(again)).not.toHaveProperty("briefingCount");
    // A run with nothing to send keeps what was there.
    expect(send(again, 4).briefings).toEqual(done.briefings);
  });

  it("changes only the questions of an issue sent again, and keeps what a dropped one said", () => {
    const linked = (...requests: string[]) => ({ ...issue("mon"), requests });
    const ask = (id: string, summary = id) => ({ id, kind: "decide" as const, summary });
    const report = (previous: ForkBotReport | null, day: number, items: ForkBotItem[], page = {}) =>
      forkBotReport(
        { asks: 0, status: "", due: false, items, briefings: [{ ...issue("mon"), ...page }] },
        at(day),
        previous,
      );
    const sent = report(null, 1, [ask("a"), ask("b"), ask("c")], linked("a", "b"));
    const done = acknowledgeForkBotUpdates(sent, [sent.briefings![0]!.id], at(2));
    expect(report(done, 3, [ask("a"), ask("b")]).briefings).toEqual(done.briefings);
    // `c` was in no report, so nothing needs what it said.
    expect(report(done, 3, [ask("a"), ask("b")])).not.toHaveProperty("withdrawnItems");
    const fewer = report(done, 3, [ask("b", "reworded")], linked("b"));
    expect(fewer.briefings).toEqual([{ ...done.briefings![0], requests: ["b"] }]);
    const dropped = report(fewer, 4, []);
    expect(dropped.withdrawnItems).toMatchObject([{ item: { id: "b", summary: "reworded" } }]);
    expect(forkBotShellReport(dropped)).not.toHaveProperty("withdrawnItems");
    expect(report(dropped, 5, [], linked()).briefings![0]).not.toHaveProperty("requests");
  });

  it("drops the oldest issue of a full series and nothing of the others", () => {
    let report = send(null, 1, issue("charges", "Renewals"));
    for (let n = 0; n <= FORK_BRIEFINGS_KEPT; n++) report = send(report, 2, issue(`page-${n}`));
    const kept = pages(report.briefings!);
    expect(kept).toHaveLength(FORK_BRIEFINGS_KEPT + 1);
    expect(kept.slice(0, 2)).toEqual(["charges", "page-1"]);
  });
});

describe("decide items", () => {
  const ask = {
    id: "ADS-3",
    kind: "decide",
    summary: "Raise the UW27 ad budget?",
    question: "Raise the UW27 ad budget to $400 for the last week?",
    context: "Sales are **20% behind** last year with 9 days left.",
    options: [
      { label: "Raise to $400 (Recommended)", description: "Matches last year's final push." },
      { label: "Keep $250", description: "Holds spend; risks a soft last week." },
    ],
  };

  it("requires context for newly reported tasks and full choices for decisions", () => {
    const task = { id: "DO-1", kind: "do", summary: "Call Sam" };
    expect(Result.isFailure(decodeReported([task]))).toBe(true);
    expect(
      Result.isSuccess(
        decodeReported([
          ask,
          { ...task, context: "Confirm the load-in time with Sam and send the confirmed time." },
        ]),
      ),
    ).toBe(true);
    const bare = decodeReported([{ id: "ADS-4", kind: "decide", summary: "Lock the lineup" }]);
    expect(Result.isFailure(bare) && String(bare.failure)).toContain("A `decide` needs");
    expect(Result.isFailure(decodeReported([{ ...ask, options: ask.options.slice(0, 1) }]))).toBe(
      true,
    );
  });

  it("rejects a due date that is not on the calendar instead of rolling it into the next month", () => {
    const task = { id: "DO-1", kind: "do", summary: "Call Sam", context: "Confirm load-in." };
    for (const due of ["2026-02-31", "2026-04-31T10:00:00Z"]) {
      expect(Result.isFailure(decodeReported([{ ...ask, due }]))).toBe(true);
      expect(Result.isFailure(decodeReported([{ ...task, due }]))).toBe(true);
    }
    expect(Result.isSuccess(decodeReported([{ ...task, due: "2028-02-29" }]))).toBe(true);
    // Reports already stored keep reading.
    expect(decodeStored([{ ...task, due: "2026-02-31" }])[0]?.due).toBe("2026-02-31");
  });

  it("still reads decides logged before they carried a question, and tells them apart", () => {
    const stored = decodeStored([
      ask,
      { id: "OLD-1", kind: "decide", summary: "Go through the interview thread" },
      { id: "DO-1", kind: "do", summary: "Call Sam" },
    ]);
    expect(stored.filter(isForkBotAskItem).map((entry) => entry.id)).toEqual(["ADS-3"]);
  });
});

describe("snoozing an ask", () => {
  const WAKE = "2026-12-04T09:00:00.000Z";
  const at = (iso: string) => Date.parse(iso);
  const LATER = DateTime.makeUnsafe("2026-12-03T18:00:00.000Z");
  const status = { asks: 0, due: false, status: "" };
  const reported = forkBotReport(
    { ...status, items: [item("A", "decide", "2026-12-04"), item("B", "decide"), item("C", "do")] },
    NOW,
  );
  const snoozed = forkBotSnoozeItem(reported, { itemId: "A", snoozedUntil: WAKE }, NOW);
  it("dates a link when added, retains it through edits and stops following on explicit unlink", () => {
    const original = item("A", "decide");
    const linked = { ...original, replyConversationId: "j57sk123abc45d67e89fg012h3ij456k" };
    const first = forkBotReport({ ...status, items: [linked] }, NOW);
    const next = forkBotReport({ ...status, items: [original] }, LATER, first);
    expect(next.items![0]).toMatchObject({
      replyConversationId: linked.replyConversationId,
      replySince: DateTime.toEpochMillis(NOW),
    });
    const unlinked = forkBotReport(
      { ...status, items: [{ ...original, replyConversationId: null }] },
      LATER,
      next,
    );
    expect(unlinked.items![0]).not.toHaveProperty("replyConversationId");
    expect(
      forkBotReport({ ...status, items: [linked] }, LATER, reported).items![0]?.replySince,
    ).toBe(DateTime.toEpochMillis(LATER));
  });
  const snoozedIds = (report: typeof reported, nowMs: number) =>
    (report.items ?? []).filter((entry) => isForkBotItemSnoozed(entry, nowMs)).map((e) => e.id);

  it("keeps a resolved decision closed when only its report summary changes", () => {
    const card = {
      ...item("A", "decide"),
      quiet: true as const,
      question: "Which cut?",
      context: "The intro differs.",
      options: [
        { label: "Long", description: "Solo" },
        { label: "Short", description: "Radio" },
      ],
    };
    const before = forkBotReport({ ...status, items: [card] }, NOW);
    const closed = resolveForkBotItems(before, [forkBotResolution(card)], NOW)!;
    const next = { ...card, summary: "Choose the release version" };
    expect(forkBotReport({ ...status, items: [next] }, LATER, closed).items).toEqual([]);
    expect(
      forkBotReport(
        { ...status, items: [{ ...next, context: "Both edits now have a new solo." }] },
        LATER,
        closed,
      ).items,
    ).toHaveLength(1);
    // Phones from before pictures work the revision out without them, and must still answer.
    const [long, short] = card.options;
    const pictured = { ...card, options: [{ ...long!, preview: "![Long](/long.png)" }, short!] };
    expect(forkBotResolution(pictured)).toEqual(forkBotResolution(card));
    expect(forkBotReport({ ...status, items: [pictured] }, LATER, closed).items).toHaveLength(1);
  });

  it("rejects stale batches atomically and permits fresh decisions under reused IDs", () => {
    const [ask, other, task] = reported.items!.map(forkBotResolution);
    expect(resolveForkBotItems(snoozed, [ask!, ask!], NOW)).toBeUndefined();
    expect(
      resolveForkBotItems(snoozed, [ask!, { ...other!, revision: "stale" }], NOW),
    ).toBeUndefined();
    const remaining = resolveForkBotItems(snoozed, [ask!, task!], NOW)!;
    expect(remaining.items?.map((i) => i.id)).toEqual(["B"]);
    expect(forkBotShellReport(remaining)).toEqual({
      ...status,
      asks: 1,
      reportedAt: reported.reportedAt,
    });
    const updated = forkBotReport(
      {
        ...status,
        items: [
          { ...item("A", "decide"), summary: "A revised" },
          { ...item("C", "do"), summary: "Still waiting", context: "Call before **noon**." },
          item("D", "do"),
        ],
      },
      LATER,
      remaining,
    );
    expect(updated.items?.map((i) => i.id)).toEqual(["A", "D"]);
    expect(updated.owed).toBe(1);
    expect(resolveForkBotItems(updated, [ask!], LATER)).toBeUndefined();
  });
  it("hides the ask until its time, on every count a client reads, and brings it back after", () => {
    expect(snoozedIds(snoozed, at("2026-12-03T12:00:00Z"))).toEqual(["A"]);
    // The thread list carries no items, so the counts have to hold on the shell report alone.
    const shell = forkBotShellReport(snoozed);
    expect(shell).not.toHaveProperty("items");
    expect(forkBotOpenAsks(shell, at("2026-12-03T12:00:00Z"))).toBe(1);
    expect(forkBotDueNow(shell, at("2026-12-03T12:00:00Z"))).toBe(false);
    expect(shell.owed).toBe(1);

    expect(snoozedIds(snoozed, at(WAKE))).toEqual([]);
    expect(forkBotOpenAsks(shell, at(WAKE))).toBe(2);
    expect(forkBotDueNow(shell, at(WAKE))).toBe(true);
  });

  it("leaves the count alone before any snooze, and on a report stored without the field", () => {
    expect(forkBotOpenAsks(reported, at("2026-12-03T12:00:00Z"))).toBe(2);
    expect(forkBotDueNow(reported, at("2026-12-03T12:00:00Z"))).toBe(true);
    expect(reported).not.toHaveProperty("snoozes");
  });

  it("follows its item through a bot's next report, even with a new question", () => {
    const resent = forkBotReport(
      {
        ...status,
        items: [
          { ...item("A", "decide"), summary: "Asked another way" },
          item("B", "decide"),
          item("D", "decide"),
        ],
      },
      LATER,
      snoozed,
    );
    expect(snoozedIds(resent, DateTime.toEpochMillis(LATER))).toEqual(["A"]);
    expect(resent.items?.[0]).toMatchObject({ summary: "Asked another way", snoozedUntil: WAKE });
    expect(forkBotOpenAsks(resent, DateTime.toEpochMillis(LATER))).toBe(2);
  });

  it("ends when the bot drops the item, and does not come back with the id", () => {
    const dropped = forkBotReport({ ...status, items: [item("B", "decide")] }, LATER, snoozed);
    expect(dropped).not.toHaveProperty("snoozes");
    const again = forkBotReport(
      { ...status, items: [item("A", "decide"), item("B", "decide")] },
      LATER,
      dropped,
    );
    expect(forkBotOpenAsks(again, DateTime.toEpochMillis(LATER))).toBe(2);
  });

  it("is the user's to set: a report cannot snooze, and only a logged item can be", () => {
    const sent = forkBotReport(
      { ...status, items: [{ ...item("A", "decide"), snoozedUntil: WAKE }] },
      NOW,
    );
    expect(sent.items?.[0]).not.toHaveProperty("snoozedUntil");

    expect(forkBotSnoozeItem(reported, { itemId: "Z", snoozedUntil: WAKE }, NOW)).toBe(reported);
  });

  it("keeps task and decision counts independent through rewrites, early wake and expiry", () => {
    const now = DateTime.toEpochMillis(LATER);
    const both = forkBotSnoozeItem(snoozed, { itemId: "C", snoozedUntil: WAKE }, NOW);
    const updated = forkBotReport(
      {
        ...status,
        items: [
          item("A", "decide"),
          item("B", "decide"),
          { ...item("C", "do", "2026-12-04"), manualAuth: true },
        ],
      },
      LATER,
      both,
    );
    expect(snoozedIds(updated, now)).toEqual(["A", "C"]);
    const shell = forkBotShellReport(updated);
    expect(forkBotOpenAsks(shell, now)).toBe(1);
    expect(forkBotOpenTasks(shell, now)).toBe(0);
    expect(forkBotDueNow(shell, now)).toBe(false);
    expect(forkBotOpenTasks(shell, at(WAKE))).toBe(1);
    expect(forkBotDueNow(shell, at(WAKE))).toBe(true);
    const awake = forkBotSnoozeItem(updated, { itemId: "C", snoozedUntil: null }, LATER);
    expect(snoozedIds(awake, now)).toEqual(["A"]);
    expect(forkBotOpenTasks(awake, now)).toBe(1);
  });

  it("wakes early with null, and treats a time already past as awake", () => {
    const woken = forkBotSnoozeItem(snoozed, { itemId: "A", snoozedUntil: null }, NOW);
    expect(woken).toEqual(reported);
    const past = forkBotSnoozeItem(
      reported,
      { itemId: "A", snoozedUntil: "2026-12-03T11:00:00.000Z" },
      NOW,
    );
    expect(past).toEqual(reported);
  });
});
