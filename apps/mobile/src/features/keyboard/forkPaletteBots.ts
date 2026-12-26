import { useNavigation } from "@react-navigation/native";
import { useForkBots } from "../../state/forkBots";
import { forkPaletteBotIdentity } from "@t3tools/client-runtime/state/fork-bot-search";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { useGT } from "gt-react-native";
import { useMemo } from "react";
import type { CommandPaletteItem } from "./commandPaletteItems";

/** The thread rows, with each bot's icon and its parent or group in place of a project. */
function withPaletteBots(
  rows: ReadonlyArray<CommandPaletteItem>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  files: ReturnType<typeof useForkBots>,
  environmentLabel: (environmentId: EnvironmentId) => string,
): ReadonlyArray<CommandPaletteItem> {
  const bots = new Map<string, EnvironmentThreadShell>(
    threads.flatMap((thread) =>
      thread.botId ? [[`${thread.environmentId}:${thread.id}`, thread] as const] : [],
    ),
  );
  if (bots.size === 0) return rows;
  return rows.map((row) => {
    const thread = bots.get(row.key);
    if (!thread) return row;
    const identity = forkPaletteBotIdentity(thread, files);
    return {
      ...row,
      ...identity,
      // First-strong isolates keep right-to-left names from reordering across the dot.
      detail: [
        identity.botParentName ?? identity.bot?.group,
        environmentLabel(thread.environmentId),
      ]
        .filter(Boolean)
        .map((label) => `\u2068${label}\u2069`)
        .join(" · "),
    };
  });
}

/** Upstream's rows with the bots marked, and Today after the commands that start something. */
export function useForkPaletteItems(
  listed: ReadonlyArray<CommandPaletteItem>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  environments: Readonly<Record<string, { readonly environmentLabel: string } | undefined>>,
): ReadonlyArray<CommandPaletteItem> {
  const gt = useGT();
  const navigation = useNavigation();
  const files = useForkBots(threads);
  return useMemo(() => {
    const rows = withPaletteBots(
      listed,
      threads,
      files,
      (id) => environments[id]?.environmentLabel ?? id,
    );
    const at = rows.findIndex(({ key }) => key === "addProject") + 1;
    const today: CommandPaletteItem = {
      key: "today",
      kind: "action",
      title: gt`Open Today`,
      searchTerms: ["daily", "briefing", "priorities"],
      run: () => navigation.navigate("ForkInboxToday"),
    };
    return [...rows.slice(0, at), today, ...rows.slice(at)];
  }, [listed, threads, files, environments, gt, navigation]);
}
