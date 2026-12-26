import { forkInboxTint } from "@t3tools/client-runtime/state/fork-inbox-exchange";

import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

/** Plain words, with a tint under those `before` did not have. */
export function InboxTintedText(props: {
  readonly before: string;
  readonly text: string;
  readonly className?: string;
}) {
  const parts = forkInboxTint(props.before, props.text);
  return (
    <AppText className={props.className}>
      {parts.map(({ at, text, fresh }) => (
        <AppText
          key={at}
          className={cn(props.className, fresh && "bg-adaptive-blue-500-a20-blue-400-a15")}
        >
          {text}
        </AppText>
      ))}
    </AppText>
  );
}

/** Whether text reads the same without a markdown renderer, which cannot tint words. */
export const isPlainProse = (markdown: string) =>
  !/[*_`#[\]|<>~]|^\s*(?:[-+]|\d+\.)\s/m.test(markdown);
