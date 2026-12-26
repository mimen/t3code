import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Button } from "../ui/button";
import {
  CheckIcon,
  CircleHelpIcon,
  CopyIcon,
  EllipsisIcon,
  KeyRoundIcon,
  SquareCheckIcon,
} from "lucide-react";
import { useGT, useMessages, msg } from "gt-react";
import { useRef } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { showAnchoredCopyErrorToast } from "../ui/anchoredCopyToast";
import { useForkInputColor } from "./forkInputColor";

export type RequestKind = "question" | "task" | "auth";
export function ForkRequestIcon({
  kind,
  className: style = "mt-0.5 size-4 shrink-0",
}: {
  kind: RequestKind;
  className?: string;
}) {
  const question = useForkInputColor();
  if (kind === "auth") return <KeyRoundIcon aria-hidden className={style + " text-amber-500"} />;
  if (kind === "task") return <SquareCheckIcon aria-hidden className={style + " text-red-500"} />;
  return <CircleHelpIcon aria-hidden className={`${style} ${question}`} />;
}
export function ForkRequestId({
  id,
  compact = false,
  children,
}: {
  id: string;
  compact?: boolean;
  children?: React.ReactNode;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: (error) => showAnchoredCopyErrorToast(ref, error, resolve),
  });
  const label = isCopied ? gt`Copied` : resolve(msg("Copy ID"));
  const phone = useMediaQuery("(max-width: 767px)");
  if (phone)
    return (
      <Menu>
        <MenuTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              ref={ref}
              aria-label={gt`More actions`}
            />
          }
        >
          {isCopied ? <CheckIcon /> : <EllipsisIcon />}
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => void copyToClipboard(id, undefined)}>
            <CopyIcon />
            {label}
          </MenuItem>
          {children}
        </MenuPopup>
      </Menu>
    );
  const Icon = isCopied ? CheckIcon : CopyIcon;
  return (
    <SharedTooltipTrigger
      label={label + " · " + id}
      render={
        <button
          type="button"
          ref={ref}
          aria-label={label + " " + id}
          className="ms-auto inline-flex min-h-6 shrink-0 items-center gap-1 rounded px-1 text-2xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => void copyToClipboard(id, undefined)}
        >
          {!compact && (
            <span className="hidden font-mono md:inline">
              {id.length > 18 ? "…" + id.slice(-10) : id}
            </span>
          )}
          <Icon aria-hidden className="size-3" />
        </button>
      }
    />
  );
}
