import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { ForkCalendar } from "@t3tools/contracts/forkCalendar";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  forkAllDay,
  forkBestWindow,
  forkCalendarDay,
  forkCalendarPages,
  forkFirstDay,
  forkFirstHour,
  forkFreeWindow,
  forkPageOf,
  forkSlots,
  forkWindow,
  forkWindowClash,
  nudgeForkWindow,
  placeForkWindow,
} from "./forkCalendar.ts";
import { forkEventPaint } from "./forkCalendarColor.ts";
import {
  forkDaysLabel,
  forkRangeLabel,
  forkTimeLabel,
  forkTimesElsewhere,
} from "./forkCalendarText.ts";
import type { ForkInboxQuestionItem } from "./forkInboxText.ts";
import { createForkTimes } from "./forkTimes.ts";

const words = { locale: "en-US", hour12: true, m: mSource };
const at = (day: number, from: string, to: string) => ({
  start: `2040-01-${String(day).padStart(2, "0")}T${from}`,
  end: `2040-01-${String(day).padStart(2, "0")}T${to}`,
});
const lunch = { title: "Lunch", ...at(3, "12:00", "13:00") };
const calendar: ForkCalendar = {
  minutes: 30,
  timeZone: "America/Los_Angeles",
  readAt: "2040-01-02T17:00:00.000Z",
  from: "2040-01-02",
  to: "2040-01-12",
  events: [lunch],
  offers: [at(3, "09:00", "11:00"), { ...at(5, "14:00", "17:00"), best: true }],
};
const offers = [at(3, "09:00", "11:00"), at(5, "14:00", "17:00")];

describe("where things lie", () => {
  it("sets what overlaps side by side, and gives a lane back once it is free", () => {
    const day = forkCalendarDay(
      "2040-01-03",
      [
        { title: "A", ...at(3, "09:00", "12:00") },
        { title: "B", ...at(3, "09:30", "10:00") },
        { title: "C", ...at(3, "10:00", "11:00") },
        { title: "Alone", ...at(3, "12:00", "13:00") },
        { title: "Late", start: "2040-01-02T23:00", end: "2040-01-03T01:00" },
        { title: "Trip", start: "2040-01-02T20:00", end: "2040-01-04T08:00" },
      ],
      [at(3, "12:30", "14:00"), at(4, "09:00", "10:00")],
    );
    expect(
      day.map((thing) => [
        thing.type === "event" ? thing.event.title : "offer",
        thing.from,
        thing.lane,
        thing.lanes,
      ]),
    ).toEqual([
      ["Late", 0, 0, 1],
      ["A", 540, 0, 2],
      ["B", 570, 1, 2],
      ["C", 600, 1, 2],
      ["Alone", 720, 0, 2],
      ["offer", 750, 1, 2],
    ]);
  });

  it("puts whole days above the hours, on as few rows as they fit", () => {
    const days = forkCalendarPages(calendar, 7)[1]!;
    const rows = forkAllDay(days, [
      { title: "Trip", start: "2040-01-08", end: "2040-01-11" },
      { title: "Birthday", start: "2040-01-09", end: "2040-01-10" },
      { title: "Bins", start: "2040-01-11", end: "2040-01-12" },
      { title: "Away", start: "2040-01-14T18:00", end: "2040-01-17T09:00" },
      { title: "Past", start: "2040-01-05", end: "2040-01-09" },
    ]);
    expect(
      rows.map(({ event, from, to, row, before, after }) =>
        [event.title, from, to, row, before && "before", after && "after"].filter(
          (part) => part !== false,
        ),
      ),
    ).toEqual([
      ["Trip", 0, 1, 0, "before"],
      ["Birthday", 0, 0, 1],
      ["Bins", 2, 2, 0],
      ["Away", 5, 6, 0, "after"],
    ]);
  });

  it("turns only through the days that were read", () => {
    expect(forkCalendarPages(calendar, 7).map((days) => days[0])).toEqual([
      "2040-01-02",
      "2040-01-09",
    ]);
    const three = forkCalendarPages(calendar, 3);
    expect(three.map((days) => days.join(" "))).toEqual([
      "2040-01-02 2040-01-03 2040-01-04",
      "2040-01-05 2040-01-06 2040-01-07",
      "2040-01-08 2040-01-09 2040-01-10",
      "2040-01-10 2040-01-11 2040-01-12",
    ]);
    expect(forkPageOf(three, forkFirstDay(calendar))).toBe(1);
    // Every page can be reached by its first day, also the last, which repeats one.
    expect(three.map(([day]) => forkPageOf(three, day!))).toEqual([0, 1, 2, 3]);
    expect(forkTimesElsewhere(three, 1, offers, words)).toEqual({
      page: 0,
      way: "back",
      label: "1 more on Tue 3",
    });
  });

  it("opens on a morning, and where the first time can be seen", () => {
    const days = ["2040-01-03"];
    expect(forkFirstHour(days, [at(3, "10:00", "12:00")], 12)).toBe(8.75);
    expect(forkFirstHour(days, [at(3, "07:30", "09:00")], 12)).toBe(5.75);
    expect(forkFirstHour(days, [at(3, "14:00", "17:00")], 7)).toBe(10.25);
    expect(forkFirstHour(days, [at(3, "14:00", "23:00")], 7)).toBe(12.75);
    expect(forkFirstHour(days, [at(4, "06:00", "07:00")], 7)).toBe(8.75);
  });

  it("names a start for each meeting that fits", () => {
    const starts = (from: number, to: number, minutes: number, least?: number) =>
      forkSlots({ from, to }, minutes, least).map((slot) => forkTimeLabel(slot.from, words));
    expect(starts(870, 960, 30)).toEqual(["2:30 PM", "3 PM", "3:30 PM"]);
    expect(starts(540, 660, 45)).toEqual(["9 AM", "9:45 AM"]);
    expect(starts(540, 600, 15, 24)).toEqual(["9 AM", "9:30 AM"]);
  });
});

describe("changing the times", () => {
  it("snaps to quarter hours, inside the day, and never below the meeting", () => {
    const day = "2040-01-04";
    expect(forkWindow(day, 541, 698, 30)).toEqual(at(4, "09:00", "11:45"));
    // Drawn upwards from a point.
    expect(forkWindow(day, 600, 540, 30)).toEqual(at(4, "09:00", "10:00"));
    expect(forkWindow(day, 540, 545, 50)).toEqual(at(4, "09:00", "10:00"));
    expect(forkWindow(day, 1430, 1500, 30)).toEqual(at(4, "23:30", "24:00"));
    expect(forkWindow(day, -40, 50, 30, "length")).toEqual(at(4, "00:00", "01:30"));
    expect(forkWindow(day, 1400, 1520, 30, "length")).toEqual(at(4, "22:00", "24:00"));
    expect(forkWindow(day, 590, 600, 30, "end")).toEqual(at(4, "09:30", "10:00"));
  });

  it("moves by keys inside the days that were read", () => {
    const window = at(12, "09:00", "10:00");
    expect(nudgeForkWindow(calendar, window, "nextDay")).toEqual(window);
    expect(nudgeForkWindow(calendar, window, "previousDay")).toEqual(at(11, "09:00", "10:00"));
    expect(nudgeForkWindow(calendar, window, "later")).toEqual(at(12, "09:15", "10:15"));
    expect(nudgeForkWindow(calendar, window, "longer")).toEqual(at(12, "09:00", "10:15"));
    expect(nudgeForkWindow(calendar, at(12, "09:00", "09:30"), "shorter")).toEqual(
      at(12, "09:00", "09:30"),
    );
  });

  it("joins times that overlap, keeps the rest in order, and stops at the most", () => {
    const added = placeForkWindow(offers, null, at(4, "09:00", "10:00"));
    expect(added).toEqual([offers[0], at(4, "09:00", "10:00"), offers[1]]);
    expect(placeForkWindow(added, offers[0]!, null)).toHaveLength(2);
    expect(placeForkWindow(offers, null, at(3, "10:00", "12:30"))).toEqual([
      at(3, "09:00", "12:30"),
      offers[1],
    ]);
    // Side by side is two times.
    expect(placeForkWindow(offers, null, at(3, "11:00", "11:30"))).toHaveLength(3);
    const full = Array.from({ length: 12 }, (_, index) => at(index + 1, "09:00", "10:00"));
    expect(placeForkWindow(full, null, at(13, "09:00", "10:00"))).toBe(full);
  });

  it("marks a time over something, and finds a free one", () => {
    expect(forkWindowClash(at(3, "11:30", "12:15"), calendar.events)?.title).toBe("Lunch");
    expect(forkWindowClash(at(3, "13:00", "14:00"), calendar.events)).toBeUndefined();
    const now = { day: "2040-01-03", minutes: 600 };
    expect(forkFreeWindow(calendar, offers, ["2040-01-02", "2040-01-03"], now)).toEqual(
      at(3, "11:00", "12:00"),
    );
    // The star follows the best time however its edges move.
    expect(forkBestWindow(calendar, [offers[0]!, at(5, "15:00", "18:00")])).toEqual(
      at(5, "15:00", "18:00"),
    );
  });

  it("keeps the changes with one version of the request, over a restart, and undoes the last", async () => {
    let saved: string | null = null;
    const start = () =>
      createForkTimes({
        registry: AtomRegistry.make(),
        storage: { read: async () => saved, write: (text) => void (saved = text) },
      });
    const target = {
      environmentId: EnvironmentId.make("mac"),
      threadId: ThreadId.make("scheduler"),
    };
    const version = (revision: number) =>
      ({
        requestId: RuntimeRequestId.make("fork:inbox:ask:0"),
        questions: [{ id: `decision-${revision}`, forkCalendar: calendar }],
      }) as unknown as ForkInboxQuestionItem;
    const first = start();
    expect(first.of(target, version(1))).toMatchObject({ windows: offers, changed: false });
    first.of(target, version(1)).set([offers[1]!]);
    first.of(target, version(1)).set([]);
    await expect.poll(() => saved).toContain('"windows":[]');
    const later = start();
    await later.whenReady();
    expect(later.of(target, version(1))).toMatchObject({ windows: [], canUndo: true });
    later.of(target, version(1)).undo();
    expect(later.of(target, version(1))).toMatchObject({ windows: [offers[1]], canUndo: false });
    expect(later.of(target, version(2))).toMatchObject({ windows: offers, changed: false });
    // Nothing private is stored with them.
    expect(saved).not.toContain("Lunch");
  });
});

it("says times and days as a calendar does", () => {
  expect(forkRangeLabel({ from: 840, to: 1050 }, words)).toBe("2 to 5:30 PM");
  expect(forkRangeLabel({ from: 660, to: 780 }, words)).toBe("11 AM to 1 PM");
  expect(forkRangeLabel({ from: 1380, to: 1440 }, words)).toBe("11 PM to 12 AM");
  expect(forkTimeLabel(870, { ...words, hour12: false })).toBe("14:30");
  expect(forkTimeLabel(840, { ...words, hour12: false })).toBe("14:00");
  expect(forkDaysLabel(["2040-12-31", "2041-01-06"], words)).toBe("December 31 to January 6");
  expect(forkDaysLabel(["2040-01-02", "2040-01-08"], words)).toBe("January 2 to 8");
});

it("paints events as Google Calendar does now", () => {
  // The API answers with Flamingo's old shade.
  expect(forkEventPaint("#D06B64", false)).toEqual({ fill: "#e67c73", text: "#ffffff" });
  expect(forkEventPaint("#ffff00", false).text).toBe("#1f1f1f");
  // Measured on Google's own dark pages: Sage is about #66b285 there, and Lavender #6570b8.
  expect(forkEventPaint("#33b679", true).text).toBe("#1f1f1f");
  expect(forkEventPaint("#3f51b5", true).text).toBe("#ffffff");
  expect(forkEventPaint("not a color", false).fill).toBe("#039be5");
});
