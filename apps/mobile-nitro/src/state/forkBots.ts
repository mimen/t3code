import * as Atom from "effect/reactivity/Atom";
import { forkComposerDraftsAtom } from "./composerDrafts.ts";
import { environmentThreadShells } from "./threads.ts";
import { useAtomValue } from "@effect/atom-react";
import { botEnvironments, phoneBotAtoms } from "@t3tools/client-runtime/state/fork-bots-phone";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { forkInbox } from "./forkInbox.ts";

type BotThread = Pick<EnvironmentThreadShell, "environmentId" | "botId">;

const atoms = phoneBotAtoms(
  (ref) => environmentThreadShells.threadShellAtom(ref),
  (get, environmentId) =>
    AsyncResult.getOrElse(get(forkInbox.list({ environmentId, input: {} })), () => null),
);
export const useForkBots = (threads: readonly BotThread[]) =>
  useAtomValue(atoms.files(botEnvironments(threads)));

export const useForkBot = (environmentId: EnvironmentId, botId: string) =>
  useAtomValue(atoms.bot(`${environmentId}\n${botId}`));

export function useForkBotRanking(threads: readonly BotThread[], held: boolean) {
  const ids = botEnvironments(threads);
  const latest = useAtomValue(atoms.lists(ids));
  const [shown, setShown] = useState({ ids, lists: latest });
  if (shown.lists !== latest && (!held || shown.ids !== ids)) setShown({ ids, lists: latest });
  return { lists: shown.lists };
}

const mentionChips = Atom.family((draftKey: string) =>
  Atom.make((get) => get(atoms.mentions(get(forkComposerDraftsAtom).drafts[draftKey]?.records))),
);
export function useForkBotMentions(draftKey: string) {
  return useAtomValue(mentionChips(draftKey));
}
