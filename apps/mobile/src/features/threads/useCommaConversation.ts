// fork: comma-drafts. The two native renderers share paging, but each owns its registry.
import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import type {
  ForkCommaDraftHistoryResult,
  ForkCommaDraftMessage,
} from "@t3tools/contracts/forkCommaDrafts";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useCallback, useEffect, useRef, useState } from "react";
import type { createServerEnvironmentAtoms } from "@t3tools/client-runtime/state/server";

export type ConversationProps = {
  readonly environmentId: EnvironmentId;
  readonly item: Extract<OrchestrationV2TurnItem, { type: "comma_draft" }>;
};

function appendHistory(
  current: readonly ForkCommaDraftMessage[],
  page: ForkCommaDraftHistoryResult,
) {
  const ids = new Set(current.map((message) => message.id));
  const messages = [...current];
  for (const message of [...page.messages].reverse()) {
    if (ids.has(message.id)) continue;
    ids.add(message.id);
    messages.push(message);
  }
  // Both scroll views start at offset zero at the bottom, so older rows follow newer rows.
  return messages.sort((a, b) => b.sentAt - a.sentAt);
}

export function useCommaConversation(
  { environmentId, item }: ConversationProps,
  active: boolean,
  registry: AtomRegistry.AtomRegistry,
  {
    getCommaDraftHistory,
  }: Pick<ReturnType<typeof createServerEnvironmentAtoms>, "getCommaDraftHistory">,
) {
  const { threadId, id: turnItemId, draftId, draftUpdatedAt } = item;
  const allowed = useAtomValue(getCommaDraftHistory.permissionAtom(environmentId));
  const [state, setState] = useState({
    messages: [] as readonly ForkCommaDraftMessage[],
    cursor: undefined as string | undefined,
    loading: true,
    failed: false,
    revision: 0,
  });
  const pending = useRef<AbortController | null>(null);
  const atLatest = useRef(true);
  const load = useCallback(
    // `timer` leaves someone reading older messages alone. `moved` takes them to the newest.
    async (cursor?: string, cause: "press" | "timer" | "moved" = "press") => {
      const automatic = cause === "timer";
      if (!allowed || pending.current !== null) return;
      if (automatic && !atLatest.current) return;
      const token = new AbortController();
      pending.current = token;
      if (cause === "press")
        setState((previous) => ({ ...previous, loading: true, failed: false }));
      const result = await runAtomCommand(
        registry,
        getCommaDraftHistory,
        {
          environmentId,
          input: {
            threadId,
            turnItemId,
            expected: { draftId, draftUpdatedAt },
            ...(cursor ? { cursor } : {}),
          },
        },
        { reportFailure: false, signal: token.signal },
      );
      if (token.signal.aborted) return;
      pending.current = null;
      if (automatic && !atLatest.current) return;
      if (!cursor) atLatest.current = true;
      setState((previous) => {
        if (result._tag !== "Success") {
          return {
            ...previous,
            loading: false,
            failed: true,
            ...(cursor ? {} : { messages: [], cursor: undefined }),
          };
        }
        return {
          messages: appendHistory(cursor ? previous.messages : [], result.value),
          cursor: result.value.nextCursor === cursor ? undefined : result.value.nextCursor,
          loading: false,
          failed: false,
          revision: previous.revision + (cursor || automatic ? 0 : 1),
        };
      });
    },
    [
      allowed,
      registry,
      getCommaDraftHistory,
      environmentId,
      threadId,
      turnItemId,
      draftId,
      draftUpdatedAt,
    ],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel when the keyed draft unmounts. A screen losing focus can finish paging.
  useEffect(() => {
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only refresh the current screen while the app is in the foreground.
  useEffect(() => {
    if (!active || !allowed) return;
    const refresh = () => void load(undefined, "timer");
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => clearInterval(timer);
  }, [load, active, allowed]);
  const movedAt = item.moved?.at;
  const loadedMovedAt = useRef(movedAt);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the card just said somebody wrote, so their message has to be here
  useEffect(() => {
    if (!active || loadedMovedAt.current === movedAt) return;
    loadedMovedAt.current = movedAt;
    if (movedAt === undefined) return;
    // A read already under way can be from before that message.
    pending.current?.abort();
    pending.current = null;
    const reload = () => void load(undefined, "moved");
    reload();
  }, [load, active, movedAt]);
  const loadOlder = () => {
    if (state.cursor && !state.loading) void load(state.cursor);
  };
  return {
    ...state,
    allowed,
    hasOlder: !!state.cursor,
    refresh: () => void load(),
    loadOlder,
    onScroll: (offset: number, nearTop: boolean) => {
      atLatest.current = offset <= 4;
      if (offset > 0 && nearTop && !state.failed) loadOlder();
    },
  };
}
