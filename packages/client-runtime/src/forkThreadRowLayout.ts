// What the fork adds to threadRowLayout.ts.
import type {
  DefaultStoredSidebarRowLayout,
  StoredSidebarRowLayout,
} from "@t3tools/shared/sidebarRowLayout";

import { forkOwnerStoredLayout } from "./forkOwnerItem.ts";
import { forkPinStoredLayout } from "./forkPinChip.ts";

export * from "./forkBotRowLayout.ts";
export * from "./forkCompactStatus.ts";
export * from "./forkNoProject.ts";
export * from "./forkOwnerItem.ts";
export * from "./forkPinChip.ts";

export type DefaultStoredLayout = DefaultStoredSidebarRowLayout;

/** Layouts saved before the pin and the owners existed show both where a new layout does. */
export const forkStoredLayout = (
  stored: StoredSidebarRowLayout,
  defaults: DefaultStoredSidebarRowLayout,
) => forkOwnerStoredLayout(forkPinStoredLayout(stored, defaults), defaults);
