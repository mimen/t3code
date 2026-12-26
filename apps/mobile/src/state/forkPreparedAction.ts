import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandOutcomeUnknown, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type {
  createTerminalEnvironmentAtoms,
  KnownTerminalSession,
  TerminalSessionOptions,
} from "@t3tools/client-runtime/state/terminal";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  AuthTerminalReadScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import {
  forkPreparedActionData,
  type ForkPreparedAction,
} from "@t3tools/contracts/forkPreparedAction";
import type { RuntimeRequestId, EnvironmentId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

export interface ActionProps {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: RuntimeRequestId;
  readonly revision: number;
  readonly action: ForkPreparedAction;
}

const prefix = "fork-inbox-";
const launches = Atom.family((_key: string) =>
  Atom.make<{
    busy?: boolean;
    terminalId?: string;
    failed?: boolean;
  }>({}).pipe(Atom.setIdleTTL(30 * 60_000)),
);

// An Inbox command replaces the shell. Keep its history on exit and never reopen it as a shell.
export function forkTerminalSession(
  terminal: Pick<ReturnType<typeof createTerminalEnvironmentAtoms>, "createSession">,
  options: TerminalSessionOptions,
) {
  if (!options.target.terminalId.startsWith(prefix)) return terminal.createSession(options);
  let running = false;
  return terminal.createSession({
    ...options,
    canOperate: () => running && options.canOperate(),
    onLiveChange(live) {
      running = live;
      options.onLiveChange?.(live);
    },
  });
}

export function usePreparedAction(
  props: ActionProps,
  client: {
    registry: AtomRegistry.AtomRegistry;
    terminal: Pick<ReturnType<typeof createTerminalEnvironmentAtoms>, "open" | "write" | "close">;
    sessions: readonly KnownTerminalSession[] | null;
    readScope: (id: EnvironmentId, scope: AuthEnvironmentScope) => boolean;
    current: () => ThreadUserInputQuestion | undefined;
    uuid: () => string;
    show: (terminalId: string) => void;
    supported: boolean;
    expired: boolean;
    canAnswer: boolean;
  },
) {
  const {
    requestId,
    revision,
    action,
    threadRef: { environmentId, threadId },
  } = props;
  const { registry, terminal, sessions } = client;
  const launch = launches(
    JSON.stringify([environmentId, threadId, requestId, revision, forkPreparedActionData(action)]),
  );
  const state = useAtomValue(launch);
  const canOpen = useAtomValue(terminal.open.permissionAtom(environmentId));
  const canWrite = useAtomValue(terminal.write.permissionAtom(environmentId));
  const canClose = useAtomValue(terminal.close.permissionAtom(environmentId));
  const existing = sessions?.find((s) => s.target.terminalId === state.terminalId);
  const available =
    client.supported && canOpen && canWrite && canClose && client.canAnswer && sessions !== null;
  function current() {
    const q = client.current();
    return (
      q?.forkRevision === revision &&
      q.forkManualAuth &&
      q.forkTask &&
      q.forkPreparedAction &&
      forkPreparedActionData(q.forkPreparedAction) === forkPreparedActionData(action) &&
      (!q.forkSnoozedUntil || Date.parse(q.forkSnoozedUntil) <= Date.now()) &&
      (!action.expiresAt || Date.parse(action.expiresAt) > Date.now()) &&
      [AuthTerminalReadScope, AuthTerminalOperateScope, AuthOrchestrationOperateScope].every(
        (scope) => client.readScope(environmentId, scope),
      )
    );
  }
  async function press() {
    if (registry.get(launch).busy || !available) return;
    if (existing) return client.show(existing.target.terminalId);
    if (!requestId.startsWith("fork:inbox:") || !current()) {
      registry.set(launch, { failed: true });
      return;
    }
    registry.set(launch, { busy: true });
    const terminalId = prefix + client.uuid();
    const target = { threadId, terminalId };
    const opened = await runAtomCommand(registry, terminal.open, {
      environmentId,
      input: { ...target, cwd: action.cwd },
    });
    if (opened._tag === "Failure") {
      registry.set(launch, { failed: true });
      return;
    }
    const snapshot = opened.value;
    if (
      snapshot.threadId === threadId &&
      snapshot.terminalId === terminalId &&
      snapshot.pid !== null &&
      snapshot.status === "running" &&
      snapshot.cwd === action.cwd &&
      snapshot.supportsConditionalWrites &&
      current()
    ) {
      const written = await runAtomCommand(registry, terminal.write, {
        environmentId,
        input: {
          ...target,
          expectedPid: snapshot.pid,
          data: forkPreparedActionData(action),
          forkInboxAction: { requestId, revision },
        },
      });
      if (written._tag === "Success" || isAtomCommandOutcomeUnknown(written)) {
        registry.set(launch, { terminalId, failed: written._tag === "Failure" });
        client.show(terminalId);
        return;
      }
    }
    await runAtomCommand(registry, terminal.close, { environmentId, input: target });
    registry.set(launch, { failed: true });
  }
  return {
    press,
    busy: !!state.busy,
    failed: state.failed,
    available,
    existing,
    disabled: !!state.busy || !available || (!existing && client.expired),
  };
}
