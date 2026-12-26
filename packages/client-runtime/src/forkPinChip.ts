import type { StoredSidebarRowLayout } from "./threadRowLayout.ts";

/**
 * A layout saved before the pin could move gets it where it was drawn: after a leading project
 * icon, otherwise first on the top line. Only layouts whose defaults show the pin take it.
 */
export function forkPinStoredLayout(
  stored: StoredSidebarRowLayout,
  defaults: Readonly<Record<string, ReadonlyArray<string> | undefined>>,
): StoredSidebarRowLayout {
  const has = (values: ReadonlyArray<string>) => values.some((value) => value === "pin");
  const values = Object.values(stored).flat();
  if (
    values.length === 0 ||
    has(values) ||
    !has([defaults.top, defaults.middle, defaults.bottom].flatMap((line) => line ?? []))
  )
    return stored;
  const top = stored.top ?? [];
  const at = top[0]?.split(":")[0] === "projectIcon" ? 1 : 0;
  return { ...stored, top: [...top.slice(0, at), "pin", ...top.slice(at)] };
}
