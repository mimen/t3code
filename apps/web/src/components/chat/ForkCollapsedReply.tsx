import { useGT } from "gt-react";
import type { ComponentProps } from "react";

import { useTheme } from "../../hooks/useTheme";
import { CollapsedComposerPromptPreview } from "./CollapsedComposerPromptPreview";

/** The one-line phone composer while it holds a reply: the answer typed so far, not the message. */
export function ForkCollapsedReply(
  preview: Omit<ComponentProps<typeof CollapsedComposerPromptPreview>, "theme">,
) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  return preview.prompt.trim() ? (
    <span className="text-foreground">
      <CollapsedComposerPromptPreview {...preview} theme={resolvedTheme} />
    </span>
  ) : (
    <span className="text-placeholder">{gt`Type your reply`}</span>
  );
}
