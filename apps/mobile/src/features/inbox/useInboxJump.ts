import { useRef, useState } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  useWindowDimensions,
} from "react-native";

import { useBarOverlap } from "../../components/ui/useBarInset";

/** From where the reply box starts to the end of the screen, and one line of what is over it. */
const COVERED = 142;
/** From the last answer's Undo down to the end of the screen, and how tall the Undo is. */
const UNDO_BOTTOM = 106;
const undoHeight = (fontScale: number) => 16 + 36 * Math.max(1, fontScale);
/** The foot of a card, which has the way to answer it. */
const CARD_FOOT = 60;

/** Whether a place on the page is still below what is on screen, and the way down to it. */
export function useInboxJump() {
  const ref = useRef<ScrollViewInstance>(null);
  const bar = useBarOverlap();
  const { height, fontScale } = useWindowDimensions();
  // UIKit starts the page a bar's height above zero.
  const offset = useRef(-bar);
  const place = useRef<{ readonly top: number; readonly seenAt: number } | null>(null);
  const [below, setBelow] = useState(false);
  const look = () => {
    if (place.current) setBelow(place.current.seenAt > offset.current + height - COVERED);
  };
  const scrollTo = (top: number) => ref.current?.scrollTo({ y: top - bar - 12, animated: true });
  return {
    ref,
    below,
    scrollTo,
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = nativeEvent.contentOffset.y;
      look();
    },
    /** Where it is, as laid out. It counts as seen once `lead` of it is on screen. */
    setPlace: (top: number, lead = 0) => {
      place.current = { top, seenAt: top + lead };
      look();
    },
    /** Moves the page just enough where the Undo would lie over the foot of the card ending here. */
    clearUndo: (cardBottom: number) => {
      const undoBottom = height - UNDO_BOTTOM;
      const undoTop = undoBottom - undoHeight(fontScale);
      const bottom = cardBottom - offset.current;
      if (bottom > undoTop && bottom - CARD_FOOT < undoBottom)
        ref.current?.scrollTo({ y: cardBottom - undoTop + 8, animated: true });
    },
    /** Moves the page just enough to see what ends here. */
    reveal: (bottom: number) => {
      const seen = height - COVERED;
      if (bottom > offset.current + seen)
        ref.current?.scrollTo({ y: bottom - seen + 8, animated: true });
    },
    show: () => {
      if (place.current) scrollTo(place.current.top);
    },
  };
}
