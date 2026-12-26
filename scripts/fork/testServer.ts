// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-fetch -- Starts and stops real processes outside Effect.
// A real server from this checkout, on its own folder and port. Its only agent is the free Replay one,
// unless a test that is started by hand asks for Claude.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";

const root = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");
const bin = NodePath.join(root, "apps/server/src/bin.ts");

/** Off, so nothing in a test can reach a paid model or the user's own accounts. */
const REAL_PROVIDERS = ["codex", "claudeAgent", "cursor", "muse", "pi", "opencode", "antigravity"];

export interface ThreadView {
  readonly status: string;
  readonly texts: ReadonlyArray<string>;
}

export interface RunView {
  readonly status: string;
  /** What the agent was told, system notes included. `thread show` leaves those out. */
  readonly prompt: string;
}

export interface Agent {
  readonly provider: "forkReplay" | "claudeAgent";
  readonly model: string;
}

export interface TestServer {
  /** The thread's runs, oldest first, from this server's own database. */
  readonly runs: (threadId: string) => ReadonlyArray<RunView>;
  readonly project: (title: string) => string;
  /** Starts a thread and returns its id without waiting for the agent. */
  readonly start: (project: string, text: string, agent?: Agent) => Promise<string>;
  readonly show: (threadId: string) => Promise<ThreadView>;
  readonly cli: (args: ReadonlyArray<string>) => Promise<string>;
  readonly updateSettings: (patch: Record<string, unknown>) => void;
  readonly settings: () => Readonly<Record<string, unknown>>;
  /** The server's own log lines that mention `what`, for explaining a wait that ran out. */
  readonly logged: (what: string) => ReadonlyArray<string>;
  /** Process ids of the agents this server started. */
  readonly agents: () => ReadonlyArray<number>;
  readonly stop: () => Promise<void>;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const socket = NodeNet.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address() as NodeNet.AddressInfo;
      socket.close(() => resolve(port));
    });
  });

/** Asks until `read` gives an answer, and says what it waited for when it never does. */
export async function until<A>(
  what: string,
  read: () => Promise<A | undefined> | A | undefined,
  seconds = 60,
): Promise<A> {
  const deadline = Date.now() + seconds * 1000;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (value !== undefined) return value;
    } catch (error) {
      last = error;
    }
    await NodeTimersPromises.setTimeout(250);
  }
  throw new Error(
    `Waited ${seconds} s for ${what}${last === undefined ? "" : `: ${String(last)}`}`,
  );
}

/** Every process below `parent`, identified by PID. */
function descendants(parent: number): ReadonlyArray<{ readonly pid: number }> {
  const rows = NodeChildProcess.execFileSync("ps", ["-axo", "pid=,ppid="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
      return match === null ? [] : [{ pid: Number(match[1]), parent: Number(match[2]) }];
    });
  const found: Array<{ pid: number }> = [];
  const pending = [parent];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    for (const row of rows) {
      if (row.parent !== next) continue;
      found.push(row);
      pending.push(row.pid);
    }
  }
  return found;
}

export async function startTestServer(
  options: { readonly claudeBinary?: string; readonly legacyName?: string } = {},
): Promise<TestServer> {
  const { claudeBinary } = options;
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-server-"));
  const base = NodePath.join(home, "t3");
  const launcher = NodePath.join(home, "agent");
  const launches = NodePath.join(home, "launched-pids");
  {
    // Record the PID at spawn. exec preserves it, even when the binary is a symlink.
    NodeFS.symlinkSync(claudeBinary ?? process.execPath, launcher + "-real");
    NodeFS.writeFileSync(
      launcher,
      '#!/bin/sh\necho "$$" >> "${0%/*}/launched-pids" || exit 1\nexec "$0-real" "$@"\n',
      { mode: 0o700 },
    );
  }
  const settingsPath = NodePath.join(base, "userdata/settings.json");
  NodeFS.mkdirSync(NodePath.dirname(settingsPath), { recursive: true });
  NodeFS.writeFileSync(
    settingsPath,
    JSON.stringify({
      forkEnvironmentName: options.legacyName,
      defaultModelSelection: { instanceId: "forkReplay", model: "multi-turn" },
      providerInstances: {
        forkReplay: {
          driver: "acpRegistry",
          enabled: claudeBinary === undefined,
          displayName: "Fork Replay",
          config: {
            source: "local",
            commandPath: launcher,
            commandArgs: [NodePath.join(root, "apps/server/scripts/dev-replay-agent.ts")],
          },
        },
        ...Object.fromEntries(
          REAL_PROVIDERS.map((driver) => [
            driver,
            driver === "claudeAgent" && claudeBinary !== undefined
              ? { driver, enabled: true, config: { binaryPath: launcher } }
              : { driver, enabled: false },
          ]),
        ),
      },
    }),
  );
  // Only what a process needs: this shell's own T3 variables point at the live server.
  const env = {
    PATH: process.env.PATH ?? "",
    // Claude finds its sign-in through the real home. Everything T3 keeps stays under `base`.
    HOME: claudeBinary === undefined ? home : NodeOS.homedir(),
    USER: NodeOS.userInfo().username,
    TMPDIR: NodeOS.tmpdir(),
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    T3CODE_ENVIRONMENT_LABEL: "Fork test",
  };
  const port = await freePort();
  const log = NodeFS.openSync(NodePath.join(home, "server.log"), "w");
  const server = NodeChildProcess.spawn(
    process.execPath,
    [
      bin,
      "--no-browser",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--base-dir",
      base,
      "--dev-url",
      "http://127.0.0.1:9",
    ],
    { cwd: home, env, stdio: ["ignore", log, log] },
  );
  const serverPid = server.pid!;
  const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()));

  const stop = async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill("SIGTERM");
      const forced = NodeTimersPromises.setTimeout(10_000).then(() => server.kill("SIGKILL"));
      await Promise.race([exited, forced]);
      await exited;
    }
    NodeFS.closeSync(log);
    NodeFS.rmSync(home, { recursive: true, force: true });
  };

  const cli = (args: ReadonlyArray<string>) =>
    new Promise<string>((resolve, reject) => {
      NodeChildProcess.execFile(
        process.execPath,
        [bin, ...args, "--base-dir", base],
        { cwd: home, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
        (error, stdout, stderr) =>
          error === null ? resolve(stdout) : reject(new Error((stderr || stdout).trim())),
      );
    });

  try {
    await until("the server to answer", async () => {
      if (server.exitCode !== null) throw new Error("the server stopped");
      const response = await fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`);
      return response.ok ? true : undefined;
    });
  } catch (error) {
    const tail = NodeFS.readFileSync(NodePath.join(home, "server.log"), "utf8").slice(-2000);
    await stop();
    throw new Error(`${String(error)}\n${tail}`, { cause: error });
  }

  const settings = () =>
    JSON.parse(NodeFS.readFileSync(settingsPath, "utf8")) as Readonly<Record<string, unknown>>;
  return {
    stop,
    settings,
    cli,
    runs: (threadId) => {
      const db = new NodeSqlite.DatabaseSync(NodePath.join(base, "userdata/statev2.sqlite"), {
        readOnly: true,
      });
      try {
        return db
          .prepare(
            `SELECT r.status AS status, json_extract(m.payload_json, '$.text') AS prompt
             FROM orchestration_v2_projection_runs r
             JOIN orchestration_v2_projection_messages m
               ON m.message_id = json_extract(r.payload_json, '$.userMessageId')
             WHERE r.thread_id = ? ORDER BY r.ordinal`,
          )
          .all(threadId)
          .map((row) => ({ status: String(row.status), prompt: String(row.prompt) }));
      } finally {
        db.close();
      }
    },
    project: (title) => {
      const folder = NodePath.join(home, title);
      NodeFS.mkdirSync(folder);
      return folder;
    },
    start: (project, text, agent = { provider: "forkReplay", model: "multi-turn" }) =>
      // Until its first probe finishes, an agent doesn't list its models.
      until("the agent to take a thread", async () => {
        const out = await cli([
          "thread",
          "start",
          project,
          text,
          "--title",
          text.slice(0, 60),
          "--provider",
          agent.provider,
          "--model",
          agent.model,
          "--json",
        ]);
        return (JSON.parse(out) as { readonly threadId: string }).threadId;
      }),
    show: async (threadId) => {
      const out = JSON.parse(
        await cli(["thread", "show", threadId, "--messages", "20", "--json"]),
      ) as {
        readonly status?: string;
        readonly thread?: { readonly status?: string };
        readonly messages: ReadonlyArray<{ readonly text: string }>;
      };
      return {
        status: out.status ?? out.thread?.status ?? "",
        texts: out.messages.map((message) => message.text),
      };
    },
    logged: (what) =>
      NodeFS.readFileSync(NodePath.join(home, "server.log"), "utf8")
        .split("\n")
        .filter((line) => line.includes(what)),
    updateSettings: (patch) => {
      NodeFS.writeFileSync(settingsPath, JSON.stringify({ ...settings(), ...patch }));
    },
    agents: () => {
      const children = descendants(serverPid);
      if (!NodeFS.existsSync(launches)) return [];
      const started = new Set(NodeFS.readFileSync(launches, "utf8").trim().split("\n").map(Number));
      return children.filter(({ pid }) => started.has(pid)).map(({ pid }) => pid);
    },
  };
}
