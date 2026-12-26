// oxlint-disable effecttsgo/node-builtin-import -- Runs before Clerk registers its scheme, where startup must not yield.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Schema from "effect/Schema";

import { FORK_IDENTITY } from "../../../../scripts/lib/fork-identity.ts";

/**
 * Steps aside when macOS ShipIt is replacing this app bundle, leaving a waiter to reopen it.
 * Call only while holding the single-instance lock: while the app runs, ShipIt waits for it.
 */

/** Passed on the reopen after the wait ran out, so a stuck ShipIt cannot lock the user out. */
export const SKIP_INSTALL_WAIT_FLAG = "--fork-skip-install-wait";

const INSTALLER_LABEL = `${FORK_IDENTITY.appId}.ShipIt`;

const decodeShipItRequest = Schema.decodeSync(
  fromLenientJson(Schema.Struct({ targetBundleURL: Schema.String })),
);

export interface PendingInstallDeps {
  readonly runLaunchctl?: (label: string) => {
    readonly status: number | null;
    readonly stdout: string;
  };
  readonly spawnWaiter?: (args: ReadonlyArray<string>) => number | undefined;
}

export interface PendingInstallInput {
  readonly platform: NodeJS.Platform;
  readonly execPath: string;
  readonly argv: ReadonlyArray<string>;
  readonly homeDirectory: string;
  readonly installerLabel?: string;
  readonly deps?: PendingInstallDeps;
}

const defaultRunLaunchctl = (label: string) =>
  NodeChildProcess.spawnSync("/bin/launchctl", ["list", label], {
    encoding: "utf8",
    timeout: 5_000,
  });

const defaultSpawnWaiter = (args: ReadonlyArray<string>): number | undefined => {
  const waiter = NodeChildProcess.spawn("/bin/sh", args, { detached: true, stdio: "ignore" });
  waiter.on("error", () => {});
  waiter.unref();
  return waiter.pid;
};

const isInstallerRunning = (
  label: string,
  runLaunchctl: NonNullable<PendingInstallDeps["runLaunchctl"]>,
): boolean => {
  const result = runLaunchctl(label);
  return result.status === 0 && /"PID" = \d+;/.test(result.stdout);
};

const readInstallTarget = (homeDirectory: string, label: string): string | null => {
  try {
    const request = decodeShipItRequest(
      NodeFS.readFileSync(`${homeDirectory}/Library/Caches/${label}/ShipItState.plist`, "utf8"),
    );
    return NodeURL.fileURLToPath(request.targetBundleURL).replace(/\/$/, "");
  } catch {
    return null;
  }
};

const WAIT_AND_REOPEN = `
label=$1 app=$2 limit=$3
running() { /bin/launchctl list "$label" 2>/dev/null | /usr/bin/grep -q '"PID"'; }
if running; then
  icon="$app/Contents/Resources/icon.icns"
  if [ -f "$icon" ]; then
    /usr/bin/osascript -e 'on run argv' \\
      -e 'display dialog (item 1 of argv) with title (item 2 of argv) buttons {"OK"} default button 1 with icon (POSIX file (item 3 of argv) as alias)' \\
      -e 'end run' "$4" "$5" "$icon" &
  else
    /usr/bin/osascript -e 'on run argv' \\
      -e 'display dialog (item 1 of argv) with title (item 2 of argv) buttons {"OK"} default button 1 with icon note' \\
      -e 'end run' "$4" "$5" &
  fi
  dialog=$!
  waited=0
  while running; do
    if [ "$waited" -ge "$limit" ]; then
      kill "$dialog" 2>/dev/null
      exec /usr/bin/open -a "$app" --args ${SKIP_INSTALL_WAIT_FLAG}
    fi
    waited=$((waited + 1))
    sleep 1
  done
  kill "$dialog" 2>/dev/null
fi
exec /usr/bin/open -a "$app"
`;

/** True when an update is being installed over this app: the caller must quit right away. */
export function stepAsideForPendingInstall(input: PendingInstallInput): boolean {
  const label = input.installerLabel ?? INSTALLER_LABEL;
  const bundle = /^(.*\.app)\/Contents\/MacOS\//.exec(input.execPath)?.[1];
  if (input.platform !== "darwin" || !bundle) return false;
  if (input.argv.includes(SKIP_INSTALL_WAIT_FLAG)) return false;
  // Another copy of the app, such as a test build, is not the one being replaced.
  if (readInstallTarget(input.homeDirectory, label) !== bundle) return false;
  if (!isInstallerRunning(label, input.deps?.runLaunchctl ?? defaultRunLaunchctl)) return false;

  const spawnWaiter = input.deps?.spawnWaiter ?? defaultSpawnWaiter;
  const pid = spawnWaiter([
    "-c",
    WAIT_AND_REOPEN,
    "sh",
    label,
    bundle,
    "600",
    `${FORK_IDENTITY.productName} is finishing an update. It will open by itself when it's done.`,
    FORK_IDENTITY.productName,
  ]);
  // Without a waiter nothing would reopen the app, so start normally instead.
  return pid !== undefined;
}
