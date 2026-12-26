import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import { isRestartContinuationDisabled } from "../forkLiveTurnGuard.ts";
import type * as ServerSettings from "../serverSettings.ts";

/** Whether this server must not resume threads, such as a test server beside the real one. */
export const restartDisabled = Effect.serviceOption(ServerConfig.ServerConfig).pipe(
  Effect.map((config) => isRestartContinuationDisabled(Option.getOrUndefined(config))),
);

/** Settings as restart recovery reads them: unreadable on a server that must not resume threads. */
export const unlessRestartDisabled = ({
  getSettings,
}: ServerSettings.ServerSettingsService["Service"]) => ({
  getSettings: Effect.gen(function* () {
    if (yield* restartDisabled) return yield* Effect.fail("restart-continuation-disabled" as const);
    return yield* getSettings;
  }),
});
