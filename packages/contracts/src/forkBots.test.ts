import * as DateTime from "effect/DateTime";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  type ForkBotItem,
  ForkBotItems,
  ForkBotReportedItems,
  forkBotItemDueMs,
  isForkBotAskItem,
  forkBotReport,
  forkBotShellReport,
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
