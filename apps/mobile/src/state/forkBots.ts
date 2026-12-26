import type { ComposerContextRecord } from "@t3tools/contracts";
import { environmentThreadShells } from "./threads";
import { useAtomValue } from "@effect/atom-react";
import { botEnvironments, phoneBotAtoms } from "@t3tools/client-runtime/state/fork-bots-phone";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { forkInbox } from "./fork-inbox";

type BotThread = Pick<EnvironmentThreadShell, "environmentId" | "botId">;

const atoms = phoneBotAtoms(
  (ref) => environmentThreadShells.threadShellAtom(ref),
  (get, environmentId) =>
    AsyncResult.getOrElse(get(forkInbox.list({ environmentId, input: {} })), () => null),
);
export const useForkBots = (threads: readonly BotThread[]) =>
  useAtomValue(atoms.files(botEnvironments(threads)));

export const forkBotOf = (thread: {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
}) => atoms.bot(`${thread.environmentId}\n${thread.botId}`);

export function useForkBotRanking(threads: readonly BotThread[], held: boolean) {
  const ids = botEnvironments(threads);
  const latest = useAtomValue(atoms.lists(ids));
  const [shown, setShown] = useState({ ids, lists: latest });
  if (shown.lists !== latest && (!held || shown.ids !== ids)) setShown({ ids, lists: latest });
  return { lists: shown.lists };
}

export function useForkBotMentions(records: readonly ComposerContextRecord[] | undefined) {
  return useAtomValue(atoms.mentions(records));
}
