// The sidebar row layout with the fork's items in it. Fork items stay client-side; agents arrange
// only upstream's items.
import {
  DEFAULT_STORED_SIDEBAR_ROW_LAYOUT as UPSTREAM_DEFAULT,
  SIDEBAR_ROW_ITEM_FORMS as UPSTREAM_FORMS,
  type DefaultStoredSidebarRowLayout,
  type SidebarRowItemForm,
  type SidebarRowItemId as UpstreamSidebarRowItemId,
} from "@t3tools/shared/sidebarRowLayout";

import type { ForkBotRowItemId } from "./forkBotRowLayout.ts";

export {
  SIDEBAR_ROW_LINES,
  type DefaultStoredSidebarRowLayout,
  type SidebarRowCollapsibleLine,
  type SidebarRowItemForm,
  type SidebarRowLine,
  type StoredSidebarRowLayout,
} from "@t3tools/shared/sidebarRowLayout";

export type SidebarRowItemId = UpstreamSidebarRowItemId | "pin" | "owner" | ForkBotRowItemId;

/** Time and status also takes an icon-only form. */
export const SIDEBAR_ROW_ITEM_FORMS: Partial<
  Record<SidebarRowItemId, ReadonlyArray<SidebarRowItemForm>>
> = {
  ...UPSTREAM_FORMS,
  time: ["wide", "compact"],
  owner: ["compact", "wide"],
};

/** The pin sits after the project icon by default. */
export const DEFAULT_STORED_SIDEBAR_ROW_LAYOUT: DefaultStoredSidebarRowLayout = {
  ...UPSTREAM_DEFAULT,
  top: ["projectIcon", "pin", "projectName", "spacer", "time"],
  bottom: ["owner:compact", ...UPSTREAM_DEFAULT.bottom],
};
