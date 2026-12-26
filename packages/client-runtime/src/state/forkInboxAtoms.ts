// oxlint-disable effecttsgo/global-timers -- The watch belongs to a screen, outside an Effect runtime.

import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ForkTodayRow } from "@t3tools/contracts/forkToday";
import type { ForkBot } from "@t3tools/contracts/forkBots";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { type ForkInboxBriefingEntry, forkInboxBriefingId } from "./forkInboxBriefings.ts";
import { type createForkInboxAtoms, forkBackgroundActions } from "./forkBots.ts";
import {
  type ForkInboxEntry,
  type ForkInboxHeld,
  type ForkInboxHistoryEntry,
  forkInboxReach,
  type ForkInboxUpdateEntry,
  forkInboxVersionId,
  splitForkInbox,
} from "./forkInboxList.ts";
import type { ForkInboxSessionState } from "./forkInboxSession.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { EnvironmentConnectionSummary } from "./presentation.ts";

/** The id settles updates one report sent together, so a cleared one can keep its place. */
const newestUpdateFirst = (left: ForkInboxUpdateEntry, right: ForkInboxUpdateEntry) =>
  right.at.localeCompare(left.at) || left.id.localeCompare(right.id);

type Queries = Pick<
  ReturnType<typeof createForkInboxAtoms>,
  "inboxList" | "inboxItem" | "inboxHistory" | "inboxBriefings"
>;

const WORK_POLL_MS = 4_000;
/** As long as a page takes to turn, and then some. */
const WARM_MS = 5_000;

const byNewest = (left: { readonly at: string }, right: { readonly at: string }) =>
  right.at.localeCompare(left.at);

/** The Inbox of every machine as one list, from one bounded read of each. */
export function createForkInboxListAtoms(input: {
  readonly queries: Queries;
  readonly machinesAtom: Atom.Atom<readonly EnvironmentConnectionSummary[]>;
  readonly shellsAtom: Atom.Atom<readonly EnvironmentThreadShell[]>;
}) {
  const { queries } = input;
  const listAtom = (environmentId: EnvironmentId) =>
    queries.inboxList({ environmentId, input: {} });
  const itemAtom = (entry: ForkInboxEntry | ForkInboxHistoryEntry) =>
    queries.inboxItem({
      environmentId: entry.environmentId,
      input: { threadId: entry.threadId, key: entry.key },
    });

  const inboxAtom = Atom.make((get) => {
    const entries: ForkInboxEntry[] = [];
    const updates: ForkInboxUpdateEntry[] = [];
    const briefings: ForkInboxBriefingEntry[] = [];
    const issues: (ForkTodayRow & { readonly environmentId: EnvironmentId })[] = [];
    let more = 0;
    const machines = get(input.machinesAtom).flatMap((machine) => {
      if (!machine.isEnabled) return [];
      const { environmentId } = machine;
      const result = get(listAtom(environmentId));
      const value = AsyncResult.getOrElse(result, () => null);
      if (value?.today && machine.connectionState === "connected" && result._tag === "Success")
        issues.push({ ...value.today, environmentId });
      for (const row of value?.rows ?? []) entries.push({ ...row, environmentId });
      for (const update of value?.updates ?? []) updates.push({ ...update, environmentId });
      for (const row of value?.briefings ?? []) briefings.push({ ...row, environmentId });
      more += value?.more ?? 0;
      const answered =
        result._tag === "Failure" ? Option.getOrUndefined(result.previousSuccess) : result;
      // A server too old to have the list fails the read, and so counts as not reached.
      const failed =
        result._tag === "Failure" ||
        !(machine.connectionState === "connected" || machine.connectionState === "connecting");
      return [
        {
          environmentId,
          label: machine.environmentLabel,
          reachedAt: answered?._tag === "Success" ? answered.timestamp : undefined,
          answer: failed
            ? ("failed" as const)
            : value !== null && machine.connectionState === "connected"
              ? ("answered" as const)
              : ("pending" as const),
        },
      ];
    });
    // Work a bot's provider can only finish with the user lives in the thread, not in the index.
    for (const thread of get(input.shellsAtom)) {
      if (!thread.botId) continue;
      for (const action of forkBackgroundActions(thread))
        entries.push({
          environmentId: action.environmentId,
          threadId: action.threadId,
          botId: thread.botId,
          key: action.requestId,
          type: "wait",
          title: action.description ?? thread.title,
          category: "access",
          createdAt: action.createdAt ?? thread.updatedAt,
        });
    }
    return {
      entries,
      ...(issues.length ? { issues: issues.sort(byNewest) } : {}),
      updates: updates.sort(newestUpdateFirst),
      briefings: briefings.sort(byNewest),
      more,
      reach: forkInboxReach(machines),
    };
  });

  const historyAtom = Atom.make((get) => {
    const rows: ForkInboxHistoryEntry[] = [];
    const briefings: ForkInboxBriefingEntry[] = [];
    let pending = false;
    for (const { environmentId, connectionState } of get(input.machinesAtom)) {
      if (connectionState !== "connected") continue;
      const result = get(queries.inboxHistory({ environmentId, input: {} }));
      pending ||= result._tag === "Initial";
      const value = AsyncResult.getOrElse(result, () => null);
      for (const row of value?.rows ?? []) rows.push({ ...row, environmentId });
      for (const row of value?.briefings ?? []) briefings.push({ ...row, environmentId });
    }
    return {
      pending,
      rows: rows.sort((a, b) => b.closedAt.localeCompare(a.closedAt)),
      /** The latest finished report of each series. A client lists them with the rows. */
      briefings,
    };
  });

  /** One bot's past reports, read when someone looks at them. */
  const pastBriefingsAtom = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
    return Atom.make((get) => {
      const result = get(queries.inboxBriefings({ environmentId, input: { threadId } }));
      const rows = AsyncResult.getOrElse(result, () => null)?.briefings;
      return {
        pending: result._tag === "Initial",
        failed: result._tag === "Failure" && rows === undefined,
        briefings: (rows ?? []).map((row): ForkInboxBriefingEntry => ({ ...row, environmentId })),
      };
    });
  });

  /** The reads of a report's questions, by the ids it names them with. */
  const briefingItemsAtom = Atom.family((key: string) => {
    const [environmentId, threadId, ids] = JSON.parse(key) as [
      EnvironmentId,
      ThreadId,
      readonly string[],
    ];
    return Atom.make((get) =>
      ids.map((id) => get(queries.inboxItem({ environmentId, input: { threadId, key: id } }))),
    );
  });

  const settled = <A, E>(
    registry: AtomRegistry.AtomRegistry,
    atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  ) =>
    Effect.runPromise(
      AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }).pipe(
        Effect.timeout("10 seconds"),
        Effect.orElseSucceed(() => null),
      ),
    );

  return {
    inboxAtom,
    historyAtom,
    itemAtom,
    pastBriefingsAtom: (bot: {
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
    }) => pastBriefingsAtom(JSON.stringify([bot.environmentId, bot.threadId])),
    briefingItemsAtom: (briefing: ForkInboxBriefingEntry) =>
      briefingItemsAtom(
        JSON.stringify([briefing.environmentId, briefing.threadId, briefing.requests ?? []]),
      ),
    /** Reads the list again, and resolves once it shows what was just done. */
    async refresh(registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) {
      const list = listAtom(environmentId);
      registry.refresh(list);
      await settled(registry, list);
    },
    /**
     * Reads an entry again now, and every few seconds while its bot has it: what the bot is doing
     * changes without anything on the thread's own row changing. Only for the entry on screen.
     */
    watchItem(registry: AtomRegistry.AtomRegistry, entry: ForkInboxEntry): () => void {
      const item = itemAtom(entry);
      registry.refresh(item);
      if (!entry.talk?.waitingSince) return () => undefined;
      const timer = setInterval(() => registry.refresh(item), WORK_POLL_MS);
      return () => clearInterval(timer);
    },
    /**
     * The same for a report's questions: now, every few seconds while its bot `has` one, and once
     * more when that is over.
     */
    watchBriefing(
      registry: AtomRegistry.AtomRegistry,
      { environmentId, threadId, requests }: ForkInboxBriefingEntry,
      has: boolean,
    ): () => void {
      const read = () => {
        for (const id of requests ?? [])
          registry.refresh(queries.inboxItem({ environmentId, input: { threadId, key: id } }));
      };
      read();
      if (!has) return () => undefined;
      const timer = setInterval(read, WORK_POLL_MS);
      return () => {
        clearInterval(timer);
        read();
      };
    },
    /** Reads an entry a finger is moving towards, so it is there when the page arrives. */
    warmItem(registry: AtomRegistry.AtomRegistry, entry: ForkInboxEntry): void {
      if (entry.type === "wait") return;
      const release = registry.mount(itemAtom(entry));
      setTimeout(release, WARM_MS);
    },
    /** An entry's content, for something done to it from the list. */
    readItem: (registry: AtomRegistry.AtomRegistry, entry: ForkInboxEntry) =>
      settled(registry, itemAtom(entry)),
  };
}
export type ForkInboxListAtoms = ReturnType<typeof createForkInboxListAtoms>;
export type ForkInboxData = Atom.Type<ForkInboxListAtoms["inboxAtom"]>;

export const forkInboxUpdateId = (update: ForkInboxUpdateEntry) =>
  forkInboxVersionId({ ...update, key: update.id });

/** What this client's own unsent words say about where items belong. */
export const forkInboxHeld = (
  { outgoing }: Pick<ForkInboxSessionState, "outgoing">,
  staying: string | null = null,
): ForkInboxHeld => ({
  sending: new Set(
    outgoing.flatMap(({ about, phase }) =>
      phase === "sending" || phase === "held" ? [about] : [],
    ),
  ),
  staying,
});
/** An update marked "less like this". It keeps its place, greyed, until the user moves on. */
export interface ForkInboxLess {
  readonly update: ForkInboxUpdateEntry;
  readonly reason?: string | undefined;
}

/** `less` while its rating stands: undone or refused, the update is unread and an ordinary row. */
export const forkInboxStandingLess = (
  updates: readonly ForkInboxUpdateEntry[],
  less: ForkInboxLess | null,
) =>
  less && !updates.some((update) => forkInboxUpdateId(update) === forkInboxUpdateId(less.update))
    ? less
    : null;

/** What an updates page lists: one update, or with null all but the one the list already shows. */
export function forkInboxUpdatesPage(
  updates: readonly ForkInboxUpdateEntry[],
  only: string | null,
  marked: ForkInboxLess | null,
) {
  const unread =
    only === null
      ? updates.slice(updates.length > 1 ? 1 : 0)
      : updates.filter((update) => forkInboxUpdateId(update) === only);
  const less = forkInboxStandingLess(updates, marked);
  return { unread, less, rows: less ? [...unread, less.update].sort(newestUpdateFirst) : unread };
}

/** The Inbox as this client shows it: without what it has already closed. */
export function viewForkInbox(
  { entries, updates, briefings, more, reach, issues }: ForkInboxData,
  closed: ReadonlySet<string>,
  nowMs: number,
  held?: ForkInboxHeld,
) {
  const kept = closed.size
    ? entries.filter((entry) => !closed.has(forkInboxVersionId(entry)))
    : entries;
  return {
    ...splitForkInbox(kept, nowMs, held),
    ...(issues ? { issues } : {}),
    updates: closed.size
      ? updates.filter((update) => !closed.has(forkInboxUpdateId(update)))
      : updates,
    /** Unread reports. They ask nothing, so no count of what is open includes them. */
    briefings: closed.size
      ? briefings.filter((briefing) => !closed.has(forkInboxBriefingId(briefing)))
      : briefings,
    more,
    reach,
    nowMs,
  };
}
export type ForkInboxView = ReturnType<typeof viewForkInbox>;

/** The open entry a version id names, such as the one an undo brought back. */
export const forkInboxEntryOfVersion = (
  entries: readonly ForkInboxEntry[],
  version: string | null,
) =>
  version === null ? undefined : entries.find((entry) => forkInboxVersionId(entry) === version);

/**
 * What the Inbox can say of itself with nothing left in it. Only an answer from every machine makes
 * it clear.
 */
export function forkInboxStanding({
  open,
  updates,
  reach,
}: Pick<ForkInboxView, "open" | "updates" | "reach">): "open" | "loading" | "unreached" | "clear" {
  if (open.length > 0 || updates.length > 0) return "open";
  if (reach.unreached.length > 0) return "unreached";
  return reach.pending ? "loading" : "clear";
}

/** Names a bot by its brief, or by its thread while the briefs load. */
export function forkInboxBotNames(
  bots: ReadonlyMap<string, ForkBot>,
  shells: readonly Pick<EnvironmentThreadShell, "environmentId" | "botId" | "title">[],
) {
  const titles = new Map<string, string>(
    shells.flatMap((thread) =>
      thread.botId ? [[`${thread.environmentId}\n${thread.botId}`, thread.title] as const] : [],
    ),
  );
  return {
    of: (key: string) => bots.get(key) ?? null,
    name: (key: string) =>
      bots.get(key)?.name ?? titles.get(key) ?? key.slice(key.indexOf("\n") + 1),
  };
}
export type ForkInboxBots = ReturnType<typeof forkInboxBotNames>;
