import { forkTodayAgenda, type TodayPage } from "@t3tools/client-runtime/state/fork-today";
import { useGT } from "gt-react";

import { cn } from "../../lib/utils";
import { useCalendarWords } from "../inbox/InboxCalendar";

export function TodayAgenda({ day }: { day: TodayPage }) {
  const gt = useGT();
  const agenda = forkTodayAgenda(day, useCalendarWords());
  const { upcoming } = day;
  if (!agenda && !upcoming.length) return null;
  return (
    <section aria-label={gt`Schedule`} className="flex w-full flex-col gap-6 text-sm">
      {agenda && (
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-medium tracking-tight">{gt`Schedule`}</h2>
          <div aria-hidden dir="ltr">
            <div className="mb-1.5 flex text-2xs text-muted-foreground tabular-nums">
              {agenda.ticks.map((tick) => (
                <span
                  key={tick.at}
                  className="flex-1 text-center whitespace-nowrap first:flex-[0.5] first:text-start last:flex-[0.5] last:text-end"
                >
                  {tick.label}
                </span>
              ))}
            </div>
            <div
              className="relative flex rounded-md bg-foreground/5"
              style={{ height: agenda.height }}
            >
              {agenda.ticks.slice(1).map((tick) => (
                <span key={tick.at} className="flex-1 border-s border-border first:border-0" />
              ))}
              {agenda.events.map((event) => (
                <span
                  key={event.id}
                  className="absolute h-4 min-w-0.5 rounded-sm"
                  style={{
                    left: event.left,
                    width: event.width,
                    top: event.top,
                    backgroundColor: event.color,
                  }}
                />
              ))}
              {agenda.now && (
                <span
                  className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 bg-destructive"
                  style={{ left: agenda.now }}
                >
                  <span className="absolute -top-0.5 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-destructive" />
                </span>
              )}
            </div>
          </div>
          <ol className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-4 gap-y-3">
            {agenda.events.map((event) => (
              <li
                key={event.id}
                aria-current={event.current ? "time" : undefined}
                className="flex min-w-0 flex-col border-s-4 ps-2.5"
                style={{ borderInlineStartColor: event.color }}
              >
                <span
                  dir="auto"
                  className={cn(
                    "font-medium wrap-anywhere",
                    event.ended && "text-muted-foreground",
                  )}
                >
                  {event.title}
                </span>
                <span
                  className={cn(
                    "text-xs tabular-nums",
                    event.current ? "font-medium text-primary" : "text-muted-foreground",
                  )}
                >
                  {event.range}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {upcoming.length > 0 && (
        <ul aria-label={gt`Coming up`} className="flex flex-col gap-2.5">
          {upcoming.map(({ weekday, day: date, title }) => (
            <li key={`${weekday}:${date}:${title}`} className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 flex-col items-center justify-center rounded-lg border bg-card leading-none shadow-xs">
                <span className="text-2xs text-muted-foreground">{weekday}</span>
                <span className="mt-0.5 text-sm font-medium tabular-nums">{date}</span>
              </span>
              <span dir="auto" className="font-medium wrap-anywhere">
                {title}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
