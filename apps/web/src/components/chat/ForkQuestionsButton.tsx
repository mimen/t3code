import { forkQuestionsPrompt, forkSqueezePrompt } from "@t3tools/client-runtime/state/fork-bots";
import { useGT } from "gt-react";
import { DoorOpenIcon, DropletIcon, MessageCircleQuestionIcon } from "lucide-react";

import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function ForkQuestionsButton(props: {
  readonly bot: boolean;
  readonly disabled: boolean;
  readonly showSqueeze: boolean;
  readonly onSend: (command: string) => void;
}) {
  const gt = useGT();
  const command = forkQuestionsPrompt(props.bot ? "bot" : null);
  const label = props.bot
    ? gt`Start a session with this bot (${{ command }})`
    : gt`Work through my questions (${{ command }})`;
  const shortcut = (text: string, title: string, Icon: typeof DoorOpenIcon) => (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={props.disabled}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => props.onSend(text)}
            aria-label={title}
          />
        }
      >
        <Icon />
      </TooltipTrigger>
      <TooltipPopup>
        {props.disabled ? gt`${{ title }}. Clear the draft first.` : title}
      </TooltipPopup>
    </Tooltip>
  );
  return (
    <>
      {shortcut(command, label, props.bot ? DoorOpenIcon : MessageCircleQuestionIcon)}
      {props.showSqueeze
        ? shortcut(
            forkSqueezePrompt,
            gt`Find what’s still worth pursuing (${{ command: forkSqueezePrompt }})`,
            DropletIcon,
          )
        : null}
    </>
  );
}
