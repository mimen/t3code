import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthTerminalReadScope,
  AuthTerminalOperateScope,
} from "@t3tools/contracts";
import {
  forkPreparedActionData,
  type ForkPreparedAction as Action,
} from "@t3tools/contracts/forkPreparedAction";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import type { RuntimeRequestId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, ServerIcon, SquareTerminalIcon, TerminalIcon } from "lucide-react";
import * as Atom from "effect/reactivity/Atom";
import { isAtomCommandOutcomeUnknown } from "@t3tools/client-runtime/state/runtime";
import { type ReactNode, useContext, useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { randomUUID } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { TerminalViewport } from "../ThreadTerminalDrawer";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";

type Target = { threadRef: ScopedThreadRef; requestId: RuntimeRequestId; disabled: boolean };

/** Makes the command the whole card, for a page that shows nothing else about the task. */
type Page = {
  readonly onDone: () => void;
  readonly footer?: ReactNode;
};

export function ForkPreparedAction({
  question,
  page,
  ...target
}: Target & { question: OrchestrationV2UserInputQuestion; page?: Page }) {
  const { forkPreparedAction: action, forkRevision: revision } = question;
  if (
    !action ||
    !revision ||
    !question.forkTask ||
    !question.forkManualAuth ||
    !target.requestId.startsWith("fork:inbox:")
  )
    return null;
  const key = JSON.stringify([
    target.threadRef.environmentId,
    target.threadRef.threadId,
    target.requestId,
    revision,
    forkPreparedActionData(action),
  ]);
  return (
    <ActionCard
      key={key}
      launchKey={key}
      {...target}
      action={action}
      revision={revision}
      title={question.question}
      page={page}
    />
  );
}

type Launch = {
  phase: "idle" | "opening" | "sent" | "unknown" | "failed" | "cancelled" | "closing";
  terminalId?: string;
};

// Keep the same terminal available when switching between thread and global Inbox.
const launches = Atom.family((_key: string) =>
  Atom.make<Launch>({ phase: "idle" }).pipe(Atom.setIdleTTL(30 * 60_000)),
);

function ActionCard({
  launchKey,
  threadRef,
  requestId,
  disabled,
  action,
  revision,
  title,
  page,
}: Target & {
  launchKey: string;
  action: Action;
  revision: number;
  title: string;
  page: Page | undefined;
}) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const environment = useEnvironment(environmentId);
  const thread = useQuietThreadShell(threadRef);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const canRead = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canWrite = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const machine = environment?.serverConfig?.environment;
  const supported =
    machine?.environmentId === environmentId &&
    (machine.platform.os === "linux" || machine.platform.os === "darwin");
  const authorized = useAtomValue(terminalEnvironment.write.permissionAtom(environmentId));
  const permitted =
    canRead &&
    canOperate &&
    canWrite &&
    authorized &&
    supported &&
    environment?.connection.phase === "connected";
  const open = useAtomCommand(terminalEnvironment.open);
  const write = useAtomCommand(terminalEnvironment.write);
  const close = useAtomCommand(terminalEnvironment.close);
  const expires = action.expiresAt ? Date.parse(action.expiresAt) : null;
  const expired = useDeadlinePassed(expires);
  const registry = useContext(RegistryContext);
  const launch = launches(launchKey);
  const { phase, terminalId } = useAtomValue(launch);
  const [show, setShow] = useState(false);
  const sessions = useKnownTerminalSessions(threadRef);
  const summary = sessions?.find((s) => s.target.terminalId === terminalId)?.state.summary;
  const ended = summary?.status === "exited" || summary?.status === "error";
  const success = summary?.status === "exited" && summary.exitCode === 0 && !summary.exitSignal;
  const running = (phase === "sent" || phase === "unknown") && !ended;
  const busy = phase === "opening" || phase === "closing";
  const run = async () => {
    if (
      disabled ||
      !permitted ||
      registry.get(launch).phase !== phase ||
      running ||
      busy ||
      (expires !== null && expires <= Date.now())
    )
      return;
    const id = "fork-inbox-" + randomUUID();
    registry.set(launch, { phase: "opening" });
    const target = { threadId, terminalId: id };
    const result = await open({ environmentId, input: { ...target, cwd: action.cwd } });
    if (result._tag === "Success") {
      const pid = result.value.pid;
      if (
        pid &&
        result.value.status === "running" &&
        result.value.supportsConditionalWrites &&
        result.value.cwd === action.cwd &&
        result.value.threadId === threadId &&
        result.value.terminalId === id &&
        registry.get(launch).phase === "opening" &&
        (expires === null || expires > Date.now()) &&
        [AuthTerminalReadScope, AuthTerminalOperateScope, AuthOrchestrationOperateScope].every(
          (scope) => readEnvironmentScope(environmentId, scope),
        )
      ) {
        const sent = await write({
          environmentId,
          input: {
            ...target,
            expectedPid: pid,
            data: forkPreparedActionData(action),
            forkInboxAction: { requestId, revision },
          },
        });
        if (
          (sent._tag === "Success" || isAtomCommandOutcomeUnknown(sent)) &&
          registry.get(launch).phase === "opening"
        ) {
          registry.set(launch, {
            phase: sent._tag === "Success" ? "sent" : "unknown",
            terminalId: id,
          });
          setShow(true);
          return;
        }
      }
      const closed = await close({ environmentId, input: target });
      if (closed._tag === "Failure")
        return registry.set(launch, { phase: "unknown", terminalId: id });
    }
    registry.set(launch, {
      phase: registry.get(launch).phase === "closing" ? "cancelled" : "failed",
    });
  };
  const cancel = async () => {
    registry.set(launch, { phase: "closing", ...(terminalId && { terminalId }) });
    if (!terminalId) return;
    const result = await close({ environmentId, input: { threadId, terminalId } });
    if (result._tag === "Failure") return registry.set(launch, { phase: "unknown", terminalId });
    setShow(false);
    registry.set(launch, { phase: "cancelled" });
  };
  function progress() {
    if (!supported) return gt`Requires macOS or Linux`;
    if (environment?.connection.phase !== "connected") return gt`Disconnected`;
    if (!permitted) return gt`Limited permissions`;
    if (phase === "opening") return gt`Opening terminal…`;
    if (phase === "closing") return gt`Stopping…`;
    if (phase === "cancelled") return gt`Cancelled`;
    if (phase === "failed") return gt`Could not start command`;
    if (phase === "unknown") return gt`Check terminal output`;
    if (running) return gt`Running…`;
    if (success) return action.verify ? gt`Verified` : gt`Completed`;
    return ended ? gt`Command failed` : null;
  }
  const status = progress();
  const stop = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={!canWrite || phase === "closing"}
      onClick={cancel}
    >{gt`Cancel`}</Button>
  );
  const note = (
    <>
      <span role="status" className={success ? "text-success" : "text-muted-foreground"}>
        {status}
      </span>
      {expires !== null && !running && !success && (
        <span className="text-muted-foreground">
          {expired ? gt`Expired` : gt`Expires ${{ time: new Date(expires).toLocaleString() }}`}
        </span>
      )}
    </>
  );
  const controls = (
    <>
      {terminalId && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setShow(true)}
        >{gt`View terminal`}</Button>
      )}
      {running || busy
        ? stop
        : !success && (
            <Button
              type="button"
              size="sm"
              disabled={disabled || !permitted || expired}
              onClick={run}
            >
              {page && <SquareTerminalIcon />}
              {phase === "idle" ? gt`Run in terminal` : gt`Retry`}
            </Button>
          )}
    </>
  );
  const dialog = terminalId && (
    <Dialog open={show} onOpenChange={setShow}>
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {environment?.label || environmentId} / {thread?.title || threadId}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="h-[50dvh]">
            <TerminalViewport
              threadRef={threadRef}
              threadId={threadId}
              terminalId={terminalId}
              cwd={action.cwd}
              terminalLabel={gt`Terminal`}
              advancedTypography={false}
              onSessionExited={() => {}}
              autoFocus
              visible={show}
              keybindings={keybindings}
            />
          </div>
          <div className="mt-2 flex items-center justify-between text-sm">
            {status}
            {(busy || running) && stop}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
  if (page)
    return (
      <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-xs">
        <header className="flex min-h-11 items-center gap-2 px-4 pt-1">
          <SquareTerminalIcon aria-hidden className="size-4 shrink-0" />
          <h3 dir="auto" className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">
            {title}
          </h3>
        </header>
        <dl className="flex flex-col gap-2.5 px-4 pt-1.5 pb-3.5 text-sm">
          <Line label={gt({ context: "terminal command" })`Command`}>
            <CommandLine command={action.command} />
          </Line>
          {action.verify && (
            <Line label={gt`Verify with`}>
              <CommandLine command={action.verify} />
            </Line>
          )}
          <Line label={gt`Machine`}>
            <span className="flex min-h-7 flex-wrap items-center gap-x-2">
              <ServerIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              {environment?.label || environmentId}
              <code dir="ltr" className="text-xs text-muted-foreground wrap-anywhere">
                {action.cwd}
              </code>
            </span>
          </Line>
        </dl>
        <footer className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-3 py-2">
          {!success && (
            <Button size="xs" variant="ghost-muted" disabled={disabled} onClick={page.onDone}>
              <CheckIcon />
              {gt`Mark done`}
            </Button>
          )}
          {page.footer}
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 text-xs">
            {note}
            {controls}
            {success && (
              <Button size="sm" disabled={disabled} onClick={page.onDone}>
                <CheckIcon />
                {gt`Mark done`}
              </Button>
            )}
          </span>
        </footer>
        {dialog}
      </section>
    );
  return (
    <div
      dir="ltr"
      className="mx-3 my-2 max-h-[36dvh] overflow-y-auto rounded-lg border bg-background p-3 text-sm"
    >
      <div className="flex items-center gap-2 font-medium wrap-anywhere">
        <TerminalIcon className="size-4 shrink-0" />
        {environment?.label || environmentId} / {thread?.title || threadId}
      </div>
      <code className="block text-xs text-muted-foreground wrap-anywhere">{action.cwd}</code>
      <pre className="my-2 rounded-md bg-muted px-2 py-1.5 text-xs whitespace-pre-wrap wrap-anywhere">
        {action.command}
      </pre>
      {action.verify && (
        <div className="text-xs text-muted-foreground">
          {gt`Verify on success`}{" "}
          <code className="text-foreground whitespace-pre-wrap wrap-anywhere">{action.verify}</code>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        {note}
        <div className="ms-auto flex gap-2">{controls}</div>
      </div>
      {dialog}
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 sm:grid-cols-[8.25rem_minmax(0,1fr)]">
      <dt className="py-1 text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function CommandLine({ command }: { command: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <div className="flex items-start gap-2 rounded-md bg-muted px-2 py-1">
      <code dir="ltr" className="min-w-0 flex-1 py-0.5 text-xs whitespace-pre-wrap wrap-anywhere">
        {command}
      </code>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={isCopied ? gt`Copied` : gt`Copy command`}
        onClick={() => copyToClipboard(command, undefined)}
      >
        {isCopied ? <CheckIcon /> : <CopyIcon />}
      </Button>
    </div>
  );
}
