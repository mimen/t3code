// oxlint-disable effecttsgo/global-date -- Snooze time parsing resolves wall-clock times in the viewer's time zone.
import {
  DEFAULT_SNOOZE_PRESETS,
  type SnoozePresetSetting,
  type TimestampFormat,
} from "@t3tools/contracts/settings";

import { describe, format, localZone, parse, wall, zoneParts } from "./forkDateCraft.ts";

export const NATURAL_SNOOZE_HINT_DELAY_MS = 700;

export interface SnoozeDayTime {
  readonly hour: number;
  readonly minute: number;
}

/**
 * Default wall-clock time applied when the user types a day with no hour (e.g. "mon", "jan 5").
 * Reuses the "tomorrow" preset hour from the active snooze presets, else the first future-day
 * preset hour, else 09:00.
 */
export function defaultSnoozeDayTime(
  presets: ReadonlyArray<SnoozePresetSetting> = DEFAULT_SNOOZE_PRESETS,
): SnoozeDayTime {
  const atPresets = presets.filter(
    (preset): preset is Extract<SnoozePresetSetting, { kind: "at" }> => preset.kind === "at",
  );
  const picked =
    atPresets.find((preset) => preset.day === "tomorrow") ??
    atPresets.find((preset) => preset.day !== "today");
  if (!picked) return { hour: 9, minute: 0 };
  const hour = Number(picked.time.slice(0, 2));
  const minute = Number(picked.time.slice(3, 5));
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return { hour: 9, minute: 0 };
  }
  return { hour, minute };
}

export interface NaturalSnoozeOptions {
  readonly now?: Date;
  readonly timeZone?: string;
  readonly locale?: string;
  readonly timestampFormat?: TimestampFormat;
  readonly presets?: ReadonlyArray<SnoozePresetSetting>;
  readonly partial?: boolean;
}

export interface NaturalSnoozeReading {
  readonly snoozedUntil: string;
  readonly start: Date;
  readonly label: string;
  readonly date: string;
  readonly time: string;
  readonly relative: string;
  readonly ambiguous?: {
    readonly otherLabel: string;
  };
  readonly conflict?: boolean;
}

export type NaturalSnoozeResult =
  | { readonly kind: "empty" }
  | { readonly kind: "ok"; readonly reading: NaturalSnoozeReading }
  | { readonly kind: "past"; readonly reading: NaturalSnoozeReading }
  | { readonly kind: "unparseable" };

function hour12ForFormat(formatSetting?: TimestampFormat): boolean | undefined {
  if (formatSetting === "12-hour") return true;
  if (formatSetting === "24-hour") return false;
  return undefined;
}

export function parseNaturalSnooze(
  text: string,
  options: NaturalSnoozeOptions = {},
): NaturalSnoozeResult {
  if (!text.trim()) return { kind: "empty" };
  const now = options.now ?? new Date();
  const timeZone = options.timeZone ?? localZone();
  const hour12 = hour12ForFormat(options.timestampFormat);
  const parsed = parse(text, {
    now,
    timeZone,
    ...(options.locale ? { locale: options.locale } : {}),
    ...(hour12 === undefined ? {} : { hour12 }),
    prefer: "future",
    partial: options.partial ?? true,
  });
  if (!parsed) return { kind: "unparseable" };

  // Reject explicit two-sided ranges ("dec 21 - jan 8", "3pm - 4pm", "last 7 days"): snooze wakes at one instant.
  if (parsed.end !== null && (parsed.grain === "day" || parsed.grain === "minute")) {
    return { kind: "unparseable" };
  }

  let wake = parsed.start;
  if (parsed.allDay) {
    const { hour, minute } = defaultSnoozeDayTime(options.presets);
    const parts = zoneParts(parsed.start, timeZone);
    wake = wall(parts.y, parts.mo, parts.d, hour, minute, timeZone);
  }

  if (!Number.isFinite(wake.getTime())) return { kind: "unparseable" };

  const formatOpts = {
    now,
    timeZone,
    ...(options.locale ? { locale: options.locale } : {}),
    ...(hour12 !== undefined ? { hour12 } : {}),
  };
  const described = describe({ start: wake, allDay: false }, formatOpts);
  const reading: NaturalSnoozeReading = {
    snoozedUntil: wake.toISOString(),
    start: wake,
    label: described.label,
    date: described.date,
    time: described.time,
    relative: described.relative,
    ...(parsed.ambiguous
      ? {
          ambiguous: {
            otherLabel: format(parsed.ambiguous.other, {
              ...formatOpts,
              weekday: false,
            }),
          },
        }
      : {}),
    ...(parsed.conflict ? { conflict: true } : {}),
  };

  if (wake.getTime() <= now.getTime()) {
    return { kind: "past", reading };
  }
  return { kind: "ok", reading };
}
