import type { ProviderDriverKind } from "@t3tools/contracts";
import type { ServerProviderUsageWindow, UsageLimitSourceSnapshot } from "@t3tools/contracts";
import type { ServerSettings, UsageLimitSourceConfig } from "@t3tools/contracts/settings";
import type { UsageLimitSourceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import { windowLimitsModel } from "../provider/claudeUsageLimits.ts";

/** A Codex plan's own windows decide its limit, so its separate credit window counts only without them. */
export function forkPlanUsageWindows(
  driver: ProviderDriverKind | undefined,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  const hasPlan = windows.some((window) => window.id === "primary" || window.id === "secondary");
  return driver === "codex" && hasPlan
    ? windows.filter((window) => window.id !== "individual")
    : windows;
}

export function forkHubAccountSpentWindows(
  driver: ProviderDriverKind,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  model: string | null,
): ReadonlyArray<ServerProviderUsageWindow> {
  const plan = forkPlanUsageWindows(driver, windows);
  const hasClaudePlanWindows =
    driver === "claudeAgent" &&
    plan.some((window) => window.id === "five_hour" || window.id === "seven_day");
  return plan.filter(
    (window) =>
      !(hasClaudePlanWindows && window.id === "monthly_spend") &&
      window.usedPercent >= 100 &&
      windowLimitsModel(window, model),
  );
}

function cliproxyOrigin(config: UsageLimitSourceConfig): string | null {
  if (!config.enabled || config.kind !== "cliproxy") return null;
  const url = URL.parse(config.url);
  return url && /^https?:$/.test(url.protocol) ? url.origin : null;
}

export function forkMakeOriginRefresher<E1, R1, E2, R2, E3, R3>(
  settingsService: { readonly getSettings: Effect.Effect<ServerSettings, E1, R1> },
  stateRef: Ref.Ref<ReadonlyArray<UsageLimitSourceSnapshot>>,
  readSource: (
    id: UsageLimitSourceId,
    config: UsageLimitSourceConfig,
  ) => Effect.Effect<UsageLimitSourceSnapshot, E2, R2>,
  keepLastGoodReadings: (
    previous: ReadonlyArray<UsageLimitSourceSnapshot>,
    next: ReadonlyArray<UsageLimitSourceSnapshot>,
  ) => ReadonlyArray<UsageLimitSourceSnapshot>,
  publish: (next: ReadonlyArray<UsageLimitSourceSnapshot>) => Effect.Effect<void, E3, R3>,
) {
  return Effect.fn("UsageLimitSources.refreshOrigin")(
    function* (origin: string) {
      const settings = yield* settingsService.getSettings.pipe(
        Effect.orElseSucceed((): ServerSettings | null => null),
      );
      const entries = Object.entries(settings?.usageLimitSources ?? {}).filter(
        ([, config]) => cliproxyOrigin(config) === origin,
      );
      if (entries.length === 0) return;
      const snapshots = yield* Effect.forEach(
        entries,
        ([id, config]) => readSource(id as UsageLimitSourceId, config),
        { concurrency: "unbounded" },
      );
      const byId = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot] as const));
      const current = yield* Ref.get(stateRef);
      const updated = current.map((source) => byId.get(source.id) ?? source);
      yield* publish(keepLastGoodReadings(current, updated));
    },
    Effect.ignoreCause({ log: true }),
  );
}
