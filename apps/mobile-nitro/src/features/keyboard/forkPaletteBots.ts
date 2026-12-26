import type { useForkBots } from "../../state/forkBots.ts";
import { forkPaletteBotIdentity } from "@t3tools/client-runtime/state/fork-bot-search";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";

import type { CommandPaletteItem } from "./commandPaletteItems.ts";

/** The thread rows, with each bot's icon and its parent or group in place of a project. */
export function withPaletteBots(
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
