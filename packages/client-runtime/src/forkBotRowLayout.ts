import { msg } from "gt-i18n";

import type { StoredSidebarRowLayout } from "./threadRowLayout.ts";

// Ids are stored in client settings, so never rename one. The "bot" prefix keeps them clear of
// any id upstream adds later.
export const FORK_BOT_ROW_ITEMS = [
  { id: "botIcon", label: msg("Bot icon") },
  { id: "botAsks", label: msg("Inbox") },
  { id: "botStatus", label: msg({ context: "a bot's one-line note" })`Status line` },
  { id: "botNextRun", label: msg({ context: "when a bot's schedule runs next" })`Next run` },
  { id: "botGroup", label: msg({ context: "the group a bot belongs to" })`Group` },
  { id: "botHubReport", label: msg("Last hub report") },
] as const;
export type ForkBotRowItemId = (typeof FORK_BOT_ROW_ITEMS)[number]["id"];

/**
 * Bot rows: one dense line, the Inbox count right after the name so hover controls never move them.
 * The pin sits by the time: ahead of the icon it would push a pinned bot out of line in the tree.
 */
export const FORK_BOT_DEFAULT_STORED_LAYOUT = {
  top: ["botIcon", "title", "botAsks", "spacer", "pin", "time"],
  middle: [],
  bottom: [],
  hidden: [
    "botStatus",
    "botNextRun",
    "botGroup",
    "agents",
    "projectName",
    "branch:wide",
    "pullRequest",
    "botHubReport",
  ],
};

const tokenId = (value: string) => value.split(":")[0];

/** Keep a visible badge in its old slot, preferring the asks slot when both were visible. */
export function forkBotStoredLayout(stored: StoredSidebarRowLayout): StoredSidebarRowLayout {
  const lines = Object.entries(stored);
  if (!lines.some(([, items]) => items.some((value) => tokenId(value) === "botOwed")))
    return stored;
  const keepAsks = lines.some(
    ([line, items]) => line !== "hidden" && items.some((value) => tokenId(value) === "botAsks"),
  );
  return Object.fromEntries(
    lines.map(([line, items]) => [
      line,
      items.flatMap((value) => {
        if (tokenId(value) === "botOwed") return keepAsks ? [] : ["botAsks"];
        if (tokenId(value) === "botAsks" && !keepAsks) return [];
        return [value];
      }),
    ]),
  );
}
