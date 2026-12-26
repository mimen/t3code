import {
  forkPreparedActionData,
  type ForkPreparedAction,
} from "@t3tools/contracts/forkPreparedAction";
import { TerminalProcessChangedError, type TerminalWriteInput } from "@t3tools/contracts";
import { ThreadId, TurnItemId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import type { TerminalManager } from "./Manager.ts";

type Terminals = Pick<TerminalManager["Service"], "writeAuthorized" | "listMetadata">;
type Owner = Pick<ThreadManagementServiceShape, "getTurnItem">;
const launches = new WeakMap<Terminals, Map<string, { terminalId: string; pid: number }>>();

function shellLine(action: ForkPreparedAction, shellPath?: string) {
  const shellName = shellPath?.split(/[/\\]/u).pop()?.toLowerCase();
  const script = 'cd "$1" && /bin/sh -c "$2"' + (action.verify ? ' && /bin/sh -c "$3"' : "");
  const args = [
    script,
    "t3",
    action.cwd,
    action.command,
    ...(action.verify ? [action.verify] : []),
  ];
  if (shellName === "fish") {
    const fishArg = (value: string) =>
      "'" + value.replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'";
    return "exec /bin/sh -c " + args.map(fishArg).join(" ") + "\r";
  }
  if (shellName === "nu") {
    const nuArg = (value: string) => {
      let hashes = "#";
      while (value.includes(`'${hashes}`)) hashes += "#";
      return `r${hashes}'${value}'${hashes}`;
    };
    return "exec /bin/sh -c " + args.map(nuArg).join(" ") + "\r";
  }
  const arg = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  return "exec /bin/sh -c " + args.map(arg).join(" ") + "\r";
}

// A click sends only the reviewed action's fingerprint. Resolve the current request on
// its owning server, including after any wait for terminal readiness or another paste.
export const writeInboxAction = Effect.fn("ForkInboxAction.write")(function* (
  input: TerminalWriteInput,
  terminals: Terminals,
  threads: Owner,
) {
  const target = input.forkInboxAction;
  const { threadId, terminalId, expectedPid } = input;
  const stale = () => new TerminalProcessChangedError();
  if (
    !target?.requestId.startsWith("fork:inbox:") ||
    !expectedPid ||
    (yield* HostProcess.Platform) === "win32"
  )
    return yield* stale();

  const read = Effect.gen(function* () {
    const { item } = yield* threads.getTurnItem({
      threadId: ThreadId.make(threadId),
      itemId: TurnItemId.make("item:" + target.requestId),
    });
    if (
      item?.threadId !== threadId ||
      item.type !== "user_input_request" ||
      item.status !== "waiting" ||
      item.requestId !== target.requestId
    )
      return;
    const q = item.questions[0];
    const action = q?.forkPreparedAction;
    if (
      !action ||
      !q.forkManualAuth ||
      !q.forkTask ||
      q.forkRevision !== target.revision ||
      input.data !== forkPreparedActionData(action)
    )
      return;
    const now = yield* Clock.currentTimeMillis;
    if (action.expiresAt && Date.parse(action.expiresAt) <= now) return;
    if (q.forkSnoozedUntil && Date.parse(q.forkSnoozedUntil) > now) return;
    return action;
  }).pipe(Effect.orElseSucceed(() => undefined));

  const action = yield* read;
  if (!action) return yield* stale();
  const waitStartupMs = 5_000;
  const pollMs = 150;
  const startMs = yield* Clock.currentTimeMillis;
  let running = yield* terminals.listMetadata;
  let live = running.filter((t) => t.status === "running" && t.pid !== null);
  let current = live.find(
    (t) => t.threadId === threadId && t.terminalId === terminalId && t.pid === expectedPid,
  );
  // Fresh fork-inbox shells may briefly run rc-file startup subprocesses before reaching their prompt.
  while (
    current &&
    current.hasRunningSubprocess &&
    terminalId.startsWith("fork-inbox-") &&
    (yield* Clock.currentTimeMillis) - startMs < waitStartupMs
  ) {
    yield* Effect.sleep(`${pollMs} millis`);
    running = yield* terminals.listMetadata;
    live = running.filter((t) => t.status === "running" && t.pid !== null);
    current = live.find(
      (t) => t.threadId === threadId && t.terminalId === terminalId && t.pid === expectedPid,
    );
  }
  if (!current || current.hasRunningSubprocess) return yield* stale();

  const active = launches.get(terminals) ?? new Map<string, { terminalId: string; pid: number }>();
  launches.set(terminals, active);
  for (const [id, entry] of active) {
    if (!live.some((t) => t.terminalId === entry.terminalId && t.pid === entry.pid))
      active.delete(id);
  }
  const key = threadId.length + ":" + threadId + target.requestId;
  if (active.has(key)) return yield* stale();
  active.set(key, { terminalId, pid: expectedPid });
  const env = yield* HostProcess.Environment;
  const written = yield* terminals
    .writeAuthorized(
      { threadId, terminalId, expectedPid, data: shellLine(action, env.SHELL) },
      read.pipe(Effect.map(Boolean)),
    )
    .pipe(
      Effect.onExit((exit) =>
        exit._tag === "Success" && exit.value === true
          ? Effect.void
          : Effect.sync(() => {
              active.delete(key);
            }),
      ),
    );
  if (!written) return yield* stale();
});
