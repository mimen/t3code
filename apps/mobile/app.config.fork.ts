/**
 * fork: mobile-channel. The fork's own iOS app, installed beside the App Store one: its own
 * bundle id on team 458KZD965T, and its own Expo project (owner, slug, updates) so EAS builds
 * and over-the-air updates never touch upstream's. See mimen/sproutcode issue #4.
 */
export const FORK_MOBILE = {
  appName: "SproutCode",
  scheme: "t3code-fork",
  bundleIdentifier: "com.mimen.t3code",
  appleTeamId: "458KZD965T",
  expoOwner: "mimen1994",
  expoSlug: "t3code-fork",
  expoProjectId: "91658657-4d6c-4460-829b-200cb16bce89",
} as const;

// fork: branding. Dev and preview installs use the same art and keep their stage labels.
export const SPROUT_ASSETS = {
  appIcon: "../../assets/sprout/icon-square.png",
  iosIcon: "../../assets/sprout/app-icon.icon",
  androidAdaptiveForeground: "../../assets/sprout/android-foreground.png",
  androidAdaptiveBackgroundColor: "#221C37",
  androidAdaptiveBackgroundImage: undefined,
  androidMonochromeIcon: "../../assets/sprout/android-foreground.png",
  androidNotificationIcon: "../../assets/sprout/android-notification.png",
  androidNotificationColor: "#221C37",
} as const;

const SPROUT_WORDS = [
  ["Allow T3 Code to use your", "Allow SproutCode to use your"],
  ["./assets/splash/welcome-", "./assets/sprout/splash-"],
] as const;

/** fork: branding. The permission prompts and the splash, named where upstream keeps editing. */
export function withSproutBrand<T>(value: T): T {
  if (typeof value === "string")
    return SPROUT_WORDS.reduce((text, [from, to]) => text.replace(from, to), value as string) as T;
  if (Array.isArray(value)) return value.map(withSproutBrand) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, withSproutBrand(entry)]),
  ) as T;
}
