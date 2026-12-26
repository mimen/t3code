import {
  FORK_DAY_MINUTES,
  type ForkAllDay,
  forkAllDay,
  forkBestWindow,
  forkCalendarDay,
  forkFirstHour,
  type ForkPlacedEvent,
  forkWindow,
  type ForkWindows,
  isForkDayCovered,
  isForkWeekend,
  placeForkWindow,
  sameForkWindow,
} from "@t3tools/client-runtime/state/fork-calendar";
import { forkEventPaint } from "@t3tools/client-runtime/state/fork-calendar-color";
import {
  type ForkCalendarWords,
  forkDateNumber,
  forkForeignZone,
  forkLongDay,
  forkRangeLabel,
  forkTimeLabel,
  forkWeekdayLabel,
} from "@t3tools/client-runtime/state/fork-calendar-text";
import {
  type ForkCalendar,
  type ForkCalendarEvent,
  type ForkTimeWindow,
  forkWallDay,
  forkWallMinutes,
} from "@t3tools/contracts/forkCalendar";
import { useGT } from "gt-react";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactElement,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { InboxCalendarGone, InboxCalendarTime } from "./InboxCalendarTime";

const GUTTER = 52;
/** Pixels an hour takes. A half-hour tile still fits its time. */
const HOUR = 38;
const HEIGHT = 24 * HOUR;
const LINE = "border-foreground/9 dark:border-white/11";
/** What a click on a free spot adds. */
const CLICK_MINUTES = 60;
/** How far a press moves before it is a drag. */
const SLOP = 4;

const FILLED =
  "bg-(color:--fill) text-(color:--text) dark:bg-(color:--fill-dark) dark:text-(color:--text-dark)";
/** Google draws an invite that waits for an answer as an outline. */
const OPEN =
  "bg-card text-(color:--fill) shadow-[inset_0_0_0_1px_var(--fill)] dark:text-(color:--fill-dark) dark:shadow-[inset_0_0_0_1px_var(--fill-dark)]";
const look = (event: ForkCalendarEvent) => (event.answered === false ? OPEN : FILLED);
function paint(event: ForkCalendarEvent) {
  const [light, dark] = [forkEventPaint(event.color, false), forkEventPaint(event.color, true)];
  return {
    "--fill": light.fill,
    "--text": light.text,
    "--fill-dark": dark.fill,
    "--text-dark": dark.text,
  } as CSSProperties;
}

/** Most titles are cut off, so the pointer gets the whole one. */
function Named(props: { name: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={props.children} />
      <TooltipPopup>{props.name}</TooltipPopup>
    </Tooltip>
  );
}

function CalendarEvent(props: { placed: ForkPlacedEvent; words: ForkCalendarWords }) {
  const { placed, words } = props;
  const { event, from, to, lane, lanes } = placed;
  const beside = lanes > 1;
  const height = Math.max(13, ((to - from) / 60) * HOUR - 2);
  const lines = Math.max(1, Math.floor((height - 1) / 14));
  const block = (
    <div
      dir="auto"
      lang={words.locale}
      className={cn(
        "absolute z-[5] overflow-hidden rounded-md text-2xs leading-3.5 tracking-tight hyphens-auto wrap-break-word",
        look(event),
        beside ? "px-0.75 text-3xs leading-3.25 tracking-tighter" : "px-1.5",
        height < 16 && "text-3xs leading-3.25",
        height < 24 ? "flex items-center" : height >= 34 && "py-0.75",
      )}
      style={{
        top: (from / 60) * HOUR + 1,
        height,
        insetInlineStart: `calc(${(lane / lanes) * 100}% + 1px)`,
        width: `calc(${100 / lanes}% - ${lane === lanes - 1 ? 9 : 2}px)`,
        ...paint(event),
      }}
    >
      {height < 24 ? (
        <span className="truncate font-medium">{event.title}</span>
      ) : (
        <>
          <span
            className="line-clamp-(--lines) font-medium"
            style={{ "--lines": lines >= 3 ? Math.min(lines - 1, 5) : lines } as CSSProperties}
          >
            {event.title}
          </span>
          {lines >= 3 && (
            <span className="block truncate tabular-nums">
              {beside ? forkTimeLabel(from, words) : forkRangeLabel(placed, words)}
            </span>
          )}
        </>
      )}
    </div>
  );
  return <Named name={`${event.title}, ${forkRangeLabel(placed, words)}`}>{block}</Named>;
}

function AllDayEvent({ placed }: { placed: ForkAllDay }) {
  const { event, from, to, row, before, after } = placed;
  const block = (
    <span
      dir="auto"
      className={cn(
        "truncate px-1.5 text-2xs leading-4.5 font-medium",
        look(event),
        !after && "me-2",
        !before && "rounded-s-md",
        !after && "rounded-e-md",
      )}
      style={{ gridColumn: `${from + 1} / ${to + 2}`, gridRow: row + 1, ...paint(event) }}
    >
      {event.title}
    </span>
  );
  return <Named name={event.title}>{block}</Named>;
}

interface Drag {
  readonly kind: "add" | "body" | "end";
  readonly previous: ForkTimeWindow | null;
  readonly next: ForkTimeWindow;
  readonly day: string;
  /** Where in the day it was taken, in minutes. */
  readonly grabbed: number;
  readonly x: number;
  readonly y: number;
  readonly moved: boolean;
}

/** The days on screen with everything on them. All it does to a time goes through `onChange`. */
export function InboxCalendarWeek(props: {
  calendar: ForkCalendar;
  days: readonly string[];
  windows: ForkWindows;
  now: { readonly day: string; readonly minutes: number };
  words: ForkCalendarWords;
  disabled: boolean;
  focused: ForkTimeWindow | null;
  onChange: (windows: ForkWindows, changed: ForkTimeWindow | null) => void;
  onKey: Parameters<typeof InboxCalendarTime>[0]["onKey"];
}) {
  const gt = useGT();
  const { calendar, days, windows, now, words, disabled } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [first, last] = [days[0]!, days.at(-1)!];
  const toMorning = useEffectEvent(() => {
    const element = scroller.current;
    if (element)
      element.scrollTop = forkFirstHour(days, windows, element.clientHeight / HOUR) * HOUR;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to the morning, or to the first time offered, when other days come up, and never under a change to a time
  useLayoutEffect(() => {
    toMorning();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once for each page of days
  }, [first, last]);

  const live = drag?.moved ? drag : null;
  const shown = live
    ? [
        ...windows.filter((window) => !live.previous || !sameForkWindow(window, live.previous)),
        live.next,
      ]
    : windows;
  const best = forkBestWindow(calendar, shown);
  const allDay = forkAllDay(days, calendar.events);
  const rows = Math.max(0, ...allDay.map(({ row }) => row + 1));
  const columns = `repeat(${days.length}, minmax(0, 1fr))`;
  const zone = forkForeignZone(calendar.timeZone, first, words.locale);

  const pointAt = (event: PointerEvent) => {
    const box = grid.current!.getBoundingClientRect();
    const across = (event.clientX - box.left) / (box.width / days.length);
    const column = Math.min(days.length - 1, Math.max(0, Math.floor(across)));
    const rtl = getComputedStyle(grid.current!).direction === "rtl";
    return {
      day: days[rtl ? days.length - 1 - column : column]!,
      minutes: ((event.clientY - box.top) / HOUR) * 60,
    };
  };
  const canChange = (day: string) => isForkDayCovered(calendar, day) && day >= now.day;
  const grab = (
    event: PointerEvent,
    kind: Drag["kind"],
    previous: ForkTimeWindow | null,
    at = pointAt(event),
  ) => {
    if (disabled || event.button !== 0) return;
    event.stopPropagation();
    grid.current!.setPointerCapture(event.pointerId);
    setDrag({
      kind,
      previous,
      day: at.day,
      grabbed: at.minutes,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      next: previous ?? forkWindow(at.day, at.minutes, at.minutes, calendar.minutes),
    });
  };
  const move = (event: PointerEvent) => {
    if (!drag) return;
    const moved = drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= SLOP;
    if (!moved) return;
    const box = scroller.current!.getBoundingClientRect();
    if (event.clientY > box.bottom - 16) scroller.current!.scrollTop += 8;
    else if (event.clientY < box.top + 16) scroller.current!.scrollTop -= 8;
    const at = pointAt(event);
    let next = drag.next;
    if (drag.kind === "add")
      next = forkWindow(drag.day, drag.grabbed, at.minutes, calendar.minutes);
    else {
      const { start, end } = drag.previous!;
      const [from, to] = [forkWallMinutes(start), forkWallMinutes(end)];
      const by = at.minutes - drag.grabbed;
      next =
        drag.kind === "end"
          ? forkWindow(forkWallDay(start), from, Math.max(from, to + by), calendar.minutes)
          : forkWindow(
              canChange(at.day) ? at.day : forkWallDay(drag.next.start),
              from + by,
              to + by,
              calendar.minutes,
              "length",
            );
    }
    if (!drag.moved || !sameForkWindow(next, drag.next)) setDrag({ ...drag, moved, next });
  };
  const drop = () => {
    if (!drag) return;
    setDrag(null);
    const { kind, moved, previous, day, grabbed } = drag;
    if (!moved && kind !== "add") return;
    // A click takes the half hour it is in.
    const from = Math.min(Math.floor(grabbed / 30) * 30, FORK_DAY_MINUTES - CLICK_MINUTES);
    const next = moved
      ? drag.next
      : forkWindow(day, from, from + Math.max(CLICK_MINUTES, calendar.minutes), calendar.minutes);
    const placed = placeForkWindow(windows, previous, next);
    props.onChange(
      placed,
      placed.find(({ start, end }) => start <= next.start && end >= next.end) ?? null,
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex shrink-0" style={{ paddingInlineStart: GUTTER }}>
        {zone && (
          <span
            className="absolute start-0 bottom-1 truncate text-end text-3xs leading-4 text-muted-foreground"
            style={{ width: GUTTER - 10 }}
          >
            {zone}
          </span>
        )}
        {days.map((day) => (
          <div
            key={day}
            aria-current={day === now.day ? "date" : undefined}
            className="flex min-w-0 flex-1 flex-col items-center pt-1.5 pb-1"
          >
            <span
              className={cn(
                "text-xs leading-4 font-medium",
                day === now.day
                  ? "text-primary dark:text-info-foreground"
                  : "text-muted-foreground",
              )}
            >
              {forkWeekdayLabel(day, words.locale)}
            </span>
            <span
              className={cn(
                "flex h-8 min-w-8 items-center justify-center text-lg leading-none font-medium tracking-tight tabular-nums",
                day === now.day
                  ? "rounded-full bg-primary text-primary-foreground"
                  : (isForkWeekend(day) || day < now.day) && "text-muted-foreground",
              )}
            >
              {forkDateNumber(day)}
            </span>
          </div>
        ))}
      </div>
      <div
        className={cn("relative max-h-26 shrink-0 overflow-y-auto border-b", LINE)}
        style={{ paddingInlineStart: GUTTER }}
      >
        {rows > 0 && (
          <span
            className="absolute start-0 top-px text-end text-2xs leading-4 text-muted-foreground"
            style={{ width: GUTTER - 10 }}
          >
            {gt`All day`}
          </span>
        )}
        <div
          className="absolute inset-y-0 end-0 grid"
          style={{ insetInlineStart: GUTTER, gridTemplateColumns: columns }}
        >
          {days.map((day) => (
            <span key={day} className={cn("border-s", LINE)} />
          ))}
        </div>
        <div
          className={cn("relative grid gap-y-0.5", rows > 0 && "pb-1.5")}
          style={{ gridTemplateColumns: columns, gridTemplateRows: `repeat(${rows}, 18px)` }}
        >
          {allDay.map((placed) => (
            <AllDayEvent
              key={`${placed.event.start}${placed.event.title}${placed.row}`}
              placed={placed}
            />
          ))}
        </div>
      </div>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]"
      >
        <div className="relative" style={{ height: HEIGHT }}>
          {Array.from({ length: 23 }, (_, index) => index + 1).map((hour) => (
            <div key={hour}>
              <span
                className="absolute start-0 -translate-y-1/2 text-end text-2xs leading-4 whitespace-nowrap text-muted-foreground tabular-nums"
                style={{ top: hour * HOUR, width: GUTTER - 10 }}
              >
                {forkTimeLabel(hour * 60, words)}
              </span>
              <span
                className={cn("absolute end-0 border-t", LINE)}
                style={{ top: hour * HOUR, insetInlineStart: GUTTER - 6 }}
              />
            </div>
          ))}
          <div
            ref={grid}
            data-inbox-calendar-grid
            className={cn(
              "absolute inset-y-0 end-0 grid select-none",
              live?.kind === "body" && "cursor-grabbing",
              live?.kind === "end" && "cursor-ns-resize",
            )}
            style={{ insetInlineStart: GUTTER, gridTemplateColumns: columns }}
            onPointerMove={move}
            onPointerUp={drop}
            onPointerCancel={() => setDrag(null)}
          >
            {days.map((day, index) => {
              const covered = isForkDayCovered(calendar, day);
              return (
                <div
                  key={day}
                  role="group"
                  aria-label={forkLongDay(day, words.locale)}
                  className={cn(
                    "relative border-s",
                    LINE,
                    isForkWeekend(day) && "bg-foreground/[0.022] dark:bg-white/[0.03]",
                    !covered && "bg-foreground/5 dark:bg-white/7",
                  )}
                  onPointerDown={(event) => {
                    if (canChange(day)) grab(event, "add", null);
                  }}
                >
                  {calendar.offers
                    .filter(({ gone, start }) => gone && forkWallDay(start) === day)
                    .map((window) => (
                      <InboxCalendarGone
                        key={window.start}
                        window={window}
                        hour={HOUR}
                        words={words}
                      />
                    ))}
                  {forkCalendarDay(day, calendar.events, shown).map((placed) =>
                    placed.type === "event" ? (
                      <CalendarEvent
                        key={`${placed.event.start}${placed.event.title}${placed.lane}`}
                        placed={placed}
                        words={words}
                      />
                    ) : (
                      <InboxCalendarTime
                        // The same block all through a drag, so it keeps the focus.
                        key={
                          placed.window === live?.next
                            ? (live.previous?.start ?? "new")
                            : placed.window.start
                        }
                        placed={placed}
                        calendar={calendar}
                        hour={HOUR}
                        words={words}
                        best={best === placed.window}
                        active={placed.window === live?.next}
                        focus={
                          props.focused !== null && sameForkWindow(props.focused, placed.window)
                        }
                        disabled={disabled}
                        edge={index === days.length - 1}
                        onGrab={(event, window, part) => grab(event, part, window)}
                        onKey={props.onKey}
                        onRemove={(window) =>
                          props.onChange(placeForkWindow(windows, window, null), null)
                        }
                      />
                    ),
                  )}
                  {day === now.day && (
                    <span
                      className="pointer-events-none absolute inset-x-0 z-20 h-0.5 -translate-y-1/2 bg-destructive"
                      style={{ top: (now.minutes / 60) * HOUR }}
                    >
                      <span className="absolute -start-1.5 top-1/2 size-3 -translate-y-1/2 rounded-full bg-destructive" />
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
