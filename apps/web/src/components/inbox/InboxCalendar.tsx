import {
  forkCalendarNow,
  forkCalendarPages,
  forkFirstDay,
  forkFreeWindow,
  type ForkWindows,
  isForkCalendarOld,
  nudgeForkWindow,
  forkPageOf,
  placeForkWindow,
} from "@t3tools/client-runtime/state/fork-calendar";
import {
  type ForkCalendarWords,
  forkDaysLabel,
  forkOfferedLabels,
  forkTimesElsewhere,
  forkWindowLabel,
  forkDraftMessageLabel,
} from "@t3tools/client-runtime/state/fork-calendar-text";
import type { ForkRequestTimes } from "@t3tools/client-runtime/state/fork-times";
import {
  type ForkCalendar,
  type ForkTimeWindow,
  forkWallDay,
} from "@t3tools/contracts/forkCalendar";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon, Undo2Icon } from "lucide-react";
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { observeResize } from "../../lib/observeResize";
import { formatDayAwareTimestamp, resolveHour12 } from "../../timestampFormat";
import { Button } from "../ui/button";
import { InboxCalendarWeek } from "./InboxCalendarWeek";

/** Below this a week's columns are too narrow for "10:30 AM", so three days fill the card. */
const WEEK_WIDTH = 620;

export function useCalendarWords(): ForkCalendarWords {
  const m = useMessages();
  const locale = useLocale();
  const hour12 = useClientSettings((settings) => resolveHour12(settings.timestampFormat));
  return { m, locale, hour12 };
}

const STEPS: Record<string, readonly [plain: Step, shifted: Step]> = {
  ArrowUp: ["earlier", "shorter"],
  ArrowDown: ["later", "longer"],
  ArrowLeft: ["previousDay", "previousDay"],
  ArrowRight: ["nextDay", "nextDay"],
};
type Step = Parameters<typeof nudgeForkWindow>[2];

/**
 * The user's own days with the times a bot suggests offering, to keep, change, remove or add to.
 * Its button hands them to the bot, which writes the message. Nothing here sends anything.
 */
export function InboxCalendar(props: {
  calendar: ForkCalendar;
  times: ForkRequestTimes;
  nowMs: number;
  disabled: boolean;
  onWrite: (windows: ForkWindows, labels: readonly string[]) => void;
}) {
  const gt = useGT();
  const words = useCalendarWords();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { calendar, times, nowMs, disabled } = props;
  const { windows } = times;
  const card = useRef<HTMLElement>(null);
  const [size, setSize] = useState(7);
  const pages = forkCalendarPages(calendar, size);
  /** The day that has to stay on screen, whatever the number of days beside it. */
  const [shownDay, setShownDay] = useState(() => forkFirstDay(calendar));
  const [focused, setFocused] = useState<ForkTimeWindow | null>(null);
  const [said, setSaid] = useState("");
  const page = forkPageOf(pages, shownDay);
  const days = pages[page]!;
  const now = forkCalendarNow(calendar.timeZone, nowMs);
  const today = pages.findIndex((list) => list.includes(now.day));
  const elsewhere = forkTimesElsewhere(pages, page, windows, words);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- how many days fit is known only from the card's own width
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    setSize(element.clientWidth < WEEK_WIDTH ? 3 : 7);
    return observeResize(element, () => setSize(element.clientWidth < WEEK_WIDTH ? 3 : 7));
  }, []);

  const open = (day: string) => {
    setFocused(null);
    setShownDay(day);
  };
  const change = (next: ForkWindows, changed: ForkTimeWindow | null) => {
    times.set(next);
    setFocused(changed);
    setSaid(changed ? forkWindowLabel(changed, words) : gt`Time removed`);
    if (changed) setShownDay(forkWallDay(changed.start));
    else card.current?.focus();
  };
  const undo = () => {
    times.undo();
    setFocused(null);
    setSaid(gt`Undone`);
  };
  const add = () => {
    const window =
      forkFreeWindow(calendar, windows, days, now) ??
      forkFreeWindow(calendar, windows, pages.flat(), now);
    if (window) change(placeForkWindow(windows, null, window), window);
  };
  const onKey = (event: KeyboardEvent, window: ForkTimeWindow) => {
    if (disabled || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      change(placeForkWindow(windows, window, null), null);
      return;
    }
    const step = STEPS[event.key]?.[event.shiftKey ? 1 : 0];
    if (!step) return;
    event.preventDefault();
    const next = nudgeForkWindow(calendar, window, step);
    // A step onto another time would swallow it, so the keys stop beside it.
    const placed = placeForkWindow(windows, window, next);
    if (placed.length === windows.length) change(placed, next);
  };

  return (
    <section
      ref={card}
      tabIndex={-1}
      aria-label={gt`Times to offer`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-card shadow-xs outline-none"
      onKeyDown={(event) => {
        const modifier = event.metaKey || event.ctrlKey;
        if (!modifier || event.shiftKey || event.altKey || event.key.toLowerCase() !== "z") return;
        if (event.defaultPrevented || !times.canUndo || disabled) return;
        event.preventDefault();
        undo();
      }}
    >
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 py-2 ps-3 pe-2.5">
        {today >= 0 && (
          <Button
            size="xs"
            variant="outline"
            disabled={today === page}
            onClick={() => open(now.day)}
          >
            {gt`Today`}
          </Button>
        )}
        <span className="flex items-center">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={size === 7 ? gt`Week before` : gt`Days before`}
            disabled={page === 0}
            onClick={() => open(pages[page - 1]![0]!)}
          >
            <ChevronLeftIcon className="rtl:-scale-x-100" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={size === 7 ? gt`Week after` : gt`Days after`}
            disabled={page === pages.length - 1}
            onClick={() => open(pages[page + 1]![0]!)}
          >
            <ChevronRightIcon className="rtl:-scale-x-100" />
          </Button>
        </span>
        <h3 className="text-base font-medium tracking-tight whitespace-nowrap tabular-nums">
          {forkDaysLabel(days, words)}
        </h3>
        {isForkCalendarOld(calendar, nowMs) && (
          <span className="text-xs text-muted-foreground">
            {gt`As of ${{ time: formatDayAwareTimestamp(calendar.readAt, timestampFormat) }}`}
          </span>
        )}
        <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
          <Button
            size="xs"
            variant="ghost-muted"
            className="not-focus-visible:sr-only"
            disabled={disabled}
            onClick={add}
          >
            {gt`Add a time`}
          </Button>
          {times.canUndo && (
            <Button
              size="xs"
              variant="ghost-muted"
              title={gt`Undo the last change`}
              disabled={disabled}
              onClick={undo}
            >
              <Undo2Icon />
              {gt`Undo`}
            </Button>
          )}
          {elsewhere && (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => open(pages[elsewhere.page]![0]!)}
            >
              {elsewhere.way === "back" && <ChevronLeftIcon className="rtl:-scale-x-100" />}
              {elsewhere.label}
              {elsewhere.way === "on" && <ChevronRightIcon className="rtl:-scale-x-100" />}
            </Button>
          )}
          <Button
            size="sm"
            disabled={disabled || windows.length === 0}
            onClick={() =>
              props.onWrite(
                windows,
                forkOfferedLabels({ timeZone: calendar.timeZone, windows }, words),
              )
            }
          >
            {words.m(forkDraftMessageLabel)}
          </Button>
        </div>
      </div>
      <InboxCalendarWeek
        calendar={calendar}
        days={days}
        windows={windows}
        now={now}
        words={words}
        disabled={disabled}
        focused={focused}
        onChange={change}
        onKey={onKey}
      />
      <span id="inbox-calendar-keys" className="sr-only">
        {gt`Arrow keys move it. Shift with up or down changes its end. Delete removes it.`}
      </span>
      <span role="status" className="sr-only">
        {said}
      </span>
    </section>
  );
}
