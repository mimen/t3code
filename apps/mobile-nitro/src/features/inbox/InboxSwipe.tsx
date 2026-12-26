import type { ForkInboxEntry } from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  FORK_INBOX_SWIPE_ARRIVE,
  FORK_INBOX_SWIPE_SECONDS,
  forkInboxSwipeEnd,
  forkInboxSwipeOffset,
  type ForkInboxSwipeWay,
} from "@t3tools/client-runtime/state/fork-inbox-swipe";
import { Platform } from "nitro-ui-core";
import {
  AnimationCurve,
  GestureRecognizerState,
  PanGestureRecognizer,
  useKeyboardInset,
  View,
  type ViewRef,
} from "nitro-ui-renderer";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";

import { useIsFocused } from "../../lib/screenState.ts";
import { warmForkInboxItem } from "../../state/forkInboxList.ts";
import { prefersReducedMotion, setContentBackSwipe } from "../../ui/uikit.ts";

/** A sideways start, not a scroll that drifts. */
const SIDEWAYS = 1.5;

interface Turn {
  readonly previous: ForkInboxEntry | undefined;
  readonly next: ForkInboxEntry | undefined;
  readonly onOpen: (entry: ForkInboxEntry) => void;
}
interface Swipe {
  readonly neighbors: () => Turn;
  /** Remembers the way the page was turned, until the next item takes it. */
  readonly leave: (way: ForkInboxSwipeWay) => void;
  readonly leaving: () => boolean;
  readonly arrive: () => ForkInboxSwipeWay | null;
}
const InboxSwipeContext = createContext<Swipe | null>(null);

/**
 * Turns the page of an item to the one before or after it, under the finger. One page moves, and the
 * next one is only read while it does, so a slow phone draws one item at a time.
 */
export function InboxSwipe(props: Turn & { readonly children: ReactNode }) {
  const { previous, next, onOpen } = props;
  const turn = useRef<Turn>({ previous, next, onOpen });
  useLayoutEffect(() => {
    turn.current = { previous, next, onOpen };
  });
  const turned = useRef<ForkInboxSwipeWay | null>(null);
  const swipe = useMemo<Swipe>(
    () => ({
      neighbors: () => turn.current,
      leave: (way) => {
        turned.current = way;
      },
      leaving: () => turned.current !== null,
      arrive: () => {
        const way = turned.current;
        turned.current = null;
        return way;
      },
    }),
    [],
  );
  return <InboxSwipeContext value={swipe}>{props.children}</InboxSwipeContext>;
}

const place = (view: ViewRef, x: number, opacity: number) => {
  view.setTranslation(x, 0, 0);
  view.opacity = opacity;
};
const glide = (view: ViewRef, x: number, opacity = 1) => {
  if (prefersReducedMotion()) return place(view, x, opacity);
  view.animate(FORK_INBOX_SWIPE_SECONDS, AnimationCurve.EaseOut, () => place(view, x, opacity));
};

/** What moves under the finger: everything below the bar. On a page with no neighbors, nothing. */
export function InboxSwipedPage({ children }: { readonly children: ReactNode }) {
  const swipe = use(InboxSwipeContext);
  return swipe && Platform.OS === "ios" ? (
    <Swiped swipe={swipe}>{children}</Swiped>
  ) : (
    <View layout={{ flex: 1 }}>{children}</View>
  );
}

function Swiped({ swipe, children }: { readonly swipe: Swipe; readonly children: ReactNode }) {
  const host = useRef<ViewRef | null>(null);
  const page = useRef<ViewRef | null>(null);
  const focused = useIsFocused();
  const keyboard = useKeyboardInset() > 0;
  const typing = useRef(keyboard);
  useLayoutEffect(() => {
    typing.current = keyboard;
  });
  // The system's own back swipe can start in the content too. Here a swipe turns the page, and the
  // screen edge and the back button go back.
  useEffect(() => {
    const view = host.current;
    if (!focused || !view) return;
    setContentBackSwipe(view, false);
    return () => setContentBackSwipe(view, true);
  }, [focused]);

  const pageRef = useCallback(
    (view: ViewRef | null) => {
      page.current = view;
      const way = view && swipe.arrive();
      if (!view || !way) return;
      const width = host.current?.getFrame().width || 390;
      place(view, (way === "next" ? 1 : -1) * width * FORK_INBOX_SWIPE_ARRIVE, 0);
      glide(view, 0);
    },
    [swipe],
  );

  const gestureRecognizers = useMemo(() => {
    const pan = new PanGestureRecognizer();
    pan.maximumNumberOfTouches = 1;
    const room = (view: { getFrame(): { readonly width: number } }) => ({
      width: view.getFrame().width,
      next: swipe.neighbors().next !== undefined,
      previous: swipe.neighbors().previous !== undefined,
    });
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      const { x, y } = recognizer.velocity(view);
      return !typing.current && !swipe.leaving() && Math.abs(x) > Math.abs(y) * SIDEWAYS;
    };
    pan.onPan = (recognizer, view) => {
      const moving = page.current;
      if (!moving) return;
      const { x } = recognizer.translation(view);
      switch (recognizer.state) {
        case GestureRecognizerState.Began: {
          const { next, previous } = swipe.neighbors();
          for (const entry of [next, previous]) if (entry) warmForkInboxItem(entry);
          break;
        }
        case GestureRecognizerState.Changed:
          moving.setTranslation(forkInboxSwipeOffset(x, room(view)), 0, 0);
          break;
        case GestureRecognizerState.Ended: {
          const space = room(view);
          const way = forkInboxSwipeEnd(x, recognizer.velocity(view).x, space);
          if (!way) return glide(moving, 0);
          swipe.leave(way);
          glide(moving, way === "next" ? -space.width : space.width);
          setTimeout(
            () => {
              const { next, previous, onOpen } = swipe.neighbors();
              const entry = way === "next" ? next : previous;
              if (entry) return onOpen(entry);
              // It closed while the page was on its way.
              swipe.arrive();
              if (page.current) glide(page.current, 0);
            },
            prefersReducedMotion() ? 0 : FORK_INBOX_SWIPE_SECONDS * 1_000,
          );
          break;
        }
        case GestureRecognizerState.Cancelled:
        case GestureRecognizerState.Failed:
          glide(moving, 0);
          break;
      }
    };
    return [pan];
  }, [swipe]);

  return (
    <View ref={host} layout={{ flex: 1 }} gestureRecognizers={gestureRecognizers}>
      <View ref={pageRef} layout={{ flex: 1 }}>
        {children}
      </View>
    </View>
  );
}
