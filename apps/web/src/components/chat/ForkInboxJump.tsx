import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { FileDiffIcon, TerminalIcon, ArrowDownIcon, ArrowUpLeftIcon } from "lucide-react";
import type { MessagesTimelineHistoryControls } from "./MessagesTimeline";
import type { TimelineEntry } from "../../session-logic";
import { createContext, use, useRef, useEffect } from "react";
import { useGT } from "gt-react";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { TimelineRowCtx } from "./timelineRowContext";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { forkQuestionPassages } from "./forkQuestionRows";

type Target = { index: number; time: string };
type Pending = {
  work: Pick<Work, "itemId" | "runId">;
  thread: string;
  tried: Set<string>;
  loading: boolean;
};
export function useForkInboxTargets(
  rows: readonly MessagesTimelineRow[],
  jump: (index: number) => void,
  thread: string,
  entries: readonly TimelineEntry[],
  history: MessagesTimelineHistoryControls | undefined,
) {
  const targets = new Map<string, Target>();
  rows.forEach((row, index) => {
    if (row.kind === "work")
      for (const entry of row.groupedEntries) {
        const item = entry.projectedItem?.item;
        if (entry.forkLinkedWork && item)
          targets.set("work:" + item.id, { index, time: row.createdAt ?? "" });
        if (item?.type === "comma_draft" || item?.type === "user_input_request")
          targets.set(item.id, { index, time: row.createdAt ?? "" });
      }
    if (row.createdAt && row.id.startsWith("item:fork:inbox:"))
      targets.set(row.id, { index, time: row.createdAt });
  });
  const request = useRef<Pending | null>(null);
  const loadPage = (pending: Pending) => {
    if (!history || pending.thread !== thread) {
      request.current = null;
      return;
    }
    if (history.loading) {
      pending.loading = true;
      return;
    }
    const cursors = entries.flatMap((entry) => {
      if (entry.kind !== "work" || (pending.work.runId && pending.work.runId !== entry.entry.runId))
        return [];
      const deferred = entry.entry.projectedItem?.item.deferredWork;
      return deferred?.deferredTurn ? [deferred.cursor] : [];
    });
    const key = JSON.stringify([entries[0]?.id, history.gaps?.at(-1)?.seamItemId, cursors]);
    if (!history.hasMoreHistory && !history.gaps?.length && !cursors.length) {
      request.current = null;
      return;
    }
    if (pending.tried.has(key)) {
      if (pending.loading) request.current = null;
      return;
    }
    pending.loading = false;
    pending.tried.add(key);
    history.onLoadEarlier(pending.work.itemId, pending.work.runId);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A detached history page can itself contain a deferred turn. Reveal after the linked row mounts.
  useEffect(() => {
    const pending = request.current;
    if (!pending) return;
    if (pending.thread !== thread || history?.error) {
      request.current = null;
      return;
    }
    const { itemId } = pending.work;
    const destination = targets.get("work:" + itemId) ?? targets.get(itemId);
    if (destination) {
      request.current = null;
      jump(destination.index);
      return;
    }
    loadPage(pending);
  });
  const load = history
    ? (work: Pending["work"]) => {
        const pending = { thread, work, tried: new Set<string>(), loading: false };
        request.current = pending;
        loadPage(pending);
      }
    : undefined;
  const passages = forkQuestionPassages(rows);
  return {
    targets,
    passages,
    passagesKey: JSON.stringify([[...passages.requestByRow], [...passages.explained]]),
    jump: (index: number) => {
      request.current = null;
      jump(index);
    },
    loading: history?.loading,
    failed: history?.error,
    load,
  };
}
export const ForkInboxJumps = createContext<ReturnType<typeof useForkInboxTargets> | null>(null);

export function ForkInboxJump({
  id,
  topic,
  completedAt,
}: {
  id: string;
  topic?: string;
  completedAt?: string | null;
}) {
  const navigation = use(ForkInboxJumps);
  const { timestampFormat } = use(TimelineRowCtx);
  const gt = useGT();
  const back = topic !== undefined;
  const target = navigation?.targets.get(
    back ? id.slice(0, -":delivery".length) : id + ":delivery",
  );
  if (!navigation || !target)
    return completedAt ? (
      <p className="text-xs tabular-nums">
        {[gt`Answered`, formatDayAwareTimestamp(completedAt, timestampFormat)]
          .filter(Boolean)
          .join(" · ")}
      </p>
    ) : null;
  const time = formatDayAwareTimestamp(
    back ? (navigation.targets.get(id)?.time ?? target.time) : target.time,
    timestampFormat,
  );
  const label = back
    ? gt({ context: "heading of a question the agent asks" })`Question`
    : gt`Answered`;
  const Icon = back ? ArrowUpLeftIcon : ArrowDownIcon;
  return (
    <button
      type="button"
      className="flex max-w-full items-center gap-1.5 rounded py-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      aria-label={gt`Jump to message: ${{ text: [label, topic, time].filter(Boolean).join(" · ") }}`}
      onClick={() => navigation.jump(target.index)}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{back ? topic : label}</span>
      <span className="shrink-0 tabular-nums">{time}</span>
    </button>
  );
}

type Work = NonNullable<
  Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>["forkWork"]
>;
export function ForkInboxWorkLink({ work, local }: { work: Work; local: boolean }) {
  const navigation = use(ForkInboxJumps);
  const gt = useGT();
  const target = navigation?.targets.get("work:" + work.itemId);
  const loading = !target && navigation?.loading;
  const Icon = work.kind === "file_change" ? FileDiffIcon : TerminalIcon;
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">{gt`Follow-up`}</p>
      <p data-thread-find-text="true" className="wrap-anywhere text-foreground">
        {work.summary}
      </p>
      {navigation && (target || (local && navigation.load)) && (
        <button
          type="button"
          className="flex items-center gap-1.5 rounded py-1 text-xs hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          disabled={loading}
          onClick={() => (target ? navigation.jump(target.index) : navigation.load?.(work))}
        >
          <Icon aria-hidden className="size-3.5" />
          {loading
            ? gt`Loading work history`
            : !target && navigation.failed
              ? gt`Try again`
              : work.kind === "file_change"
                ? gt`View file change`
                : gt`View command`}
          <ArrowDownIcon aria-hidden className="size-3" />
        </button>
      )}
    </div>
  );
}
