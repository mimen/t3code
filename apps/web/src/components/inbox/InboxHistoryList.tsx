import { LegendList } from "@legendapp/list/react";
import {
  forkInboxBotKey,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
  matchesForkInboxSearch,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxHistoryDays,
  forkInboxOutcomeLabels,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import { useGT, useLocale, useMessages } from "gt-react";
import {
  CircleCheckIcon,
  CircleMinusIcon,
  FileTextIcon,
  HourglassIcon,
  SendIcon,
} from "lucide-react";
import type { MouseEvent } from "react";

import type { useInboxBots } from "../../state/forkInbox";
import { InboxKindIcon } from "./InboxFacts";
import { InboxHeading, InboxLine, walkInboxLines } from "./InboxList";

const ICONS = {
  check: CircleCheckIcon,
  minus: CircleMinusIcon,
  hourglass: HourglassIcon,
  send: SendIcon,
};
const TONES = {
  done: "text-success-foreground",
  quiet: "text-muted-foreground",
  late: "text-destructive-foreground",
};

/** What closed lately, newest first, under the day it closed. */
export function InboxHistoryList(props: {
  rows: readonly ForkInboxHistoryEntry[];
  pending: boolean;
  bots: ReturnType<typeof useInboxBots>;
  nowMs: number;
  search: string;
  selected: string | null;
  onSelect: (entry: ForkInboxHistoryEntry) => void;
  onContextMenu?:
    | ((entry: ForkInboxHistoryEntry, event: MouseEvent<HTMLButtonElement>) => void)
    | undefined;
}) {
  const { bots, nowMs } = props;
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const outcomeOf = forkInboxOutcomeLabels(m);
  const rows = props.rows.filter(
    (row) =>
      props.search === "" ||
      matchesForkInboxSearch(row, bots.name(forkInboxBotKey(row)), props.search),
  );
  const lines = forkInboxHistoryDays(rows, { nowMs, locale, m }).flatMap(({ day, entries }) => [
    { id: `day:${day}`, day, count: entries.length },
    ...entries.map((entry) => ({ id: forkInboxEntryId(entry), entry })),
  ]);
  if (lines.length === 0)
    return (
      <p role="status" className="p-5 text-sm text-muted-foreground">
        {props.pending ? gt`Loading history…` : gt`Nothing closed yet.`}
      </p>
    );
  return (
    <div className="min-h-0 flex-1 px-2 pt-2" onKeyDown={walkInboxLines}>
      <LegendList
        data={lines}
        keyExtractor={(line) => line.id}
        extraData={props.selected}
        estimatedItemSize={48}
        className="h-full"
        renderItem={({ item: line }) => {
          if (!("entry" in line)) return <InboxHeading label={line.day} count={line.count} />;
          const { entry } = line;
          const { label, icon, tone } = outcomeOf(entry.outcome);
          const Icon = ICONS[icon];
          return (
            <InboxLine
              icon={
                entry.type === "report" ? (
                  <FileTextIcon aria-hidden className="size-4" />
                ) : (
                  <InboxKindIcon category={entry.category} via={entry.via} />
                )
              }
              title={entry.title}
              bot={bots.name(forkInboxBotKey(entry))}
              selected={line.id === props.selected}
              end={
                <span className={`inline-flex items-center gap-1 ${TONES[tone]}`}>
                  <Icon aria-hidden className="size-3" />
                  {label}
                </span>
              }
              onClick={() => props.onSelect(entry)}
              onContextMenu={
                props.onContextMenu ? (event) => props.onContextMenu!(entry, event) : undefined
              }
            />
          );
        }}
      />
    </div>
  );
}
