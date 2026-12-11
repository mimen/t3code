import { useAtomValue } from "@effect/atom-react";
import { createForkBotsEnvironmentAtoms } from "@t3tools/client-runtime/state/fork-bots";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ForkBot } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "./server";
import { environmentThreadShells } from "./threads";

const forkBotsEnvironment = createForkBotsEnvironmentAtoms(
  connectionAtomRuntime,
  serverEnvironment.settingsValueAtom,
  environmentThreadShells.threadShellsAtom,
);

const botsLookupAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) => {
    const lookup = new Map<string, ForkBot>();
    for (const id of environmentIds.split(",").filter(Boolean)) {
      const environmentId = id as EnvironmentId;
      const list = get(forkBotsEnvironment.list({ environmentId, input: {} }));
      for (const bot of AsyncResult.getOrElse(list, () => null)?.bots ?? []) {
        lookup.set(`${environmentId}\n${bot.id}`, bot);
      }
    }
    return lookup;
  }),
);

/** Each thread's bot file, read from the environments these threads live in. */
export function useForkBotsLookup(
  threads: ReadonlyArray<Pick<EnvironmentThreadShell, "environmentId" | "botId">>,
) {
  const environmentIds = [
    ...new Set(threads.flatMap((thread) => (thread.botId ? [thread.environmentId] : []))),
  ]
    .sort()
    .join(",");
  const lookup = useAtomValue(botsLookupAtom(environmentIds));
  return (thread: Pick<EnvironmentThreadShell, "environmentId" | "botId">) =>
    thread.botId ? (lookup.get(`${thread.environmentId}\n${thread.botId}`) ?? null) : null;
}
