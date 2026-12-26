/**
 * Fork: Google Calendar's own event colors. Light keeps the calendar's color, with white text. Dark
 * repaints as Google does: the same hue, about three quarters of the color, held to a middle
 * lightness, with dark text on the light ones.
 */

// Google's API answers in its old palette, while its own pages paint the current one.
const CURRENT: Record<string, string> = {
  // Calendars
  "#ac725e": "#795548",
  "#d06b64": "#e67c73",
  "#f83a22": "#d50000",
  "#fa573c": "#f4511e",
  "#ff7537": "#ef6c00",
  "#ffad46": "#f09300",
  "#42d692": "#009688",
  "#16a765": "#0b8043",
  "#7bd148": "#7cb342",
  "#b3dc6c": "#c0ca33",
  "#fbe983": "#e4c441",
  "#fad165": "#f6bf26",
  "#92e1c0": "#33b679",
  "#9fe1e7": "#039be5",
  "#9fc6e7": "#4285f4",
  "#4986e7": "#3f51b5",
  "#9a9cff": "#7986cb",
  "#b99aff": "#b39ddb",
  "#c2c2c2": "#616161",
  "#cabdbf": "#a79b8e",
  "#cca6ac": "#ad1457",
  "#f691b2": "#d81b60",
  "#cd74e6": "#8e24aa",
  "#a47ae2": "#9e69af",
  // Single events
  "#a4bdfc": "#7986cb",
  "#7ae7bf": "#33b679",
  "#dbadff": "#8e24aa",
  "#ff887c": "#e67c73",
  "#fbd75b": "#f6bf26",
  "#ffb878": "#f4511e",
  "#46d6db": "#039be5",
  "#e1e1e1": "#616161",
  "#5484ed": "#3f51b5",
  "#51b749": "#0b8043",
  "#dc2127": "#d50000",
};
const PEACOCK = "#039be5";
const DARK_TEXT = "#1f1f1f";
const WHITE = "#ffffff";

type Rgb = readonly [number, number, number];

const linearOf = (hex: string) =>
  [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as unknown as Rgb;

const hexOf = (rgb: Rgb) =>
  `#${rgb
    .map((value) => {
      const held = Math.min(1, Math.max(0, value));
      const channel = held <= 0.0031308 ? held * 12.92 : 1.055 * held ** (1 / 2.4) - 0.055;
      return Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;

/** The same hue in OKLab, at another lightness and strength. */
function repaint(hex: string, lightness: (l: number) => number, strength: number) {
  const [r, g, b] = linearOf(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const light = lightness(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s);
  const green = (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s) * strength;
  const blue = (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s) * strength;
  const [l2, m2, s2] = [
    (light + 0.3963377774 * green + 0.2158037573 * blue) ** 3,
    (light - 0.1055613458 * green - 0.0638541728 * blue) ** 3,
    (light - 0.0894841775 * green - 1.291485548 * blue) ** 3,
  ];
  const painted = hexOf([
    4.0767416621 * l2 - 3.3077115913 * m2 + 0.2309699292 * s2,
    -1.2684380046 * l2 + 2.6097574011 * m2 - 0.3413193965 * s2,
    -0.0041960863 * l2 - 0.7034186147 * m2 + 1.707614701 * s2,
  ]);
  return { painted, light };
}

const luminance = (hex: string) => {
  const [r, g, b] = linearOf(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export interface ForkEventPaint {
  readonly fill: string;
  readonly text: string;
}

export function forkEventPaint(color: string | undefined, dark: boolean): ForkEventPaint {
  const picked = (color ?? "").toLowerCase();
  const known = CURRENT[picked] ?? (/^#[0-9a-f]{6}$/.test(picked) ? picked : PEACOCK);
  if (!dark) {
    // A hand-picked yellow or white would swallow white text. None of Google's own does.
    const readable = 1.05 / (luminance(known) + 0.05) >= 1.5;
    return { fill: known, text: readable ? WHITE : DARK_TEXT };
  }
  const { painted, light } = repaint(known, (l) => Math.min(0.72, Math.max(0.57, l)), 0.74);
  return { fill: painted, text: light >= 0.6 ? DARK_TEXT : WHITE };
}
