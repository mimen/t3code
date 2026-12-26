import { forkInboxKind } from "@t3tools/client-runtime/state/thread-requests";
import { ForkInboxJump, ForkInboxWorkLink } from "./ForkInboxJump"; // fork: inbox
import { ForkRequestIcon } from "./ForkRequestIdentity";
import { CircleCheckIcon, CircleMinusIcon, HistoryIcon, ChevronDownIcon } from "lucide-react";
import { forkInboxHistory } from "@t3tools/contracts/forkInbox";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { use } from "react";
import { useGT } from "gt-react";
import { forkInboxAuthor } from "@t3tools/client-runtime/work-log/thread-feed";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import * as DateTime from "effect/DateTime";
import ChatMarkdown from "../ChatMarkdown";
import { TimelineRowCtx } from "./timelineRowContext";
import { ThreadFindTimelineContext } from "./ThreadFindProvider";

export function ForkInboxHistory({
  item,
  children,
}: {
  item: OrchestrationV2TurnItem;
  children: React.ReactNode;
}) {
  const gt = useGT();
  const { threadRef, workspaceRoot, timestampFormat, onToggleWorkEntry } = use(TimelineRowCtx);
  const find = use(ThreadFindTimelineContext);
  const record = forkInboxHistory(item);
  if (!record) return null;
  const question = item.type === "user_input_request" ? item.questions[0] : undefined;
  const status =
    item.status === "waiting"
      ? gt`Open`
      : item.status === "cancelled"
        ? record.reason
          ? gt`Withdrawn`
          : gt`Dismissed`
        : gt`Answered`;
  const stamp = (version: number | undefined, author: typeof record.author) =>
    [
      version && "v" + version,
      forkInboxAuthor(author),
      author && formatDayAwareTimestamp(author.at, timestampFormat),
    ]
      .filter(Boolean)
      .join(" · ");
  const searching = find?.activeFindMatch?.entryId === item.id;
  const hasAnswer = Boolean(record.answer);
  const subject = record.topic ?? record.detailTitle;
  return (
    <details
      key={find?.activeFindMatch?.entryId === item.id ? "match" : "normal"}
      open={find?.activeFindMatch?.entryId === item.id}
      className="group/decision my-1 text-sm"
    >
      <summary
        className="-mx-1.5 flex w-fit max-w-full cursor-pointer list-none items-center gap-2 rounded-lg px-1.5 py-1.5 text-muted-foreground hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
        onClick={() => onToggleWorkEntry(item.id)}
        aria-label={[status, record.question, record.answer].filter(Boolean).join(". ")}
      >
        <span className="flex min-w-0 items-center gap-x-4 gap-y-1.5 group-open/decision:flex-col group-open/decision:items-start">
          <span className="flex min-w-0 items-start gap-2">
            {item.status === "waiting" || hasAnswer ? (
              <ForkRequestIcon
                kind={question ? forkInboxKind({ questions: [question] }) : "question"}
              />
            ) : (
              <CircleMinusIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
            )}
            <span
              className="line-clamp-1 wrap-anywhere font-medium text-foreground group-open/decision:line-clamp-none"
              data-thread-find-text="true"
            >
              {record.question}
            </span>
          </span>
          {hasAnswer ? (
            <span className="flex min-w-24 items-start gap-2">
              <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
              <span
                data-thread-find-text="true"
                className="line-clamp-1 whitespace-pre-wrap wrap-anywhere text-foreground group-open/decision:line-clamp-none"
              >
                {record.answer}
              </span>
            </span>
          ) : item.status === "cancelled" ? (
            <span className="shrink-0 text-xs group-open/decision:ms-6">{status}</span>
          ) : null}
        </span>
      </summary>
      <div className="mb-3 ms-6 space-y-3 pt-2 text-muted-foreground">
        {record.reason && <p data-thread-find-text="true">{record.reason}</p>}
        {record.work && (
          <ForkInboxWorkLink work={record.work} local={threadRef?.threadId === item.threadId} />
        )}
        {children}
        <details className="group/history" open={searching || !hasAnswer}>
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 py-1 text-xs hover:text-foreground [&::-webkit-details-marker]:hidden">
            <HistoryIcon aria-hidden className="size-3.5" />
            {gt`Details and history`}
            <ChevronDownIcon aria-hidden className="size-3 group-open/history:rotate-180" />
          </summary>
          <div className="mt-2 space-y-4 border-s ps-4">
            {record.revisions.map(({ lines, id, version, author }) => (
              <section key={id} className="space-y-1">
                <p className="text-xs tabular-nums">{stamp(version, author)}</p>
                <p data-thread-find-text="true" className="whitespace-pre-wrap wrap-anywhere">
                  {lines.join("\n")}
                </p>
              </section>
            ))}
            <section className="space-y-1.5">
              {record.author && (
                <p className="text-xs tabular-nums">{stamp(record.version, record.author)}</p>
              )}
              {subject && subject !== record.question && (
                <p className="font-medium text-foreground" data-thread-find-text="true">
                  {subject}
                </p>
              )}
              <div data-thread-find-text="true">
                <ChatMarkdown
                  text={record.context}
                  cwd={workspaceRoot}
                  threadRef={threadRef ?? undefined}
                />
              </div>
              {record.options.length > 0 && (
                <p className="pt-1 text-xs font-medium">{gt`Options`}</p>
              )}
              {record.options.map((option) => (
                <p key={option} data-thread-find-text="true">
                  {option}
                </p>
              ))}
            </section>
            {hasAnswer ? (
              <ForkInboxJump
                id={item.id}
                completedAt={item.completedAt && DateTime.formatIso(item.completedAt)}
              />
            ) : (
              item.completedAt && (
                <p className="text-xs">
                  {status} ·{" "}
                  {formatDayAwareTimestamp(DateTime.formatIso(item.completedAt), timestampFormat)}
                </p>
              )
            )}
            {record.work && (
              <p className="text-xs">
                {gt`Follow-up`} · {forkInboxAuthor(record.work)} ·{" "}
                {formatDayAwareTimestamp(record.work.at, timestampFormat)}
              </p>
            )}
          </div>
        </details>
      </div>
    </details>
  );
}
