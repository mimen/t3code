import { forkInboxTone } from "@t3tools/client-runtime/state/fork-inbox-list";
import { FORK_INBOX_KIND_COLORS } from "@t3tools/client-runtime/state/fork-inbox-phone";
import {
  forkInboxDueLabel,
  forkInboxKindLabels,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import { forkBotItemDueMs } from "@t3tools/contracts/forkBots";
import type { ForkInboxFacts } from "@t3tools/contracts/forkInboxFacts";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";

import { useFormattingLocale, useMessages } from "../../i18n/messages.ts";
import { Icon } from "../../ui/Icon.tsx";
import { useTheme } from "../../ui/theme.ts";
import { ServiceIcon } from "../thread/CommaDraftCard.tsx";

const KINDS: Record<string, string> = {
  decision: "questionmark.circle",
  message: "paperplane",
  date: "calendar",
  code: "pull-request",
  command: "apple.terminal",
  access: "key",
  review: "eye",
  task: "checkmark.square",
};

/** What kind of request it is. A message shows the app it goes out through. */
export function InboxKindIcon(props: {
  readonly category: string;
  readonly via?: string | undefined;
}) {
  const theme = useTheme();
  if (props.via === "imessage" || props.via === "gmail" || props.via === "slack")
    return <ServiceIcon platform={props.via} size={18} />;
  const kind = KINDS[props.category] ? props.category : "decision";
  return (
    <Icon
      name={KINDS[kind]!}
      size={kind === "review" ? 20 : 18}
      color={FORK_INBOX_KIND_COLORS[kind]![theme.appearance === "dark" ? 1 : 0]}
    />
  );
}

export const useInboxKinds = () => forkInboxKindLabels(useMessages());

export function useInboxTime() {
  const locale = useFormattingLocale();
  return (iso: string) =>
    new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

export function InboxDue(props: {
  readonly due: string;
  readonly nowMs: number;
  /** Under the title, with room for the day and the time. */
  readonly full?: boolean;
  /** Closed because the date passed. */
  readonly expired?: boolean;
}) {
  const m = useMessages();
  const theme = useTheme();
  const locale = useFormattingLocale();
  const { due, nowMs, full } = props;
  const date = forkInboxDueLabel(due, { nowMs, full, locale, formatTime: useInboxTime(), m });
  const tone = forkInboxTone(due, nowMs);
  const color = { late: theme.danger, soon: theme.warningForeground, far: theme.muted }[tone];
  const wasDue =
    full && tone === "late" && forkBotItemDueMs(due) < nowMs && date !== m(msg("Today"));
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Icon name="hourglass" size={12} color={color} />
      <Text fontSize={14} {...(full ? { fontWeight: "medium" as const } : {})} color={color}>
        {props.expired ? m(msg`Expired ${{ date }}`) : wasDue ? m(msg`Was due ${{ date }}`) : date}
      </Text>
    </View>
  );
}

export function InboxQuick(props: { readonly label?: boolean }) {
  const m = useMessages();
  const theme = useTheme();
  return (
    <View layout={{ height: 19, flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Icon name="bolt.fill" size={12} color={theme.foreground} opacity={0.7} />
      {props.label ? (
        <Text fontSize={14} color={theme.muted}>
          {m(msg("Quick"))}
        </Text>
      ) : null}
    </View>
  );
}

export function InboxWaiting(props: {
  readonly waiting: NonNullable<ForkInboxFacts["waiting"]>;
  readonly full?: boolean;
}) {
  const theme = useTheme();
  const { who } = props.waiting;
  return (
    <View layout={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Icon name="person" size={13} color={theme.muted} />
      <Text fontSize={14} color={theme.muted} numberOfLines={1} layout={{ flexShrink: 1 }}>
        {props.full ? who : (who.split(" ")[0] ?? who)}
      </Text>
    </View>
  );
}

/** The facts under an item's title. */
export function InboxFactLine(props: {
  readonly due: string | undefined;
  readonly facts: Pick<ForkInboxFacts, "afterDue" | "waiting" | "quick"> | undefined;
  readonly nowMs: number;
  readonly expired?: boolean;
}) {
  const theme = useTheme();
  const { due, facts, nowMs } = props;
  if (!due && !facts?.waiting && !facts?.quick) return null;
  return (
    <View
      layout={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: 16,
        rowGap: 2,
      }}
    >
      {due ? <InboxDue full due={due} nowMs={nowMs} expired={props.expired === true} /> : null}
      {due && facts?.afterDue ? (
        <Text fontSize={14} color={theme.muted} layout={{ flexShrink: 1 }}>
          {facts.afterDue}
        </Text>
      ) : null}
      {facts?.waiting ? <InboxWaiting full waiting={facts.waiting} /> : null}
      {facts?.quick ? <InboxQuick label /> : null}
    </View>
  );
}
