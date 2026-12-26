import { Platform } from "nitro-ui-core";
import type { ImageLoader } from "nitro-ui-renderer/hybrids";

import { glyphIcons } from "./index.ts";
import bolt from "./fork/tabler-bolt-filled.svg";
import directions from "./fork/tabler-direction-sign.svg";
import history from "./fork/tabler-history.svg";
import hourglass from "./fork/tabler-hourglass.svg";
import phone from "./fork/tabler-phone.svg";
import send from "./fork/tabler-send.svg";
import serverOff from "./fork/tabler-server-off.svg";
import thumbDown from "./fork/tabler-thumb-down.svg";
import thumbUp from "./fork/tabler-thumb-up.svg";
import terminal from "./fork/tabler-terminal-2.svg";

/** Fork: the Inbox's own glyph, and Android's icons for the SF Symbols only the Inbox uses. */
const forkInboxSymbols: Readonly<Record<string, ImageLoader>> = {
  "server-off": serverOff,
  ...(Platform.OS === "android"
    ? {
        "apple.terminal": terminal,
        "arrow.triangle.turn.up.right.diamond": directions,
        "bolt.fill": bolt,
        "clock.arrow.circlepath": history,
        "hand.thumbsdown": thumbDown,
        "hand.thumbsup": thumbUp,
        hourglass,
        paperplane: send,
        phone,
      }
    : {}),
};

// Joins upstream's glyphs, which win where both have a name. The home screen loads this before any icon draws.
for (const [name, image] of Object.entries(forkInboxSymbols)) glyphIcons[name] ??= image;
