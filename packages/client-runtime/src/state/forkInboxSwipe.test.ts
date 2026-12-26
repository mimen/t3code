import { expect, it } from "vite-plus/test";

import { forkInboxSwipeEnd, forkInboxSwipeOffset } from "./forkInboxSwipe.ts";

const room = { width: 400, next: true, previous: true };

it("turns left to the next item and right to the previous, far enough or fast enough", () => {
  expect(forkInboxSwipeEnd(-130, 0, room)).toBe("next");
  expect(forkInboxSwipeEnd(130, 0, room)).toBe("previous");
  expect(forkInboxSwipeEnd(-60, 0, room)).toBeNull();
  expect(forkInboxSwipeEnd(-60, -900, room)).toBe("next");
  // A twitch is not a flick, and flicking back changes one's mind.
  expect(forkInboxSwipeEnd(-10, -900, room)).toBeNull();
  expect(forkInboxSwipeEnd(-200, 900, room)).toBeNull();
});

it("follows the finger, and gives less and less at either end of the list", () => {
  expect(forkInboxSwipeOffset(-90, room)).toBe(-90);
  const last = { ...room, next: false };
  const [near, far] = [forkInboxSwipeOffset(-100, last), forkInboxSwipeOffset(-400, last)];
  expect(near).toBeLessThan(0);
  expect(Math.abs(near)).toBeLessThan(50);
  expect(Math.abs(far)).toBeLessThan(4 * Math.abs(near));
  expect(forkInboxSwipeEnd(-390, -2_000, last)).toBeNull();
  expect(forkInboxSwipeOffset(90, last)).toBe(90);
});
