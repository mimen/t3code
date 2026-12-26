import { Platform } from "nitro-ui-core";

import { useSafeArea } from "./safeArea.ts";

/** fork: inbox. How much of the screen's bottom is covered. */
export function useBottomInset(): number {
  return useSafeArea("bottom").bottom;
}

/** Room below a list's last row. UIKit already insets iOS scroll views by the bottom inset. */
export function useListBottomPadding(extra: number): number {
  const bottom = useBottomInset();
  return Platform.OS === "ios" ? extra : bottom + extra;
}
