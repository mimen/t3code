import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react-native";
import {
  type ForkFeedPassages,
  forkFeedPassages,
  forkQuestionPlace,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { RuntimeRequestId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { use, useEffect, useRef, type RefObject } from "react";
import { Keyboard } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import type { SharedValue } from "react-native-reanimated";
import { useStableCallback } from "../../lib/useStableCallback";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  type ForkQuestions,
  ForkQuestionsContext,
  questionJumpAtom as jumpAtom,
} from "../../state/use-fork-questions";
import { feedScrollers } from "../../state/fork-card-typing";
import type { FloatingWorkingStatus } from "./floating-working-status";

type Place = "above" | "below";
/** Where each card sits in its row, below the context that may open the row. */
const cards = new Map<RuntimeRequestId, { readonly y: number; readonly height: number }>();

export function reportQuestionCard(
  requestId: RuntimeRequestId,
  frame: { readonly y: number; readonly height: number },
) {
  cards.set(requestId, frame);
}

type Feed = Parameters<typeof forkFeedPassages>[0];

/** Follows the feed's scrolling to say which open question is out of view. */
export function useForkQuestionPlaces(input: {
  readonly threadKey: string;
  readonly feed: Feed;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly headerSizeRef: RefObject<number>;
  readonly topInset: number;
  readonly bottomInset: SharedValue<number>;
  readonly keyboardOffset: number;
}): { readonly passages: ForkFeedPassages; readonly measure: () => void } {
  const questions = use(ForkQuestionsContext);
  const passages = forkFeedPassages(input.feed);
  const frame = useRef<number | null>(null);
  const place = (id: string): Place | null => {
    const state = input.listRef.current?.getState();
    if (!state) return null;
    const index = input.feed.findIndex(
      (entry) =>
        entry.type === "activity-group" && entry.activities?.[0]?.projectedItem.item.id === id,
    );
    // Not loaded or folded away: history only ever grows upwards.
    if (index < 0) return "above";
    const row = input.feed[index]!;
    const position = state.positionByKey(row.id);
    if (position === undefined || !Number.isFinite(position)) return null;
    const top = input.headerSizeRef.current + position;
    const requestId = passages.requestByRow.get(row.id);
    const card = requestId && cards.get(requestId);
    const size = state.sizeAtIndex(index);
    const keyboard = KeyboardController.isVisible()
      ? Math.max(0, KeyboardController.state().height - input.keyboardOffset)
      : 0;
    return forkQuestionPlace(
      card
        ? { top: top + card.y, bottom: top + card.y + card.height }
        : { top, bottom: top + size },
      {
        top: state.scroll + input.topInset,
        bottom: state.scroll + state.scrollLength - input.bottomInset.get() - keyboard,
      },
    );
  };
  const publish = useStableCallback(() => {
    frame.current = null;
    let next: string | null = null;
    for (const target of questions?.targets ?? []) {
      const where = place(target.id);
      // The attached question comes first and is the only one offered while there is one.
      if (where) next = where + " " + target.id;
      if (target.kind === "attached") break;
    }
    appAtomRegistry.set(jumpAtom(input.threadKey), next);
  });
  const measure = useStableCallback(() => {
    if (frame.current === null) frame.current = requestAnimationFrame(publish);
  });
  const { listRef, threadKey } = input;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets a card that is being edited move the native list
  useEffect(() => {
    const scroll = (by: number) => {
      const list = listRef.current;
      if (list) void list.scrollToOffset({ offset: list.getState().scroll + by, animated: true });
    };
    feedScrollers.set(threadKey, scroll);
    return () => {
      if (feedScrollers.get(threadKey) === scroll) feedScrollers.delete(threadKey);
    };
  }, [listRef, threadKey]);
  const targetsKey = questions?.targets.map(({ id, kind }) => kind + id).join() ?? "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a card's place is known only to the native list, and new questions or the keyboard move it without a scroll
  useEffect(() => {
    measure();
    const stops = [
      Keyboard.addListener("keyboardDidShow", measure),
      Keyboard.addListener("keyboardDidHide", measure),
    ];
    return () => {
      for (const stop of stops) stop.remove();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- New rows and new targets move the cards without a scroll.
  }, [targetsKey, input.feed.length, input.threadKey, measure]);
  return { passages, measure };
}

/** Goes to the attached question, or to an open one, while its card is out of view. */
export function useForkQuestionJump(
  questions: ForkQuestions | undefined,
  threadKey: string,
): FloatingWorkingStatus | null {
  const gt = useGT();
  const jump = useAtomValue(jumpAtom(threadKey));
  if (!questions || jump === null) return null;
  const [where, id] = [jump.slice(0, 5), jump.slice(6)];
  const target = questions.targets.find((entry) => entry.id === id);
  if (!target) return null;
  const state =
    target.kind === "attached"
      ? gt`Replying`
      : target.kind === "waiting"
        ? gt`Waiting for you`
        : gt`Open question`;
  const label = target.topic + " · " + state;
  return {
    kind: "child-input",
    icon: where === "above" ? "arrow.up" : "arrow.down",
    label,
    accessibilityLabel: gt`Go to ${{ label }}`,
    onPress: () => questions.showItem(target.id),
  };
}

export const QUESTION_CARD = "overflow-hidden rounded-[20px] border border-border bg-card";
