import {
  forkInboxEntryId,
  forkInboxTalkId,
  type ForkInboxEntry,
} from "@t3tools/client-runtime/state/fork-inbox-list";
import {
  forkToday,
  forkTodayReply,
  isTodayTab,
  TODAY_TABS,
  type TodayLine,
  type TodayPage as Day,
  type TodayTab,
} from "@t3tools/client-runtime/state/fork-today";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  FolderIcon,
  HistoryIcon,
  HourglassIcon,
  SunIcon,
} from "lucide-react";
import { type ReactNode, useId } from "react";

import { isElectron } from "../../env";
import { cn } from "../../lib/utils";
import {
  inboxThreadRef,
  useForkInbox,
  useForkInboxItem,
  useInboxBots,
} from "../../state/forkInbox";
import { buildThreadRouteParams } from "../../threadRoutes";
import { InboxKindIcon } from "../inbox/InboxFacts";
import { InboxFilePane, useInboxFilePanel } from "../inbox/InboxFilePane";
import { InboxItem, MessageReply } from "../inbox/InboxItem";
import { InboxEntryLine, walkInboxLines } from "../inbox/InboxList";
import { UndoStatus, useInboxUndoKeys } from "../inbox/InboxPage";
import { useInboxActions } from "../inbox/useInboxActions";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { TodayAgenda } from "./TodayAgenda";

const LANE = "mx-auto w-full max-w-[46rem] px-4 sm:px-6";
const CARD = "divide-y overflow-hidden rounded-2xl border bg-card shadow-xs";

interface Selection {
  readonly view?: TodayTab | undefined;
  readonly insight?: string | undefined;
  readonly item?: string | undefined;
}

export function TodayPage({ view = "overview", insight, item }: Selection) {
  const gt = useGT();
  const inbox = useForkInbox();
  const day = forkToday(inbox, view);
  const actions = useInboxActions();
  const navigate = useNavigate();
  useInboxUndoKeys();

  const lines = day.sections.flatMap((section) => section.lines);
  const selected = lines.find((line) => line.id === insight);
  const entry = item
    ? (selected ? selected.entries : lines.flatMap((line) => line.entries)).find(
        (candidate) => forkInboxEntryId(candidate) === item,
      )
    : undefined;
  const panelThread = useInboxFilePanel(entry ? [inboxThreadRef(entry)] : []);
  const back = () =>
    void navigate({
      to: "/bots/today",
      search: entry && selected ? { view, insight: selected.id } : { view },
      replace: true,
    });
  const { source } = day;
  const reply = source && (
    <MessageReply
      key={source.key}
      entry={source}
      bot={gt`Today`}
      actions={actions}
      write={(text) => forkTodayReply(source, text)}
    />
  );

  const hasRail = !!source && (day.schedule.length > 0 || day.upcoming.length > 0);
  return (
    <SidebarInset className="relative h-dvh min-h-0 flex-row overflow-hidden overscroll-y-none">
      <div className="@container/day flex min-h-0 min-w-0 flex-1 flex-col">
        <TodayHeader day={day} view={view} />
        {entry ? (
          <TodayItem key={forkInboxTalkId(entry)} entry={entry} nowMs={inbox.nowMs} back={back} />
        ) : selected ? (
          <TodayInsight line={selected} nowMs={inbox.nowMs} back={back} view={view} />
        ) : (
          <div
            className={cn("flex min-h-0 flex-1 flex-col", hasRail && "@min-[54rem]/day:flex-row")}
          >
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto" key={view}>
              <div className={cn(LANE, "flex flex-col gap-5 py-4 sm:py-6")}>
                <TodayBrief day={day} view={view} />
              </div>
              <div className={cn(LANE, "pb-4 @min-[54rem]/day:hidden")}>
                <TodayAgenda day={day} />
              </div>
            </div>
            {hasRail ? (
              <aside className="flex min-h-0 shrink-0 flex-col px-4 pb-4 @min-[54rem]/day:w-80 @min-[54rem]/day:border-s @min-[54rem]/day:pb-5">
                <div className="mb-5 hidden min-h-0 flex-1 overflow-y-auto pt-6 @min-[54rem]/day:flex">
                  <TodayAgenda day={day} />
                </div>
                {reply}
              </aside>
            ) : (
              reply && <div className={cn(LANE, "pb-5")}>{reply}</div>
            )}
          </div>
        )}
      </div>
      {panelThread && <InboxFilePane thread={panelThread} />}
    </SidebarInset>
  );
}

function TodayHeader({ day, view }: { day: Day; view: TodayTab }) {
  const gt = useGT();
  const navigate = useNavigate();
  const tabs = {
    overview: gt`Overview`,
    people: gt`People`,
    projects: gt`Projects`,
    slipping: gt`Falling behind`,
  };
  const views = (
    <div className="overflow-x-auto [-webkit-app-region:no-drag]">
      <ToggleGroup
        aria-label={gt`Today view`}
        value={[view]}
        onValueChange={([next]) => {
          void navigate({ to: "/bots/today", search: { view: isTodayTab(next) ? next : view } });
        }}
      >
        {TODAY_TABS.map((tab) => (
          <ToggleGroupItem key={tab} value={tab}>
            {tabs[tab]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
  return (
    <>
      <WorkspacePageHeader electron={isElectron} className="@min-[48rem]/day:border-b">
        <SunIcon aria-hidden className="size-4 shrink-0 max-sm:hidden" />
        <h1 className="text-sm font-medium">{gt`Today`}</h1>
        <span className="truncate text-sm text-muted-foreground tabular-nums">{day.date}</span>
        <div className="ms-2 hidden @min-[48rem]/day:block">{views}</div>
        <div className="ms-auto flex min-w-0 items-center [-webkit-app-region:no-drag]">
          <UndoStatus reading={null} />
        </div>
      </WorkspacePageHeader>
      <div className="border-b px-2 pb-2 @min-[48rem]/day:hidden">{views}</div>
    </>
  );
}

function TodayBrief({ day, view }: { day: Day; view: TodayTab }) {
  const gt = useGT();
  const status = {
    loading: gt`Loading today…`,
    unavailable: gt`Could not reach every machine.`,
    empty: gt`No briefing yet.`,
    pending: gt`Waiting for the briefing.`,
    ready: "",
  }[day.state];
  const headline = {
    overview: day.headline,
    people: gt`Who's waiting for you`,
    projects: gt`By project`,
    slipping: gt`Falling behind`,
  }[view];
  return (
    <>
      <header className="flex flex-col gap-1.5">
        {headline && (
          <h2 dir="auto" className="text-xl font-medium tracking-tight wrap-anywhere sm:text-2xl">
            {headline}
          </h2>
        )}
        {view === "overview" && day.summary && (
          <p dir="auto" className="text-base wrap-anywhere text-muted-foreground">
            {day.summary}
          </p>
        )}
        {view === "overview" && day.change && (
          <p className="text-sm wrap-anywhere">
            <span className="me-2 inline-flex items-center gap-1.5 align-middle font-medium text-primary tabular-nums">
              <HistoryIcon aria-hidden className="size-3.5" />
              {day.updated ? gt`Changed at ${{ time: day.updated }}` : gt`Updated`}
            </span>
            <bdi>{day.change}</bdi>
          </p>
        )}
        {status && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            {day.state === "loading" && <Spinner size="xs" />}
            {status}
          </p>
        )}
      </header>
      {view === "people" && day.sections.length > 0 ? (
        <div className={CARD}>
          {day.sections.map(({ title, lines }) => (
            <section key={title} className="grid px-4 py-1 sm:grid-cols-[8rem_1fr] sm:gap-3">
              <h3 dir="auto" className="pt-2 text-sm font-medium wrap-anywhere">
                {title}
              </h3>
              <div className="min-w-0 divide-y">
                {lines.map((line) => (
                  <BriefLine key={line.id} line={line} kind="list" primary={false} view={view} />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        day.sections.map(({ title, kind, lines }) => (
          <section key={title}>
            {title && kind === "list" && view !== "slipping" && (
              <h3 dir="auto" className="mb-1 text-lg font-medium tracking-tight wrap-anywhere">
                {title}
              </h3>
            )}
            <div className={kind === "priority" ? CARD : undefined}>
              {lines.map((line, index) => (
                <BriefLine
                  key={line.id}
                  line={line}
                  kind={kind}
                  primary={kind === "priority" && index === 0}
                  view={view}
                />
              ))}
            </div>
          </section>
        ))
      )}
      {day.state === "ready" && !day.sections.length && view !== "overview" && (
        <p className="text-sm text-muted-foreground">{gt`Nothing here today.`}</p>
      )}
      {day.state !== "ready" && day.state !== "loading" && (
        <div>
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/bots/questions" />}
          >{gt`Open Inbox`}</Button>
        </div>
      )}
    </>
  );
}

function BriefLine({
  line,
  kind,
  primary,
  view,
}: {
  line: TodayLine;
  kind: Day["sections"][number]["kind"];
  primary: boolean;
  view: TodayTab;
}) {
  const gt = useGT();
  const titleId = useId();
  const focus = kind === "focus";
  const first = line.entries[0];
  const count = line.entries.length;
  const thread = line.thread;
  const variant = primary ? "default" : "outline";
  let action: ReactNode;
  if (line.done) {
    action = <span className="text-xs text-success-foreground">{gt`Done`}</span>;
  } else if (count > 1 || (count > 0 && line.missing > 0)) {
    action = (
      <Button
        size="sm"
        variant={variant}
        aria-describedby={titleId}
        render={<Link to="/bots/today" search={{ view, insight: line.id }} />}
      >
        {count === 1 ? gt`Review` : gt`Open ${{ count }} items`}
        <ChevronRightIcon />
      </Button>
    );
  } else if (first) {
    action = (
      <Button
        size="sm"
        variant={variant}
        aria-describedby={titleId}
        render={<Link to="/bots/today" search={{ view, item: forkInboxEntryId(first) }} />}
      >
        {
          {
            task: gt`Open task`,
            question: gt`Review`,
            draft: gt`Read draft`,
            access: gt`Open`,
            date: gt`Review dates`,
          }[line.kind]
        }
      </Button>
    );
  } else if (thread) {
    action = (
      <Button
        size="sm"
        variant={variant}
        aria-describedby={titleId}
        render={
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(inboxThreadRef(thread))}
          />
        }
      >
        {gt`Open thread`}
      </Button>
    );
  } else if (line.missing) {
    action = <span className="text-xs text-muted-foreground">{gt`Unavailable`}</span>;
  }

  return (
    <div
      className={cn("flex items-start gap-3 text-sm", kind === "priority" ? "px-4 py-2.5" : "py-2")}
    >
      <span className="flex h-5 shrink-0 items-center">
        {line.done ? (
          <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
        ) : focus ? (
          <FolderIcon aria-hidden className="size-4 text-muted-foreground" />
        ) : (
          <InboxKindIcon category={first?.category ?? line.kind} via={first?.via} />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-36 flex-1 wrap-anywhere">
          {focus && line.project && (
            <p dir="auto" className="text-xs text-muted-foreground">
              {line.project}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span
              id={titleId}
              dir="auto"
              className={cn(
                line.done ? "text-muted-foreground line-through" : "font-medium",
                focus && "text-lg tracking-tight",
              )}
            >
              {line.title}
            </span>
            {line.due && !line.done && (
              <span className="inline-flex items-center gap-1 text-xs text-destructive-foreground tabular-nums">
                <HourglassIcon aria-hidden className="size-3" />
                {line.due}
              </span>
            )}
          </div>
          {!line.done && !focus && line.why && (
            <p dir="auto" className="mt-0.5 text-muted-foreground">
              {line.why}
            </p>
          )}
        </div>
        {action}
        {!line.done && focus && line.why && (
          <p dir="auto" className="w-full wrap-anywhere text-foreground/80">
            {line.why}
          </p>
        )}
      </div>
    </div>
  );
}

function TodayInsight({
  line,
  nowMs,
  back,
  view,
}: {
  line: TodayLine;
  nowMs: number;
  back: () => void;
  view: TodayTab;
}) {
  const gt = useGT();
  const bots = useInboxBots();
  const navigate = useNavigate();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <section className={cn(LANE, "flex flex-col gap-4 py-5")}>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost-muted" onClick={back}>
            <ArrowLeftIcon />
            {gt`Back to Today`}
          </Button>
          {line.project && (
            <span dir="auto" className="truncate text-sm text-muted-foreground">
              {line.project}
            </span>
          )}
        </div>
        <div>
          <h2 dir="auto" className="text-xl font-medium tracking-tight wrap-anywhere">
            {line.title}
          </h2>
          {line.why && (
            <p dir="auto" className="mt-1 text-sm wrap-anywhere text-muted-foreground">
              {line.why}
            </p>
          )}
        </div>
        {line.done && <p className="text-sm text-success-foreground">{gt`All items settled.`}</p>}
        {line.entries.length > 0 && (
          <div className={cn(CARD, "p-1")} onKeyDown={walkInboxLines}>
            {line.entries.map((entry) => (
              <div key={forkInboxEntryId(entry)}>
                <InboxEntryLine
                  entry={entry}
                  bots={bots}
                  nowMs={nowMs}
                  selected={false}
                  onSelect={() =>
                    void navigate({
                      to: "/bots/today",
                      search: { view, insight: line.id, item: forkInboxEntryId(entry) },
                    })
                  }
                />
              </div>
            ))}
          </div>
        )}
        {line.missing > 0 && (
          <p
            role="status"
            className="text-sm text-muted-foreground"
          >{gt`Some linked items are unavailable.`}</p>
        )}
      </section>
    </div>
  );
}

function TodayItem({
  entry,
  nowMs,
  back,
}: {
  entry: ForkInboxEntry;
  nowMs: number;
  back: () => void;
}) {
  const gt = useGT();
  const detail = useForkInboxItem(entry);
  const bots = useInboxBots();
  const actions = useInboxActions();
  if (detail.error)
    return (
      <div className={cn(LANE, "flex items-center gap-3 py-5")}>
        <Button size="sm" variant="outline" onClick={back}>{gt`Back`}</Button>
        <p role="alert" className="text-sm wrap-anywhere">
          {detail.error}
        </p>
        <Button size="sm" variant="outline" onClick={detail.refresh}>{gt`Try again`}</Button>
      </div>
    );
  return (
    <InboxItem
      entry={entry}
      detail={detail.data}
      bots={bots}
      nowMs={nowMs}
      actions={actions}
      onBack={back}
      onClosed={back}
    />
  );
}
