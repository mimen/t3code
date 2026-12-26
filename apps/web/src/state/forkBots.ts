import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  FORK_MAKE_BOT_PROMPT,
  forkMakeBotInput,
  forkOwnerChoices,
  forkOwnerMenuEdit,
  forkThreadOwnerIds,
} from "@t3tools/client-runtime/thread-row-layout"; // fork: collab
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  createForkInboxAtoms,
  decideForkLaunchBot,
  forkLaunchBotHold,
  forkLaunchBotThread,
  forkQuestionsPrompt,
} from "@t3tools/client-runtime/state/fork-bots";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { type ForkBot, ForkBotsListResult } from "@t3tools/contracts/forkBots";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { buildThreadRouteParams } from "../threadRoutes";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { getMessages, msg } from "gt-react";
import { useEffect, useState } from "react";

import { forkBotMenuAction, type ForkBotMenuState } from "../components/threadActionMenu.forkBots";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { getLocalStorageItem, setLocalStorageItem } from "../hooks/useLocalStorage";
import { newMessageId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentCatalog } from "../connection/catalog";
import { usePrimaryEnvironmentId } from "./environments";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { catalogIsComplete, expectsPrimaryEnvironment } from "./shell";
import { serverEnvironment } from "./server";
import { environmentThreadShells, threadEnvironment } from "./threads";
import { useOrchestrationCommand } from "./use-orchestration-command";
import { enqueueForkCheckIns, FORK_CHECK_IN_LIMIT } from "./forkCheckIns";
import { requestConfirmDialog } from "../confirmDialog";
import { readEnvironmentScope } from "./session";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  forkBotSessionTargets,
  forkBotTeam,
} from "@t3tools/client-runtime/state/fork-bots-section";

export const forkBotsEnvironment = createForkInboxAtoms(
  connectionAtomRuntime,
  environmentThreadShells.threadShellsAtom,
  serverEnvironment.settingsValueAtom,
);

const botEnvironmentIdsAtom = Atom.make((get) =>
  [
    ...new Set(
      get(environmentThreadShells.threadShellsAtom).flatMap((thread) =>
        thread.botId ? [thread.environmentId] : [],
      ),
    ),
  ]
    .toSorted()
    .join(","),
);

const botsListAtom = (environmentId: EnvironmentId) =>
  forkBotsEnvironment.list({ environmentId, input: {} });

const botsListCacheKey = (environmentId: EnvironmentId) => `t3code:fork-bots:list:${environmentId}`;

// Storage can be full, blocked, or hold an old shape; the cache is only a head start.
const readCachedBots = (environmentId: EnvironmentId) => {
  try {
    return getLocalStorageItem(botsListCacheKey(environmentId), ForkBotsListResult);
  } catch {
    return null;
  }
};
const writeCachedBots = (environmentId: EnvironmentId, list: ForkBotsListResult) => {
  try {
    setLocalStorageItem(botsListCacheKey(environmentId), list, ForkBotsListResult);
  } catch {}
};

/**
 * The environment's bot files, or the last list this device saw until the server first answers,
 * so a launch draws bot groups and icons from the first frame instead of plain rows.
 */
const botsListCachedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ForkBotsListResult | null => {
    const fresh = AsyncResult.getOrElse(get(botsListAtom(environmentId)), () => null);
    if (fresh === null) return readCachedBots(environmentId);
    writeCachedBots(environmentId, fresh);
    return fresh;
  }),
);

const botsListQueryAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): { readonly pending: boolean; readonly data: ForkBotsListResult | null } => {
    const result = get(botsListAtom(environmentId));
    const fresh = AsyncResult.getOrElse(result, () => null);
    if (fresh !== null) {
      writeCachedBots(environmentId, fresh);
      return { pending: false, data: fresh };
    }
    const pending = result._tag === "Initial" || result.waiting;
    return { pending, data: readCachedBots(environmentId) };
  }),
);

const emptyBotsQueryAtom = Atom.make<{
  readonly pending: boolean;
  readonly data: ForkBotsListResult | null;
}>({ pending: false, data: null });

const resolveBotsEnvironmentAtom = Atom.family((preferred: EnvironmentId | null) =>
  Atom.make((get): EnvironmentId | null => {
    const primaryEnvironmentId = get(primaryEnvironmentIdAtom);
    const botEnvIds = get(botEnvironmentIdsAtom).split(",").filter(Boolean) as EnvironmentId[];
    const botEnvSet = new Set(botEnvIds);
    const connectedIds = get(environmentSummaries.connectedEnvironmentIdsAtom);

    const hasConfiguredOrCachedBots = (environmentId: EnvironmentId, checkLiveList: boolean) => {
      const directory = get(serverEnvironment.settingsValueAtom(environmentId))?.forkBotsDirectory;
      if (directory !== undefined && directory.trim() !== "") return true;
      if (botEnvSet.has(environmentId)) return true;
      const list = checkLiveList
        ? get(botsListCachedAtom(environmentId))
        : readCachedBots(environmentId);
      return list !== null && list.bots.length > 0;
    };

    if (preferred !== null && hasConfiguredOrCachedBots(preferred, true)) return preferred;
    if (primaryEnvironmentId !== null && hasConfiguredOrCachedBots(primaryEnvironmentId, true)) {
      return primaryEnvironmentId;
    }
    if (botEnvIds[0] !== undefined) return botEnvIds[0];
    for (const environmentId of connectedIds) {
      if (hasConfiguredOrCachedBots(environmentId, false)) return environmentId;
    }
    return preferred ?? primaryEnvironmentId;
  }),
);

const noBotsAtom = Atom.make<ForkBotsListResult | null>(null);

function useForkBots(environmentId: EnvironmentId | null) {
  return useAtomValue(environmentId === null ? noBotsAtom : botsListCachedAtom(environmentId));
}

/** Like `useForkBots`, plus whether the server query is still in flight with no answer yet. */
export function useForkBotsQuery(environmentId: EnvironmentId | null) {
  return useAtomValue(
    environmentId === null ? emptyBotsQueryAtom : botsListQueryAtom(environmentId),
  );
}

/**
 * Picks the environment that actually holds bots: `preferred` when it has bots configured or
 * assigned, else primary, else the first connected environment with bots, else `preferred ?? primary`.
 */
export function useForkBotsEnvironmentId(preferred: EnvironmentId | null): EnvironmentId | null {
  return useAtomValue(resolveBotsEnvironmentAtom(preferred));
}

// ponytail: warms only the primary environment's bots for the first Bot menu; a linked one still loads cold.
export function useForkBotsPrefetch() {
  useForkBots(usePrimaryEnvironmentId());
}

export function useForkBot(environmentId: EnvironmentId, botId: string | null) {
  const bots = useForkBots(botId === null ? null : environmentId);
  return bots?.bots.find((bot) => bot.id === botId) ?? null;
}

const botsLookupAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) => {
    const lookup = new Map<string, ForkBot>();
    for (const environmentId of environmentIds.split(",").filter(Boolean)) {
      for (const bot of get(botsListCachedAtom(environmentId as EnvironmentId))?.bots ?? []) {
        lookup.set(`${environmentId}\n${bot.id}`, bot);
      }
    }
    return lookup;
  }),
);

/** Every bot's file, by environment and bot id. */
export function useForkBotsByKey() {
  return useAtomValue(botsLookupAtom(useAtomValue(botEnvironmentIdsAtom)));
}

/** Looks up each thread's bot file across the environments these threads live in. */
export function useForkBotsLookup(
  threads: readonly Pick<EnvironmentThreadShell, "environmentId" | "botId">[],
) {
  const environmentIds = [
    ...new Set(threads.flatMap((thread) => (thread.botId ? [thread.environmentId] : []))),
  ]
    .toSorted()
    .join(",");
  const lookup = useAtomValue(botsLookupAtom(environmentIds));
  return (thread: Pick<EnvironmentThreadShell, "environmentId" | "botId">) =>
    thread.botId ? (lookup.get(`${thread.environmentId}\n${thread.botId}`) ?? null) : null;
}

const botRankingAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) => {
    const lists = environmentIds
      .split(",")
      .filter(Boolean)
      .map((id) => {
        const environmentId = id as EnvironmentId;
        const list = get(botsListCachedAtom(environmentId));
        return { environmentId, recommendations: list?.recommendations };
      });
    return { environmentIds, lists };
  }),
);

/** Hold the order while the pointer or keyboard is in the list. */
export function useForkBotRanking(
  threads: readonly Pick<EnvironmentThreadShell, "environmentId">[],
  held: boolean,
) {
  const environmentIds = [...new Set(threads.map((thread) => thread.environmentId))]
    .toSorted()
    .join(",");
  const latest = useAtomValue(botRankingAtom(environmentIds));
  const [shown, setShown] = useState(latest);
  if (shown !== latest && (!held || shown.environmentIds !== environmentIds)) setShown(latest);
  return shown;
}

export function refreshForkBotRanking(
  threads: readonly Pick<EnvironmentThreadShell, "environmentId">[],
) {
  for (const environmentId of new Set(threads.map((thread) => thread.environmentId)))
    appAtomRegistry.refresh(botsListAtom(environmentId));
}

const botNextRunsAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) => {
    const next = new Map<string, string>();
    for (const environmentId of environmentIds.split(",").filter(Boolean)) {
      const tasks = get(
        serverEnvironment.scheduledTasksLive({
          environmentId: environmentId as EnvironmentId,
          input: {},
        }),
      );
      for (const task of AsyncResult.getOrElse(tasks, () => null)?.tasks ?? []) {
        if (!task.enabled || task.threadId === null || task.nextRunAt === null) continue;
        const key = `${environmentId}\n${task.threadId}`;
        const earliest = next.get(key);
        if (earliest === undefined || task.nextRunAt < earliest) next.set(key, task.nextRunAt);
      }
    }
    return next;
  }),
);

/** When each bot thread's schedule runs next: the soonest enabled task bound to that thread. */
export function useForkBotNextRuns(
  threads: readonly Pick<EnvironmentThreadShell, "environmentId" | "id">[],
) {
  const environmentIds = [...new Set(threads.map((thread) => thread.environmentId))]
    .toSorted()
    .join(",");
  const next = useAtomValue(botNextRunsAtom(environmentIds));
  return (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
    next.get(`${thread.environmentId}\n${thread.id}`) ?? null;
}

/** Reading starts the fetch, so a menu opened before the first answer shows bots as loading. */
export function readForkBotMenuState(
  environmentId: EnvironmentId,
  current: string | null,
  threadId?: ThreadId,
): ForkBotMenuState {
  const owned =
    current === null || threadId === undefined ? [] : forkOwnedThreads(environmentId, threadId);
  // fork: collab
  const target =
    current === null && threadId !== undefined
      ? appAtomRegistry.get(
          environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
        )
      : null;
  const owners =
    target === null
      ? []
      : forkOwnerChoices(appAtomRegistry.get(environmentThreadShells.threadShellsAtom), target);
  const selected =
    current && threadId
      ? appAtomRegistry.get(
          environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
        )
      : null;
  const hereDisabled = selected != null && !availableForCheckIn(selected, new Date().toISOString());
  const settings = appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId));
  if (!settings?.forkBotsDirectory)
    return { current, list: { directory: null, bots: [] }, owned, owners, hereDisabled };
  const list = AsyncResult.getOrElse(appAtomRegistry.get(botsListAtom(environmentId)), () => null);
  return { current, list, owned, owners, hereDisabled };
}

/** The open threads a bot thread owns, newest first: what its Threads submenu lists. */
function forkOwnedThreads(environmentId: EnvironmentId, threadId: ThreadId) {
  return appAtomRegistry
    .get(environmentThreadShells.threadShellsAtom)
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        forkThreadOwnerIds(thread).includes(threadId) &&
        thread.archivedAt === null,
    )
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map((thread) => ({ id: thread.id, title: thread.title }));
}

function availableForCheckIn(thread: EnvironmentThreadShell, now: string) {
  return (
    thread.archivedAt === null &&
    thread.settledOverride !== "settled" &&
    !effectiveSnoozed(thread, { now })
  );
}

export function availableBotSessions(threads: readonly EnvironmentThreadShell[], now: string) {
  return forkBotSessionTargets(threads.filter((thread) => availableForCheckIn(thread, now)));
}

export function useStartForkBotSessions() {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return (threads: readonly EnvironmentThreadShell[]) =>
    enqueueForkCheckIns(threads, async (thread) => {
      const result = await startTurn({
        environmentId: thread.environmentId,
        input: {
          threadId: thread.id,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: forkQuestionsPrompt(thread.botId),
            attachments: [],
          },
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          dispatchMode: "queue",
        },
      });
      return result._tag === "Success";
    });
}

export async function confirmForkBotSessions(
  targets: readonly EnvironmentThreadShell[],
  scope: "group" | "fleet",
) {
  const m = await getMessages();
  const message = [
    targets.length === 1
      ? m(msg("Start /here"))
      : m(msg`Start /here with ${{ count: targets.length }} bots?`),
    scope === "group"
      ? targets.map((thread) => thread.title).join(", ")
      : m(msg("Each bot starts a live session in its own thread.")),
    m(msg`Up to ${{ count: FORK_CHECK_IN_LIMIT }} bots at a time.`),
  ].join("\n");
  return (await requestConfirmDialog(message)) ?? window.confirm(message);
}

export async function startForkBotGroup(
  environmentId: EnvironmentId,
  /** A group's name, or the bot whose whole team to start. */
  target: { readonly group: string } | { readonly botId: string },
  startSessions: ReturnType<typeof useStartForkBotSessions>,
) {
  const readTargets = () => {
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return [];
    const { list } = readForkBotMenuState(environmentId, null);
    const bots = list?.bots ?? [];
    const members =
      "botId" in target
        ? forkBotTeam(bots, target.botId)
        : new Set<string>(bots.filter((bot) => bot.group === target.group).map((bot) => bot.id));
    const now = new Date().toISOString();
    return availableBotSessions(
      appAtomRegistry
        .get(environmentThreadShells.threadShellsAtom)
        .filter(
          (thread) =>
            thread.environmentId === environmentId &&
            thread.botId !== null &&
            members.has(thread.botId),
        ),
      now,
    );
  };
  const targets = readTargets();
  if (targets.length === 0) {
    const m = await getMessages();
    toastManager.add(
      stackedThreadToast({ type: "info", title: m(msg("No available bots in this group")) }),
    );
    return;
  }
  if (!(await confirmForkBotSessions(targets, "group"))) return;
  const approved = new Map(targets.map((thread) => [thread.id, thread.botId]));
  startSessions(readTargets().filter((thread) => approved.get(thread.id) === thread.botId));
}

/** Runs a Bot submenu pick and reports a failure as a toast; false for any other menu id. */
export function useForkBotMenuHandler() {
  const startSessions = useStartForkBotSessions();
  const navigate = useNavigate();
  const setBot = useOrchestrationCommand(threadEnvironment.setBot, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const editOwner = useOrchestrationCommand(threadEnvironment.editOwner); // fork: collab
  return async (
    target: ScopedThreadRef,
    thread: Pick<EnvironmentThreadShell, "runtimeMode" | "interactionMode" | "botId">,
    menuId: string,
  ) => {
    // fork: collab
    const shell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(target));
    const ownerEdit = shell === null ? null : forkOwnerMenuEdit(menuId, shell);
    if (ownerEdit !== null) {
      await editOwner({
        environmentId: target.environmentId,
        input: { threadId: target.threadId, ...ownerEdit },
      });
      return true;
    }
    const action = forkBotMenuAction(menuId, thread.botId);
    if (action === undefined) return false;
    if (action.kind === "ignore") return true;
    const { environmentId, threadId } = target;
    if (action.kind === "here") {
      const current = appAtomRegistry.get(environmentThreadShells.threadShellAtom(target));
      if (
        !current?.botId ||
        current.botId !== thread.botId ||
        !availableForCheckIn(current, new Date().toISOString())
      )
        return true;
      if (action.group) {
        await startForkBotGroup(environmentId, { botId: current.botId }, startSessions);
      } else {
        startSessions([current]);
      }
      return true;
    }
    if (action.kind === "open") {
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(
          scopeThreadRef(environmentId, ThreadId.make(action.threadId)),
        ),
      });
      return true;
    }
    const result =
      action.kind === "set"
        ? await setBot({ environmentId, input: { threadId, botId: action.botId } })
        : await startTurn({
            environmentId,
            input: forkMakeBotInput(threadId, thread, newMessageId()),
          });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const m = await getMessages();
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title:
            action.kind === "set"
              ? m(msg("Failed to change bot"))
              : m(msg`Failed to send ${{ command: FORK_MAKE_BOT_PROMPT }}`),
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
        }),
      );
    }
    return true;
  };
}

// Once per app launch: a later visit to the index, after deleting a thread say, starts a draft.
let launchBot: "pending" | "opening" | "done" = "pending";

/**
 * A launch onto the index opens the Chief of staff bot's thread once thread shells load. Returns
 * whether the index should hold its own draft start meanwhile.
 */
export function useForkOpenLaunchBot(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  bootstrapped: boolean,
): boolean {
  const navigate = useNavigate();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const catalogSettled = catalogIsComplete(
    useAtomValue(environmentCatalog.catalogValueAtom),
    expectsPrimaryEnvironment(),
  );
  const target =
    launchBot === "pending" && bootstrapped && catalogSettled
      ? forkLaunchBotThread(threads, primaryEnvironmentId)
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- routes the launch once thread shells load
  useEffect(() => {
    const next = decideForkLaunchBot({
      phase: launchBot,
      bootstrapped,
      catalogSettled,
      hasTarget: target !== null,
    });
    if (next !== "opening" || target === null) {
      if (next === "done") launchBot = "done";
      return;
    }
    launchBot = "opening";
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(target.environmentId, target.id)),
      replace: true,
    }).finally(() => {
      launchBot = "done";
    });
  }, [bootstrapped, catalogSettled, navigate, target]);
  return forkLaunchBotHold({
    phase: launchBot,
    bootstrapped,
    catalogSettled,
    hasTarget: target !== null,
  });
}
