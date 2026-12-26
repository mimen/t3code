import logoDark from "../../../../assets/sprout/logo-dark.svg";
import logoLight from "../../../../assets/sprout/logo-light.svg";
import mark from "../../../../assets/sprout/mark.svg";
import icon from "../../../../assets/sprout/icon.svg";

import { FORK_IDENTITY } from "../../../../scripts/lib/fork-identity";
import { cn } from "../lib/utils";

export function SproutSidebarBrand() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-sm font-medium">
      <img className="size-5" src={mark} alt="" />
      {FORK_IDENTITY.productName}
    </span>
  );
}

export function SproutBrand({ className }: { className?: string }) {
  return (
    <span
      className={cn("inline-flex aspect-[1014/188] shrink-0", className)}
      role="img"
      aria-label={FORK_IDENTITY.productName}
    >
      <img className="size-full dark:hidden" src={logoLight} alt="" />
      <img className="size-full light:hidden" src={logoDark} alt="" />
    </span>
  );
}

export function SproutIcon({ className }: { className: string }) {
  return <img className={className} src={icon} alt="" />;
}
