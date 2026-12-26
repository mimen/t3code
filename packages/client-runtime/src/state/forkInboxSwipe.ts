/** Fork: swiping between Inbox items on a phone. Worklets, since they follow a finger. */

export type ForkInboxSwipeWay = "next" | "previous";

export interface ForkInboxSwipeRoom {
  readonly width: number;
  readonly next: boolean;
  readonly previous: boolean;
}

/** How far a finger goes sideways before the page follows. More than any scroller inside needs. */
export const FORK_INBOX_SWIPE_START = 16;
/** Left to the system's back swipe. */
export const FORK_INBOX_SWIPE_EDGE = 24;
/** Seconds the page takes to leave, and the next one to arrive. */
export const FORK_INBOX_SWIPE_SECONDS = 0.18;
/** How much of its width the arriving page still has to travel. */
export const FORK_INBOX_SWIPE_ARRIVE = 0.25;

const FAR = 0.3;
const FLICK = 500;
const FLICK_MIN = 24;

/** Left goes on to the next item, as a page turns. */
const wayOf = (distance: number): ForkInboxSwipeWay => {
  "worklet";
  return distance < 0 ? "next" : "previous";
};

/** Where the page is for a finger moved this far. With nothing on that side it barely gives. */
export function forkInboxSwipeOffset(distance: number, room: ForkInboxSwipeRoom): number {
  "worklet";
  if (distance === 0 || room[wayOf(distance)]) return distance;
  const width = Math.max(room.width, 1);
  const pull = (Math.abs(distance) * 0.35) / width;
  return Math.sign(distance) * (1 - 1 / (pull + 1)) * width;
}

/** What letting go does. A flick back the other way keeps the item, however far it had moved. */
export function forkInboxSwipeEnd(
  distance: number,
  velocity: number,
  room: ForkInboxSwipeRoom,
): ForkInboxSwipeWay | null {
  "worklet";
  const way = wayOf(distance);
  if (distance === 0 || !room[way]) return null;
  const flicked = Math.abs(velocity) > FLICK;
  if (flicked && Math.sign(velocity) !== Math.sign(distance)) return null;
  const moved = Math.abs(distance);
  return moved > room.width * FAR || (flicked && moved > FLICK_MIN) ? way : null;
}
