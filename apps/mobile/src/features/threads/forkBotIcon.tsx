import type { ForkBot } from "@t3tools/contracts";
import { Platform } from "react-native";

import { type SFSymbol, SymbolView } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";

/** The lucide names bot files use, drawn as the nearest SF Symbol; any other name draws a robot. */
const SF_SYMBOL_BY_LUCIDE_NAME: Partial<Record<string, SFSymbol>> = {
  "audio-waveform": "waveform",
  "book-marked": "book.closed",
  bookmark: "bookmark",
  "brain-circuit": "brain",
  calculator: "plus.forwardslash.minus",
  "calendar-check": "calendar.badge.checkmark",
  "calendar-clock": "calendar.badge.clock",
  "calendar-range": "calendar",
  cat: "cat",
  "clipboard-check": "checklist",
  "clipboard-list": "list.bullet.clipboard",
  compass: "safari",
  "credit-card": "creditcard",
  "disc-3": "opticaldisc",
  "drafting-compass": "pencil.and.ruler",
  dumbbell: "dumbbell",
  "flask-conical": "flask",
  "folder-tree": "folder",
  gift: "gift",
  "git-fork": "arrow.triangle.branch",
  "git-pull-request": PullRequestGlyph.pullRequest,
  globe: "globe",
  handshake: "hand.raised",
  "heart-handshake": "heart.circle",
  "heart-pulse": "waveform.path.ecg",
  "house-wifi": "wifi.router",
  inbox: "tray",
  landmark: "building.columns",
  "library-big": "books.vertical",
  "list-checks": "checklist",
  mail: "envelope",
  megaphone: "megaphone",
  "message-circle-code": "bubble.left",
  "messages-square": "bubble.left.and.bubble.right",
  "moon-star": "moon.stars",
  network: "point.3.connected.trianglepath.dotted",
  "notebook-pen": "note.text",
  paintbrush: "paintbrush",
  palette: "paintpalette",
  "pencil-ruler": "pencil.and.ruler",
  "piggy-bank": "banknote",
  radar: "dot.radiowaves.left.and.right",
  scale: "scalemass",
  server: "server.rack",
  skull: "flame",
  speaker: "hifispeaker",
  sprout: "leaf",
  stethoscope: "stethoscope",
  tags: "tag",
  "trending-up": "chart.line.uptrend.xyaxis",
  umbrella: "umbrella",
  "user-check": "person.crop.circle.badge.checkmark",
  users: "person.2",
  "users-round": "person.3",
  wallet: "wallet.pass",
  wrench: "wrench.adjustable",
};

export function ForkBotIcon(props: {
  readonly bot: Pick<ForkBot, "icon" | "color"> | null;
  readonly size?: number;
}) {
  const symbol = props.bot?.icon ? SF_SYMBOL_BY_LUCIDE_NAME[props.bot.icon] : undefined;
  return (
    <SymbolView
      // Android draws Tabler icons for a fixed set of names, so every bot is a robot there.
      name={
        symbol === undefined || Platform.OS === "android"
          ? "robot"
          : { ios: symbol, android: "build" }
      }
      size={props.size ?? 16}
      type="monochrome"
      {...(props.bot?.color === undefined
        ? { tintColorClassName: "accent-foreground-muted" }
        : { tintColor: props.bot.color })}
    />
  );
}
