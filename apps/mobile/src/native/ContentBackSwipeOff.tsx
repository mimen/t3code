import { requireNativeView, requireOptionalNativeModule } from "expo";
import { Platform, type ViewProps } from "react-native";

function resolve() {
  try {
    const module = requireOptionalNativeModule<{
      readonly ViewPrototypes?: { readonly T3NativeControls_ContentBackSwipeOff?: unknown };
    }>("T3NativeControls");
    if (!module?.ViewPrototypes?.T3NativeControls_ContentBackSwipeOff) return null;
    return requireNativeView<ViewProps>("T3NativeControls", "ContentBackSwipeOff");
  } catch {
    return null;
  }
}
const NativeView = Platform.OS === "ios" ? resolve() : null;

/**
 * Fork: turns off the back swipe that iOS 26 starts anywhere in the content, for as long as this is
 * on screen, so a page can use a sideways swipe itself. The screen edge and the back button still go
 * back. An app built before this view keeps both, and the one that moves first wins.
 */
export function ContentBackSwipeOff() {
  return NativeView ? (
    <NativeView pointerEvents="none" style={{ position: "absolute", width: 0, height: 0 }} />
  ) : null;
}
