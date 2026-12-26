import {
  forkInboxFactAction,
  forkInboxFactLines,
  forkTaskNotesPlaceholder,
  forkPhoneNumber,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import { msg } from "gt-i18n";
import { Platform } from "nitro-ui-core";
import type { ReactNode } from "react";
import { Text, TextInput, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { openUrl } from "../../platform/native.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { InboxCard, InboxCardTitle, InboxFootAction } from "./InboxCard.tsx";
import { InboxKindIcon } from "./InboxFacts.tsx";
import { InboxPill } from "./InboxRow.tsx";

/** A number to call, a place to find or a page to open gets its button beside it. */
function FactAction({ label, value }: { readonly label: string; readonly value: string }) {
  const m = useMessages();
  const theme = useTheme();
  const action = forkInboxFactAction(label, value);
  if (!action) return null;
  const [text, icon] = (
    {
      call: [m(msg({ context: "verb, phone" })`Call`), "phone"],
      open: [m(msg({ context: "verb, open a link" })`Open`), "arrow.up.right"],
      directions: [m(msg("Directions")), "arrow.triangle.turn.up.right.diamond"],
    } as const
  )[action.type];
  return (
    <InboxPill
      label={text}
      accessibilityLabel={`${text}, ${value}`}
      icon={<Icon name={icon} size={14} color={theme.foreground} />}
      onPress={() =>
        openUrl(
          // Maps is where an address goes on a phone, rather than a page about it.
          action.type === "directions" && Platform.OS === "ios"
            ? `https://maps.apple.com/?q=${encodeURIComponent(value)}`
            : action.href,
        )
      }
    />
  );
}

function Fact(props: {
  readonly label: string;
  /** Its first line has a button or a field beside the label. */
  readonly tall: boolean;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View layout={{ flexDirection: "row", gap: 12, paddingVertical: 5 }}>
      <Text
        fontSize={14}
        lineHeight={23}
        color={theme.muted}
        layout={{ width: 64, paddingTop: props.tall ? 5 : 1 }}
      >
        {props.label}
      </Text>
      <View layout={{ flex: 1, minWidth: 0, gap: 4 }}>{props.children}</View>
    </View>
  );
}

/** Something the user agreed to do: what they need for it, then a place to say how it went. */
export function InboxTaskCard(props: {
  readonly question: ThreadUserInputQuestion;
  readonly outcome: string;
  readonly onOutcome: (outcome: string) => void;
  readonly disabled: boolean;
  readonly onDone: () => void;
  readonly onHandBack: () => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const facts = props.question.forkFacts;
  return (
    <InboxCard
      footer={
        <>
          <InboxFootAction
            icon="arrow.uturn.backward"
            label={m(msg("Hand back"))}
            disabled={props.disabled}
            onPress={props.onHandBack}
          />
          <Button
            compact
            tone="primary"
            label={m(msg("Mark done"))}
            disabled={props.disabled}
            onPress={props.onDone}
          />
        </>
      }
    >
      <View layout={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 }}>
        <InboxCardTitle icon={<InboxKindIcon category="task" />} title={props.question.question} />
        {forkInboxFactLines(facts?.facts).map(({ label, lines }) => (
          <Fact
            key={label}
            label={label}
            tall={lines[0] !== undefined && forkInboxFactAction(label, lines[0]) !== null}
          >
            {lines.map((line) => (
              <View
                key={line}
                layout={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  minHeight: forkInboxFactAction(label, line) ? 34 : 26,
                }}
              >
                <Text fontSize={16} color={theme.foreground} numberOfLines={0} layout={{ flex: 1 }}>
                  {forkPhoneNumber(line)}
                </Text>
                <FactAction label={label} value={line} />
              </View>
            ))}
          </Fact>
        ))}
        <Fact tall label={m(msg("Notes"))}>
          <TextInput
            multiline
            placeholder={forkTaskNotesPlaceholder(facts?.outcome, m)}
            defaultValue={props.outcome}
            onBeforeTextChange={(edit) => (props.disabled ? edit.text : edit.proposedText)}
            onTextChanged={(change) => props.onOutcome(change.text)}
            layout={{ minHeight: 44, padding: 10, borderWidth: 1 }}
            style={{
              background: theme.inputBackground,
              borderColor: theme.inputBorder,
              cornerRadius: 14,
            }}
          />
        </Fact>
      </View>
    </InboxCard>
  );
}
