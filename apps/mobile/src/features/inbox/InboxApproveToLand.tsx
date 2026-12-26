import {
  forkInboxLandingControl,
  forkInboxLandingElsewhere,
} from "@t3tools/client-runtime/state/fork-inbox-pull-request";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { SplitButton } from "../../components/ui/SplitButton";

/** What Merge becomes where the bot lands the pull request: approving the version on screen. */
export function InboxApproveToLand(props: {
  readonly pr: Parameters<typeof forkInboxLandingControl>[0];
  /** Null where the item may not be answered from here. */
  readonly approve: ((headSha: string) => Promise<boolean>) | null;
  /** A refusal mostly means new commits, so the newest version comes up in its place. */
  readonly showNewest: () => void;
}) {
  const gt = useGT();
  const [approving, setApproving] = useState(false);
  const { approve, showNewest } = props;
  const { label, busy, title, detail, blocked, headSha } = forkInboxLandingControl(
    props.pr,
    useMessages(),
  );
  const send = async (shown: string) => {
    if (!approve || approving) return;
    setApproving(true);
    const approved = await approve(shown);
    setApproving(false);
    if (!approved) showNewest();
  };
  return (
    <View className="gap-2 border-t border-border-subtle p-3">
      <SplitButton
        label={approving ? busy : label}
        icon="checkmark"
        loading={approving}
        disabled={approving || !approve || blocked !== null}
        menuTitle={label}
        actions={[]}
        onPressAction={() => undefined}
        onPress={() => {
          if (!headSha) return;
          // The page can refresh under the alert, which approves the version it was opened on.
          Dialog.alert(title, detail, [
            { text: gt`Cancel`, style: "cancel" },
            { text: label, onPress: () => void send(headSha) },
          ]);
        }}
      />
      {blocked ? <AppText className="px-1 text-xs text-foreground-muted">{blocked}</AppText> : null}
    </View>
  );
}

/** In place of Merge on T3's own pull request screen, when it was opened from such an item. */
export function InboxLandingElsewhere() {
  return (
    <AppText className="border-t border-border-subtle px-4 py-3 text-sm text-foreground-muted">
      {forkInboxLandingElsewhere(useMessages())}
    </AppText>
  );
}
