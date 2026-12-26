import { forkInboxTone } from "@t3tools/client-runtime/state/fork-inbox-list";
import { FORK_INBOX_KIND_COLORS } from "@t3tools/client-runtime/state/fork-inbox-phone";
import {
  forkInboxDueLabel,
  forkInboxKindLabels,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import { forkBotItemDueMs } from "@t3tools/contracts/forkBots";
import type { ForkInboxFacts } from "@t3tools/contracts/forkInboxFacts";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import { View } from "react-native";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { cn } from "../../lib/cn";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { CommaServiceIcon } from "../threads/CommaDraftCard";

const KINDS: Record<string, AppSymbolName> = {
  decision: "questionmark.circle",
  message: "paperplane",
  date: "calendar",
  code: PullRequestGlyph.pullRequest,
  command: "apple.terminal",
  access: "key",
  review: "eye",
  task: "checkmark.square",
};

/** What kind of request it is. A message shows the app it goes out through. */
export function InboxKindIcon(props: {
  readonly category: string;
  readonly via?: string | undefined;
  readonly size?: number;
}) {
  const { colorScheme } = useControlTheme();
  const size = props.size ?? 18;
  if (props.via === "imessage" || props.via === "gmail" || props.via === "slack")
    return <CommaServiceIcon platform={props.via} size={size} />;
  const kind = KINDS[props.category] ? props.category : "decision";
  return (
    <SymbolView
      name={KINDS[kind]!}
      size={kind === "review" ? size + 2 : size}
      weight="medium"
      tintColor={FORK_INBOX_KIND_COLORS[kind]![colorScheme === "dark" ? 1 : 0]}
    />
  );
}

export function InboxReportIcon() {
  return (
    <SymbolView name="doc.text" size={18} weight="medium" tintColorClassName="accent-icon-muted" />
  );
}

/** "2 requests", for what a report has open. */
export function useInboxRequestCount() {
  const gt = useGT();
  return (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} request`, other: part`${{ count }} requests` })}`;
}

export const useInboxKinds = () => forkInboxKindLabels(useMessages());

export function useInboxTime() {
  const locale = useLocale();
  return (iso: string) =>
    new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

const TONES = {
  late: ["text-danger-foreground", "accent-danger-foreground"],
  soon: ["text-warning-foreground", "accent-warning-foreground"],
  far: ["text-foreground-muted", "accent-foreground-muted"],
} as const;

export function InboxDue(props: {
  readonly due: string;
  readonly nowMs: number;
  /** Under the title, with room for the day and the time. */
  readonly full?: boolean;
  /** Closed because the date passed. */
  readonly expired?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { due, nowMs, full } = props;
  const date = forkInboxDueLabel(due, { nowMs, full, locale, formatTime: useInboxTime(), m });
  const passed = forkBotItemDueMs(due) < nowMs;
  const [text, accent] = TONES[forkInboxTone(due, nowMs)];
  return (
    <View className="flex-row items-center gap-1">
      <SymbolView name="hourglass" size={12} weight="medium" tintColorClassName={accent} />
      <AppText textRole="footnote" className={cn("tabular-nums", full && "font-t3-medium", text)}>
        {props.expired
          ? gt`Expired ${{ date }}`
          : full && passed && forkInboxTone(due, nowMs) === "late" && date !== gt`Today`
            ? gt`Was due ${{ date }}`
            : date}
      </AppText>
    </View>
  );
}

export function InboxQuick(props: { readonly label?: boolean }) {
  const gt = useGT();
  return (
    <View
      accessible
      accessibilityLabel={gt`Quick`}
      className="h-[19px] flex-row items-center gap-1.5"
    >
      <View className="opacity-70">
        <SymbolView name="bolt.fill" size={12} tintColorClassName="accent-foreground" />
      </View>
      {props.label ? (
        <AppText textRole="footnote" className="text-foreground-muted">{gt`Quick`}</AppText>
      ) : null}
    </View>
  );
}

export function InboxWaiting(props: {
  readonly waiting: NonNullable<ForkInboxFacts["waiting"]>;
  readonly full?: boolean;
}) {
  const { who } = props.waiting;
  return (
    <View className="shrink flex-row items-center gap-1">
      <SymbolView
        name="person"
        size={13}
        weight="medium"
        tintColorClassName="accent-foreground-muted"
      />
      <AppText textRole="footnote" numberOfLines={1} className="shrink text-foreground-muted">
        {props.full ? who : who.split(" ")[0]}
      </AppText>
    </View>
  );
}

/** The facts under an item's title. */
export function InboxFactLine(props: {
  readonly due: string | undefined;
  readonly facts: Pick<ForkInboxFacts, "afterDue" | "waiting" | "quick"> | undefined;
  readonly nowMs: number;
  readonly expired?: boolean;
  /** The date itself is beside the title. */
  readonly dated?: boolean;
}) {
  const { due, facts, nowMs, dated } = props;
  if (!(dated ? facts?.afterDue : due) && !facts?.waiting && !facts?.quick) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-x-4 gap-y-0.5">
      {due ? (
        <View className="flex-row flex-wrap items-center gap-x-2">
          {dated ? null : (
            <InboxDue full due={due} nowMs={nowMs} expired={props.expired === true} />
          )}
          {facts?.afterDue ? (
            <AppText textRole="footnote" className="text-foreground-muted">
              {facts.afterDue}
            </AppText>
          ) : null}
        </View>
      ) : null}
      {facts?.waiting ? <InboxWaiting full waiting={facts.waiting} /> : null}
      {facts?.quick ? <InboxQuick label /> : null}
    </View>
  );
}
