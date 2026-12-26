import { FORK_TABS_ELSEWHERE } from "./forkInboxTabPlatform";

/**
 * fork: inbox. Adds the Inbox to an order saved before there was one. It goes after Chats, and
 * Usage, which stood last, gives up its place in the bar. Someone who moved Usage chose every tab
 * they see, so the Inbox then follows them all: it takes a free place, or else leads Settings.
 */
export function forkPlaceInbox<Tab extends string>(
  saved: readonly Tab[],
  all: readonly Tab[],
): readonly Tab[] {
  const order = [...new Set([...saved, ...all])];
  if (saved.some((tab) => tab === "inbox")) return order;
  const rest = order.filter((tab) => tab !== "inbox");
  const inbox = order.filter((tab) => tab === "inbox");
  if (saved.at(-1) !== "usage") return [...rest, ...inbox];
  const others = rest.filter((tab) => tab !== "usage");
  const after = others.findIndex((tab) => tab === "threads") + 1;
  return [
    ...others.slice(0, after),
    ...inbox,
    ...others.slice(after),
    ...rest.filter((tab) => tab === "usage"),
  ];
}

/** Sections the bar can hold on this platform. Pull requests and issues share one. */
export const forkRegisteredSections = (order: readonly unknown[]) =>
  order.length - 1 - FORK_TABS_ELSEWHERE.length;
