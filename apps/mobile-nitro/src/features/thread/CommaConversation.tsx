// fork: comma-drafts
import { formatMessageTimestamp } from "@t3tools/shared/messageTimestamp";
import { msg } from "gt-i18n";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import type { ScrollViewContent as ScrollViewContentRef } from "nitro-ui-renderer/hybrids";
import { useRef, useState } from "react";
import {
  useCommaConversation,
  type ConversationProps,
} from "../../../../mobile/src/features/threads/useCommaConversation.ts";
import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useAppForeground, useIsFocused } from "../../lib/screenState.ts";
import { dismissKeyboard } from "../../ui/uikit.ts";

export function CommaConversation(props: ConversationProps) {
  const theme = useTheme();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const content = useRef<ScrollViewContentRef>(null);
  const focused = useIsFocused();
  const active = useAppForeground();
  const history = useCommaConversation(
    props,
    active && focused,
    appAtomRegistry,
    serverEnvironment,
  );
  if (!history.allowed) return null;
  const chat = props.item.platform !== "gmail";
  const maxHeight = expanded ? 380 : 160;
  return (
    <View layout={{ gap: 4 }}>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <Text
          layout={{ flex: 1 }}
          color={theme.foreground}
          fontSize={14}
          fontWeight="bold"
          numberOfLines={1}
        >
          {m(msg("Conversation"))}
        </Text>
        <Pressable
          layout={{ minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" }}
          onPress={history.refresh}
        >
          <Text color={theme.primary} fontSize={14}>
            {history.loading && history.messages.length ? m(msg("Loading…")) : m(msg("Refresh"))}
          </Text>
        </Pressable>
        {history.messages.length > 0 && (
          <Pressable
            layout={{ minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" }}
            onPress={() => {
              if (!expanded) dismissKeyboard();
              setExpanded(!expanded);
            }}
          >
            <Text color={theme.primary} fontSize={14}>
              {expanded ? m(msg("Collapse")) : m(msg("Expand"))}
            </Text>
          </Pressable>
        )}
      </View>
      {history.messages.length === 0 ? (
        <Text fontSize={14} color={theme.muted}>
          {history.loading
            ? m(msg("Loading…"))
            : history.failed
              ? m(msg("Conversation unavailable"))
              : m(msg("No messages yet"))}
        </Text>
      ) : (
        <ScrollView
          key={history.revision}
          isNestedScrollingEnabled
          contentInsetAdjustmentBehavior="never"
          layout={{ flex: undefined, maxHeight }}
          style={{ scaleY: -1 }}
          onScroll={({ contentOffset }) => {
            const height =
              history.hasOlder && !history.loading
                ? content.current?.getFrameInWindow().height
                : undefined;
            history.onScroll(
              contentOffset.y,
              height !== undefined && height - maxHeight - contentOffset.y < 60,
            );
          }}
        >
          <ScrollViewContent ref={content} layout={{ gap: 12 }}>
            {history.messages.map((message) => (
              <View
                key={message.id}
                style={{ scaleY: -1 }}
                layout={{
                  gap: 4,
                  ...(chat
                    ? ({
                        maxWidth: "82%",
                        alignSelf: message.isFromMe ? "flex-end" : "flex-start",
                        alignItems: message.isFromMe ? "flex-end" : "flex-start",
                      } as const)
                    : {}),
                }}
              >
                <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text
                    layout={{ flexShrink: 1 }}
                    fontSize={12}
                    fontWeight="bold"
                    color={message.isFromMe ? theme.primary : theme.foreground}
                    numberOfLines={1}
                  >
                    {message.isFromMe ? m(msg("You")) : message.sender || props.item.recipientName}
                  </Text>
                  <Text fontSize={12} color={theme.muted}>
                    {formatMessageTimestamp(new Date(message.sentAt).toISOString())}
                  </Text>
                </View>
                <View
                  layout={chat ? { paddingHorizontal: 12, paddingVertical: 8 } : {}}
                  style={
                    chat
                      ? {
                          background: message.isFromMe ? theme.primary : theme.secondaryFill,
                          cornerRadius: 16,
                        }
                      : {}
                  }
                >
                  <Text
                    fontSize={14}
                    lineHeight={20}
                    color={
                      chat
                        ? message.isFromMe
                          ? theme.primaryForeground
                          : theme.secondaryFillForeground
                        : theme.foreground
                    }
                  >
                    {[message.text, ...message.attachments].filter(Boolean).join("\n") ||
                      m(msg("Message unavailable"))}
                  </Text>
                </View>
              </View>
            ))}
            {history.hasOlder && (
              <Pressable
                onPress={history.loadOlder}
                style={{ scaleY: -1 }}
                layout={{
                  minHeight: 44,
                  minWidth: 44,
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                <Text fontSize={14} color={theme.primary}>
                  {history.loading
                    ? m(msg("Loading…"))
                    : history.failed
                      ? m(msg("Retry"))
                      : m(msg("Older messages"))}
                </Text>
              </Pressable>
            )}
          </ScrollViewContent>
        </ScrollView>
      )}
    </View>
  );
}
