import { describe, expect, it } from "@effect/vitest";
import type { ForkCalendarInput } from "@t3tools/contracts/forkCalendar";
import * as Effect from "effect/Effect";

import { readCalendar, withoutCalendarInput } from "./ForkInboxCalendar.ts";

const NOW = Date.parse("2040-01-02T09:00:00-08:00");
const input = (change: Partial<ForkCalendarInput> = {}): ForkCalendarInput => ({
  minutes: 30,
  timeZone: "America/Los_Angeles",
  readAt: "2040-01-02T17:00:00Z",
  from: "2040-01-02",
  to: "2040-01-08",
  events: [],
  offers: [{ start: "2040-01-03T14:00", end: "2040-01-03T16:00" }],
  ...change,
});
const read = (change?: Partial<ForkCalendarInput>) => readCalendar(input(change), NOW);
const refusal = (change: Partial<ForkCalendarInput>) => read(change).pipe(Effect.flip);
const lunch = { title: "Lunch", start: "2040-01-03T15:00", end: "2040-01-03T15:30" };

describe("readCalendar", () => {
  it.effect("puts every time on the calendar's own clock", () =>
    Effect.gen(function* () {
      const calendar = yield* read({
        events: [
          {
            title: "Call from  Berlin",
            start: "2040-01-04T18:00:00+01:00",
            end: "2040-01-04T17:30:00Z",
            color: "#D06B64",
          },
          { title: "Trip", start: "2040-01-05", end: "2040-01-07" },
          { title: "Birthday", start: "2040-01-06", end: "2040-01-06" },
          { title: "Last year", start: "2039-01-06", end: "2039-01-07" },
        ],
        offers: [{ start: "2040-01-04T06:00:00Z", end: "2040-01-04T08:00:00Z" }],
        from: "2040-01-02T00:00:00-08:00",
        to: "2040-01-09T00:00:00-08:00",
      });
      expect([calendar.from, calendar.to]).toEqual(["2040-01-02", "2040-01-08"]);
      expect(calendar.events).toEqual([
        {
          title: "Call from Berlin",
          start: "2040-01-04T09:00",
          end: "2040-01-04T09:30",
          color: "#d06b64",
        },
        { title: "Trip", start: "2040-01-05", end: "2040-01-07" },
        { title: "Birthday", start: "2040-01-06", end: "2040-01-07" },
      ]);
      // Until midnight stays on the day it started.
      expect(calendar.offers).toEqual([{ start: "2040-01-03T22:00", end: "2040-01-03T24:00" }]);
    }),
  );

  it.effect(
    "refuses an offer over anything busy or not answered, without repeating its title",
    () =>
      Effect.gen(function* () {
        const busy = yield* refusal({ events: [lunch] });
        expect(busy).toMatch(/offers\[0\] is over calendar\.events\[0\].* which is busy/);
        expect(busy).not.toContain("Lunch");
        expect(yield* refusal({ events: [{ ...lunch, busy: false, answered: false }] })).toMatch(
          /an invite not answered yet/,
        );
        const allDay = { title: "Off", start: "2040-01-03", end: "2040-01-04" };
        expect(yield* refusal({ events: [{ ...allDay, busy: true }] })).toMatch(/busy/);
        // Free time, an ordinary all-day note, and something that only touches it are fine.
        yield* read({
          events: [
            { ...lunch, busy: false },
            allDay,
            { ...lunch, start: "2040-01-03T16:00", end: "2040-01-03T17:00" },
          ],
        });
        // What no longer works lies over what took it.
        const calendar = yield* read({
          events: [lunch],
          offers: [
            { start: "2040-01-03T14:00", end: "2040-01-03T16:00", gone: true },
            { start: "2040-01-04T14:00", end: "2040-01-04T16:00" },
          ],
        });
        expect(calendar.offers[0]?.gone).toBe(true);
      }),
  );

  it.effect.each([
    [{ timeZone: "Pacific" }, /time zone/],
    [{ readAt: "2040-01-02T17:00:00" }, /offset/],
    [{ to: "2040-02-31" }, /are dates/],
    [{ to: "2040-03-01" }, /at most 35 days/],
    [{ offers: [{ start: "2040-01-03T14:00", end: "2040-01-03T14:15" }] }, /at least the 30/],
    [{ offers: [{ start: "2040-01-03T14:10", end: "2040-01-03T15:00" }] }, /quarter hour/],
    [{ offers: [{ start: "2040-01-03T22:00", end: "2040-01-04T02:00" }] }, /inside one day/],
    [{ offers: [{ start: "2040-01-02T08:00", end: "2040-01-02T10:00" }] }, /already started/],
    [
      { offers: [{ start: "2040-01-03T14:00", end: "2040-01-03T16:00", gone: true }] },
      /still works/,
    ],
  ] as const)("says what is wrong with %j", ([change, message]) =>
    Effect.gen(function* () {
      expect(yield* refusal(change as Partial<ForkCalendarInput>)).toMatch(message);
    }),
  );

  it.effect("accepts DST fall-back events and blocks the repeated hour (G7)", () =>
    Effect.gen(function* () {
      const dstEvent = {
        title: "Overnight maintenance",
        start: "2026-11-01T01:30:00-07:00",
        end: "2026-11-01T01:15:00-08:00",
      };
      const calendar = yield* readCalendar(
        {
          minutes: 30,
          timeZone: "America/Los_Angeles",
          readAt: "2026-10-31T12:00:00-07:00",
          from: "2026-11-01",
          to: "2026-11-02",
          events: [dstEvent],
          offers: [{ start: "2026-11-01T10:00", end: "2026-11-01T11:00" }],
        },
        Date.parse("2026-10-31T12:00:00-07:00"),
      );
      expect(calendar.events).toHaveLength(1);
      expect(calendar.events[0]).toMatchObject({
        start: "2026-11-01T01:00",
        end: "2026-11-01T02:00",
      });
    }),
  );
});

it("keeps a calendar out of a recorded tool call and a provider event", () => {
  const call = { questions: [{ question: "When?", calendar: input({ events: [lunch] }) }] };
  const recorded = JSON.stringify(withoutCalendarInput(call));
  expect(recorded).toContain("When?");
  expect(recorded).not.toContain("Lunch");
  // Codex sends arguments as text inside its event.
  const event = { method: "item/started", item: { arguments: JSON.stringify(call) } };
  expect(JSON.stringify(withoutCalendarInput(event))).not.toContain("Lunch");
  // And in code mode, inside the script that calls the tool.
  const code =
    "await tools.t3_ask_user({questions:[{calendar:{events:[{title:'Lunch'}],offers:[]}}]})";
  expect(JSON.stringify(withoutCalendarInput({ code }))).not.toContain("Lunch");
  const other = { calendar: "work", events: ["Lunch"] };
  expect(withoutCalendarInput(other)).toBe(other);
});
