import type { ReactNode } from "react";
import { Text, View } from "nitro-ui-renderer";

import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { useTheme } from "../../ui/theme.ts";

/** What an Inbox page asks for, with what can be done about it along its foot. */
export function InboxCard(props: {
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  /** One button, at the right. */
  readonly footerEnd?: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      layout={{ borderWidth: 1, overflow: "hidden" }}
      style={{ background: theme.card, cornerRadius: 20, borderColor: theme.border }}
    >
      {props.children}
      {props.footer ? (
        <View
          layout={{
            minHeight: 60,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: props.footerEnd ? "flex-end" : "space-between",
            paddingHorizontal: 10,
            paddingVertical: 8,
          }}
          style={{ background: theme.subtle }}
        >
          {props.footer}
        </View>
      ) : null}
    </View>
  );
}

/** A card's title beside the icon of its kind. */
export function InboxCardTitle(props: { readonly icon: ReactNode; readonly title: string }) {
  const theme = useTheme();
  return (
    <View layout={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
      <View layout={{ height: 23, justifyContent: "center" }}>{props.icon}</View>
      <Text
        fontSize={16}
        lineHeight={23}
        fontWeight="medium"
        color={theme.foreground}
        numberOfLines={0}
        layout={{ flex: 1 }}
      >
        {props.title}
      </Text>
    </View>
  );
}

/** The quieter of the two things a card's foot offers. */
export function InboxFootAction(props: {
  readonly icon: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <View
      layout={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
      }}
      style={{ opacity: props.disabled ? 0.45 : 1 }}
    >
      <Icon name={props.icon} size={14} color={theme.muted} />
      <Text fontSize={14} fontWeight="medium" color={theme.muted}>
        {props.label}
      </Text>
      {props.disabled ? null : (
        <MenuOverlay
          items={[]}
          onSelect={() => {}}
          accessibilityTitle={props.label}
          onPress={props.onPress}
        />
      )}
    </View>
  );
}
