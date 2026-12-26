import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type ForkInboxLess,
  forkInboxUpdateId,
  forkInboxUpdatesPage,
} from "@t3tools/client-runtime/state/fork-inbox-atoms";
import {
  type ForkInboxBriefingEntry,
  forkInboxBriefingHistory,
  forkInboxBriefingId,
  type ForkInboxStop,
  forkInboxStopsAround,
  isForkInboxBriefing,
  matchesForkInboxBriefing,
} from "@t3tools/client-runtime/state/fork-inbox-briefings";
import {
  forkInboxBotKey,
  type ForkInboxEntry,
  forkInboxEntryId,
  type ForkInboxHistoryEntry,
  followForkInboxEntry,
  forkInboxTalkId,
  groupForkInbox,
  type ForkInboxUpdateEntry,
  forkInboxVersionId,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkInboxBriefingHas,
  forkInboxBriefingOf,
  forkInboxBriefingOpen,
  forkInboxUndoesIn,
} from "@t3tools/client-runtime/state/fork-inbox-requests";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { CheckIcon, InboxIcon, SearchIcon, ServerOffIcon, Undo2Icon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useClientSettings } from "../../hooks/useSettings";
import { isEditableFocused } from "../../lib/editableFocus";
import { isMacPlatform } from "../../lib/utils";
import {
  inboxThreadRef,
  useForkInbox,
  useForkInboxHistory,
  useForkInboxItem,
  useForkPastReports,
  useInboxBots,
} from "../../state/forkInbox";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { InboxFilePane, useInboxFilePanel } from "./InboxFilePane";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ClosedDraft, ClosedItem, InboxItem, InboxReportLink, SettledDraft } from "./InboxItem";
import { InboxHistoryList } from "./InboxHistoryList";
import { filterInbox, InboxList } from "./InboxList";
import { InboxPastReports, InboxReport, InboxReports } from "./InboxReports";
import { inboxSession, inboxStayingAtom } from "./inboxSession";
import { InboxUpdates } from "./InboxUpdates";
import { useInboxActions } from "./useInboxActions";
import { useInboxEntryMenu } from "./useInboxEntryMenu";

const groupingSchema = Schema.Literals(["priority", "kind", "bot"]);
type Selection =
  | {
      readonly type: "entry";
      readonly entry: ForkInboxEntry;
      /** The report it was opened from, which comes back once it is closed. */
      readonly from?: ForkInboxBriefingEntry | undefined;
    }
  /** Null shows every update but the one already in the list. */
  | {
      readonly type: "updates";
      readonly only: string | null;
      readonly less: ForkInboxLess | null;
    }
  | { readonly type: "report"; readonly briefing: ForkInboxBriefingEntry };
/** Whose past reports are shown, which one is open, and where Back leads. */
type PastReports = {
  readonly of: ForkInboxBriefingEntry;
  readonly open: ForkInboxBriefingEntry | null;
  readonly from: "queue" | "history";
};

/** ⌘Z takes back the last answer, and leaving the page sends the ones still waiting. */
export function useInboxUndoKeys() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window listeners for undo and page exit, tied to the shared submission buffer while mounted
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
      if (!modifier || event.shiftKey || event.altKey || event.key.toLowerCase() !== "z") return;
      if (event.defaultPrevented || event.repeat || isEditableFocused(event.target)) return;
      if (inboxSession.undoLatest()) event.preventDefault();
    };
    const flush = () => inboxSession.flush();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pagehide", flush);
      flush();
      appAtomRegistry.set(inboxStayingAtom, null);
    };
  }, []);
}

export function UndoStatus({ reading }: { reading: ForkInboxBriefingEntry | null }) {
  const gt = useGT();
  const latest = useAtomValue(inboxSession.stateAtom, (state) => state.pending.at(-1));
  // The report that is open says it itself, beside the question.
  const said = useAtomValue(
    inboxSession.stateAtom,
    (state) => reading !== null && forkInboxUndoesIn(reading, state),
  );
  // An update marked less offers its own Undo, in its row.
  if (!latest || said || latest.kind === "less") return null;
  const text = {
    answer: gt`Answered`,
    dismiss: gt`Dismissed`,
    send: gt`Sending`,
    reply: gt`Reply sent`,
    thread: gt`Thread started`,
    more: gt`More like this`,
    done: gt({ context: "a task the user finished" })`Done`,
  }[latest.kind];
  return (
    <div role="status" className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span dir="auto" className="min-w-0 truncate max-md:sr-only">
        {text} · {latest.label}
      </span>
      <Button
        size="xs"
        variant="outline"
        title={isMacPlatform(navigator.platform) ? "⌘Z" : "Ctrl+Z"}
        onClick={() => inboxSession.undoLatest()}
      >
        <Undo2Icon />
        {gt`Undo`}
      </Button>
    </div>
  );
}

function RetryMachine({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  return (
    <Button size="sm" onClick={() => void retryNow(environmentId)}>
      {gt`Try again`}
    </Button>
  );
}

/** Fork: one list of everything bots need the user for. */
export function InboxPage({ initial }: { initial?: string | undefined }) {
  const gt = useGT();
  const inbox = useForkInbox();
  const setStaying = useAtomSet(inboxStayingAtom);
  const bots = useInboxBots();
  const actions = useInboxActions();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const narrow = useMediaQuery("(max-width: 899px)");
  const [view, setView] = useState<"queue" | "history">("queue");
  const [grouping, setGrouping] = useLocalStorage(
    "t3code:inbox:grouping",
    "priority",
    groupingSchema,
  );
  const [quickOnly, setQuickOnly] = useState(false);
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [past, setPast] = useState<ForkInboxHistoryEntry | null>(null);
  const [pastReports, setPastReports] = useState<PastReports | null>(null);
  const [opened, setOpened] = useState(initial);
  const returned = useAtomValue(inboxSession.stateAtom, (state) => state.returned);
  const [seenReturn, setSeenReturn] = useState(returned);
  useInboxUndoKeys();

  const all = [...inbox.open, ...inbox.bots, ...inbox.snoozed, ...inbox.waiting];
  const count = inbox.open.length;
  const show = (entry: ForkInboxEntry | undefined, from?: ForkInboxBriefingEntry) => {
    setSelection(entry ? { type: "entry", entry, from } : null);
    // An item its bot still has leaves the list once the user moves on.
    setStaying((item) => (item && entry && forkInboxTalkId(entry) === item ? item : null));
  };

  const showReport = (briefing: ForkInboxBriefingEntry) => {
    setStaying(null);
    setSelection({ type: "report", briefing });
  };

  // A link from a thread names the entry to open, which may still be loading.
  const linked = opened === undefined ? undefined : all.find((e) => forkInboxEntryId(e) === opened);
  if (linked) {
    setOpened(undefined);
    show(linked);
  }
  // The most urgent one is open to begin with, where there is room beside the list.
  if (!selection && !narrow && opened === undefined && inbox.open[0]) show(inbox.open[0]);

  const chosen = selection?.type === "entry" ? selection.entry : null;
  const followed = chosen && followForkInboxEntry(all, forkInboxEntryId(chosen), chosen);
  const entry = followed?.entry ?? null;
  if (followed?.remember && followed.remember !== chosen)
    setSelection({ ...selection, type: "entry", entry: followed.remember });
  const detail = useForkInboxItem(view === "queue" ? entry : null);
  const shownItem = detail.data?.item;
  const settled =
    entry &&
    (shownItem?.type === "user_input_request" || shownItem?.type === "comma_draft") &&
    shownItem.forkSettledAs !== undefined
      ? entry
      : null;
  const pastDetail = useForkInboxItem(view === "history" ? past : null);

  /** The next one down opens, a request or a report, and after the last one what is above it. */
  const afterClosing = (closed: ForkInboxStop) => {
    const from = selection?.type === "entry" ? selection.from : undefined;
    if (from) return showReport(from);
    if (narrow) return show(undefined);
    const words = search.trim();
    const shown = filterInbox(inbox.open, bots, { quickOnly, search: words });
    const order = groupForkInbox(shown, grouping, inbox.nowMs).flatMap(({ entries }) => entries);
    const listed = inbox.briefings.filter((briefing) =>
      matchesForkInboxBriefing(briefing, bots.name(forkInboxBotKey(briefing)), words),
    );
    const { previous, next } = forkInboxStopsAround(order, listed, closed);
    const to = next ?? previous;
    if (to && isForkInboxBriefing(to)) showReport(to);
    else show(to);
  };
  const closeIfSelected = (closed: ForkInboxEntry) => {
    if (
      selection?.type === "entry" &&
      entry &&
      forkInboxEntryId(closed) === forkInboxEntryId(entry)
    ) {
      afterClosing(closed);
    }
  };
  const entryMenu = useInboxEntryMenu({ bots, actions, onClosed: closeIfSelected });
  const updates =
    selection?.type === "updates"
      ? forkInboxUpdatesPage(inbox.updates, selection.only, selection.less)
      : null;
  if (updates?.rows.length === 0) show(narrow ? undefined : inbox.open[0]);

  const latestOf = (known: readonly ForkInboxBriefingEntry[], briefing: ForkInboxBriefingEntry) =>
    known.find((other) => forkInboxBriefingId(other) === forkInboxBriefingId(briefing));
  const selected = selection?.type === "report" ? selection.briefing : null;
  // One finished elsewhere, or followed by a newer issue, stays open to read.
  const unread = selected && latestOf(inbox.briefings, selected);
  const report = unread ?? selected;
  const pastRead = useForkPastReports(pastReports && pastReports.of);
  // The newest of the same report is open to begin with, where there is room beside the list.
  const pastReport =
    (pastReports?.open && (latestOf(pastRead.briefings, pastReports.open) ?? pastReports.open)) ??
    (pastReports && !narrow
      ? (pastRead.briefings.find((issue) => issue.report === pastReports.of.report) ??
        pastRead.briefings[0])
      : null) ??
    null;
  const reading = view === "history" ? pastReport : report;
  // What was undone is on screen again. A question answered in a report comes back in the report.
  if (returned !== seenReturn) {
    setSeenReturn(returned);
    const entry = returned && all.find((candidate) => forkInboxVersionId(candidate) === returned);
    const back = inbox.briefings.find((entry) => forkInboxBriefingId(entry) === returned);
    if (entry && !(reading && forkInboxBriefingHas(reading, entry))) show(entry);
    else if (back) showReport(back);
  }
  const showPastReports = (
    of: ForkInboxBriefingEntry,
    from: PastReports["from"],
    open: ForkInboxBriefingEntry | null = null,
  ) => {
    setPastReports({ of, open, from });
    setView("history");
  };
  const openRequest = (asked: ForkInboxEntry) => {
    const from = view === "queue" ? report : null;
    setView("queue");
    show(asked, from ?? undefined);
  };
  /** From a question to the report that names it, wherever that report is by now. */
  const reportLink = (item: typeof detail.data, of: Pick<ForkInboxEntry, "environmentId">) => {
    const named = forkInboxBriefingOf(item, of);
    if (!named) return undefined;
    const open = () => {
      if (!latestOf(inbox.briefings, named)) return showPastReports(named, view, named);
      setView("queue");
      showReport(named);
    };
    return <InboxReportLink report={named.report} onOpen={open} />;
  };
  const finishReport = (briefing: ForkInboxBriefingEntry) => {
    actions.finishBriefing(briefing);
    afterClosing(briefing);
  };

  const paneThread = view === "history" ? (pastReport ?? past) : (report ?? entry);
  const panelThread = useInboxFilePanel(paneThread ? [inboxThreadRef(paneThread)] : []);

  const { pending, unreached } = inbox.reach;
  const empty =
    all.length === 0 &&
    inbox.updates.length === 0 &&
    inbox.briefings.length === 0 &&
    selection === null &&
    view === "queue";
  const onlyReports = inbox.briefings.length > 0 && count === 0 && inbox.updates.length === 0;
  const onBack = narrow ? () => show(undefined) : undefined;
  const unreachedNames = unreached.map(({ label }) => label).join(", ");
  const notice: ReactNode = (inbox.more > 0 || unreached.length > 0) && (
    <div className="flex shrink-0 flex-col gap-1 border-t px-4 py-2 text-xs text-muted-foreground">
      {inbox.more > 0 && <span>{gt`${{ count: inbox.more }} more are not shown.`}</span>}
      {unreached.length > 0 && (
        <span className="flex items-center gap-2">
          <ServerOffIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {gt`Could not reach ${{ machines: unreachedNames }}`}
          </span>
        </span>
      )}
    </div>
  );

  let pane: ReactNode = null;
  if (view === "history" && pastReports) {
    if (pastReport)
      pane = (
        <InboxReport
          key={forkInboxBriefingId(pastReport)}
          briefing={pastReport}
          openRequests={forkInboxBriefingOpen(pastReport, inbox.open)}
          onOpen={openRequest}
          bots={bots}
          nowMs={inbox.nowMs}
          actions={actions}
          onBack={narrow ? () => setPastReports({ ...pastReports, open: null }) : undefined}
        />
      );
  } else if (view === "history") {
    const item = pastDetail.data?.item;
    if (past && item?.type === "user_input_request")
      pane = (
        <ClosedItem
          entry={past}
          item={item}
          bots={bots}
          actions={actions}
          nowMs={inbox.nowMs}
          report={reportLink(pastDetail.data, past)}
          onBack={narrow ? () => setPast(null) : undefined}
        />
      );
    else if (past && item?.type === "comma_draft" && item.forkSettledAs)
      pane = (
        <SettledDraft
          entry={past}
          item={item}
          bots={bots}
          actions={actions}
          onBack={narrow ? () => setPast(null) : undefined}
        />
      );
    else if (past && item?.type === "comma_draft")
      pane = (
        <ClosedDraft
          entry={past}
          item={item}
          bots={bots}
          actions={actions}
          onBack={narrow ? () => setPast(null) : undefined}
        />
      );
  } else if (report)
    pane = (
      <InboxReport
        key={forkInboxBriefingId(report)}
        briefing={report}
        openRequests={forkInboxBriefingOpen(report, inbox.open)}
        onOpen={openRequest}
        bots={bots}
        nowMs={inbox.nowMs}
        actions={actions}
        onBack={onBack}
        onPast={() => showPastReports(report, "queue")}
        onDone={unread ? () => finishReport(report) : undefined}
      />
    );
  else if (updates)
    pane = (
      <InboxUpdates
        page={updates}
        onLess={(change) =>
          setSelection((current) =>
            current?.type === "updates" ? { ...current, less: change(current.less) } : current,
          )
        }
        bots={bots}
        actions={actions}
        onBack={onBack}
      />
    );
  else if (entry)
    pane = (
      <InboxItem
        key={forkInboxTalkId(entry)}
        entry={entry}
        detail={detail.data}
        bots={bots}
        nowMs={inbox.nowMs}
        actions={actions}
        onBack={onBack}
        onClosed={afterClosing}
        onSaid={(item) => setStaying(forkInboxTalkId(item))}
        report={reportLink(detail.data, entry)}
        notice={
          followed?.replaced && (
            <p role="status" className="text-sm text-muted-foreground">
              {gt`${{ bot: bots.name(`${entry.environmentId}\n${entry.botId}`) }} changed this while it was open. This is the current version.`}
            </p>
          )
        }
      />
    );

  const state =
    pending && !unreached.length ? (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner size="xs" />
        {gt`Loading inbox…`}
      </p>
    ) : unreached.length > 0 ? (
      <>
        <h2 className="text-xl font-medium tracking-tight">{gt`Could not be reached`}</h2>
        <ul className="w-full max-w-104 divide-y rounded-2xl border bg-card shadow-xs">
          {unreached.map(({ environmentId, label, reachedAt }) => (
            <li key={environmentId} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <ServerOffIcon aria-hidden className="size-4 shrink-0" />
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                <span className="truncate font-medium">{label}</span>
                {reachedAt !== undefined && (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {gt`Last reached ${{
                      time: formatDayAwareTimestamp(
                        new Date(reachedAt).toISOString(),
                        timestampFormat,
                      ),
                    }}`}
                  </span>
                )}
              </span>
              <RetryMachine environmentId={environmentId} />
            </li>
          ))}
        </ul>
      </>
    ) : (
      <>
        <CheckIcon aria-hidden className="size-6 text-success-foreground" />
        <h2 className="text-xl font-medium tracking-tight">
          {inbox.briefings.length > 0 ? gt`No requests left` : gt`Inbox cleared`}
        </h2>
      </>
    );
  const standing = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-5 p-6">
      {state}
    </div>
  );
  // Nothing open is left, and nothing is open to read.
  if (view === "queue" && pane === null && !narrow && count === 0 && inbox.updates.length === 0)
    pane = standing;

  const reports = (
    <InboxReports
      briefings={inbox.briefings}
      requests={inbox.open}
      bots={bots}
      search={search.trim()}
      selected={report && forkInboxBriefingId(report)}
      onSelect={showReport}
      onContextMenu={entryMenu.openThreadMenu}
      alone={onlyReports}
    />
  );

  const listShown = !narrow || pane === null;
  return (
    <SidebarInset className="relative h-dvh min-h-0 flex-row overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <InboxIcon aria-hidden className="size-4 shrink-0 max-sm:hidden" />
          <h1 className="text-sm font-medium">{gt`Inbox`}</h1>
          {count > 0 && (
            <Badge size="sm" variant="input">
              {count}
            </Badge>
          )}
          <ToggleGroup
            aria-label={gt`Inbox view`}
            value={[view]}
            onValueChange={([next]) => {
              if (next !== "queue" && next !== "history") return;
              setView(next);
              setPastReports(null);
            }}
          >
            <ToggleGroupItem value="queue">
              {gt({ context: "open inbox items" })`Queue`}
            </ToggleGroupItem>
            <ToggleGroupItem value="history">{gt`History`}</ToggleGroupItem>
          </ToggleGroup>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2 [-webkit-app-region:no-drag]">
            <UndoStatus reading={reading} />
            {searching ? (
              <div className="flex w-56 min-w-0 items-center gap-1">
                <Input
                  autoFocus
                  size="sm"
                  type="search"
                  aria-label={gt`Search the Inbox`}
                  placeholder={gt`Search the Inbox`}
                  value={search}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Escape") return;
                    setSearch("");
                    setSearching(false);
                  }}
                />
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Close search`}
                  onClick={() => {
                    setSearch("");
                    setSearching(false);
                  }}
                >
                  <XIcon />
                </Button>
              </div>
            ) : (
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Search the Inbox`}
                onClick={() => setSearching(true)}
              >
                <SearchIcon />
              </Button>
            )}
          </div>
        </WorkspacePageHeader>
        {empty ? (
          standing
        ) : (
          <div className="flex min-h-0 flex-1">
            {listShown && (
              <aside
                className={
                  narrow
                    ? "flex min-h-0 min-w-0 flex-1 flex-col"
                    : "flex min-h-0 w-86 shrink-0 flex-col border-e"
                }
              >
                {view === "history" && pastReports ? (
                  <InboxPastReports
                    {...pastRead}
                    bot={bots.name(forkInboxBotKey(pastReports.of))}
                    nowMs={inbox.nowMs}
                    selected={pastReport && forkInboxBriefingId(pastReport)}
                    onSelect={(open) => setPastReports({ ...pastReports, open })}
                    onBack={() => {
                      setPastReports(null);
                      setView(pastReports.from);
                    }}
                  />
                ) : view === "history" ? (
                  <InboxPast
                    selected={past && forkInboxEntryId(past)}
                    onSelect={setPast}
                    onReport={(briefing) => showPastReports(briefing, "history")}
                    onContextMenu={entryMenu.openThreadMenu}
                    {...{ bots, search, nowMs: inbox.nowMs }}
                  />
                ) : onlyReports && inbox.snoozed.length + inbox.waiting.length === 0 ? (
                  <>
                    {reports}
                    <div className="flex-1" />
                    {notice}
                  </>
                ) : (
                  <InboxList
                    inbox={inbox}
                    bots={bots}
                    search={search.trim()}
                    quickOnly={quickOnly}
                    onQuickOnly={setQuickOnly}
                    grouping={grouping}
                    onGrouping={setGrouping}
                    settled={settled}
                    selected={selection?.type === "entry" && entry ? forkInboxEntryId(entry) : null}
                    onSelect={(chosenEntry) => show(chosenEntry)}
                    updates={inbox.updates}
                    updatesOpen={selection?.type === "updates"}
                    onUpdates={(update: ForkInboxUpdateEntry | null) => {
                      setStaying(null);
                      setSelection({
                        type: "updates",
                        only: update && forkInboxUpdateId(update),
                        less: null,
                      });
                    }}
                    onWake={(sleeping) => void actions.wake(sleeping)}
                    onTakeBack={(taken) => void actions.takeBack(taken)}
                    onEntryContextMenu={entryMenu.openEntryMenu}
                    onUpdateContextMenu={entryMenu.openThreadMenu}
                    notice={notice}
                    reports={reports}
                  />
                )}
              </aside>
            )}
            {pane}
          </div>
        )}
      </div>
      {panelThread && <InboxFilePane thread={panelThread} />}
    </SidebarInset>
  );
}

/** Mounted only while shown, so the history is read when someone looks at it. */
function InboxPast({
  onReport,
  ...props
}: Omit<Parameters<typeof InboxHistoryList>[0], "rows" | "pending"> & {
  /** Opens a finished report, among the past ones of its bot. */
  onReport: (briefing: ForkInboxBriefingEntry) => void;
}) {
  const { rows, briefings, pending } = useForkInboxHistory();
  const reports = briefings.map(forkInboxBriefingHistory);
  return (
    <InboxHistoryList
      {...props}
      search={props.search.trim()}
      rows={[...rows, ...reports].toSorted((a, b) => b.closedAt.localeCompare(a.closedAt))}
      pending={pending}
      onSelect={(row) => {
        const briefing = briefings[reports.indexOf(row)];
        if (briefing) onReport(briefing);
        else props.onSelect(row);
      }}
    />
  );
}
