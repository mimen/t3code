import type { ComponentProps } from "react";

import type { ComposerFooterPrimaryActions } from "./ComposerFooterControls";

type FooterProps = ComponentProps<typeof ComposerFooterPrimaryActions>;

/** The footer's send button while the composer holds a reply: it sends the answer, never a message. */
export function forkReplyFooter(
  reply: "open" | "held" | null,
  action: FooterProps["pendingAction"],
  state: { readonly voiceInputActive: boolean; readonly isSendBusy: boolean },
): Partial<FooterProps> {
  if (!reply) return {};
  const ready = reply === "open" && action !== null && action.canAdvance && action.isComplete;
  return {
    pendingAction: null,
    isRunning: false,
    isSendBusy: state.isSendBusy,
    hasSendableContent: ready || state.voiceInputActive,
    canResume: false,
    compactBeforeSendTokens: null,
  };
}
