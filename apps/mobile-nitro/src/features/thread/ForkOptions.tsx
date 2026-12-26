import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { selectUserInputOption } from "../../state/threadRequests.ts";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { useTheme } from "../../ui/theme.ts";
import { MessageMarkdown } from "./MessageMarkdown.tsx";

/** The options of one question in a form that asks several. */
export function ForkOptions({
  question,
  draft,
  disabled,
  threadRef,
  request,
}: {
  readonly question: ThreadPendingUserInput["questions"][number];
  readonly draft: PendingUserInputDraftAnswer | undefined;
  readonly disabled: boolean;
  readonly threadRef: ScopedThreadRef;
  readonly request: ThreadPendingUserInput;
}) {
  const theme = useTheme();
  const m = useMessages();
  const hint = question.multiSelect ? m(msg("Select all that apply")) : null;
  return (
    <>
      {hint ? (
        <Text fontSize={14} color={theme.secondary}>
          {hint}
        </Text>
      ) : null}
      {question.options.map((option) => {
        const value = option.value ?? option.label.trim();
        const selected = isPendingUserInputOptionSelected(question, draft, value);
        const description = option.description !== option.label ? option.description : undefined;
        const title = [option.label, description].filter(Boolean).join(", ");
        const selection = selected
          ? m(msg`${{ title }} (selected)`)
          : m(msg`${{ title }} (not selected)`);
        return (
          <View key={value}>
            <View
              layout={{
                flexDirection: "row",
                alignItems: "center",
                minHeight: 44,
                gap: 12,
                paddingHorizontal: 4,
                paddingVertical: 5,
              }}
              style={{ opacity: disabled ? 0.45 : 1 }}
            >
              <View layout={{ flex: 1, gap: 2 }}>
                <Text fontSize={16} color={theme.foreground} numberOfLines={0}>
                  {option.label}
                </Text>
                {description ? (
                  <Text fontSize={14} lineHeight={20} color={theme.secondary} numberOfLines={0}>
                    {description}
                  </Text>
                ) : null}
              </View>
              <View layout={{ width: 24, alignItems: "center" }}>
                {selected ? <Icon name="checkmark" size={18} color={theme.primaryText} /> : null}
              </View>
              {disabled ? null : (
                <MenuOverlay
                  items={[]}
                  onSelect={() => {}}
                  accessibilityTitle={hint ? [selection, hint].join(". ") : selection}
                  onPress={() => selectUserInputOption(threadRef, request, question, value)}
                />
              )}
            </View>
            {option.preview ? (
              <View layout={{ paddingLeft: 16, paddingRight: 16, paddingBottom: 12 }}>
                <MessageMarkdown threadRef={threadRef} text={option.preview} />
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );
}
