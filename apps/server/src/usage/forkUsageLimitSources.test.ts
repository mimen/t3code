import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { ProviderDriverKind } from "@t3tools/contracts";
import type { ServerProviderUsageWindow, UsageLimitSourceSnapshot } from "@t3tools/contracts";
import { UsageLimitSourceId } from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitSources from "./UsageLimitSources.ts";

const NOW = Date.parse("2026-11-13T12:00:00.000Z");
const at = (hours: number) => DateTime.formatIso(DateTime.makeUnsafe(NOW + hours * 3_600_000));

const spent = (id: string, hours: number): ServerProviderUsageWindow => ({
  id,
  kind: "weekly",
  label: id,
  usedPercent: 100,
  resetsAt: at(hours),
});

const hub = (
  accounts: ReadonlyArray<{
    driver?: string;
    models?: ReadonlyArray<string>;
    windows?: ReadonlyArray<ServerProviderUsageWindow>;
  }>,
): UsageLimitSourceSnapshot => ({
  id: UsageLimitSourceId.make("hub"),
  kind: "cliproxy",
  label: "hub",
  checkedAt: at(0),
  accounts: accounts.map((account, index) => ({
    id: `account-${index}`,
    driver: ProviderDriverKind.make(account.driver ?? "claudeAgent"),
    ...(account.models ? { models: account.models } : {}),
    usageLimits: {
      checkedAt: at(0),
      windows: account.windows ?? [],
    },
  })),
});

const layerEmptySecretResolver = Layer.succeed(
  SecretResolver.SecretResolver,
  SecretResolver.SecretResolver.of({
    label: (provider) => Effect.succeed(provider),
    read: (references) => Effect.succeed(references.map(() => undefined)),
    invalidate: () => Effect.void,
  }),
);

const layerBackgroundPolicy = BackgroundPolicy.layer.pipe(
  Layer.provide(Layer.effect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make())),
);

it("ignores undated Claude monthly_spend when rolling plan windows exist", () => {
  const monthlySpend: ServerProviderUsageWindow = {
    id: "monthly_spend",
    kind: "monthly",
    label: "Monthly spend",
    usedPercent: 100,
  };
  expect(
    UsageLimitSources.hubPoolResetAt(
      [hub([{ windows: [spent("five_hour", 2), monthlySpend] }])],
      ProviderDriverKind.make("claudeAgent"),
      "claude-opus-5-6",
      NOW,
    ),
  ).toBe(at(2));

  // If the plan window still has room, an exhausted monthly_spend cap does not claim the pool is spent.
  expect(
    UsageLimitSources.hubPoolResetAt(
      [
        hub([
          {
            windows: [{ ...spent("five_hour", 2), usedPercent: 40 }, monthlySpend],
          },
        ]),
      ],
      ProviderDriverKind.make("claudeAgent"),
      "claude-opus-5-6",
      NOW,
    ),
  ).toBeNull();
});

it("uses account.driver when excluding Codex individual windows on cross-driver hub routes", () => {
  const individual: ServerProviderUsageWindow = {
    id: "individual",
    kind: "other",
    label: "Credits",
    usedPercent: 100,
  };
  expect(
    UsageLimitSources.hubPoolResetAt(
      [
        hub([
          {
            driver: "codex",
            models: ["gpt-5.6-sol"],
            windows: [spent("primary", 3), individual],
          },
        ]),
      ],
      ProviderDriverKind.make("claudeAgent"),
      "gpt-5.6-sol",
      NOW,
    ),
  ).toBe(at(3));
});

it.effect("refreshOrigin isolates resetAt fallback from another slow usage limit source", () => {
  let localSpent = false;
  let stallRemote = false;
  let slowCalls = 0;
  const remoteBlocked = Deferred.makeUnsafe<void>();
  const client = HttpClient.make((request) => {
    const url = new URL(request.url);
    if (url.host === "slow-remote.test") {
      slowCalls += 1;
      if (stallRemote) {
        return Deferred.succeed(remoteBlocked, undefined).pipe(Effect.andThen(Effect.never));
      }
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, Response.json({ version: 1, accounts: [] })),
      );
    }
    if (url.pathname.endsWith("/auth-files")) {
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            files: [
              {
                id: "claude-a.json",
                auth_index: "a",
                provider: "claude",
                email: "a@example.com",
              },
            ],
          }),
        ),
      );
    }
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({
          status_code: 200,
          body: JSON.stringify({
            five_hour: {
              utilization: localSpent ? 100 : 25,
              resets_at: at(2),
            },
          }),
        }),
      ),
    );
  });

  const usageLimitSources = {
    [UsageLimitSourceId.make("local-hub")]: {
      kind: "cliproxy" as const,
      url: "http://local-hub.test:8317",
      managementKey: "local-key",
      enabled: true,
    },
    [UsageLimitSourceId.make("slow-remote")]: {
      kind: "http" as const,
      url: "https://slow-remote.test/quota",
      managementKey: "remote-key",
      enabled: true,
    },
  };

  return Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    yield* Effect.gen(function* () {
      const sources = yield* UsageLimitSources.make;
      yield* sources.streamChanges.pipe(
        Stream.filter((rows) => rows.some((row) => row.origin === "http://local-hub.test:8317")),
        Stream.runHead,
      );

      // Now local-hub runs out of quota while a full refresh is held by slow-remote.
      localSpent = true;
      stallRemote = true;
      const slowBefore = slowCalls;
      const blockedFullRefresh = yield* Effect.forkChild(sources.refresh);
      yield* Deferred.await(remoteBlocked);

      const reset = yield* UsageLimitSources.UsageLimitResetFallback.pipe(
        Effect.flatMap((fallback) =>
          fallback.resetAt(
            ProviderDriverKind.make("claudeAgent"),
            "http://local-hub.test:8317",
            "claude-opus-5-6",
          ),
        ),
        Effect.provide(
          UsageLimitSources.layerResetFallback.pipe(
            Layer.provide(Layer.succeed(UsageLimitSources.UsageLimitSources, sources)),
          ),
        ),
      );

      expect(reset).toBe(at(2));
      // Only the in-flight full refresh hit slow-remote; resetAt did not call slow-remote again.
      expect(slowCalls).toBe(slowBefore + 1);
      yield* Fiber.interrupt(blockedFullRefresh);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerBackgroundPolicy,
          layerEmptySecretResolver,
          Layer.succeed(HttpClient.HttpClient, client),
          NodeCrypto.layer,
        ).pipe(Layer.provideMerge(ServerSettings.layerTest({ usageLimitSources }))),
      ),
    );
  });
});
