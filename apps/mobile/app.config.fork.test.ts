import { afterEach, expect, it, vi } from "vite-plus/test";

import eas from "./eas.json";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("builds the fork's iPhone app under its own name, team and update feed", async () => {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", "fork");
  // Upstream's config throws on a variant it doesn't know.
  const config = await import("./app.config.ts").then(
    (loaded) => loaded.default,
    (cause: unknown) => String(cause),
  );
  // Literals, so a merge that takes upstream's identity on both sides still fails.
  expect(config).toMatchObject({
    name: "SproutCode",
    slug: "t3code-fork",
    scheme: "t3code-fork",
    owner: "mimen1994",
    ios: { bundleIdentifier: "com.mimen.t3code", appleTeamId: "458KZD965T" },
    updates: { url: "https://u.expo.dev/91658657-4d6c-4460-829b-200cb16bce89" },
    extra: { eas: { projectId: "91658657-4d6c-4460-829b-200cb16bce89" } },
  });
  // The release script builds and submits with these profiles.
  expect(eas.build.fork.channel).toBe("fork");
  expect(eas.build.fork.env.APP_VARIANT).toBe("fork");
  expect(eas.submit.fork.ios.ascAppId).toBe("6843653962");
});
