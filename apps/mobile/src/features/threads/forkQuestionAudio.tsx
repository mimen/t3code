import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import type { SelectableMarkdownTextProps } from "../../native/SelectableMarkdownText.types";
import { ThreadInlineFilePreview } from "./ThreadInlineFilePreview";
import { ThreadMediaVisibleContext } from "./ThreadMarkdownVideo";

/**
 * Fork: audio a picker embeds with Markdown image syntax plays in the player messages use. As in
 * a message, an embed on its own line plays in place and one inside a sentence becomes a link.
 * Empty for text with no embed, so a text-only picker renders exactly as before.
 */
export function forkQuestionAudioProps(
  markdown: string,
  input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly workspaceRoot: string | null;
  },
  onOpen: (href: string) => void,
): Pick<SelectableMarkdownTextProps, "renderImage" | "fileEmbedLabel"> {
  if (!markdown.includes("![")) return {};
  const audio = (href: string) => {
    const media = resolveMarkdownMediaPreview(href, {
      environmentId: input.environmentId,
      threadId: input.threadId,
      workspaceRoot: input.workspaceRoot,
      imageEmbed: true,
    });
    return media?.kind === "audio" ? media.source : null;
  };
  return {
    fileEmbedLabel: (href, standalone) => (standalone ? null : (audio(href)?.name ?? null)),
    renderImage: (image) => {
      const source = audio(image.href);
      if (source === null) return null;
      return (
        // The feed mounts a player only for rows on screen; a picker is always on screen.
        <ThreadMediaVisibleContext value>
          <ThreadInlineFilePreview
            key={image.href}
            source={source}
            onOpen={() => onOpen(image.href)}
          />
        </ThreadMediaVisibleContext>
      );
    },
  };
}
