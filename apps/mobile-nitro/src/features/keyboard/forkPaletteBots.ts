import { useForkBots } from "../../state/forkBots.ts";
import { forkPaletteBotIdentity } from "@t3tools/client-runtime/state/fork-bot-search";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { msg } from "gt-i18n";
import { useMemo } from "react";
import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import type { CommandPaletteItem } from "./commandPaletteItems.ts";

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

/** Upstream's rows with the bots marked, and Today after the command that starts a thread. */
export function useForkPaletteItems(
  listed: ReadonlyArray<CommandPaletteItem>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  environmentLabels: ReadonlyMap<EnvironmentId, string>,
): ReadonlyArray<CommandPaletteItem> {
  const m = useMessages();
  const files = useForkBots(threads);
  return useMemo(() => {
    const rows = withPaletteBots(
      listed,
      threads,
      files,
      (id) => environmentLabels.get(id) ?? String(id),
    );
    const at = rows.findIndex(({ key }) => key === "newTask") + 1;
    const today: CommandPaletteItem = {
      key: "forkToday",
      kind: "action",
      title: m(msg("Open Today")),
      searchTerms: ["daily", "briefing", "agenda"],
      run: () => openAppLink({ kind: "today", view: "overview" }),
    };
    return [...rows.slice(0, at), today, ...rows.slice(at)];
  }, [listed, threads, files, environmentLabels, m]);
}
