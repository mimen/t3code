import { threadSearchSubject } from "@t3tools/client-runtime/state/thread-search";
import { forkPaletteBotIdentity } from "@t3tools/client-runtime/state/fork-bot-search";
import { T } from "gt-react";
import { useForkBotsByKey } from "../state/forkBots";
import type { SidebarThreadSummary } from "../types";
import type { CommandPaletteActionItem } from "./CommandPalette.logic";
import { useEnvironmentLookups } from "./CommandPaletteLookups";
import { ForkBotIcon } from "./ForkBotIcon";
import { CommandFooterAction } from "./ui/command";
import { Kbd } from "./ui/kbd";

function useBotItem(runThread: (thread: SidebarThreadSummary) => Promise<void>) {
  const bots = useForkBotsByKey();
  return (
    thread: SidebarThreadSummary,
    environmentLabel?: string | null,
  ): CommandPaletteActionItem | null => {
    if (!thread.botId) return null;
    const { environmentId, botId } = thread;
    const identity = forkPaletteBotIdentity(thread, bots);
    const { bot, botParentName: parentName } = identity;
    const title = bot?.name || thread.title;
    const team = parentName || bot?.group;
    return {
      kind: "action",
      value: `thread:${environmentId}:${thread.id}`,
      threadRef: { environmentId, threadId: thread.id },
      threadSearch: threadSearchSubject(thread, null, environmentLabel),
      searchTerms: [title, botId, thread.title, team ?? "", bot?.group ?? ""],
      searchTitle: title,
      forkBot: { ...identity, title },
      icon: <ForkBotIcon bot={bot ?? null} className="size-4 text-inherit" />,
      title: (
        <span className="flex items-center gap-2">
          <bdi className="truncate">{title}</bdi>
          <span className="shrink-0 text-xs text-secondary-label">
            <T>Bot</T>
          </span>
        </span>
      ),
      description: team !== title ? team : null,
      descriptionBelow: true,
      titleTrailingContent: (
        <>
          {environmentLabel && (
            <span className="max-w-[25%] truncate text-xs text-secondary-label">
              {environmentLabel}
            </span>
          )}
          {identity.openedAt && (
            <span className="text-xs text-primary">
              <T>Open</T>
            </span>
          )}
        </>
      ),
      run: () => runThread(thread),
    };
  };
}

/** The palette's thread rows, with a bot's thread shown as the bot. */
export function useForkBotItems(
  items: readonly CommandPaletteActionItem[],
  threads: readonly SidebarThreadSummary[],
  runThread: (thread: SidebarThreadSummary) => Promise<void>,
): CommandPaletteActionItem[] {
  const botItem = useBotItem(runThread);
  const { projectEnvironmentLocationById } = useEnvironmentLookups();
  const named = projectEnvironmentLocationById.size > 1;
  const byValue = new Map(
    threads.flatMap((thread) => {
      const label = projectEnvironmentLocationById.get(thread.environmentId)?.label ?? null;
      const item = botItem(thread, named ? label : undefined);
      return item ? [[item.value, item] as const] : [];
    }),
  );
  return items.map((item) => byValue.get(item.value) ?? item);
}

export function ForkBotPaletteFilter(props: { query: string; onChange: (query: string) => void }) {
  const only = props.query.startsWith("@");
  return (
    <CommandFooterAction
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => props.onChange(only ? props.query.slice(1) : `@${props.query}`)}
    >
      {only ? (
        <T>All results</T>
      ) : (
        <>
          <Kbd>@</Kbd>
          <T>Bots only</T>
        </>
      )}
    </CommandFooterAction>
  );
}
