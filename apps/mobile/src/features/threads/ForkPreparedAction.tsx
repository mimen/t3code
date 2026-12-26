import { StackActions, useNavigation } from "@react-navigation/native";
import { msg, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useDeadlinePassed } from "../../lib/clock";
import { uuidv4 as uuid } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { environmentThreadDetails } from "../../state/threads";
import { useKnownTerminalSessions } from "../../state/use-terminal-session";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { forkPreparedActionData } from "@t3tools/contracts/forkPreparedAction";
import { usePreparedAction, type ActionProps } from "../../state/forkPreparedAction";

import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";

/** The Inbox gives a sign-in a page of its own, which also marks it done. */
interface ActionPage {
  readonly disabled: boolean;
  readonly onDone: () => void;
}

export function ForkPreparedAction({
  question,
  page,
  ...target
}: Pick<ActionProps, "threadRef" | "requestId"> & {
  question: ThreadUserInputQuestion;
  page?: ActionPage;
}) {
  const { forkPreparedAction: action, forkRevision: revision } = question;
  if (
    !action ||
    !revision ||
    !question.forkManualAuth ||
    !question.forkTask ||
    !target.requestId.startsWith("fork:inbox:")
  )
    return null;
  return (
    <ActionCard
      key={`${revision}:${forkPreparedActionData(action)}`}
      {...target}
      action={action}
      revision={revision}
      page={page}
    />
  );
}

function ActionCard({ page, ...props }: ActionProps & { readonly page: ActionPage | undefined }) {
  const { threadRef, requestId, action } = props;
  const { environmentId, threadId } = threadRef;
  const m = useMessages();
  const navigation = useNavigation();
  const host = useAtomValue(environmentPresentations.presentationsAtom).get(environmentId);
  const machine = host?.serverConfig?.environment;
  const { sessions } = useKnownTerminalSessions(threadRef);
  const expired = useDeadlinePassed(action.expiresAt ? Date.parse(action.expiresAt) : null);
  // The launch checks the request once more in its thread, which a page has to load first.
  const loaded =
    useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef), (requests) =>
      Boolean(requests),
    ) || page === undefined;
  const canAnswer = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const launch = usePreparedAction(props, {
    registry: appAtomRegistry,
    terminal: terminalEnvironment,
    sessions,
    readScope: readEnvironmentScope,
    uuid,
    expired,
    canAnswer,
    supported:
      host?.connection.phase === "connected" &&
      machine?.environmentId === environmentId &&
      (machine.platform.os === "linux" || machine.platform.os === "darwin"),
    current: () =>
      appAtomRegistry
        .get(environmentThreadDetails.pendingRequestsAtom(threadRef))
        ?.userInputs.find((r) => r.requestId === requestId)?.questions[0],
    show: (terminalId) =>
      navigation.dispatch(
        StackActions.push("ThreadTerminal", { environmentId, threadId, terminalId }),
      ),
  });
  const literal = (value: string) => (
    <AppText selectable className="font-mono text-sm leading-5">
      {value}
    </AppText>
  );
  const caption = (value: string) => (
    <AppText textRole="footnote" className="text-foreground-secondary">
      {value}
    </AppText>
  );
  const label = launch.busy
    ? m(msg("Opening…"))
    : launch.existing
      ? m(msg("Open terminal"))
      : launch.failed
        ? m(msg("Retry"))
        : page
          ? m(msg("Run in terminal"))
          : m(msg("Run"));
  const problems = (
    <>
      {expired && caption(m(msg("Expired. Ask for a new request.")))}
      {!launch.available &&
        !expired &&
        caption(m(msg("Ask the host owner for terminal access or a manual sign-in option.")))}
      {launch.failed &&
        caption(m(msg("Check the terminal and refresh the request before retrying.")))}
    </>
  );
  if (page)
    return (
      <View className="overflow-hidden rounded-[20px] border border-border bg-card">
        <View className="flex-row items-center gap-2 px-4 pt-3.5">
          <SymbolView
            name="apple.terminal"
            size={19}
            weight="medium"
            tintColorClassName="accent-foreground"
          />
          <AppText textRole="body" className="font-t3-medium">
            {m(msg("Sign in from the terminal"))}
          </AppText>
        </View>
        <View className="px-4 pb-4">
          <CopyableCommand label={m(msg("Command"))} value={action.command} />
          {action.verify ? (
            <CopyableCommand label={m(msg("Verify with"))} value={action.verify} />
          ) : null}
          <AppText textRole="footnote" className="mb-1 mt-2.5 text-foreground-muted">
            {m(msg("Machine"))}
          </AppText>
          <AppText textRole="body">
            {machine?.label ?? host?.entry.target.label ?? environmentId}
          </AppText>
          <View className="gap-1.5 pt-1">{problems}</View>
        </View>
        <View className="min-h-[60px] flex-row items-center justify-between border-t border-border bg-subtle px-2.5 py-2">
          <Pressable
            accessibilityRole="button"
            disabled={page.disabled}
            className="min-h-[44px] flex-row items-center gap-1.5 px-2.5 active:opacity-60"
            onPress={page.onDone}
          >
            <SymbolView
              name="checkmark"
              size={13}
              weight="medium"
              tintColorClassName="accent-foreground-muted"
            />
            <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
              {m(msg("Mark done"))}
            </AppText>
          </Pressable>
          <View>
            <Button
              size="compact"
              tone="primary"
              label={label}
              disabled={launch.disabled || !loaded}
              onPress={() => void launch.press()}
            />
          </View>
        </View>
      </View>
    );
  return (
    <View className="gap-1.5">
      {caption(machine?.label ?? host?.entry.target.label ?? environmentId)}
      {caption(m(msg("Working directory")))}
      {literal(action.cwd)}
      {caption(m(msg("Command")))}
      {literal(action.command)}
      {action.verify && caption(m(msg("Verify")))}
      {action.verify && literal(action.verify)}
      {action.expiresAt && caption(action.expiresAt)}
      {problems}
      <Button label={label} disabled={launch.disabled} onPress={() => void launch.press()} />
    </View>
  );
}

function CopyableCommand(props: { readonly label: string; readonly value: string }) {
  const m = useMessages();
  const [copied, setCopied] = useState(false);
  return (
    <>
      <AppText textRole="footnote" className="mb-1 mt-2.5 text-foreground-muted">
        {props.label}
      </AppText>
      <View className="flex-row items-start gap-1.5 rounded-xl bg-grouped-card py-2.5 pl-3 pr-1.5">
        <AppText selectable className="min-w-0 flex-1 font-mono text-sm leading-5">
          {props.value}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={m(msg`Copy ${{ label: props.label }}`)}
          hitSlop={12}
          className="mx-1 mt-0.5 active:opacity-60"
          onPress={() => {
            copyTextWithHaptic(props.value);
            setCopied(true);
          }}
        >
          <SymbolView
            name={copied ? "checkmark" : "doc.on.doc"}
            size={16}
            weight="medium"
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
      </View>
    </>
  );
}
