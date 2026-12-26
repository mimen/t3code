// fork: live-turn-guard — ensure a main window exists when provider OAuth return links arrive before startup finishes or while closed in Dock.
import type { BrowserWindow } from "electron";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as ElectronWindow from "../electron/ElectronWindow.ts";

export const forkResolveAuthReturnWindow = Effect.fnUntraced(function* (
  electronWindow: ElectronWindow.ElectronWindow["Service"],
  ensureMainWindow?: Effect.Effect<Option.Option<BrowserWindow>>,
) {
  const existing = yield* electronWindow.currentMainOrFirst;
  if (Option.isSome(existing)) return existing;
  if (ensureMainWindow === undefined) return Option.none<BrowserWindow>();
  return yield* ensureMainWindow;
});

export const forkMakeAuthReturnWindowOpener = <E>(
  windowReady: Deferred.Deferred<void>,
  ensureMain: Effect.Effect<BrowserWindow, E>,
): Effect.Effect<Option.Option<BrowserWindow>> =>
  Deferred.await(windowReady).pipe(Effect.andThen(ensureMain), Effect.option);
