// fork: live-turn-guard
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { requestUrl } from "../requestUrl.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";
import * as SessionStore from "./SessionStore.ts";

const layerSessionStore = () =>
  SessionStore.layer.pipe(
    Layer.provide(SqlitePersistence.layerMemory),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("test-env")),
      }),
    ),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-fork-auth-test-" })),
    Layer.provide(NodeServices.layer),
    Layer.provide(NodeCrypto.layer),
  );

it.effect(
  "revokeOtherSessions from a renewed DPoP session keeps its own proof-key chain alive while revoking other clients (J4)",
  () =>
    Effect.gen(function* () {
      const sessions = yield* SessionStore.SessionStore;
      const ownThumbprint = "own-dpop-thumbprint";
      const s1 = yield* sessions.issue({
        subject: "relay-user",
        method: "dpop-access-token",
        proofKeyThumbprint: ownThumbprint,
        ttl: Duration.hours(1),
        client: { label: "My phone", deviceType: "mobile" },
      });
      const other = yield* sessions.issue({
        subject: "other-user",
        method: "dpop-access-token",
        proofKeyThumbprint: "other-dpop-thumbprint",
        ttl: Duration.hours(1),
        client: { label: "Other laptop", deviceType: "desktop" },
      });
      const invalidated = yield* Deferred.make<void>();
      const watcher = yield* sessions
        .awaitInvalidation(s1.sessionId, ownThumbprint)
        .pipe(
          Effect.andThen(Deferred.succeed(invalidated, undefined)),
          Effect.forkScoped({ startImmediately: true }),
        );
      yield* TestClock.adjust(Duration.minutes(55));
      const s2 = yield* sessions.issue({
        subject: "relay-user",
        method: "dpop-access-token",
        proofKeyThumbprint: ownThumbprint,
        ttl: Duration.hours(1),
        client: { label: "My phone", deviceType: "mobile" },
      });
      // Advance past S1's expiry so the socket now follows S2.
      yield* TestClock.adjust(Duration.minutes(10));
      const revokedCount = yield* sessions.revokeAllExcept(s2.sessionId);
      expect(revokedCount).toBe(1);
      expect(yield* Deferred.isDone(invalidated)).toBe(false);
      // Other client's session is revoked; revoking S2 itself still closes the watcher.
      const active = yield* sessions.listActive();
      expect(active.some((row) => row.sessionId === other.sessionId)).toBe(false);
      yield* sessions.revoke(s2.sessionId);
      yield* Fiber.join(watcher);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerSessionStore(), TestClock.layer()))),
);

it("honors multi-hop and uppercase X-Forwarded-Proto headers in requestUrl (J7)", () => {
  const makeRequest = (proto: string) =>
    HttpServerRequest.fromWeb(
      new Request("http://127.0.0.1:3773/api/auth/session", {
        headers: { "x-forwarded-proto": proto, host: "box.example.com" },
      }),
    );
  expect(Option.getOrUndefined(requestUrl(makeRequest("HTTPS")))?.protocol).toBe("https:");
  expect(Option.getOrUndefined(requestUrl(makeRequest("https, http")))?.protocol).toBe("https:");
  expect(Option.getOrUndefined(requestUrl(makeRequest("http, https")))?.protocol).toBe("http:");
});
