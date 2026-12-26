// oxlint-disable effecttsgo/global-date -- Snooze parser tests pass fixed UTC instants.
import { describe as suite, expect, it } from "vite-plus/test";
import { defaultSnoozeDayTime, parseNaturalSnooze } from "./forkNaturalSnooze.ts";

// Tue, Dec 22, 2026 at 10:30 PM PST (already Wed, Dec 23 in UTC!)
const LATE_EVENING_PST = new Date("2026-12-23T06:30:00.000Z");
// Tue, Dec 22, 2026 at 2:00 PM PST
const AFTERNOON_PST = new Date("2026-12-22T22:00:00.000Z");
const PST = "America/Los_Angeles";

suite("defaultSnoozeDayTime", () => {
  it("uses 09:00 from the default snooze presets", () => {
    expect(defaultSnoozeDayTime()).toEqual({ hour: 9, minute: 0 });
  });

  it("reuses a customized tomorrow preset hour", () => {
    expect(
      defaultSnoozeDayTime([
        { kind: "after", minutes: 60 },
        { kind: "at", day: "today", time: "18:00" },
        { kind: "at", day: "tomorrow", time: "08:30" },
      ]),
    ).toEqual({ hour: 8, minute: 30 });
  });

  it("falls back to another future-day preset when tomorrow is absent", () => {
    expect(
      defaultSnoozeDayTime([
        { kind: "at", day: "today", time: "19:00" },
        { kind: "at", day: "monday", time: "10:15" },
      ]),
    ).toEqual({ hour: 10, minute: 15 });
  });
});

suite("parseNaturalSnooze", () => {
  it("returns empty for blank input", () => {
    expect(parseNaturalSnooze("", { now: AFTERNOON_PST, timeZone: PST })).toEqual({
      kind: "empty",
    });
    expect(parseNaturalSnooze("   ", { now: AFTERNOON_PST, timeZone: PST })).toEqual({
      kind: "empty",
    });
  });

  it("parses tomorrow with an explicit time in the user's time zone", () => {
    const result = parseNaturalSnooze("tomorrow 9am", {
      now: LATE_EVENING_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "12-hour",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    // In PST it is still Tue Dec 22 10:30 PM, so tomorrow 9am is Wed Dec 23 09:00 PST (17:00Z), not Dec 24.
    expect(result.reading.snoozedUntil).toBe("2026-12-23T17:00:00.000Z");
    expect(result.reading.label).toBe("Wed, Dec 23, 9:00 AM");
  });

  it("applies the default snooze hour for bare weekdays, relative days, and dates", () => {
    const mon = parseNaturalSnooze("mon", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "12-hour",
    });
    expect(mon.kind).toBe("ok");
    if (mon.kind === "ok") {
      expect(mon.reading.snoozedUntil).toBe("2026-12-28T17:00:00.000Z");
      expect(mon.reading.label).toBe("Mon, Dec 28, 9:00 AM");
    }

    const inThreeDays = parseNaturalSnooze("in 3 days", {
      now: LATE_EVENING_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "12-hour",
    });
    expect(inThreeDays.kind).toBe("ok");
    if (inThreeDays.kind === "ok") {
      // Dec 22 + 3 calendar days in PST = Dec 25 9:00 AM PST (17:00Z), not Dec 26.
      expect(inThreeDays.reading.snoozedUntil).toBe("2026-12-25T17:00:00.000Z");
      expect(inThreeDays.reading.label).toBe("Fri, Dec 25, 9:00 AM");
    }

    const janFive = parseNaturalSnooze("jan 5", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "12-hour",
    });
    expect(janFive.kind).toBe("ok");
    if (janFive.kind === "ok") {
      expect(janFive.reading.snoozedUntil).toBe("2027-01-05T17:00:00.000Z");
      expect(janFive.reading.label).toBe("Tue, Jan 5, 2027, 9:00 AM");
    }
  });

  it("honors customized default preset hours for day-only inputs", () => {
    const result = parseNaturalSnooze("mon", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "12-hour",
      presets: [{ kind: "at", day: "tomorrow", time: "08:15" }],
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.reading.snoozedUntil).toBe("2026-12-28T16:15:00.000Z");
    expect(result.reading.label).toBe("Mon, Dec 28, 8:15 AM");
  });

  it("supports 24-hour formatting when configured", () => {
    const result = parseNaturalSnooze("tomorrow 9am", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "24-hour",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.reading.label).toBe("Wed, Dec 23, 09:00");
  });

  it("interprets bare colon times 01:00-06:59 using timestampFormat instead of locale default", () => {
    const morning24 = parseNaturalSnooze("tomorrow 06:00", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "24-hour",
    });
    expect(morning24.kind).toBe("ok");
    if (morning24.kind === "ok") {
      expect(morning24.reading.snoozedUntil).toBe("2026-12-23T14:00:00.000Z");
      expect(morning24.reading.label).toBe("Wed, Dec 23, 06:00");
    }

    const early24 = parseNaturalSnooze("tomorrow 02:30", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "24-hour",
    });
    expect(early24.kind).toBe("ok");
    if (early24.kind === "ok") {
      expect(early24.reading.snoozedUntil).toBe("2026-12-23T10:30:00.000Z");
      expect(early24.reading.label).toBe("Wed, Dec 23, 02:30");
    }

    const evening12 = parseNaturalSnooze("tomorrow 6:00", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "12-hour",
    });
    expect(evening12.kind).toBe("ok");
    if (evening12.kind === "ok") {
      expect(evening12.reading.snoozedUntil).toBe("2026-12-24T02:00:00.000Z");
      expect(evening12.reading.label).toBe("Wed, Dec 23, 6:00 PM");
    }

    const evening12On24Locale = parseNaturalSnooze("tomorrow 5:00", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-GB",
      timestampFormat: "12-hour",
    });
    expect(evening12On24Locale.kind).toBe("ok");
    if (evening12On24Locale.kind === "ok") {
      expect(evening12On24Locale.reading.snoozedUntil).toBe("2026-12-24T01:00:00.000Z");
    }
  });

  it("completes unambiguous half-typed words when partial is true and rejects ambiguous prefixes", () => {
    const nextF = parseNaturalSnooze("next f", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      partial: true,
    });
    expect(nextF.kind).toBe("ok");
    if (nextF.kind === "ok") {
      expect(nextF.reading.snoozedUntil).toBe("2027-01-01T17:00:00.000Z");
    }

    const ambiguousPrefix = parseNaturalSnooze("to", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
      partial: true,
    });
    expect(ambiguousPrefix).toEqual({ kind: "unparseable" });
  });

  it("refuses past times and unparseable text or explicit ranges", () => {
    const yesterday = parseNaturalSnooze("yesterday", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
    });
    expect(yesterday.kind).toBe("past");

    const earlierToday = parseNaturalSnooze("today 9am", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
    });
    expect(earlierToday.kind).toBe("past");

    const nowExact = parseNaturalSnooze("now", {
      now: AFTERNOON_PST,
      timeZone: PST,
      locale: "en-US",
    });
    expect(nowExact.kind).toBe("past");

    expect(parseNaturalSnooze("someday maybe", { now: AFTERNOON_PST, timeZone: PST })).toEqual({
      kind: "unparseable",
    });

    expect(parseNaturalSnooze("dec 24 - dec 28", { now: AFTERNOON_PST, timeZone: PST })).toEqual({
      kind: "unparseable",
    });
  });

  it("preserves local wall-clock hour across a DST spring-forward boundary", () => {
    // 2027-03-14 is US DST spring-forward (PST -08:00 -> PDT -07:00)
    const beforeDst = new Date("2027-03-13T18:00:00.000Z"); // Sat Mar 13 10:00 AM PST
    const result = parseNaturalSnooze("in 2 days", {
      now: beforeDst,
      timeZone: PST,
      locale: "en-US",
      timestampFormat: "12-hour",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    // Mon Mar 15 09:00 AM PDT is 16:00Z, not 17:00Z.
    expect(result.reading.snoozedUntil).toBe("2027-03-15T16:00:00.000Z");
    expect(result.reading.label).toBe("Mon, Mar 15, 9:00 AM");
  });
});
