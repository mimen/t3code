import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { cloneElement, type ComponentProps, type ReactElement } from "react";

import { useForkBot } from "../state/forkBots";
import { environmentThreadShells } from "../state/threads";
import { textDirection } from "../textDirection";
import { ContextChip, ContextChipLabel } from "./ContextChip";
import { ContextChipShell } from "./contextChipParts";
import { ForkBotIcon, SidebarBotIcon } from "./ForkBotIcon";
import { TooltipTrigger } from "./ui/tooltip";

const selectForkBotId = (shell: EnvironmentThreadShell | null) => shell?.botId ?? null;

type BotRef = { environmentId: EnvironmentId; botId: string };

export function ForkComposerBotIcon({ environmentId, botId }: BotRef) {
  const bot = useForkBot(environmentId, botId);
  return (
    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-background">
      <ForkBotIcon bot={bot} className="size-3! text-inherit" />
    </span>
  );
}

function ForkBotChipContent(props: BotRef & { title: string; composer?: boolean | undefined }) {
  return (
    <>
      {props.composer ? <ForkComposerBotIcon {...props} /> : <SidebarBotIcon {...props} />}
      <ContextChipLabel dir={textDirection(props.title)}>{props.title}</ContextChipLabel>
      <span className="ms-0.5 text-xs font-normal text-secondary-label">
        <T>Bot</T>
      </span>
    </>
  );
}

/** A thread chip's trigger. For a bot's thread the chip shows the bot instead. */
export function ForkThreadChipTrigger({
  chip,
  render,
  ...props
}: Omit<ComponentProps<typeof TooltipTrigger>, "render"> & {
  readonly chip: ScopedThreadRef & {
    readonly title: string;
    readonly composer?: boolean | undefined;
  };
  readonly render: ReactElement<ComponentProps<typeof ContextChip>>;
}) {
  const gt = useGT();
  const { environmentId, title, composer } = chip;
  const botId = useAtomValue(environmentThreadShells.quietThreadShellAtom(chip), selectForkBotId);
  const shown = botId
    ? cloneElement(
        render,
        { kind: "neutral", "aria-label": gt`Bot, ${{ title }}` },
        <ForkBotChipContent
          environmentId={environmentId}
          botId={botId}
          title={title}
          composer={composer}
        />,
      )
    : render;
  return <TooltipTrigger {...props} render={shown} />;
}

export function ForkThreadPreview({ record, label }: { record: ScopedThreadRef; label: string }) {
  const botId = useAtomValue(environmentThreadShells.quietThreadShellAtom(record), selectForkBotId);
  return botId ? (
    <ContextChip>
      <ForkBotChipContent
        environmentId={record.environmentId}
        botId={botId}
        title={label}
        composer
      />
    </ContextChip>
  ) : (
    <ContextChipShell kind="thread" icon={<MessagesSquareIcon />} label={label} />
  );
}
