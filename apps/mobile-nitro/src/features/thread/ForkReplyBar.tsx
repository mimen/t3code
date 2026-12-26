import {
  forkInboxLabel,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import type { ReactNode } from "react";
import { Text, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import type { ForkQuestions } from "./useForkQuestions.tsx";

/** What the composer needs while its draft is the answer to a question. */
export interface ForkComposerReply {
  readonly draftKey: string;
  readonly threadRef: ScopedThreadRef;
  readonly request: ThreadPendingUserInput;
  /** The question changed, closed or is being answered, so this cannot be sent. */
  readonly held: boolean;
  readonly bar: ReactNode;
  /** Resolves null once the server took it, else why not. */
  readonly send: () => Promise<string | null>;
  readonly onChange: () => void;
}

const target = { width: 44, height: 44, alignItems: "center", justifyContent: "center" } as const;

/** Names the question the composer is answering. Without it, the composer sends to the thread. */
export function ForkReplyBar({
  questions,
  attached,
}: {
  readonly questions: ForkQuestions;
  readonly attached: ThreadPendingUserInput;
}) {
  const m = useMessages();
  const theme = useTheme();
  const { conflict, position } = questions;
  const notice =
    conflict &&
    {
      revised: m(msg("This question changed while you were writing")),
      answered: m(msg("Already answered somewhere else. Your reply was not sent")),
      closed: m(msg("This question was closed. Your reply was not sent")),
    }[conflict];
  const control = (icon: string, label: string, onPress: () => void) => (
    <View layout={target}>
      <Icon name={icon} size={14} color={theme.iconMuted} />
      <MenuOverlay items={[]} accessibilityTitle={label} onSelect={() => {}} onPress={onPress} />
    </View>
  );
  return (
    <View>
      <View
        layout={{ flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 4 }}
      >
        <Pressable
          onPress={() => questions.show(attached.requestId)}
          layout={{ flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}
        >
          <Icon name="arrow.turn.down.right" size={14} color={theme.input} />
          <Text
            fontSize={14}
            fontWeight="medium"
            color={theme.input}
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            {m(msg`Reply to ${{ topic: forkInboxLabel(attached) ?? "" }}`)}
          </Text>
        </Pressable>
        {position.total > 1 && (!conflict || conflict === "revised") ? (
          <>
            {control("chevron.left", m(msg("Previous question")), () => questions.onStep(-1))}
            <Text fontSize={13} color={theme.muted}>
              {m(msg`${{ index: position.index + 1 }} of ${{ total: position.total }}`)}
            </Text>
            {control("chevron.right", m(msg("Next question")), () => questions.onStep(1))}
          </>
        ) : null}
        {control("xmark", m(msg("Stop replying to this question")), questions.onClear)}
      </View>
      {notice ? (
        <View layout={{ gap: 6, paddingLeft: 16, paddingRight: 16, paddingBottom: 8 }}>
          <Text fontSize={13} color={theme.warningForeground} numberOfLines={0}>
            {notice}
          </Text>
          <Button
            compact
            label={
              conflict === "revised"
                ? m(msg("Reply to the new version"))
                : m(msg("Move to message"))
            }
            onPress={() =>
              conflict === "revised"
                ? questions.onUseNewVersion()
                : questions.onMoveToMessage(attached.requestId)
            }
          />
        </View>
      ) : null}
    </View>
  );
}
