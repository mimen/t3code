import { msg } from "gt-react";

export const FORK_TEXT_GENERATION_SETTINGS_SEARCH_ITEMS = [
  {
    id: "fork-text-generation-fallbacks",
    title: msg("Text generation fallbacks"),
    to: "/settings/threads",
    scope: "environment-defaults",
    searchTerms: [
      msg("fallback backup models thread titles regenerate usage limit helium sonnet sol"),
    ],
  },
] as const;
