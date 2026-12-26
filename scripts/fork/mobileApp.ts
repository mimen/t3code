import { FORK_MOBILE } from "../../apps/mobile/app.config.fork.ts";
import { brandText } from "./brand.cjs";

// Outside the app's folder on purpose: the text of every config file in there counts as native code,
// so an edit would make the next release build a new app instead of sending an update.

/** The parts of Expo's config that the fork's channel changes. */
interface AppConfig {
  readonly updates?: object;
  readonly ios?: object;
  readonly extra?: { readonly eas?: object };
}

const sproutText = (text: string) =>
  brandText(text.replace("connect to T3 Code servers", "connect to servers")).replace(
    "./assets/splash/welcome-",
    "./assets/sprout/splash-",
  );

/** fork: branding. The app's names, permission prompts and splash, so upstream's config keeps its own. */
function withSproutBrand<T>(value: T): T {
  if (typeof value === "string") return sproutText(value) as T;
  if (Array.isArray(value)) return value.map(withSproutBrand) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, withSproutBrand(entry)]),
  ) as T;
}

/** The finished config. The fork's own channel has its own Expo project, updates and Apple team. */
export function withForkApp<Config extends AppConfig>(
  config: Config,
  isForkChannel: boolean,
): Config {
  const app = withSproutBrand(config);
  if (!isForkChannel) return app;
  const { appleTeamId, expoOwner, expoProjectId, expoSlug } = FORK_MOBILE;
  return {
    ...app,
    slug: expoSlug,
    owner: expoOwner,
    updates: { ...app.updates, url: `https://u.expo.dev/${expoProjectId}` },
    ios: { ...app.ios, appleTeamId },
    extra: { ...app.extra, eas: { ...app.extra?.eas, projectId: expoProjectId } },
  };
}
