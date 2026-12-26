import { type ComponentRef, type RefObject, useEffect, useRef } from "react";
import { Keyboard, type EmitterSubscription, type View } from "react-native";
import * as Atom from "effect/reactivity/Atom";
import { appAtomRegistry } from "./atom-registry";

/** The card in a thread's conversation whose text the person is editing. */
export const typingCardAtom = Atom.family((_threadKey: string) =>
  Atom.make<string | null>(null).pipe(Atom.keepAlive),
);

/** Moves a thread's conversation up by some points. The feed on screen sets it. */
export const feedScrollers = new Map<string, (by: number) => void>();

const stopTyping = (threadKey: string, cardId: string) => {
  const typing = typingCardAtom(threadKey);
  if (appAtomRegistry.get(typing) === cardId) appAtomRegistry.set(typing, null);
};

/**
 * While a card's own text has the keyboard, the thread's composer and jump pill make room for it,
 * and `keepVisible`, its main button, stays above the keyboard.
 */
export function useCardTyping(
  threadKey: string,
  cardId: string,
  keepVisible: RefObject<ComponentRef<typeof View> | null>,
) {
  const shownRef = useRef<EmitterSubscription | null>(null);
  const clearShown = () => {
    shownRef.current?.remove();
    shownRef.current = null;
  };
  const reveal = () => {
    if (appAtomRegistry.get(typingCardAtom(threadKey)) !== cardId) return;
    const keyboard = Keyboard.metrics();
    if (!keyboard) return;
    keepVisible.current?.measureInWindow((_x, y, _width, height) => {
      const hidden = y + height + 12 - keyboard.screenY;
      if (hidden > 0) feedScrollers.get(threadKey)?.(hidden);
    });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a card that closes while focused never reports a blur
  useEffect(
    () => () => {
      shownRef.current?.remove();
      shownRef.current = null;
      stopTyping(threadKey, cardId);
    },
    [threadKey, cardId],
  );
  return {
    start: () => {
      clearShown();
      appAtomRegistry.set(typingCardAtom(threadKey), cardId);
      if (Keyboard.isVisible()) return reveal();
      shownRef.current = Keyboard.addListener("keyboardDidShow", () => {
        clearShown();
        reveal();
      });
    },
    reveal,
    stop: () => {
      clearShown();
      stopTyping(threadKey, cardId);
    },
  };
}
