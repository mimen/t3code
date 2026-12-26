import type { LegendListRef } from "@legendapp/list/react";
import { forkInboxLabel } from "@t3tools/client-runtime/state/thread-requests";
import type { RuntimeRequestId, TurnItemId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import { use, useEffect, useState, type RefObject } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeResize } from "../../lib/observeResize";
import { Button } from "../ui/button";
import type { useForkInboxTargets } from "./ForkInboxJump";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { useForkChatPlace } from "./forkChatPlace";
import { ForkQuestionsContext } from "./useForkQuestions";

type Place = "above" | "below" | "visible";
interface Target {
  readonly rowId: string;
  readonly itemId: TurnItemId;
  readonly topic: string;
  readonly attached: boolean;
  readonly secret: boolean;
}

/** Goes to the attached question, or to an open one, while its card is out of view. */
export function ForkQuestionJump({
  rows,
  jumps,
  listRef,
  viewport,
  bottomInset,
}: {
  rows: readonly MessagesTimelineRow[];
  jumps: ReturnType<typeof useForkInboxTargets>;
  listRef: RefObject<LegendListRef | null>;
  viewport: HTMLElement | null;
  bottomInset: number;
}) {
  const gt = useGT();
  const questions = use(ForkQuestionsContext);
  const [places, setPlaces] = useState("");
  const rowOf = (requestId: RuntimeRequestId) =>
    rows.find(
      (row) =>
        row.kind === "work" &&
        row.groupedEntries.some((entry) => {
          const item = entry.projectedItem?.item;
          return item?.type === "user_input_request" && item.requestId === requestId;
        }),
    );
  const open: Target[] = questions
    ? [
        ...questions.awake.map((request) => {
          const itemId = ("item:" + request.requestId) as TurnItemId;
          return {
            rowId: rowOf(request.requestId)?.id ?? itemId,
            itemId,
            topic: forkInboxLabel(request) ?? "",
            attached: questions.attached?.requestId === request.requestId,
            secret: false,
          };
        }),
        ...questions.cards.map((card) => ({
          rowId: card.id,
          itemId: card.id,
          topic: card.type === "secret_request" ? card.label : card.recipientName,
          attached: false,
          secret: true,
        })),
      ].toSorted((a, b) => Number(b.attached) - Number(a.attached))
    : [];

  const measure = useStableCallback(() => {
    if (!viewport || open.length === 0) return setPlaces("");
    const bounds = viewport.getBoundingClientRect();
    const bottom = bounds.bottom - bottomInset;
    const first = listRef.current?.getState().start ?? 0;
    const next = open.map(({ rowId }): Place => {
      const row = viewport.querySelector<HTMLElement>(
        `[data-timeline-row-id="${CSS.escape(rowId)}"]`,
      );
      if (!row) return rows.findIndex(({ id }) => id === rowId) > first ? "below" : "above";
      const card = (row.querySelector("[data-fork-question]") ?? row).getBoundingClientRect();
      if (card.bottom < bounds.top + 24) return "above";
      return card.top > bottom - 24 ? "below" : "visible";
    });
    setPlaces(next.join(","));
  });
  const openKey = open.map(({ rowId, attached }) => rowId + attached).join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- where a card is on screen is known only to the scrolled DOM
  useEffect(() => {
    if (!viewport || !openKey) return measure();
    const view = viewport.ownerDocument.defaultView ?? window;
    let frame = 0;
    const schedule = () => {
      view.cancelAnimationFrame(frame);
      frame = view.requestAnimationFrame(measure);
    };
    schedule();
    viewport.addEventListener("scroll", schedule, { passive: true });
    const stopWatching = [viewport, viewport.firstElementChild].flatMap((element) =>
      element ? [observeResize(element, schedule)] : [],
    );
    return () => {
      view.cancelAnimationFrame(frame);
      viewport.removeEventListener("scroll", schedule);
      for (const stop of stopWatching) stop();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- New rows and a taller composer move the cards without a scroll.
  }, [viewport, openKey, rows.length, bottomInset, measure]);

  const go = useStableCallback((target: Target) => {
    const index = rows.findIndex(({ id }) => id === target.rowId);
    if (index >= 0) jumps.jump(index);
    else jumps.load?.({ itemId: target.itemId });
  });
  const reveal = questions?.reveal;
  const revealTarget = useStableCallback((id: RuntimeRequestId) => {
    const target = open.find(({ itemId }) => itemId === "item:" + id);
    if (target) go(target);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the composer's previous and next move this list, which only it can scroll
  useEffect(() => {
    if (reveal) revealTarget(reveal.id);
  }, [reveal, revealTarget]);

  const asked = useForkChatPlace((state) => state.place);
  const here =
    asked !== null &&
    asked.threadRef.threadId === questions?.threadRef?.threadId &&
    asked.threadRef.environmentId === questions.threadRef.environmentId &&
    viewport !== null &&
    rows.length > 0;
  /** One step toward the place. True once it is on screen, or cannot be reached from here. */
  const approach = useStableCallback((itemId: string) => {
    const target = jumps.targets.get("work:" + itemId) ?? jumps.targets.get(itemId);
    if (!target) {
      jumps.load?.({ itemId: itemId as TurnItemId });
      return true;
    }
    const id = rows[target.index]?.id;
    const row = id && viewport?.querySelector(`[data-timeline-row-id="${CSS.escape(id)}"]`);
    if (row && viewport) {
      const top = row.getBoundingClientRect().top;
      const bounds = viewport.getBoundingClientRect();
      if (top >= bounds.top - 8 && top < bounds.top + bounds.height / 2) return true;
    }
    jumps.jump(target.index);
    return false;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- another page named a place that only this list, once drawn, can scroll to
  useEffect(() => {
    if (!here || !asked) return;
    // A thread that just opened still scrolls to its end or its last position, so once is not enough.
    let settled = 0;
    let steps = 0;
    const timer = setInterval(() => {
      settled = approach(asked.itemId) ? settled + 1 : 0;
      steps += 1;
      if (settled < 3 && steps < 25) return;
      clearInterval(timer);
      useForkChatPlace.setState((state) => (state.place === asked ? { place: null } : state));
    }, 100);
    return () => clearInterval(timer);
  }, [here, asked, approach]);

  const shown = places.split(",");
  const attachedIndex = open.findIndex(({ attached }) => attached);
  const index =
    attachedIndex >= 0
      ? shown[attachedIndex] === "visible"
        ? -1
        : attachedIndex
      : shown.findLastIndex((place) => place !== "visible");
  const target = open[index];
  const place = shown[index];
  if (!target || !place) return null;
  const Icon = place === "below" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <div
      className="chat-scroll-to-bottom pointer-events-none absolute z-30 flex justify-center py-1.5 [[data-chat-canvas]:has([data-scroll-to-end])_&]:-translate-y-8"
      style={{ bottom: bottomInset }}
    >
      <Button
        data-fork-question-jump={place}
        size="xs"
        variant="glass"
        className="pointer-events-auto max-w-[min(24rem,90%)]"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => go(target)}
      >
        <Icon className="size-3.5" />
        <span className="truncate">{target.topic}</span>
        <span className="shrink-0 text-muted-foreground">
          {target.attached ? gt`Replying` : target.secret ? gt`Waiting for you` : gt`Open question`}
        </span>
      </Button>
    </div>
  );
}
