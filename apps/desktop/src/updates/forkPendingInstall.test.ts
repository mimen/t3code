// oxlint-disable effecttsgo/node-builtin-import -- Reads the request file ShipIt really writes, from a temporary home.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  SKIP_INSTALL_WAIT_FLAG,
  stepAsideForPendingInstall,
  type PendingInstallDeps,
} from "./forkPendingInstall.ts";

const APP = "/Applications/T3 Code (Fork).app";
const LABEL = "com.mimen.t3code.fork.ShipIt";
let home = "";
let launchctlResult: { readonly status: number | null; readonly stdout: string } = {
  status: 0,
  stdout: '{\n\t"PID" = 49445;\n};',
};
let waiterPid: number | undefined = 1;
let spawnedArgs: Array<ReadonlyArray<string>> = [];

const defaultDeps: PendingInstallDeps = {
  runLaunchctl: () => launchctlResult,
  spawnWaiter: (args) => {
    spawnedArgs.push(args);
    return waiterPid;
  },
};

const launch = (overrides: Partial<Parameters<typeof stepAsideForPendingInstall>[0]> = {}) =>
  stepAsideForPendingInstall({
    platform: "darwin",
    execPath: `${APP}/Contents/MacOS/T3 Code (Fork)`,
    argv: [],
    homeDirectory: home,
    deps: defaultDeps,
    ...overrides,
  });

const writeRequest = (contents: string) => {
  const directory = NodePath.join(home, "Library/Caches", LABEL);
  NodeFS.mkdirSync(directory, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(directory, "ShipItState.plist"), contents);
};

beforeEach(() => {
  home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-pending-install-"));
  writeRequest(
    String.raw`{"launchAfterInstallation":false,"targetBundleURL":"file:\/\/\/Applications\/T3%20Code%20(Fork).app\/"}`,
  );
  launchctlResult = { status: 0, stdout: '{\n\t"PID" = 49445;\n};' };
  waiterPid = 1;
  spawnedArgs = [];
});
afterEach(() => NodeFS.rmSync(home, { recursive: true, force: true }));

describe("stepAsideForPendingInstall", () => {
  it("steps aside and leaves something behind to reopen the app", () => {
    expect(launch()).toBe(true);
    expect(spawnedArgs).toHaveLength(1);
    expect(spawnedArgs[0]).toEqual(expect.arrayContaining([LABEL, APP, "SproutCode"]));
  });

  it("reopens the installed bundle even when its new executable and folder names differ", () => {
    expect(launch({ execPath: `${APP}/Contents/MacOS/SproutCode` })).toBe(true);
    expect(spawnedArgs[0]).toEqual(expect.arrayContaining([LABEL, APP, "SproutCode"]));
    writeRequest('{"targetBundleURL":"file:///Applications/SproutCode.app/"}');
    expect(launch({ execPath: "/Applications/SproutCode.app/Contents/MacOS/SproutCode" })).toBe(
      true,
    );
    expect(spawnedArgs[1]).toEqual(
      expect.arrayContaining([LABEL, "/Applications/SproutCode.app", "SproutCode"]),
    );
  });

  it("starts normally when nothing is installing", () => {
    launchctlResult = { status: 0, stdout: '{\n\t"LastExitStatus" = 0;\n};' };
    expect(launch()).toBe(false);
    launchctlResult = { status: 113, stdout: "" };
    expect(launch()).toBe(false);
    expect(spawnedArgs).toHaveLength(0);
  });

  it("starts normally when a different copy of the app is being replaced", () => {
    expect(
      launch({ execPath: "/tmp/build/T3 Code (Fork).app/Contents/MacOS/T3 Code (Fork)" }),
    ).toBe(false);
  });

  it("starts normally when the installer's request is missing or unreadable", () => {
    writeRequest("not json");
    expect(launch()).toBe(false);
    expect(launch({ homeDirectory: "/nonexistent" })).toBe(false);
  });

  it("starts normally after waiting ran out, on other systems, and when it cannot leave a waiter", () => {
    expect(launch({ argv: [SKIP_INSTALL_WAIT_FLAG] })).toBe(false);
    expect(launch({ platform: "linux" })).toBe(false);
    waiterPid = undefined;
    expect(launch()).toBe(false);
  });
});
