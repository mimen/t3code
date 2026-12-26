import {
  forkInboxFactAction,
  forkInboxFactLines,
  forkTaskNotesPlaceholder,
  forkPhoneNumber,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import type { ThreadUserInputQuestion } from "@t3tools/client-runtime/state/thread-requests";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Linking, Platform, Pressable, View } from "react-native";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { QUESTION_CARD } from "../threads/ForkQuestionCard";
import { InboxKindIcon } from "./InboxFacts";
import { InboxPill } from "./InboxRow";

/** A number to call, a place to find or a page to open gets its button beside it. */
function FactAction({ label, value }: { readonly label: string; readonly value: string }) {
  const gt = useGT();
  const action = forkInboxFactAction(label, value);
  if (!action) return null;
  const [text, icon] = (
    {
      call: [gt({ context: "verb, phone" })`Call`, "phone"],
      open: [gt({ context: "verb, open a link" })`Open`, "arrow.up.right"],
      directions: [gt`Directions`, "arrow.triangle.turn.up.right.diamond"],
    } as const satisfies Record<typeof action.type, readonly [string, AppSymbolName]>
  )[action.type];
  const open = () => {
    if (action.type === "open") return void tryOpenExternalUrl(action.href, "external-link");
    // Maps is where an address goes on a phone, rather than a page about it.
    const href =
      action.type === "directions" && Platform.OS === "ios"
        ? `https://maps.apple.com/?q=${encodeURIComponent(value)}`
        : action.href;
    void Linking.openURL(href);
  };
  return (
    <InboxPill
      label={text}
      accessibilityLabel={`${text}, ${value}`}
      icon={
        <SymbolView name={icon} size={14} weight="medium" tintColorClassName="accent-foreground" />
      }
      onPress={open}
    />
  );
}

function Fact(props: {
  readonly label: string;
  /** Its first line has a button or a field beside the label. */
  readonly tall: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View className="flex-row gap-3 py-[5px]">
      <AppText
        textRole="footnote"
        className="w-16 text-foreground-muted"
        style={{ lineHeight: 23, paddingTop: props.tall ? 5 : 1 }}
      >
        {props.label}
      </AppText>
      <View className="min-w-0 flex-1 gap-1">{props.children}</View>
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
  const gt = useGT();
  const m = useMessages();
  const facts = props.question.forkFacts;
  return (
    <View className={QUESTION_CARD}>
      <View className="flex-row items-start gap-2 px-4 pb-1 pt-3.5">
        <View className="h-[23px] justify-center">
          <InboxKindIcon category="task" />
        </View>
        <AppText selectable textRole="body" className="min-w-0 flex-1 font-t3-medium">
          {props.question.question}
        </AppText>
      </View>
      <View className="px-4 pb-2">
        {forkInboxFactLines(facts?.facts).map(({ label, lines }) => (
          <Fact
            key={label}
            label={label}
            tall={lines[0] !== undefined && forkInboxFactAction(label, lines[0]) !== null}
          >
            {lines.map((line) => (
              <View
                key={line}
                className={cn(
                  "flex-row items-center gap-2",
                  forkInboxFactAction(label, line) ? "min-h-[34px]" : "min-h-[26px]",
                )}
              >
                <AppText selectable textRole="body" className="min-w-0 flex-1">
                  {forkPhoneNumber(line)}
                </AppText>
                <FactAction label={label} value={line} />
              </View>
            ))}
          </Fact>
        ))}
        <Fact tall label={gt`Notes`}>
          <AppTextInput
            multiline
            className="min-h-11 rounded-[14px] py-2.5"
            accessibilityLabel={gt`Notes (optional)`}
            placeholder={forkTaskNotesPlaceholder(facts?.outcome, m)}
            value={props.outcome}
            editable={!props.disabled}
            onChangeText={props.onOutcome}
          />
        </Fact>
      </View>
      <View className="min-h-[60px] flex-row items-center justify-between border-t border-border bg-subtle px-2.5 py-2">
        <Pressable
          accessibilityRole="button"
          disabled={props.disabled}
          className={cn(
            "min-h-[44px] flex-row items-center gap-1.5 px-2.5 active:opacity-60",
            props.disabled && "opacity-45",
          )}
          onPress={props.onHandBack}
        >
          <SymbolView
            name="arrow.uturn.backward"
            size={15}
            weight="medium"
            tintColorClassName="accent-foreground-muted"
          />
          <AppText textRole="footnote" className="font-t3-medium text-foreground-muted">
            {gt`Hand back`}
          </AppText>
        </Pressable>
        <Button
          size="compact"
          tone="primary"
          label={gt`Mark done`}
          disabled={props.disabled}
          onPress={props.onDone}
        />
      </View>
    </View>
  );
}
