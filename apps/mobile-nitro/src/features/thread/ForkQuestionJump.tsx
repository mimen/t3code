import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { forkQuestionPlace } from "@t3tools/client-runtime/work-log/thread-feed";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-i18n";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { Text, useKeyboardInset, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { forkDraftLoaders } from "./Composer.tsx";
import { type ForkQuestions, questionJumpAtom as jumpAtom } from "./useForkQuestions.tsx";

type Measured = { getFrameInWindow(): { readonly y: number; readonly height: number } };
type Place = "above" | "below";
const cards = new Map<string, Measured>();
/** By the composer's entry in the draft loaders, which goes when the composer does. */
const composers = new WeakMap<object, Measured>();
const NO_COMPOSER = {};
const composerOf = (composerKey: string) => forkDraftLoaders.get(composerKey) ?? NO_COMPOSER;

/** The card's native view while the list has one, by the item it shows. */
export function reportQuestionCard(itemId: string, view: Measured | null) {
  if (view) cards.set(itemId, view);
  else cards.delete(itemId);
}
export function reportComposerView(composerKey: string, view: Measured | null) {
  const composer = composerOf(composerKey);
  if (view && composer !== NO_COMPOSER) composers.set(composer, view);
}

/** Says which open question is out of view. Call the result on every scroll. */
export function useForkQuestionPlaces(
  questions: ForkQuestions | null,
  ref: ScopedThreadRef,
  rowsKey: unknown,
): () => void {
  const threadKey = scopedThreadKey(ref);
  const composerKey = `${ref.environmentId}:${ref.threadId}`;
  const { top } = useSafeArea("top");
  const keyboard = useKeyboardInset();
  const frame = useRef<number | null>(null);
  // The list drops a card it scrolled away, so its last known side stands until it is back.
  const last = useRef(new Map<string, Place | null>());
  const publish = () => {
    frame.current = null;
    const bottom = composers.get(composerOf(composerKey))?.getFrameInWindow().y;
    let next: string | null = null;
    for (const target of questions?.targets ?? []) {
      const card = cards.get(target.id)?.getFrameInWindow();
      if (card && card.height > 0 && bottom !== undefined)
        last.current.set(
          target.id,
          forkQuestionPlace({ top: card.y, bottom: card.y + card.height }, { top, bottom }),
        );
      const place = card
        ? (last.current.get(target.id) ?? null)
        : (last.current.get(target.id) ?? "above");
      if (place) next = place + " " + target.id;
      // The attached question comes first and is the only one offered while there is one.
      if (target.kind === "attached") break;
    }
    appAtomRegistry.set(jumpAtom(threadKey), next);
  };
  const latest = useRef(publish);
  useLayoutEffect(() => {
    latest.current = publish;
  });
  const measure = useCallback(() => {
    frame.current ??= requestAnimationFrame(() => latest.current());
  }, []);
  // New rows, targets and the keyboard move the cards without a scroll.
  useEffect(() => {
    measure();
    const settled = setTimeout(measure, 400);
    return () => clearTimeout(settled);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each of these moves the cards without a scroll.
  }, [measure, questions?.targets, keyboard, rowsKey]);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    },
    [],
  );
  return measure;
}

export const pill = {
  height: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
  paddingLeft: 14,
  paddingRight: 14,
} as const;

/** Goes to the attached question, or to an open one, while its card is out of view. */
export function ForkQuestionJump({ questions }: { readonly questions: ForkQuestions }) {
  const m = useMessages();
  const theme = useTheme();
  const jump = useAtomValue(jumpAtom(scopedThreadKey(questions.ref)));
  if (jump === null) return null;
  const target = questions.targets.find(({ id }) => id === jump.slice(6));
  if (!target) return null;
  const state =
    target.kind === "attached"
      ? m(msg("Replying"))
      : target.kind === "waiting"
        ? m(msg("Waiting for you"))
        : m(msg("Open question"));
  return (
    <View layout={{ flexDirection: "row", justifyContent: "center" }}>
      <GlassSurface cornerRadius={22} interactive layout={pill}>
        <Icon
          name={jump.startsWith("above") ? "arrow.up" : "arrow.down"}
          size={13}
          color={theme.foreground}
        />
        <Text
          fontSize={13}
          fontWeight="medium"
          color={theme.foreground}
          numberOfLines={1}
          layout={{ maxWidth: 200, flexShrink: 1 }}
        >
          {target.topic}
        </Text>
        <Text fontSize={13} color={theme.muted}>
          {state}
        </Text>
        <MenuOverlay
          items={[]}
          accessibilityTitle={target.topic + ", " + state}
          onSelect={() => {}}
          onPress={() => questions.showItem(target.id)}
        />
      </GlassSurface>
    </View>
  );
}
