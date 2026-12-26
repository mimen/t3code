import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";

import { migrateForkEnvironmentName } from "./forkEnvironmentName.ts";

it("copies the fork's name into an unset environmentName", () => {
  expect(migrateForkEnvironmentName(DEFAULT_SERVER_SETTINGS, " Mini ").environmentName).toBe(
    "Mini",
  );
});

it("keeps a name already set", () => {
  const current = { ...DEFAULT_SERVER_SETTINGS, environmentName: "Studio" };
  expect(migrateForkEnvironmentName(current, "Mini")).toBe(current);
});

it("ignores invalid names without rewriting settings", () => {
  for (const name of [undefined, 42, "  ", "a".repeat(1000)]) {
    expect(migrateForkEnvironmentName(DEFAULT_SERVER_SETTINGS, name)).toBe(DEFAULT_SERVER_SETTINGS);
  }
});
