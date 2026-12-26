import { useState } from "react";

/** fork: inbox. A page a bot wrote, drawn as tall as it is, so the screen scrolls and not the page. */

const MESSAGE_TYPE = "t3-fork-page-height";

/** Room for the spinner or an error, until the page says how tall it is. */
const LOADING_HEIGHT = 320;

// The box of the page and not its scroll height, which is never less than the frame's.
export const FORK_PAGE_HEIGHT_SCRIPT = `(function(){var last;function report(){var h=Math.ceil(document.documentElement.getBoundingClientRect().height);if(h===last)return;last=h;window.ReactNativeWebView.postMessage(JSON.stringify({type:${JSON.stringify(MESSAGE_TYPE)},height:h}));}report();if(window.ResizeObserver)new ResizeObserver(report).observe(document.documentElement);window.addEventListener("load",report);})();true;`;

export function readForkPageHeight(message: unknown): number | null {
  return typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === MESSAGE_TYPE &&
    "height" in message &&
    typeof message.height === "number" &&
    message.height > 0
    ? message.height
    : null;
}

/** A page sized from its own frame can chase it forever, so one that keeps flipping is held. */
function heightFollower() {
  let previous: number | undefined;
  let direction = 0;
  let flips: number[] = [];
  let held: number | undefined;
  return (height: number, now: number): number => {
    if (held !== undefined) return held;
    const next = previous === undefined ? 0 : Math.sign(height - previous);
    if (next !== 0 && next === -direction) {
      flips = [...flips.filter((at) => now - at < 1000), now];
      if (flips.length >= 4) held = Math.max(height, previous ?? height);
    }
    if (next !== 0) direction = next;
    previous = height;
    return held ?? height;
  };
}

export function useForkPageHeight() {
  const [follow] = useState(heightFollower);
  const [height, setHeight] = useState(LOADING_HEIGHT);
  return { height, report: (reported: number) => setHeight(follow(reported, Date.now())) };
}
