import { useRef, useState } from "react";
import type { LayoutRectangle } from "react-native";

import { useInboxJump } from "./useInboxJump";

/** A heading and a title: enough to see that a request is there. */
const REQUEST_LEAD = 64;

/** Where a report's requests are on its page: to jump to them, and to keep still as they close. */
export function useReportPlaces(ids: readonly string[], open: readonly string[]) {
  const jump = useInboxJump();
  const section = useRef({ y: 0, height: 0 });
  const cards = useRef(new Map<string, LayoutRectangle>());
  const next = useRef<string | undefined>(undefined);
  const said = useRef<string | undefined>(undefined);
  const [held, setHeld] = useState(0);
  /** The first starts with the heading over it. */
  const topOf = (id: string) => {
    const card = cards.current.get(id);
    return card && section.current.y + (id === ids[0] ? 0 : card.y);
  };
  const look = () => {
    const top = open[0] === undefined ? undefined : topOf(open[0]);
    if (top !== undefined) jump.setPlace(top, REQUEST_LEAD);
  };
  return {
    jump,
    /** A closed card is shorter. The page keeps its length, so what is on screen stays there. */
    held,
    show(id: string) {
      const card = cards.current.get(id);
      if (card) jump.scrollTo(section.current.y + card.y);
    },
    onSection(layout: LayoutRectangle) {
      section.current = layout;
      look();
    },
    onCard(id: string, layout: LayoutRectangle) {
      cards.current.set(id, layout);
      look();
      if (said.current === id) {
        said.current = undefined;
        jump.reveal(section.current.y + layout.y + layout.height);
      }
      if (next.current !== id) return;
      next.current = undefined;
      jump.clearUndo(section.current.y + layout.y + layout.height);
    },
    /** What the user wrote shows under its question, which grows by it. */
    onSaid(id: string) {
      said.current = id;
    },
    onAnswered(id: string) {
      setHeld(section.current.height);
      next.current = ids.slice(ids.indexOf(id) + 1).find((other) => open.includes(other));
    },
  };
}
export type ReportPlaces = ReturnType<typeof useReportPlaces>;
