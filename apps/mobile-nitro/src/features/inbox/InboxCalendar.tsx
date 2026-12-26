import {
  forkAllDay,
  forkBestWindow,
  forkCalendarDay,
  forkCalendarNow,
  forkCalendarPages,
  forkFirstDay,
  forkFreeWindow,
  forkPageOf,
  type ForkPlacedOffer,
  forkSlots,
  forkWindowClash,
  type ForkWindows,
  isForkCalendarOld,
  isForkWeekend,
  nudgeForkWindow,
  placeForkWindow,
} from "@t3tools/client-runtime/state/fork-calendar";
import { forkEventPaint } from "@t3tools/client-runtime/state/fork-calendar-color";
import {
  type ForkCalendarWords,
  forkDateNumber,
  forkDaysLabel,
  forkOfferedLabels,
  forkTimeLabel,
  forkTimesElsewhere,
  forkWeekdayLabel,
  forkWindowLabel,
  forkWindowRange,
  forkDraftMessageLabel,
} from "@t3tools/client-runtime/state/fork-calendar-text";
import { forkInboxStamp } from "@t3tools/client-runtime/state/fork-inbox-text";
import type { ForkRequestTimes } from "@t3tools/client-runtime/state/fork-times";
import {
  type ForkCalendar,
  type ForkCalendarEvent,
  type ForkTimeWindow,
  forkWallDay,
  forkWallMinutes,
} from "@t3tools/contracts/forkCalendar";
import { msg } from "gt-i18n";
import { type ReactNode, useState } from "react";
import { Text, View, type ViewProps } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { useTheme } from "../../ui/theme.ts";
import { InboxCard } from "./InboxCard.tsx";
import { useInboxTime } from "./InboxFacts.tsx";

const GUTTER = 48;
const HOUR = 42;
const ALL_DAY = 22;
const TILE = 16;

export function useCalendarWords(): ForkCalendarWords {
  const m = useMessages();
  const locale = useFormattingLocale();
  const { hour12 } = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions();
  return { m, locale, hour12: hour12 ?? false };
}

/**
 * The user's own days, three at a time, with the times a bot suggests offering. Each time has a menu
 * to change or remove it. The button hands them to the bot, which writes the message.
 */
export function InboxCalendar(props: {
  readonly calendar: ForkCalendar;
  readonly times: ForkRequestTimes;
  readonly nowMs: number;
  readonly disabled: boolean;
  /** Of the card, which every block is placed by. */
  readonly width: number;
  readonly onWrite: (windows: ForkWindows, labels: readonly string[]) => void;
}) {
  const theme = useTheme();
  const words = useCalendarWords();
  const formatTime = useInboxTime();
  const { m } = words;
  const { calendar, times, nowMs, disabled } = props;
  const { windows } = times;
  const dark = theme.appearance === "dark";
  const [shownDay, setShownDay] = useState(() => forkFirstDay(calendar));
  const pages = forkCalendarPages(calendar, 3);
  const page = forkPageOf(pages, shownDay);
  const days = pages[page]!;
  const now = forkCalendarNow(calendar.timeZone, nowMs);
  const best = forkBestWindow(calendar, windows);
  const elsewhere = forkTimesElsewhere(pages, page, windows, words);
  const allDay = forkAllDay(days, calendar.events);
  const rows = Math.max(0, ...allDay.map(({ row }) => row + 1));
  const column = (props.width - 2 - GUTTER) / days.length;
  const placedOf = days.map((day) => forkCalendarDay(day, calendar.events, windows));
  const gone = calendar.offers.filter((offer) => offer.gone);
  // The page scrolls these hours itself, so the ones with nothing in them are left out.
  const spans = [
    ...placedOf.flat(),
    ...gone
      .filter(({ start }) => days.includes(forkWallDay(start)))
      .map(({ start, end }) => ({ from: forkWallMinutes(start), to: forkWallMinutes(end) })),
  ];
  const first = Math.floor(Math.min(9 * 60, ...spans.map(({ from }) => from)) / 60);
  const last = Math.ceil(Math.max(18 * 60, ...spans.map(({ to }) => to)) / 60);
  const topOf = (minutes: number) => (minutes / 60 - first) * HOUR;

  const change = (previous: ForkTimeWindow | null, next: ForkTimeWindow | null) => {
    times.set(placeForkWindow(windows, previous, next));
    if (next) setShownDay(forkWallDay(next.start));
  };
  const eventBox = (event: ForkCalendarEvent) => {
    const { fill, text } = forkEventPaint(event.color, dark);
    return event.answered === false
      ? { color: fill, style: { background: theme.card, borderColor: fill, cornerRadius: 6 } }
      : { color: text, style: { background: fill, borderColor: fill, cornerRadius: 6 } };
  };
  const chevron = (name: "chevron.left" | "chevron.right", label: string, to: number) => (
    <Tap
      label={label}
      disabled={!pages[to]}
      onPress={() => setShownDay(pages[to]![0]!)}
      layout={{ width: 36, height: 44, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name={name} size={14} color={theme.muted} />
    </Tap>
  );
  const small = (text: string, color: string, extra?: { readonly medium?: boolean }) => (
    <Text
      fontSize={11}
      lineHeight={14}
      numberOfLines={1}
      color={color}
      {...(extra?.medium ? { fontWeight: "medium" as const } : {})}
    >
      {text}
    </Text>
  );
  const block = (
    key: string,
    place: { column: number; from: number; to: number; lane?: number; lanes?: number },
    style: object,
    children: ReactNode,
  ) => {
    const lanes = place.lanes ?? 1;
    return (
      <View
        key={key}
        layout={{
          position: "absolute",
          left: place.column * column + ((place.lane ?? 0) / lanes) * (column - 4) + 1,
          top: topOf(place.from) + 1,
          width: (column - 4) / lanes - 1,
          height: Math.max(14, ((place.to - place.from) / 60) * HOUR - 2),
          borderWidth: 1,
          overflow: "hidden",
        }}
        style={style}
      >
        {children}
      </View>
    );
  };

  return (
    <InboxCard
      footer={
        <View layout={{ flex: 1 }}>
          <Button
            fullWidth
            tone="primary"
            label={m(forkDraftMessageLabel)}
            disabled={disabled || windows.length === 0}
            onPress={() =>
              props.onWrite(
                windows,
                forkOfferedLabels({ timeZone: calendar.timeZone, windows }, words),
              )
            }
          />
        </View>
      }
    >
      <View layout={{ flexDirection: "row", alignItems: "center", paddingLeft: 14, minHeight: 48 }}>
        <View layout={{ flex: 1, minWidth: 0 }}>
          <Text fontSize={16} fontWeight="medium" color={theme.foreground} numberOfLines={1}>
            {forkDaysLabel(days, words)}
          </Text>
          {isForkCalendarOld(calendar, nowMs) ? (
            <Text fontSize={13} color={theme.muted} numberOfLines={1}>
              {m(
                msg`As of ${{
                  time: forkInboxStamp(calendar.readAt, {
                    nowMs,
                    locale: words.locale,
                    formatTime,
                    m,
                  }),
                }}`,
              )}
            </Text>
          ) : null}
        </View>
        {chevron("chevron.left", m(msg("Days before")), page - 1)}
        {chevron("chevron.right", m(msg("Days after")), page + 1)}
      </View>
      <View
        layout={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 14,
          paddingBottom: 8,
        }}
      >
        {elsewhere ? (
          <LinkButton
            label={elsewhere.label}
            onPress={() => setShownDay(pages[elsewhere.page]![0]!)}
          />
        ) : null}
        <LinkButton
          label={m(msg("Add a time"))}
          disabled={disabled}
          onPress={() => {
            const free =
              forkFreeWindow(calendar, windows, days, now) ??
              forkFreeWindow(calendar, windows, pages.flat(), now);
            if (free) change(null, free);
          }}
        />
        {times.canUndo ? (
          <LinkButton label={m(msg("Undo"))} disabled={disabled} onPress={times.undo} />
        ) : null}
      </View>
      <View layout={{ flexDirection: "row", paddingLeft: GUTTER, paddingBottom: 6 }}>
        {days.map((day) => {
          const today = day === now.day;
          return (
            <View key={day} layout={{ width: column, alignItems: "center" }}>
              <Text fontSize={12} color={today ? theme.primaryText : theme.muted}>
                {forkWeekdayLabel(day, words.locale)}
              </Text>
              <View
                layout={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}
                style={today ? { background: theme.primary, cornerRadius: 18 } : {}}
              >
                <Text
                  fontSize={20}
                  color={
                    today
                      ? theme.primaryForeground
                      : isForkWeekend(day) || day < now.day
                        ? theme.muted
                        : theme.foreground
                  }
                >
                  {String(forkDateNumber(day))}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
      <View layout={{ height: rows * ALL_DAY + 4 }}>
        {allDay.map(({ event, from, to, row, after }) => {
          const { color, style } = eventBox(event);
          return (
            <View
              key={`${event.start}${event.title}${row}`}
              layout={{
                position: "absolute",
                left: GUTTER + from * column + 1,
                top: row * ALL_DAY,
                width: (to - from + 1) * column - (after ? 1 : 5),
                height: ALL_DAY - 3,
                paddingHorizontal: 6,
                justifyContent: "center",
                borderWidth: 1,
                overflow: "hidden",
              }}
              style={style}
            >
              {small(event.title, color, { medium: true })}
            </View>
          );
        })}
      </View>
      <View layout={{ height: 1 }} style={{ background: theme.border }} />
      <View layout={{ height: (last - first) * HOUR + 10 }}>
        {Array.from({ length: last - first - 1 }, (_, index) => first + index + 1).map((hour) => (
          <View
            key={hour}
            layout={{
              position: "absolute",
              left: 0,
              right: 0,
              top: topOf(hour * 60) - 7,
              height: 14,
              flexDirection: "row",
              alignItems: "center",
            }}
          >
            <View layout={{ width: GUTTER - 6, alignItems: "flex-end", paddingRight: 4 }}>
              {small(forkTimeLabel(hour * 60, words), theme.muted)}
            </View>
            <View layout={{ flex: 1, height: 1 }} style={{ background: theme.border }} />
          </View>
        ))}
        {days.map((day, index) => (
          <View
            key={day}
            layout={{
              position: "absolute",
              left: GUTTER + index * column,
              top: 0,
              bottom: 0,
              width: 1,
            }}
            style={{ background: theme.border }}
          />
        ))}
        <View layout={{ position: "absolute", left: GUTTER, right: 0, top: 0, bottom: 0 }}>
          {gone.map((window) => {
            const at = days.indexOf(forkWallDay(window.start));
            if (at < 0) return null;
            return block(
              `gone${window.start}`,
              {
                column: at,
                from: forkWallMinutes(window.start),
                to: forkWallMinutes(window.end),
              },
              { background: theme.dangerBackground, borderColor: theme.danger, cornerRadius: 6 },
              <View layout={{ paddingHorizontal: 4 }}>
                {small(m(msg`Not free: ${{ time: forkWindowRange(window, words) }}`), theme.danger)}
              </View>,
            );
          })}
          {placedOf.flatMap((placed, at) =>
            placed.map((thing) => {
              if (thing.type === "event") {
                const { color, style } = eventBox(thing.event);
                return block(
                  `${thing.event.start}${thing.event.title}${thing.lane}`,
                  { ...thing, column: at },
                  style,
                  <View layout={{ paddingHorizontal: thing.lanes > 1 ? 2 : 5 }}>
                    <Text
                      fontSize={11}
                      lineHeight={14}
                      fontWeight="medium"
                      color={color}
                      numberOfLines={Math.max(1, Math.floor(((thing.to - thing.from) / 60) * 3))}
                    >
                      {thing.event.title}
                    </Text>
                  </View>,
                );
              }
              const over = forkWindowClash(thing.window, calendar.events);
              return block(
                `offer${thing.window.start}`,
                { ...thing, column: at },
                {
                  background: theme.card,
                  borderColor: over ? theme.warning : theme.primary,
                  cornerRadius: 6,
                },
                <OfferedTime
                  placed={thing}
                  calendar={calendar}
                  words={words}
                  over={over}
                  best={best === thing.window}
                  disabled={disabled}
                  onChange={(next) => change(thing.window, next)}
                />,
              );
            }),
          )}
          {days.includes(now.day) && now.minutes / 60 > first && now.minutes / 60 < last ? (
            <View
              isUserInteractionEnabled={false}
              layout={{
                position: "absolute",
                left: days.indexOf(now.day) * column,
                width: column,
                top: topOf(now.minutes) - 1,
                height: 2,
              }}
              style={{ background: theme.danger }}
            />
          ) : null}
        </View>
      </View>
    </InboxCard>
  );
}

function OfferedTime(props: {
  readonly placed: ForkPlacedOffer;
  readonly calendar: ForkCalendar;
  readonly words: ForkCalendarWords;
  readonly over: ForkCalendarEvent | undefined;
  readonly best: boolean;
  readonly disabled: boolean;
  readonly onChange: (next: ForkTimeWindow | null) => void;
}) {
  const theme = useTheme();
  const { placed, calendar, words, over, best } = props;
  const { m } = words;
  const { window } = placed;
  const steps = {
    earlier: m(msg("Earlier")),
    later: m(msg("Later")),
    longer: m(msg("Longer")),
    shorter: m(msg("Shorter")),
    previousDay: m(msg("Day before")),
    nextDay: m(msg("Day after")),
  };
  const item = (id: string, title: string) => ({ id, title, group: "change", on: false });
  return (
    <>
      {forkSlots(placed, calendar.minutes, (TILE / HOUR) * 60).map((slot, index) => (
        <View
          key={slot.from}
          layout={{
            position: "absolute",
            left: 1,
            right: 1,
            top: ((slot.from - placed.from) / 60) * HOUR,
            height: ((slot.to - slot.from) / 60) * HOUR - 3,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: placed.lanes > 1 ? 1 : 5,
            overflow: "hidden",
          }}
          style={{ background: theme.subtleStrong, cornerRadius: 4 }}
        >
          <Text
            fontSize={placed.lanes > 1 ? 9 : 11}
            lineHeight={13}
            fontWeight="medium"
            numberOfLines={1}
            color={theme.primaryText}
          >
            {forkTimeLabel(slot.from, words)}
          </Text>
          {index === 0 && over ? (
            <Icon name="exclamationmark.triangle" size={10} color={theme.warning} />
          ) : index === 0 && best ? (
            <Icon name="star.fill" size={10} color={theme.primaryText} />
          ) : null}
        </View>
      ))}
      {props.disabled ? null : (
        <MenuOverlay
          accessibilityTitle={[
            forkWindowLabel(window, words),
            ...(best ? [m(msg("Best time"))] : []),
            ...(over ? [m(msg`Over ${{ event: over.title }}`)] : []),
          ].join(". ")}
          items={[
            ...Object.entries(steps).map(([id, title]) => item(id, title)),
            { ...item("remove", m(msg("Stop offering"))), group: "remove", destructive: true },
          ]}
          onSelect={(id) => {
            if (id === "remove") props.onChange(null);
            else if (id in steps)
              props.onChange(nudgeForkWindow(calendar, window, id as keyof typeof steps));
          }}
        />
      )}
    </>
  );
}

/** A press with a name of its own, which the menu overlay gives to screen readers. */
function Tap(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly layout: ViewProps["layout"];
  readonly children: ReactNode;
}) {
  return (
    <View layout={props.layout ?? {}} style={{ opacity: props.disabled ? 0.4 : 1 }}>
      {props.children}
      {props.disabled ? null : (
        <MenuOverlay
          items={[]}
          onSelect={() => {}}
          accessibilityTitle={props.label}
          onPress={props.onPress}
        />
      )}
    </View>
  );
}

function LinkButton(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Tap {...props} layout={{ minHeight: 32, justifyContent: "center", paddingRight: 8 }}>
      <Text fontSize={14} fontWeight="medium" color={theme.primaryText}>
        {props.label}
      </Text>
    </Tap>
  );
}
