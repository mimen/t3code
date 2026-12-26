import {
  forkCalendarNow,
  forkCalendarPages,
  forkFirstDay,
  forkPageOf,
  forkWindow,
  type ForkWindows,
  isForkCalendarOld,
  placeForkWindow,
} from "@t3tools/client-runtime/state/fork-calendar";
import {
  type ForkCalendarWords,
  forkDaysLabel,
  forkLongDay,
  forkOfferedLabels,
  forkTimeLabel,
  forkTimesElsewhere,
  forkDraftMessageLabel,
} from "@t3tools/client-runtime/state/fork-calendar-text";
import { forkInboxStamp } from "@t3tools/client-runtime/state/fork-inbox-text";
import type { ForkRequestTimes } from "@t3tools/client-runtime/state/fork-times";
import {
  type ForkCalendar,
  type ForkTimeWindow,
  forkWallDay,
  forkWallMinutes,
} from "@t3tools/contracts/forkCalendar";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { use, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { useBarInset } from "../../components/ui/useBarInset";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { cn } from "../../lib/cn";
import { QUESTION_CARD } from "../threads/ForkQuestionCard";
import { InboxCalendarDays } from "./InboxCalendarDays";
import { useInboxTime } from "./InboxFacts";
import { InboxCovered } from "./InboxPageFrame";

/** From here a whole week's columns are wide enough for "10:30 AM". */
const WEEK_WIDTH = 620;
const HEAD = 48;
const FOOT = 68;
const LEAST = 340;
/** Between the card and the reply box, and the card's own border. */
const GAP = 12 + 2;

const sizeOf = (width: number) => (width >= WEEK_WIDTH ? 7 : 3);

export function useCalendarWords(): ForkCalendarWords {
  const m = useMessages();
  const locale = useLocale();
  const { hour12 } = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions();
  return { m, locale, hour12: hour12 ?? false };
}

/**
 * The user's own days, three at a time, with the times a bot suggests offering. A tap opens one to
 * change or remove, a tap on a free spot adds one. The button hands them to the bot, which writes
 * the message. Nothing here sends anything.
 */
export function InboxCalendar(props: {
  readonly calendar: ForkCalendar;
  readonly times: ForkRequestTimes;
  readonly nowMs: number;
  readonly disabled: boolean;
  readonly selected: ForkTimeWindow | null;
  readonly onSelect: (window: ForkTimeWindow | null) => void;
  readonly onWrite: (windows: ForkWindows, labels: readonly string[]) => void;
}) {
  const gt = useGT();
  const words = useCalendarWords();
  const formatTime = useInboxTime();
  const barInset = useBarInset();
  const covered = use(InboxCovered);
  const window = useWindowDimensions();
  const pager = useRef<ScrollViewInstance>(null);
  const { calendar, times, nowMs, disabled, selected, onSelect } = props;
  const { windows } = times;
  const [box, setBox] = useState({ width: 0, top: 0, x: 0 });
  const [dragging, setDragging] = useState(false);
  const [shownDay, setShownDay] = useState(() => forkFirstDay(calendar));
  const width = box.width;
  const pages = forkCalendarPages(calendar, sizeOf(width));
  const page = forkPageOf(pages, shownDay);
  const now = forkCalendarNow(calendar.timeZone, nowMs);
  const elsewhere = forkTimesElsewhere(pages, page, windows, words);
  // An open time has its own sheet, which takes the place of the button and the reply box.
  const foot = selected ? 0 : FOOT;
  const height = Math.max(LEAST, window.height - barInset - box.top - covered - GAP - HEAD - foot);

  const open = (index: number) => {
    setShownDay(pages[index]![0]!);
    pager.current?.scrollTo({ x: index * width, animated: true });
  };
  const change = (next: ForkWindows, changed: ForkTimeWindow | null) => {
    times.set(next);
    onSelect(changed);
    const target = changed ? forkPageOf(pages, forkWallDay(changed.start)) : page;
    if (changed && !pages[page]!.includes(forkWallDay(changed.start))) open(target);
  };

  return (
    <View
      className={QUESTION_CARD}
      onLayout={({ nativeEvent: { layout } }) => {
        // The border is inside the measured width.
        const next = { width: Math.floor(layout.width) - 2, top: layout.y };
        if (next.width === box.width && next.top === box.top) return;
        // Where the pager starts. Moving it later is a scroll, never a new start.
        const start = forkPageOf(forkCalendarPages(calendar, sizeOf(next.width)), shownDay);
        setBox({ ...next, x: next.width === box.width ? box.x : start * next.width });
      }}
    >
      <View className="flex-row items-center gap-2 pl-4 pr-2" style={{ minHeight: HEAD }}>
        <View className="min-w-0 flex-1 py-1.5">
          <AppText textRole="body" numberOfLines={1} className="font-t3-medium tabular-nums">
            {forkDaysLabel(pages[page]!, words)}
          </AppText>
          {isForkCalendarOld(calendar, nowMs) ? (
            <AppText textRole="footnote" numberOfLines={1} className="text-foreground-muted">
              {gt`As of ${{
                time: forkInboxStamp(calendar.readAt, {
                  nowMs,
                  locale: words.locale,
                  formatTime,
                  m: words.m,
                }),
              }}`}
            </AppText>
          ) : null}
        </View>
        {times.canUndo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Undo the last change`}
            disabled={disabled}
            hitSlop={6}
            className="size-9 items-center justify-center rounded-full active:opacity-60"
            onPress={() => {
              times.undo();
              onSelect(null);
            }}
          >
            <SymbolView
              name="arrow.uturn.backward"
              size={16}
              weight="medium"
              tintColorClassName="accent-foreground-muted"
            />
          </Pressable>
        ) : null}
        {elsewhere ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            className="min-h-9 flex-row items-center gap-1 px-2 active:opacity-60"
            onPress={() => {
              onSelect(null);
              open(elsewhere.page);
            }}
          >
            {elsewhere.way === "back" ? <Chevron name="chevron.left" /> : null}
            <AppText textRole="footnote" className="font-t3-medium text-primary-text">
              {elsewhere.label}
            </AppText>
            {elsewhere.way === "on" ? <Chevron name="chevron.right" /> : null}
          </Pressable>
        ) : null}
      </View>
      {width > 0 ? (
        <ScrollView
          // Another width has other pages, which starts the pager anew on the same day.
          key={width}
          ref={pager}
          horizontal
          pagingEnabled
          // Sideways inside the calendar is always the calendar's, also where it has one page.
          alwaysBounceHorizontal
          nestedScrollEnabled
          directionalLockEnabled
          showsHorizontalScrollIndicator={false}
          scrollEnabled={!dragging}
          contentOffset={{ x: box.x, y: 0 }}
          onMomentumScrollEnd={({ nativeEvent }) => {
            const index = Math.min(
              pages.length - 1,
              Math.max(0, Math.round(nativeEvent.contentOffset.x / width)),
            );
            if (index === page) return;
            setShownDay(pages[index]![0]!);
            onSelect(null);
          }}
        >
          {pages.map((days, index) =>
            Math.abs(index - page) > 1 ? (
              <View key={days[0]} style={{ width, height }} />
            ) : (
              <View
                key={days[0]}
                accessibilityElementsHidden={index !== page}
                importantForAccessibility={index === page ? "auto" : "no-hide-descendants"}
              >
                <InboxCalendarDays
                  calendar={calendar}
                  days={days}
                  windows={windows}
                  selected={index === page ? selected : null}
                  now={now}
                  words={words}
                  disabled={disabled}
                  width={width}
                  height={height}
                  onSelect={onSelect}
                  onChange={change}
                  onDragging={setDragging}
                />
              </View>
            ),
          )}
        </ScrollView>
      ) : (
        <View style={{ height }} />
      )}
      {selected ? null : (
        <View className="justify-center border-t border-border px-3" style={{ minHeight: FOOT }}>
          <Button
            fullWidth
            tone="primary"
            label={words.m(forkDraftMessageLabel)}
            disabled={disabled || windows.length === 0}
            onPress={() =>
              props.onWrite(
                windows,
                forkOfferedLabels({ timeZone: calendar.timeZone, windows }, words),
              )
            }
          />
        </View>
      )}
    </View>
  );
}

const Chevron = ({ name }: { name: "chevron.left" | "chevron.right" }) => (
  <SymbolView name={name} size={12} weight="semibold" tintColorClassName="accent-primary-text" />
);

const pickerDate = (minutes: number) =>
  // A day no clock changes on, so every wall time exists.
  new Date(2001, 0, 1, Math.floor(minutes / 60) % 24, minutes % 60);

/** The exact hours of the time that is open. It stands where the reply box was. */
export function InboxTimeSheet(props: {
  readonly calendar: ForkCalendar;
  readonly times: ForkRequestTimes;
  readonly window: ForkTimeWindow;
  readonly disabled: boolean;
  readonly onSelect: (window: ForkTimeWindow | null) => void;
  readonly onHeight: (height: number) => void;
}) {
  const gt = useGT();
  const words = useCalendarWords();
  const insets = useSafeAreaInsets();
  const { colorScheme } = useControlTheme();
  const { calendar, times, window, disabled, onSelect } = props;
  const [picking, setPicking] = useState<"start" | "end" | null>(null);
  const day = forkWallDay(window.start);
  const at = { start: forkWallMinutes(window.start), end: forkWallMinutes(window.end) };
  const change = (next: ForkTimeWindow) => {
    const placed = placeForkWindow(times.windows, window, next);
    times.set(placed);
    onSelect(placed.find(({ start, end }) => start <= next.start && end >= next.end) ?? null);
  };
  const pick = (edge: "start" | "end", minutes: number) => {
    // Midnight picked as an end is the end of the day.
    if (edge === "end")
      return change(
        forkWindow(day, at.start, Math.max(at.start, minutes || 1_440), calendar.minutes),
      );
    const keepsEnd = minutes + calendar.minutes <= at.end;
    change(
      keepsEnd
        ? forkWindow(day, minutes, at.end, calendar.minutes, "end")
        : forkWindow(day, minutes, minutes + at.end - at.start, calendar.minutes, "length"),
    );
  };
  const field = (edge: "start" | "end") => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        edge === "start"
          ? gt`From ${{ time: forkTimeLabel(at.start, words) }}`
          : gt`Until ${{ time: forkTimeLabel(at.end, words) }}`
      }
      accessibilityState={{ expanded: picking === edge, disabled }}
      disabled={disabled}
      className={cn(
        "min-h-12 flex-1 items-center justify-center rounded-2xl bg-subtle active:opacity-70",
        picking === edge && "bg-subtle-strong",
      )}
      onPress={() => setPicking(picking === edge ? null : edge)}
    >
      <AppText textRole="body" className="tabular-nums">
        {forkTimeLabel(at[edge], words)}
      </AppText>
    </Pressable>
  );
  return (
    <View
      className="gap-3.5 rounded-t-[32px] border-t border-border bg-screen px-4 pt-4 shadow-lg"
      style={{ paddingBottom: Math.max(insets.bottom, 16) + 4 }}
      onLayout={({ nativeEvent }) => props.onHeight(nativeEvent.layout.height)}
    >
      <View className="flex-row items-center gap-3">
        <IconButton
          accessibilityLabel={gt`Stop offering this time`}
          icon="trash"
          variant="danger"
          disabled={disabled}
          onPress={() => {
            times.set(placeForkWindow(times.windows, window, null));
            onSelect(null);
          }}
        />
        <AppText
          accessibilityRole="header"
          textRole="body"
          className="min-w-0 flex-1 text-center font-t3-medium"
        >
          {forkLongDay(day, words.locale)}
        </AppText>
        <IconButton
          accessibilityLabel={gt`Done`}
          icon="checkmark"
          variant="primary"
          onPress={() => onSelect(null)}
        />
      </View>
      <View className="flex-row items-center gap-3">
        {field("start")}
        <AppText textRole="body" className="text-foreground-muted">
          {gt({ context: "between two times, as in 2 PM to 5 PM" })`to`}
        </AppText>
        {field("end")}
      </View>
      {picking ? (
        <DateTimePicker
          key={picking}
          value={pickerDate(at[picking])}
          mode="time"
          display={Platform.OS === "ios" ? "spinner" : "default"}
          is24Hour={!words.hour12}
          themeVariant={colorScheme}
          onDismiss={() => setPicking(null)}
          onValueChange={(_, chosen) => {
            // Android shows a dialog that closes on a pick. The wheel stays.
            if (Platform.OS === "android") setPicking(null);
            pick(picking, chosen.getHours() * 60 + chosen.getMinutes());
          }}
        />
      ) : null}
    </View>
  );
}
