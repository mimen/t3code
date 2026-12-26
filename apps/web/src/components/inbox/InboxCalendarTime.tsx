import { forkSlots, forkWindowClash } from "@t3tools/client-runtime/state/fork-calendar";
import {
  type ForkCalendarWords,
  forkRangeLabel,
  forkTimeLabel,
  forkWindowLabel,
  forkWindowRange,
} from "@t3tools/client-runtime/state/fork-calendar-text";
import type { ForkPlacedOffer } from "@t3tools/client-runtime/state/fork-calendar";
import {
  type ForkCalendar,
  type ForkTimeWindow,
  forkWallMinutes,
} from "@t3tools/contracts/forkCalendar";
import { useGT } from "gt-react";
import { StarIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import type { KeyboardEvent, PointerEvent } from "react";

import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** The least a tile can be tall and still name its time. */
const TILE = 15;
const BLUE =
  "[--edge:var(--primary)] [--rail:color-mix(in_srgb,var(--primary)_10%,var(--card))] [--tile:color-mix(in_srgb,var(--primary)_19%,var(--card))] [--ink:color-mix(in_srgb,var(--primary)_88%,black)] dark:[--edge:var(--info-foreground)] dark:[--rail:color-mix(in_srgb,var(--info-foreground)_18%,var(--card))] dark:[--tile:color-mix(in_srgb,var(--info-foreground)_36%,var(--card))] dark:[--ink:color-mix(in_srgb,var(--info-foreground)_15%,white)]";
const OVER = "[--edge:var(--warning)] dark:[--edge:var(--warning)]";

/**
 * A time being offered, as Google Calendar draws its own bookable schedules: one piece holding a tile
 * for each start the other person can choose. The strip beside them carries the star, and the X.
 */
export function InboxCalendarTime(props: {
  placed: ForkPlacedOffer;
  calendar: ForkCalendar;
  hour: number;
  words: ForkCalendarWords;
  best: boolean;
  /** Under the pointer's drag, so it stands out and says where its edge is. */
  active: boolean;
  /** The last one changed takes the focus with it, also onto another day. */
  focus: boolean;
  disabled: boolean;
  /** Beside the last day there is no room to the right. */
  edge: boolean;
  onGrab: (event: PointerEvent, window: ForkTimeWindow, part: "body" | "end") => void;
  onKey: (event: KeyboardEvent, window: ForkTimeWindow) => void;
  onRemove: (window: ForkTimeWindow) => void;
}) {
  const gt = useGT();
  const { placed, calendar, hour, words, active, disabled } = props;
  const { window, from, to, lane, lanes } = placed;
  const narrow = lanes > 1;
  const over = forkWindowClash(window, calendar.events);
  const label = forkWindowLabel(window, words);
  const slots = forkSlots(placed, calendar.minutes, (TILE / hour) * 60);
  const mark = over ? (
    <TriangleAlertIcon aria-hidden className="size-3 text-warning-foreground" />
  ) : props.best ? (
    <StarIcon aria-hidden className="size-3 fill-current" strokeWidth={0} />
  ) : null;
  return (
    <div
      data-inbox-time
      className={cn(
        "group/time absolute",
        BLUE,
        over && OVER,
        active ? "z-30" : "z-10 focus-within:z-20 hover:z-20",
      )}
      style={{
        top: (from / 60) * hour,
        height: ((to - from) / 60) * hour,
        insetInlineStart: `${(lane / lanes) * 100}%`,
        width: `calc(${100 / lanes}% - ${lane === lanes - 1 ? 8 : 2}px)`,
      }}
    >
      <div
        className={cn(
          "absolute inset-0 flex overflow-hidden rounded-md border border-(--edge) bg-(--rail)",
          active && "shadow-lg",
        )}
      >
        {!narrow && <span aria-hidden className="w-3.5 shrink-0" />}
        <span className="relative min-w-0 flex-1 overflow-hidden bg-card">
          {slots.map((slot) => (
            <span
              key={slot.from}
              className={cn(
                "absolute flex items-center overflow-hidden rounded-sm bg-(--tile) leading-none font-medium tracking-tight whitespace-nowrap text-(color:--ink) tabular-nums",
                narrow
                  ? "inset-x-px px-px text-3xs leading-none tracking-tighter"
                  : "inset-x-0.5 px-1.5 text-2xs leading-none",
              )}
              style={{
                top: `${((slot.from - from) / (to - from)) * 100}%`,
                height: `calc(${((slot.to - slot.from) / (to - from)) * 100}% - 1.5px)`,
              }}
            >
              {forkTimeLabel(slot.from, words)}
            </span>
          ))}
        </span>
      </div>
      <Tooltip disabled={!over || active}>
        <TooltipTrigger
          render={
            <button
              type="button"
              autoFocus={props.focus}
              disabled={disabled}
              aria-label={[
                label,
                ...(props.best ? [gt`Best time`] : []),
                ...(over ? [gt`Over ${{ event: over.title }}`] : []),
              ].join(". ")}
              aria-describedby="inbox-calendar-keys"
              className="absolute inset-0 touch-none rounded-md outline-none not-disabled:cursor-grab focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:not-disabled:cursor-grabbing"
              onPointerDown={(event) => props.onGrab(event, window, "body")}
              onKeyDown={(event) => props.onKey(event, window)}
            />
          }
        />
        {over && <TooltipPopup>{gt`Over ${{ event: over.title }}`}</TooltipPopup>}
      </Tooltip>
      <span
        className={cn(
          "pointer-events-none absolute start-px top-1 flex w-3.5 justify-center text-(color:--ink)",
          !disabled && "group-focus-within/time:hidden group-hover/time:hidden",
          narrow && "start-auto end-0.5",
          active && "hidden",
        )}
      >
        {mark}
      </span>
      {!disabled && (
        <>
          <button
            type="button"
            aria-label={gt`Stop offering ${{ time: label }}`}
            className={cn(
              "absolute start-0 top-0 flex h-5 w-4.5 cursor-pointer items-center justify-center rounded-ss-md text-(color:--ink) opacity-0 outline-none group-focus-within/time:opacity-100 group-hover/time:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              narrow && "start-auto end-0 bg-(--tile)",
              active && "opacity-100",
            )}
            onClick={() => props.onRemove(window)}
          >
            <XIcon className="size-3" strokeWidth={2.5} />
          </button>
          <span
            aria-hidden
            className="absolute inset-x-0 -bottom-1 h-2.5 cursor-ns-resize touch-none"
            onPointerDown={(event) => props.onGrab(event, window, "end")}
          />
        </>
      )}
      {active && (
        <span
          className={cn(
            "pointer-events-none absolute -bottom-3 z-40 rounded-md bg-foreground px-2 py-1 text-xs leading-4 font-medium whitespace-nowrap text-background shadow-md tabular-nums",
            props.edge ? "end-full me-0.5" : "start-full ms-0.5",
          )}
        >
          {forkRangeLabel(placed, words)}
        </span>
      )}
    </div>
  );
}

/** One that was offered and stopped working, crossed out under what took it. */
export function InboxCalendarGone(props: {
  window: ForkTimeWindow;
  hour: number;
  words: ForkCalendarWords;
}) {
  const gt = useGT();
  const { window, hour, words } = props;
  const [from, to] = [forkWallMinutes(window.start), forkWallMinutes(window.end)];
  return (
    <div
      role="img"
      aria-label={gt`No longer free: ${{ time: forkWindowLabel(window, words) }}`}
      className="absolute start-0 end-2 overflow-hidden rounded-md border border-dashed border-destructive/50 bg-destructive/5 px-1.5 py-1 text-xs leading-3.5 font-medium tracking-tight whitespace-nowrap text-destructive-foreground tabular-nums line-through"
      style={{ top: (from / 60) * hour, height: ((to - from) / 60) * hour }}
    >
      {forkWindowRange(window, words)}
    </div>
  );
}
