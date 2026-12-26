// oxlint-disable effecttsgo/global-date -- Natural-language date parsing computes calendar days in an IANA time zone.
// Minimal extraction of parse() and describe() from date-craft.js (MIT License).
// Keeps calendar-day arithmetic in the viewer's time zone with zero DOM or external dependencies.

const DAY_MS = 86_400_000;

interface DateTimeFormatCache {
  get(key: string): Intl.DateTimeFormat | undefined;
  set(key: string, value: Intl.DateTimeFormat): this;
}

const formatterCache: DateTimeFormatCache = new Map();
function dtf(locale: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale ?? ""}|${JSON.stringify(options)}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    formatterCache.set(key, formatter);
  }
  return formatter;
}

export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export interface ZoneParts {
  readonly y: number;
  readonly mo: number;
  readonly d: number;
  readonly h: number;
  readonly mi: number;
  readonly s: number;
}

export function zoneParts(date: Date, timeZone = localZone()): ZoneParts {
  const parts: Record<string, number> = {};
  for (const part of dtf("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    y: parts.year ?? 1970,
    mo: parts.month ?? 1,
    d: parts.day ?? 1,
    h: (parts.hour ?? 0) % 24,
    mi: parts.minute ?? 0,
    s: parts.second ?? 0,
  };
}

function offsetAt(epochMs: number, timeZone: string): number {
  const p = zoneParts(new Date(epochMs), timeZone);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(epochMs / 1000) * 1000;
}

export function wall(
  y: number,
  mo: number,
  d: number,
  h = 0,
  mi = 0,
  timeZone = localZone(),
): Date {
  const guessed = Date.UTC(y, mo - 1, d, h, mi);
  let target = guessed - offsetAt(guessed, timeZone);
  const refined = offsetAt(target, timeZone);
  if (guessed - refined !== target && offsetAt(guessed - refined, timeZone) === refined) {
    target = guessed - refined;
  }
  return new Date(target);
}

function dayNum(y: number, mo: number, d: number): number {
  return Math.round(Date.UTC(y, mo - 1, d) / DAY_MS);
}

function ymd(n: number): { readonly y: number; readonly mo: number; readonly d: number } {
  const t = new Date(n * DAY_MS);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

function weekday(n: number): number {
  return (((n + 4) % 7) + 7) % 7;
}

function monthLen(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

function dayOf(date: Date, timeZone: string): number {
  const p = zoneParts(date, timeZone);
  return dayNum(p.y, p.mo, p.d);
}

function addMonths(n: number, count: number): number {
  const { y, mo, d } = ymd(n);
  const total = y * 12 + mo - 1 + count;
  const nextY = Math.floor(total / 12);
  const nextMo = total - nextY * 12 + 1;
  return dayNum(nextY, nextMo, Math.min(d, monthLen(nextY, nextMo)));
}

interface LocaleInfo {
  readonly locale: string;
  readonly order: string;
  readonly weekStart: number;
  readonly hour12: boolean;
}

const localeCache = new Map<string, LocaleInfo>();

function localeInfo(inputLocale?: string): LocaleInfo {
  const locale =
    inputLocale ?? (typeof navigator !== "undefined" ? navigator.language : undefined) ?? "en-US";
  const cached = localeCache.get(locale);
  if (cached) return cached;
  const order = dtf(locale, { year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(2026, 11, 24))
    .map((p) => p.type[0] ?? "")
    .filter((c) => c === "y" || c === "m" || c === "d")
    .join("")
    .toUpperCase();
  let weekStart = /^(en-US|ja|he|pt-BR)/.test(locale) ? 0 : 1;
  try {
    const intlLocale = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { readonly firstDay: number };
      weekInfo?: { readonly firstDay: number };
    };
    const info = intlLocale.getWeekInfo?.() ?? intlLocale.weekInfo;
    if (info) weekStart = info.firstDay % 7;
  } catch {
    // Keep locale fallback when Intl.Locale week info is unavailable.
  }
  const hour12 = /h1[12]/.test(
    dtf(locale, { hour: "numeric" }).resolvedOptions().hourCycle ?? "h12",
  );
  const resolved: LocaleInfo = { locale, order, weekStart, hour12 };
  localeCache.set(locale, resolved);
  return resolved;
}

const WD = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const WD_ABBR: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  tues: 2,
  wed: 3,
  weds: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  fri: 5,
  sat: 6,
};
const MO = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
] as const;
const MO_ABBR: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};
const NUMW: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  couple: 2,
  few: 3,
};
type UnitName = "second" | "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year";
const UNITS: ReadonlyArray<readonly [UnitName, RegExp]> = [
  ["second", /^(s|secs?|seconds?)$/],
  ["minute", /^(m|mins?|minutes?)$/],
  ["hour", /^(h|hrs?|hours?)$/],
  ["day", /^(d|days?)$/],
  ["week", /^(w|wks?|weeks?)$/],
  ["month", /^(mo|mos|mths?|months?)$/],
  ["quarter", /^(qtrs?|quarters?)$/],
  ["year", /^(y|yrs?|years?)$/],
];
type PeriodName = "week" | "weekend" | "month" | "quarter" | "year";
const PERIODS = new Set<string>(["week", "weekend", "month", "quarter", "year"]);
const PARTS: Record<string, readonly [number, number]> = {
  morning: [9, 0],
  afternoon: [14, 0],
  evening: [18, 0],
  night: [21, 0],
  tonight: [20, 0],
  noon: [12, 0],
  midday: [12, 0],
  midnight: [0, 0],
  eod: [17, 0],
};
const FILLER = new Set(["on", "the", "of", "by", "due", "@", "at", "from", "between"]);
const VOCAB = [
  ...WD,
  ...Object.keys(WD_ABBR),
  ...MO,
  ...Object.keys(MO_ABBR),
  "today",
  "tomorrow",
  "tonight",
  "yesterday",
  "now",
  "next",
  "last",
  "this",
  "past",
  "coming",
  "week",
  "weekend",
  "month",
  "quarter",
  "year",
  "days",
  "weeks",
  "months",
  "years",
  "hours",
  "minutes",
  "ago",
  "later",
  "end",
  "start",
  "noon",
  "midnight",
  "morning",
  "afternoon",
  "evening",
  "night",
];
const SEP = new Set([
  "-",
  String.fromCharCode(0x2013),
  String.fromCharCode(0x2014),
  "to",
  "until",
  "till",
  "thru",
  "through",
]);

function unitOf(w: string | undefined): UnitName | undefined {
  if (!w) return undefined;
  return UNITS.find(([, re]) => re.test(w))?.[0];
}
function numOf(w: string | undefined): number | undefined {
  if (!w) return undefined;
  return /^\d+$/.test(w) ? Number(w) : NUMW[w];
}
function wdOf(w: string | undefined): number {
  if (!w) return -1;
  const abbr = WD_ABBR[w];
  if (abbr !== undefined) return abbr;
  return WD.findIndex((name) => w.length >= 3 && name.startsWith(w));
}
function moOf(w: string | undefined): number {
  if (!w) return 0;
  const abbr = MO_ABBR[w];
  if (abbr !== undefined) return abbr;
  const exact = (MO as readonly string[]).indexOf(w);
  if (exact >= 0) return exact + 1;
  const prefix = MO.findIndex((name) => w.length >= 4 && name.startsWith(w));
  return prefix >= 0 ? prefix + 1 : 0;
}
function isTomorrow(w: string): boolean {
  return w === "tmr" || w === "tmrw" || w === "tmw" || (w.length >= 3 && "tomorrow".startsWith(w));
}
function isYesterday(w: string): boolean {
  return w.length >= 3 && "yesterday".startsWith(w);
}
function yearOf(w: string | undefined): number {
  if (!w) return 0;
  if (/^\d{4}$/.test(w)) return Number(w);
  if (/^'\d{2}$/.test(w)) return 2000 + Number(w.slice(1));
  return 0;
}
function dom(w: string | undefined): number {
  return w && /^\d{1,2}$/.test(w) && Number(w) >= 1 && Number(w) <= 31 ? Number(w) : 0;
}

interface Token {
  readonly w: string;
  readonly i: number;
  readonly e: number;
  readonly ord?: boolean;
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const match of text.matchAll(/[^\s,]+/g)) {
    const start = match.index;
    const raw = match[0];
    let w = raw
      .toLowerCase()
      .replace(/[.;!?)]+$/, "")
      .replace(/^[(]+/, "");
    let ord = false;
    if (/^\d{1,2}(st|nd|rd|th)$/.test(w)) {
      w = w.replace(/\D+$/, "");
      ord = true;
    }
    w = w
      .replace(/^(\d{1,2}(?::\d{2})?)\s*(a\.m|p\.m)$/, (_, a: string, b: string) => `${a}${b[0]}m`)
      .replace(/^(a|p)\.m$/, "$1m");
    const rangeMatch = w.match(
      /^(\d{1,2}(?::\d{2})?(?:am|pm|a|p)?)[-–—](\d{1,2}(?::\d{2})?(?:am|pm|a|p)?)$/,
    );
    const prev = out.at(-1);
    if (
      rangeMatch &&
      rangeMatch[1] &&
      rangeMatch[2] &&
      (/[:ap]/.test(w) || (prev && moOf(prev.w)))
    ) {
      const mid = start + rangeMatch[1].length;
      out.push(
        { w: rangeMatch[1], i: start, e: mid },
        { w: "-", i: mid, e: mid + 1 },
        { w: rangeMatch[2], i: mid + 1, e: start + raw.length },
      );
      continue;
    }
    if (w) out.push({ w, i: start, e: start + raw.length, ord });
  }
  return out;
}

interface ParseContext {
  readonly tz: string;
  readonly now: Date;
  readonly today: number;
  readonly info: LocaleInfo;
  readonly weekStart: number;
  readonly prefer: "future" | "past";
  readonly order: string;
}

export interface DateCraftParseOptions {
  readonly now?: Date;
  readonly timeZone?: string;
  readonly locale?: string;
  readonly hour12?: boolean;
  readonly prefer?: "future" | "past";
  readonly order?: string;
  readonly weekStartsOn?: number;
  readonly partial?: boolean;
}

function ctxOf(opts: DateCraftParseOptions = {}): ParseContext {
  const tz = opts.timeZone ?? localZone();
  const now = opts.now ?? new Date();
  const baseInfo = localeInfo(opts.locale);
  const info = opts.hour12 === undefined ? baseInfo : { ...baseInfo, hour12: opts.hour12 };
  return {
    tz,
    now,
    today: dayOf(now, tz),
    info,
    weekStart: opts.weekStartsOn ?? info.weekStart,
    prefer: opts.prefer ?? "future",
    order: opts.order ?? info.order,
  };
}

interface TimeSpec {
  readonly h: number;
  readonly mi: number;
  readonly n: number;
  readonly mer?: "a" | "p";
  readonly part?: boolean;
}

function guessHour(h: number, colon: boolean, c: ParseContext): number {
  if (h === 0 || h >= 13) return h;
  if (colon && !c.info.hour12) return h;
  return h <= 6 ? h + 12 : h;
}

function timeAt(tokens: readonly Token[], index: number, c: ParseContext): TimeSpec | null {
  const w = tokens[index]?.w;
  const next = tokens[index + 1]?.w;
  if (!w) return null;
  const mer = (h: number, m: string) => (m[0] === "p" ? (h % 12) + 12 : h % 12);
  const meridiemMatch = w.match(/^(\d{1,2})(?::(\d{2}))?(am|pm|a|p)$/);
  if (meridiemMatch && meridiemMatch[1] && meridiemMatch[3]) {
    const h = Number(meridiemMatch[1]);
    const mi = Number(meridiemMatch[2] ?? 0);
    if (h > 0 && h <= 12 && mi < 60) {
      return { h: mer(h, meridiemMatch[3]), mi, n: 1, mer: meridiemMatch[3][0] as "a" | "p" };
    }
  }
  const colonMatch = w.match(/^(\d{1,2}):(\d{2})$/);
  if (colonMatch && colonMatch[1] && colonMatch[2]) {
    const h = Number(colonMatch[1]);
    const mi = Number(colonMatch[2]);
    if (h < 24 && mi < 60) {
      if (next && /^(am|pm|a|p)$/.test(next) && h > 0 && h <= 12) {
        return { h: mer(h, next), mi, n: 2, mer: next[0] as "a" | "p" };
      }
      return { h: guessHour(h, true, c), mi, n: 1 };
    }
  }
  if (/^\d{1,2}$/.test(w) && next && /^(am|pm|a|p)$/.test(next)) {
    const h = Number(w);
    if (h > 0 && h <= 12) {
      return { h: mer(h, next), mi: 0, n: 2, mer: next[0] as "a" | "p" };
    }
  }
  const part = w !== "tonight" ? PARTS[w] : undefined;
  if (part) return { h: part[0], mi: part[1], n: 1, part: true };
  return null;
}

type DateSpec = {
  day?: number | undefined;
  rel?: boolean | undefined;
  none?: boolean | undefined;
  instant?: number | undefined;
  a?: number | undefined;
  b?: number | undefined;
  grain?: "day" | "week" | "weekend" | "month" | "quarter" | "year" | undefined;
  alt?: number | undefined;
  conflict?: boolean | undefined;
  time?: { readonly h: number; readonly mi: number } | undefined;
};

function monthDay(mo: number, d: number, y: number, c: ParseContext): DateSpec | null {
  const cy = ymd(c.today).y;
  if (y) return d <= monthLen(y, mo) ? { day: dayNum(y, mo, d) } : null;
  let nextY = cy;
  if (d > monthLen(nextY, mo) && !(mo === 2 && d === 29)) return null;
  const at = (year: number) => (d <= monthLen(year, mo) ? dayNum(year, mo, d) : null);
  let day = at(nextY);
  if (c.prefer === "future" && (day === null || day < c.today)) {
    for (nextY = cy + 1; nextY < cy + 9 && at(nextY) === null; nextY += 1) {
      // Leap-day search.
    }
    day = at(nextY);
  }
  if (c.prefer === "past" && (day === null || day > c.today)) {
    for (nextY = cy - 1; nextY > cy - 9 && at(nextY) === null; nextY -= 1) {
      // Leap-day search.
    }
    day = at(nextY);
  }
  return day === null ? null : { day };
}

function period(p: PeriodName, offset: number, c: ParseContext): DateSpec {
  const t0 = c.today;
  const { y, mo } = ymd(t0);
  if (p === "week") {
    const a = t0 - ((weekday(t0) - c.weekStart + 7) % 7) + 7 * offset;
    return { a, b: a + 6, grain: "week" };
  }
  if (p === "weekend") {
    let sat = t0 + ((6 - weekday(t0) + 7) % 7);
    if (weekday(t0) === 0) sat = t0 - 1;
    sat += 7 * offset;
    return { a: offset === 0 && weekday(t0) === 0 ? t0 : sat, b: sat + 1, grain: "weekend" };
  }
  if (p === "month") {
    const a = addMonths(dayNum(y, mo, 1), offset);
    return { a, b: addMonths(a, 1) - 1, grain: "month" };
  }
  if (p === "quarter") {
    const a = addMonths(dayNum(y, 3 * Math.floor((mo - 1) / 3) + 1, 1), 3 * offset);
    return { a, b: addMonths(a, 3) - 1, grain: "quarter" };
  }
  const a = dayNum(y + offset, 1, 1);
  return { a, b: dayNum(y + offset, 12, 31), grain: "year" };
}

function dateOf(
  words: readonly string[],
  c: ParseContext,
  raw: { readonly ord?: boolean; readonly the?: boolean; readonly first?: string | undefined },
): DateSpec | null {
  const n = words.length;
  const t0 = c.today;
  const fut = c.prefer !== "past";
  if (!n) return { none: true };
  const one = n === 1 ? words[0] : undefined;
  if (one === "now" || (n === 2 && words[0] === "right" && words[1] === "now")) {
    return { instant: c.now.getTime() };
  }
  if (one === "today" || one === "tod" || one === "tdy" || one === "tonight") {
    return { day: t0, rel: true };
  }
  if (one && isTomorrow(one)) return { day: t0 + 1, rel: true };
  if (one && isYesterday(one)) return { day: t0 - 1, rel: true };
  if (n === 3 && words[0] === "day" && words[1] === "after" && words[2] && isTomorrow(words[2])) {
    return { day: t0 + 2, rel: true };
  }
  if (n === 3 && words[0] === "day" && words[1] === "before" && words[2] && isYesterday(words[2])) {
    return { day: t0 - 2, rel: true };
  }
  const wk0 = t0 - ((weekday(t0) - c.weekStart + 7) % 7);
  if (n <= 2) {
    const mod = n === 2 ? (words[0] ?? "") : "";
    const wd = wdOf(words[n - 1]);
    if (wd >= 0 && (!mod || ["this", "next", "last", "coming", "past"].includes(mod))) {
      const ahead = (wd - weekday(t0) + 7) % 7 || 7;
      if (!mod || mod === "coming") {
        return { day: c.prefer === "past" && !mod ? t0 + ahead - 7 : t0 + ahead, rel: true };
      }
      if (mod === "this") {
        const d = wk0 + ((wd - c.weekStart + 7) % 7);
        return { day: d < t0 && fut ? d + 7 : d, rel: true };
      }
      if (mod === "next") return { day: wk0 + 7 + ((wd - c.weekStart + 7) % 7), rel: true };
      return { day: t0 + ahead - 7, rel: true };
    }
    const pWord = words[1];
    if (
      n === 2 &&
      words[0] &&
      ["this", "next", "last", "past"].includes(words[0]) &&
      pWord &&
      PERIODS.has(pWord)
    ) {
      const offset = words[0] === "this" ? 0 : words[0] === "next" ? 1 : -1;
      return period(pWord as PeriodName, offset, c);
    }
  }
  // Relative offsets: "in 2 weeks", "in 3 days", "3 days ago", "+3d", "2h"
  {
    let k = 0;
    let sign = 1;
    let num: number | undefined;
    let unit: UnitName | undefined;
    let end = n;
    if (words[0] === "in") k = 1;
    const lastWord = words.at(-1);
    if (lastWord === "ago") {
      sign = -1;
      end = n - 1;
    } else if (lastWord === "later") {
      end = n - 1;
    } else if (n >= 3 && (lastWord === "now" || lastWord === "today") && unitOf(words.at(-2))) {
      end = n - 1;
    }
    const slice = words.slice(k, end);
    const compact = slice.length === 1 ? slice[0]?.match(/^\+?(\d+)(mo|d|w|y|h|m)$/) : null;
    if (compact && compact[1] && compact[2]) {
      num = Number(compact[1]);
      unit = unitOf(compact[2]);
    } else if (slice.length === 2) {
      num = numOf(slice[0]);
      unit = unitOf(slice[1]);
    } else if (slice.length === 3 && slice[0] === "couple" && slice[1] === "of") {
      num = 2;
      unit = unitOf(slice[2]);
    } else if (slice.length === 1 && k === 1) {
      num = 1;
      unit = unitOf(slice[0]);
    }
    const marked = k > 0 || end < n || /^\+/.test(raw.first ?? "");
    if (unit && num !== undefined) {
      if (marked || (unit !== "second" && unit !== "minute" && unit !== "hour")) {
        const q = sign * num;
        if (unit === "second") return { instant: c.now.getTime() + q * 1_000 };
        if (unit === "minute") return { instant: c.now.getTime() + q * 60_000 };
        if (unit === "hour") return { instant: c.now.getTime() + q * 3_600_000 };
        if (unit === "day") return { day: t0 + q, rel: true };
        if (unit === "week") return { day: t0 + 7 * q, rel: true };
        const months = unit === "month" ? 1 : unit === "quarter" ? 3 : 12;
        return { day: addMonths(t0, q * months), rel: true };
      }
    }
  }
  // Rolling ranges: "last 7 days", "next 30 days"
  if (n === 3 && words[0] && ["last", "past", "next"].includes(words[0])) {
    const q = numOf(words[1]);
    const u = unitOf(words[2]);
    if (q && u && u !== "second" && u !== "minute" && u !== "hour") {
      const forward = words[0] === "next";
      const span = (d: number) => {
        if (u === "day") return d + (forward ? q - 1 : -(q - 1));
        if (u === "week") return d + (forward ? 7 * q - 1 : -(7 * q - 1));
        const months = u === "month" ? 1 : u === "quarter" ? 3 : 12;
        return forward ? addMonths(d, q * months) - 1 : addMonths(d, -q * months) + 1;
      };
      return forward ? { a: t0, b: span(t0), grain: "day" } : { a: span(t0), b: t0, grain: "day" };
    }
  }
  // Period edges: "end of month", "eom", "eow", "start of next week"
  {
    const shortEdges: Record<string, readonly ["end", PeriodName]> = {
      eow: ["end", "week"],
      eom: ["end", "month"],
      eoq: ["end", "quarter"],
      eoy: ["end", "year"],
    };
    const short = one ? shortEdges[one] : undefined;
    let edge: "start" | "end" | undefined;
    let offset = 0;
    let p: string | undefined;
    if (short) {
      [edge, p] = short;
    } else if ((words[0] === "end" || words[0] === "start" || words[0] === "beginning") && n >= 2) {
      edge = words[0] === "end" ? "end" : "start";
      const rest = words.slice(1);
      if (rest.length === 2 && rest[0] && ["this", "next", "last"].includes(rest[0])) {
        offset = rest[0] === "next" ? 1 : rest[0] === "last" ? -1 : 0;
        p = rest[1];
      } else if (rest.length === 1) {
        p = rest[0];
      }
    }
    if (edge && p && PERIODS.has(p) && p !== "weekend") {
      const r = period(p as PeriodName, offset, c);
      if (p === "week" && edge === "end" && r.a !== undefined) {
        return { day: r.a + ((5 - weekday(r.a) + 7) % 7), rel: true };
      }
      const edgeDay = edge === "end" ? r.b : r.a;
      return edgeDay !== undefined ? { day: edgeDay, rel: true } : null;
    }
  }
  // Quarters: "q1", "q4 2026"
  {
    const first = one ?? words[0] ?? "";
    const qMatch = first.match(/^q([1-4])$/);
    const y = n === 2 ? yearOf(words[1]) : 0;
    if (qMatch && qMatch[1] && (n === 1 || y)) {
      const qNum = Number(qMatch[1]);
      let year = y || ymd(t0).y;
      const a = dayNum(year, 3 * (qNum - 1) + 1, 1);
      if (!y && fut && addMonths(a, 3) - 1 < t0) year += 1;
      const start = dayNum(year, 3 * (qNum - 1) + 1, 1);
      return { a: start, b: addMonths(start, 3) - 1, grain: "quarter" };
    }
  }
  // ISO 8601
  if (one && /^\d{4}-\d{2}-\d{2}/.test(one)) {
    const match = one.match(
      /^(\d{4})-(\d{2})-(\d{2})(?:t(\d{2}):(\d{2})(?::(\d{2}))?(z|[+-]\d{2}:?\d{2})?)?$/,
    );
    if (!match || !match[1] || !match[2] || !match[3]) return null;
    const y = Number(match[1]);
    const mo = Number(match[2]);
    const d = Number(match[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > monthLen(y, mo)) return null;
    if (match[4] && match[7]) return { instant: Date.parse(one.toUpperCase()) };
    return match[4] && match[5]
      ? { day: dayNum(y, mo, d), time: { h: Number(match[4]), mi: Number(match[5]) } }
      : { day: dayNum(y, mo, d) };
  }
  // Numeric dates: "12/24", "24.12.2026", "3/4"
  if (one && /^\d{1,4}[/.-]\d{1,2}(?:[/.-]\d{2,4})?$/.test(one)) {
    const partsRaw = one.split(/[/.-]/);
    const parts = partsRaw.map(Number);
    let y = 0;
    let mo = 0;
    let d = 0;
    let alt: { readonly mo: number; readonly d: number } | null = null;
    if ((partsRaw[0]?.length ?? 0) === 4) {
      y = parts[0] ?? 0;
      mo = parts[1] ?? 0;
      d = parts[2] ?? 0;
    } else {
      const p0 = parts[0] ?? 0;
      const p1 = parts[1] ?? 0;
      const dmy = c.order === "DMY";
      mo = dmy ? p1 : p0;
      d = dmy ? p0 : p1;
      y = parts[2] !== undefined ? (parts[2] < 100 ? 2000 + parts[2] : parts[2]) : 0;
      if (p0 <= 12 && p1 <= 12 && p0 !== p1) alt = { mo: d, d: mo };
    }
    if ((mo > 12 || d > 31) && !alt && (partsRaw[0]?.length ?? 0) < 4 && d <= 12 && mo <= 31) {
      [mo, d] = [d, mo];
    }
    if (!mo || mo > 12 || !d) return null;
    const resolved = monthDay(mo, d, y, c);
    if (!resolved) return null;
    if (alt) {
      const other = monthDay(alt.mo, alt.d, y, c);
      if (other?.day !== undefined) resolved.alt = other.day;
    }
    return resolved;
  }
  // Month names: "jan 5", "5 jan", "december 24 2027", "fri dec 18"
  {
    let slice = words;
    let wd = -1;
    if (slice.length >= 2 && wdOf(slice[0]) >= 0) {
      wd = wdOf(slice[0]);
      slice = slice.slice(1);
    }
    const [p, q, r] = slice;
    let mo = 0;
    let d = 0;
    let y = 0;
    if (
      slice.length >= 2 &&
      moOf(p) &&
      dom(q) &&
      (slice.length === 2 || (slice.length === 3 && (y = yearOf(r)) > 0))
    ) {
      mo = moOf(p);
      d = dom(q);
    } else if (
      slice.length >= 2 &&
      dom(p) &&
      moOf(q) &&
      (slice.length === 2 || (slice.length === 3 && (y = yearOf(r)) > 0))
    ) {
      mo = moOf(q);
      d = dom(p);
    }
    if (mo) {
      const resolved = monthDay(mo, d, y, c);
      if (!resolved) return null;
      if (wd >= 0 && resolved.day !== undefined && weekday(resolved.day) !== wd) {
        resolved.conflict = true;
      }
      return resolved;
    }
    if (wd < 0 && slice.length <= 2 && moOf(p) && (slice.length === 1 || (y = yearOf(q)) > 0)) {
      const mNum = moOf(p);
      let year = y || ymd(t0).y;
      if (!y && fut && dayNum(year, mNum, monthLen(year, mNum)) < t0) year += 1;
      if (!y && !fut && dayNum(year, mNum, 1) > t0) year -= 1;
      return {
        a: dayNum(year, mNum, 1),
        b: dayNum(year, mNum, monthLen(year, mNum)),
        grain: "month",
      };
    }
  }
  // "the 24th"
  if (one && dom(one) && (raw.ord || raw.the)) {
    const { y, mo } = ymd(t0);
    let resolved = monthDay(mo, dom(one), y, c);
    if (resolved?.day !== undefined && resolved.day < t0 && fut) {
      resolved = monthDay(mo === 12 ? 1 : mo + 1, dom(one), mo === 12 ? y + 1 : y, c);
    }
    return resolved;
  }
  return null;
}

interface SingleSpec extends Omit<DateSpec, "time"> {
  time: TimeSpec | null;
}

function single(tokens: readonly Token[], c: ParseContext, base?: SingleSpec): SingleSpec | null {
  const t = tokens.slice();
  let time: TimeSpec | null = null;
  const tonight = t.findIndex((x) => x.w === "tonight");
  for (let k = 0; k < t.length; k += 1) {
    let hit = timeAt(t, k, c);
    const nextToken = t[k + 1];
    if (!hit && t[k]?.w === "at" && nextToken && /^\d{1,2}(:\d{2})?$/.test(nextToken.w)) {
      const [hStr, miStr] = nextToken.w.split(":");
      const h = Number(hStr);
      const mi = Number(miStr ?? 0);
      if (h < 24 && mi < 60) {
        hit = { h: guessHour(h, nextToken.w.includes(":"), c), mi, n: 2 };
      } else {
        return null;
      }
    }
    if (hit) {
      if (time) return null;
      time = hit;
      t.splice(k, hit.n);
      k -= 1;
    }
  }
  if (!time && tonight >= 0) time = { h: 20, mi: 0, n: 0, part: true };
  const words = t.filter((x) => !FILLER.has(x.w));
  const the = t.some((x) => x.w === "the");
  let d = dateOf(
    words.map((x) => x.w),
    c,
    { ord: words.length === 1 && !!words[0]?.ord, the, first: words[0]?.w },
  );
  // Bare hour after a relative day word: "fri 3", "tomorrow 9"
  const lastWord = words.at(-1);
  if (!d && !time && words.length >= 2 && lastWord && /^\d{1,2}$/.test(lastWord.w)) {
    const h = Number(lastWord.w);
    if (h <= 23) {
      const rest = dateOf(
        words.slice(0, -1).map((x) => x.w),
        c,
        {},
      );
      if (rest?.rel) {
        d = rest;
        time = { h: guessHour(h, false, c), mi: 0, n: 1 };
      }
    }
  }
  if (!d && base && words.length === 1 && dom(words[0]?.w)) {
    const baseDay = base.day ?? base.b;
    if (baseDay !== undefined) {
      const { y, mo } = ymd(baseDay);
      const dd = dom(words[0]?.w);
      if (dd <= monthLen(y, mo)) d = { day: dayNum(y, mo, dd) };
    }
  }
  if (!d) return null;
  if (d.none && !time) return null;
  if (d.time && time) return null;
  const finalTime = d.time ? { ...d.time, n: 0 } : time;
  return { ...d, time: finalTime };
}

export interface DateCraftResult {
  readonly start: Date;
  readonly end: Date | null;
  readonly allDay: boolean;
  readonly grain: "minute" | "day" | "week" | "weekend" | "month" | "quarter" | "year";
  readonly days?: number;
  readonly reversed?: boolean;
  readonly ambiguous?: { readonly other: Date };
  readonly conflict?: boolean;
  readonly text: string;
  readonly index: number;
}

function build(r: SingleSpec, c: ParseContext): Omit<DateCraftResult, "text" | "index"> | null {
  const tz = c.tz;
  const at = (dayNumber: number, tm: TimeSpec | null) => {
    const { y, mo, d } = ymd(dayNumber);
    return tm ? wall(y, mo, d, tm.h, tm.mi, tz) : wall(y, mo, d, 0, 0, tz);
  };
  if (r.instant !== undefined) {
    return { start: new Date(r.instant), end: null, allDay: false, grain: "minute" };
  }
  if (r.a !== undefined && r.b !== undefined) {
    if (r.time) return null;
    return {
      start: at(r.a, null),
      end: at(r.b, null),
      allDay: true,
      grain: r.grain ?? "day",
      days: r.b - r.a + 1,
    };
  }
  let day = r.none ? c.today : (r.day ?? c.today);
  if (r.none && r.time) {
    const candidate = at(day, r.time);
    if (candidate < c.now && c.prefer === "future") day += 1;
  }
  return {
    start: at(day, r.time),
    end: null,
    allDay: !r.time,
    grain: r.time ? "minute" : "day",
    ...(r.alt !== undefined ? { ambiguous: { other: at(r.alt, r.time) } } : {}),
    ...(r.conflict ? { conflict: true } : {}),
  };
}

function parseTokens(
  tokens: readonly Token[],
  c: ParseContext,
): Omit<DateCraftResult, "text" | "index"> | null {
  if (!tokens.length) return null;
  const sepIndex = tokens.findIndex(
    (x, i) =>
      i > 0 &&
      i < tokens.length - 1 &&
      (SEP.has(x.w) || (x.w === "and" && tokens.some((y) => y.w === "between"))),
  );
  if (sepIndex > 0) {
    const left = tokens
      .slice(0, sepIndex)
      .filter((x, i) => i > 0 || (x.w !== "from" && x.w !== "between"));
    const right = tokens.slice(sepIndex + 1);
    let a = single(left, c);
    if (
      !a &&
      left.length === 1 &&
      left[0] &&
      /^\d{1,2}(:\d{2})?$/.test(left[0].w) &&
      right.length === 1 &&
      timeAt(right, 0, c)
    ) {
      const [hStr, mStr] = left[0].w.split(":");
      const h = Number(hStr);
      const m = Number(mStr ?? 0);
      if (h < 24 && m < 60) {
        a = { none: true, time: { h: guessHour(h, left[0].w.includes(":"), c), mi: m, n: 1 } };
      }
    }
    if (a) {
      let b = single(right, c, a);
      if (b?.time && a.time && !a.time.mer && b.time.mer && a.none && b.none) {
        const leftNum = left.find((x) => /^\d/.test(x.w));
        if (leftNum) {
          const h = Number(leftNum.w.split(":")[0]) % 12;
          const alt = b.time.mer === "p" ? h + 12 : h;
          if (alt * 60 + a.time.mi <= b.time.h * 60 + b.time.mi) {
            a = { ...a, time: { ...a.time, h: alt } };
          }
        }
      }
      if (
        b?.rel &&
        a.day !== undefined &&
        b.day !== undefined &&
        right.length === 1 &&
        wdOf(right[0]?.w) >= 0
      ) {
        b = { ...b, day: a.day + ((weekday(b.day) - weekday(a.day) + 7) % 7) };
      }
      if (b) {
        let rightSpec: SingleSpec = b;
        if (rightSpec.none && rightSpec.time) {
          rightSpec = {
            ...a,
            ...rightSpec,
            none: a.none,
            day: a.day,
            instant: undefined,
            time: rightSpec.time,
          };
        }
        const builtA = build(a, c);
        const builtB = build(rightSpec, c);
        if (builtA && builtB && !builtA.end && !builtB.end) {
          let s = builtA.start;
          let e = builtB.start;
          let reversed = false;
          if (builtA.allDay && builtB.allDay) {
            if (e < s && rightSpec.day !== undefined && !right.some((x) => yearOf(x.w))) {
              const { y, mo, d } = ymd(rightSpec.day);
              const nextDay = dayNum(y + 1, mo, Math.min(d, monthLen(y + 1, mo)));
              const nextParts = ymd(nextDay);
              e = wall(nextParts.y, nextParts.mo, nextParts.d, 0, 0, c.tz);
            }
            if (e < s) {
              [s, e] = [e, s];
              reversed = true;
            }
            const days = dayOf(e, c.tz) - dayOf(s, c.tz) + 1;
            return {
              start: s,
              end: e,
              allDay: true,
              grain: "day",
              days,
              ...(reversed ? { reversed: true } : {}),
            };
          }
          if (builtA.allDay !== builtB.allDay) return null;
          if (e <= s && a.none && rightSpec.none) e = new Date(e.getTime() + DAY_MS);
          if (e < s) {
            [s, e] = [e, s];
            reversed = true;
          }
          return {
            start: s,
            end: e,
            allDay: false,
            grain: "minute",
            ...(reversed ? { reversed: true } : {}),
          };
        }
      }
    }
  }
  const singleResult = single(tokens, c);
  return singleResult ? build(singleResult, c) : null;
}

function complete(
  tokens: readonly Token[],
  c: ParseContext,
): Omit<DateCraftResult, "text" | "index"> | null {
  const last = tokens.at(-1);
  if (!last || !/^[a-z]+$/.test(last.w)) return null;
  const seen = new Map<string, Omit<DateCraftResult, "text" | "index">>();
  for (const word of new Set(VOCAB)) {
    if (word === last.w || !word.startsWith(last.w)) continue;
    const candidate = parseTokens([...tokens.slice(0, -1), { ...last, w: word }], c);
    if (candidate) {
      seen.set(
        `${candidate.start.getTime()}|${candidate.end ? candidate.end.getTime() : ""}|${candidate.allDay}`,
        candidate,
      );
    }
  }
  return seen.size === 1 ? ([...seen.values()][0] ?? null) : null;
}

export function parse(text: string, opts: DateCraftParseOptions = {}): DateCraftResult | null {
  const c = ctxOf(opts);
  const tokens = tokenize(text);
  const first = tokens[0];
  const last = tokens.at(-1);
  if (!first || !last) return null;
  const attach = (r: Omit<DateCraftResult, "text" | "index"> | null): DateCraftResult | null =>
    r ? { ...r, text: text.slice(first.i, last.e), index: first.i } : null;
  const exact = parseTokens(tokens, c);
  if (exact || !opts.partial) return attach(exact);
  return attach(complete(tokens, c));
}

function tidy(text: string): string {
  return text.replace(/GMT-(\d)/g, "GMT−$1").replace(/\u202f/g, " ");
}

export interface DateCraftFormatOptions {
  readonly now?: Date;
  readonly timeZone?: string;
  readonly locale?: string;
  readonly weekday?: boolean;
  readonly hour12?: boolean;
}

export function format(date: Date, opts: DateCraftFormatOptions = {}): string {
  const tz = opts.timeZone ?? localZone();
  const now = opts.now ?? new Date();
  const showYear = zoneParts(date, tz).y !== zoneParts(now, tz).y;
  const formatOptions: Intl.DateTimeFormatOptions = {
    timeZone: tz,
    month: "short",
    day: "numeric",
    ...(opts.weekday !== false ? { weekday: "short" } : {}),
    ...(showYear ? { year: "numeric" } : {}),
  };
  return tidy(dtf(opts.locale, formatOptions).format(date));
}

function formatTime(date: Date, opts: DateCraftFormatOptions = {}): string {
  const formatOptions: Intl.DateTimeFormatOptions = {
    timeZone: opts.timeZone ?? localZone(),
    hour: "numeric",
    minute: "2-digit",
    ...(opts.hour12 === true
      ? { hour12: true }
      : opts.hour12 === false
        ? { hourCycle: "h23" }
        : {}),
  };
  return tidy(dtf(opts.locale, formatOptions).format(date));
}

function relative(
  date: Date,
  opts: {
    readonly now?: Date;
    readonly timeZone?: string;
    readonly locale?: string;
    readonly day?: boolean;
  } = {},
): string {
  const now = opts.now ?? new Date();
  const tz = opts.timeZone ?? localZone();
  const rtf = new Intl.RelativeTimeFormat(opts.locale, { numeric: "auto", style: "long" });
  const ms = date.getTime() - now.getTime();
  const abs = Math.abs(ms);
  const sign = Math.sign(ms) || 1;
  if (!opts.day) {
    if (abs < 60_000) return rtf.format(0, "second");
    if (abs < 3_600_000) return rtf.format(sign * Math.floor(abs / 60_000), "minute");
    if (abs < DAY_MS) return rtf.format(sign * Math.floor(abs / 3_600_000), "hour");
  }
  const days = dayOf(date, tz) - dayOf(now, tz);
  const absDays = Math.abs(days);
  if (absDays < 14) return rtf.format(days, "day");
  if (absDays < 56) return rtf.format(Math.trunc(days / 7), "week");
  const dParts = zoneParts(date, tz);
  const nParts = zoneParts(now, tz);
  const months = (dParts.y - nParts.y) * 12 + dParts.mo - nParts.mo;
  if (Math.abs(months) < 12) return rtf.format(months, "month");
  return rtf.format(Math.trunc(months / 12), "year");
}

export interface DateCraftDescription {
  readonly date: string;
  readonly time: string;
  readonly relative: string;
  readonly label: string;
}

export function describe(
  result: Pick<DateCraftResult, "start" | "allDay">,
  opts: DateCraftFormatOptions = {},
): DateCraftDescription {
  const date = format(result.start, opts);
  const time = result.allDay ? "" : formatTime(result.start, opts);
  const rel = relative(result.start, {
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.timeZone ? { timeZone: opts.timeZone } : {}),
    ...(opts.locale ? { locale: opts.locale } : {}),
    day: result.allDay,
  });
  return {
    date,
    time,
    relative: rel,
    label: time ? `${date}, ${time}` : date,
  };
}
