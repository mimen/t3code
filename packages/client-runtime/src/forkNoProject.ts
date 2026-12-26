import type { SidebarRowLayout } from "./threadRowLayout.ts";
import { SCRATCH_PROJECT_TITLE } from "./state/projectGrouping.ts";

/**
 * The project a thread row names. `isScratch` compares path strings, so it misses a scratch folder
 * behind a symlinked T3 home; the server's title still marks it. `keepIconSlot` returns it nameless
 * so a checkbox replacing the icon lines up with other rows.
 */
export function forkShownProject<
  Project extends { readonly title: string; readonly isScratch?: true },
>(project: Project | null | undefined, keepIconSlot = false): Project | null {
  if (!project) return null;
  if (!project.isScratch && project.title !== SCRATCH_PROJECT_TITLE) return project;
  return keepIconSlot ? { ...project, title: "" } : null;
}

/**
 * The layout for a card without a project. When the project was all that stood beside the time on
 * the top line, the title moves up beside it, so the card does not open with a blank line.
 * A wrapping title and same-height rows keep their lines: moving either would only move the gap.
 */
export function forkNoProjectLayout(layout: SidebarRowLayout): SidebarRowLayout {
  const title = layout.middle.find((token) => token.id === "title");
  const top = layout.top.filter(
    (token) => token.id !== "projectIcon" && token.id !== "projectName" && token.id !== "spacer",
  );
  if (
    !title ||
    title.form === "wrap" ||
    layout.keepLines.length > 0 ||
    layout.middle.some((token) => token !== title && token.id !== "spacer") ||
    top.some((token) => token.id !== "pin" && token.id !== "time")
  )
    return layout;
  const time = top.filter((token) => token.id === "time");
  const pin = top.filter((token) => token.id === "pin");
  return { ...layout, top: [...pin, title, ...time], middle: [] };
}
