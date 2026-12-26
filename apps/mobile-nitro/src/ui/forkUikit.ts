import { T3UIKit } from "app-t3uikit";
import type { ViewRef } from "nitro-ui-renderer";

// The native side keeps this state per app, not per instance, so a second instance is the same kit.
let native: T3UIKit | undefined;

/** fork: inbox. See T3UIKit.setContentBackSwipe. */
export function setContentBackSwipe(view: ViewRef, enabled: boolean): void {
  native ??= new T3UIKit();
  native.setContentBackSwipe(view, enabled);
}

/** fork: inbox. Whether the user asked the system for less motion. */
export function prefersReducedMotion(): boolean {
  native ??= new T3UIKit();
  return native.prefersReducedMotion();
}
