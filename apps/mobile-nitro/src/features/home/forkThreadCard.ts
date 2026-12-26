import { forkNoProjectLayout, forkShownProject } from "@t3tools/client-runtime/thread-row-layout";
import { Text } from "nitro-ui-renderer";
import type { ComponentProps } from "react";

import type { threadCardLines } from "./ThreadListRow.tsx";

type CardProps = Parameters<typeof threadCardLines>[0];

/** What a card is drawn from: no name for a missing project, and no pin its group already shows. */
export function forkCardProps(props: CardProps): CardProps {
  const { context, outline } = props;
  const project = forkShownProject(context.project, props.projectIconReplacement !== undefined);
  const rowLayout =
    project === null && !outline ? forkNoProjectLayout(context.rowLayout) : context.rowLayout;
  return {
    ...props,
    pinned: props.pinned && !outline,
    context: { ...context, project, rowLayout },
  };
}

/** A status's words, or nothing for a compact one. */
export const ForkWords = Text;
export const ForkNoWords = (_words: ComponentProps<typeof Text>) => null;
