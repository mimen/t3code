import {
  forkInboxLandingControl,
  forkInboxLandingElsewhere,
} from "@t3tools/client-runtime/state/fork-inbox-pull-request";
import { useState } from "react";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { confirmAction } from "../../ui/uikit.ts";

/** What Merge becomes where the bot lands the pull request: approving the version on screen. */
export function InboxApproveToLand(props: {
  readonly pr: Parameters<typeof forkInboxLandingControl>[0];
  /** Null where the item may not be answered from here. */
  readonly approve: ((headSha: string) => Promise<boolean>) | null;
  /** A refusal mostly means new commits, so the newest version comes up in its place. */
  readonly showNewest: () => void;
}) {
  const theme = useTheme();
  const [approving, setApproving] = useState(false);
  const { approve, showNewest } = props;
  const { label, busy, title, detail, blocked, headSha } = forkInboxLandingControl(
    props.pr,
    useMessages(),
  );
  const enabled = approve !== null && blocked === null && !approving;
  const color = enabled ? theme.prominentActionForeground : theme.muted;
  const press = async () => {
    if (!enabled || !headSha) return;
    // The page can refresh under the alert, which approves the version it was opened on.
    if (!(await confirmAction({ title, message: detail, actionTitle: label }))) return;
    setApproving(true);
    const approved = await approve(headSha);
    setApproving(false);
    if (!approved) showNewest();
  };
  return (
    <View layout={{ gap: 8, padding: 12 }}>
      <Pressable
        onPress={() => void press()}
        layout={{
          minHeight: 44,
          flexDirection: "row",
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
          justifyContent: "center",
          alignItems: "center",
        }}
        style={{
          background: enabled ? theme.prominentAction : theme.subtleStrong,
          cornerRadius: 12,
          cornerCurve: "continuous",
        }}
      >
        {approving ? (
          <ActivityIndicator layout={{ width: 16, height: 16 }} />
        ) : (
          <Icon name="checkmark" size={16} color={color} />
        )}
        <Text fontSize={14} fontWeight="semibold" color={color}>
          {approving ? busy : label}
        </Text>
      </Pressable>
      {blocked === null ? null : (
        <Text fontSize={12} color={theme.secondary} numberOfLines={0} layout={{ paddingLeft: 4 }}>
          {blocked}
        </Text>
      )}
    </View>
  );
}

/** In place of Merge on T3's own pull request screen, when it was opened from such an item. */
export function InboxLandingElsewhere() {
  const theme = useTheme();
  return (
    <Text
      fontSize={14}
      lineHeight={20}
      color={theme.muted}
      numberOfLines={0}
      layout={{ paddingHorizontal: 16, paddingVertical: 12 }}
    >
      {forkInboxLandingElsewhere(useMessages())}
    </Text>
  );
}
