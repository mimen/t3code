import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import type { DetailRoutes } from "../../routes.ts";
import { msg } from "gt-i18n";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { randomUUID as uuid } from "../../platform/native.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/server.ts";
import { terminalEnvironment, useKnownTerminalSessions } from "../../state/terminal.ts";
import { useDeadlinePassed } from "../../state/threadList.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { copyText } from "../../ui/uikit.ts";
import { InboxCard, InboxFootAction } from "../inbox/InboxCard.tsx";
import { useTheme } from "../../ui/theme.ts";
import monoFont from "../../assets/fonts/MesloLGS-NF-Regular.ttf";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { forkPreparedActionData } from "@t3tools/contracts/forkPreparedAction";
import {
  usePreparedAction,
  type ActionProps,
} from "../../../../mobile/src/state/forkPreparedAction.ts";

import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";

/** The Inbox shows an action as its page's card, which can also be marked done. */
interface ActionPage {
  readonly disabled: boolean;
  readonly onDone: () => void;
}

export function ForkPreparedAction({
  question,
  page,
  ...target
}: Pick<ActionProps, "threadRef" | "requestId"> & {
  readonly question: ThreadUserInputQuestion;
  readonly page?: ActionPage;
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

function ActionCard(props: ActionProps & { readonly page: ActionPage | undefined }) {
  const { threadRef, requestId, action, page } = props;
  const { environmentId, threadId } = threadRef;
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const host = useAtomValue(environmentPresentations.presentationsAtom).get(environmentId);
  const machine = host?.serverConfig?.environment;
  const { sessions } = useKnownTerminalSessions(threadRef);
  const expired = useDeadlinePassed(action.expiresAt ? Date.parse(action.expiresAt) : null);
  // Its page can open before anything else read the thread the terminal belongs to.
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
      navigation.push("ThreadTerminal", { environmentId, threadId, terminalId }),
  });
  const literal = (value: string) => (
    <Text font={monoFont} fontSize={13} lineHeight={19} color={theme.foreground}>
      {value}
    </Text>
  );
  const caption = (value: string) => (
    <Text fontSize={14} color={theme.secondary}>
      {value}
    </Text>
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
  const machineLabel = machine?.label ?? host?.entry.target.label ?? environmentId;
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
      <InboxCard
        footer={
          <>
            <InboxFootAction
              icon="checkmark"
              label={m(msg("Mark done"))}
              disabled={page.disabled}
              onPress={page.onDone}
            />
            <Button
              compact
              tone="primary"
              label={label}
              disabled={launch.disabled || !loaded}
              onPress={() => void launch.press()}
            />
          </>
        }
      >
        <View layout={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 }}>
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Icon name="apple.terminal" size={19} color={theme.foreground} />
            <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
              {m(msg("Sign in from the terminal"))}
            </Text>
          </View>
          <CopyableCommand label={m(msg("Command"))} value={action.command} />
          {action.verify ? (
            <CopyableCommand label={m(msg("Verify with"))} value={action.verify} />
          ) : null}
          <Text fontSize={14} color={theme.muted} layout={{ marginTop: 10, marginBottom: 4 }}>
            {m(msg("Machine"))}
          </Text>
          <Text fontSize={16} color={theme.foreground}>
            {machineLabel}
          </Text>
          <View layout={{ gap: 6, paddingTop: 4 }}>{problems}</View>
        </View>
      </InboxCard>
    );
  return (
    <View layout={{ gap: 6 }}>
      {caption(machineLabel)}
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
  const theme = useTheme();
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Text fontSize={14} color={theme.muted} layout={{ marginTop: 10, marginBottom: 4 }}>
        {props.label}
      </Text>
      <View
        layout={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 6,
          paddingLeft: 12,
        }}
        style={{ background: theme.groupedCard, cornerRadius: 12 }}
      >
        <Text
          font={monoFont}
          fontSize={13}
          lineHeight={20}
          color={theme.foreground}
          layout={{ flex: 1, paddingVertical: 10 }}
        >
          {props.value}
        </Text>
        <View layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Icon name={copied ? "checkmark" : "doc.on.doc"} size={16} color={theme.iconMuted} />
          <MenuOverlay
            items={[]}
            onSelect={() => {}}
            accessibilityTitle={m(msg`Copy ${{ label: props.label }}`)}
            onPress={() => {
              copyText(props.value);
              setCopied(true);
            }}
          />
        </View>
      </View>
    </>
  );
}
