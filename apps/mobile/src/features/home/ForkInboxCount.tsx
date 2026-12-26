import { useGT } from "gt-react-native";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export function ForkInboxCount({ count, due }: { readonly count: number; readonly due?: boolean }) {
  const gt = useGT();
  return (
    <AppText
      className={cn(
        "rounded-full px-1.5 text-xs font-t3-medium tabular-nums",
        due
          ? "bg-warning-foreground/20 text-warning-foreground"
          : "bg-subtle-strong text-foreground-muted",
      )}
    >
      {gt`Inbox` + " " + count}
    </AppText>
  );
}
