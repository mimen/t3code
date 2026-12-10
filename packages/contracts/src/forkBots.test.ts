import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  type ForkBotItem,
  ForkBotItems,
  ForkBotReportedItems,
  forkBotDueNow,
  forkBotItemDueMs,
  forkBotOpenAsks,
  isForkBotAskItem,
  isForkBotItemSnoozed,
  forkBotReport,
  forkBotShellReport,
  forkBotSnoozeItem,
} from "./forkBots.ts";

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

const decodeReported = Schema.decodeUnknownResult(ForkBotReportedItems);
const decodeStored = Schema.decodeUnknownSync(ForkBotItems);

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

  it("takes a decide only with its question, context and options, and a do without them", () => {
    expect(
      Result.isSuccess(decodeReported([ask, { id: "DO-1", kind: "do", summary: "Call Sam" }])),
    ).toBe(true);
    const bare = decodeReported([{ id: "ADS-4", kind: "decide", summary: "Lock the lineup" }]);
    expect(Result.isFailure(bare) && String(bare.failure)).toContain("A `decide` needs");
    expect(Result.isFailure(decodeReported([{ ...ask, options: ask.options.slice(0, 1) }]))).toBe(
      true,
    );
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
  const snoozedIds = (report: typeof reported, nowMs: number) =>
    (report.items ?? []).filter((entry) => isForkBotItemSnoozed(entry, nowMs)).map((e) => e.id);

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

  it("is the user's to set: a report cannot snooze, and only a logged decide can be", () => {
    const sent = forkBotReport(
      { ...status, items: [{ ...item("A", "decide"), snoozedUntil: WAKE }] },
      NOW,
    );
    expect(sent.items?.[0]).not.toHaveProperty("snoozedUntil");
    expect(forkBotSnoozeItem(reported, { itemId: "C", snoozedUntil: WAKE }, NOW)).toBe(reported);
    expect(forkBotSnoozeItem(reported, { itemId: "Z", snoozedUntil: WAKE }, NOW)).toBe(reported);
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
