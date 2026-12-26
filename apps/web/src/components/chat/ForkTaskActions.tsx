import { useGT } from "gt-react";
import { CheckIcon, PlusIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Group, GroupSeparator } from "../ui/group";

export function ForkTaskActions({
  reply,
  disabled,
  size,
  onSubmit,
}: {
  reply: boolean;
  disabled: boolean;
  size: "xs" | "sm-touch";
  onSubmit: (done: boolean) => void;
}) {
  const gt = useGT();
  return reply ? (
    <Group aria-label={gt`Reply to agent`}>
      <Button
        type="button"
        size={size}
        disabled={disabled}
        onClick={() => onSubmit(false)}
      >{gt`Reply`}</Button>
      <GroupSeparator />
      <Button
        type="button"
        size={size}
        disabled={disabled}
        onClick={() => onSubmit(true)}
        aria-label={gt`Reply & mark done`}
        title={gt`Reply & mark done`}
      >
        <span className="inline-flex min-w-8 items-center justify-center gap-1">
          <PlusIcon className="size-3" />
          <CheckIcon className="size-4" />
        </span>
      </Button>
    </Group>
  ) : (
    <Button
      type="button"
      size={size}
      disabled={disabled}
      onClick={() => onSubmit(true)}
    >{gt`Done`}</Button>
  );
}
