import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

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

// Both phone apps are built through this brand step.
const root = NodePath.resolve(import.meta.dirname, "../..");
const brand = NodeModule.createRequire(import.meta.url)(
  "../mobile-nitro/bundler/brand.fork.cjs",
) as {
  readonly brandSource: (code: string, filename: string) => string;
  readonly brandSwaps: Readonly<Record<string, readonly (readonly [string, string])[]>>;
  readonly brandModules: Readonly<Record<string, string>>;
};

it.each(Object.keys(brand.brandSwaps))(
  "draws the sprout where upstream draws its mark in %s",
  (file) => {
    const path = NodePath.join(root, file);
    const code = brand.brandSource(NodeFS.readFileSync(path, "utf8"), path);
    for (const [upstream, sprout] of brand.brandSwaps[file]!) {
      expect(code).toContain(sprout);
      expect(code).not.toContain(upstream);
    }
  },
);

it.each(Object.entries(brand.brandModules))(
  "hands out everything upstream exports from %s",
  (file, replacement) => {
    const upstream = NodeFS.readFileSync(NodePath.join(root, file), "utf8");
    const names = [...upstream.matchAll(/^export (?:function|const|class) (\w+)/gm)].map(
      ([, name]) => name!,
    );
    expect(names).not.toEqual([]);
    for (const name of names) expect(replacement).toMatch(new RegExp(`\\b${name}\\b`));
  },
);
