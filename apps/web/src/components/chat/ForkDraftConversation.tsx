import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ForkBotDraft } from "@t3tools/contracts/forkBotQuestions";
import type {
  ForkCommaDraftHistoryResult,
  ForkCommaDraftVersion,
} from "@t3tools/contracts/forkCommaDrafts";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  PaperclipIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { observeIntersection } from "../../lib/observeIntersection";
import { observeResize } from "../../lib/observeResize";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";

export type ForkConversationDraft = Pick<
  ForkBotDraft,
  "threadId" | "turnItemId" | "platform" | "version" | "moved"
> & {
  readonly environmentId: EnvironmentId;
};

export function ForkDraftConversation({ draft }: { readonly draft: ForkConversationDraft }) {
  const allowed = useAtomValue(
    serverEnvironment.getCommaDraftHistory.permissionAtom(draft.environmentId),
  );
  if (!allowed || !draft.version) return null;
  return (
    <Conversation
      key={JSON.stringify([
        draft.environmentId,
        draft.threadId,
        draft.turnItemId,
        draft.version.draftId,
        draft.version.draftUpdatedAt,
      ])}
      draft={draft}
      expected={draft.version}
    />
  );
}

function mergePage(
  current: ForkCommaDraftHistoryResult | undefined,
  page: ForkCommaDraftHistoryResult,
  earlier: boolean,
) {
  if (!current) return page;
  const oldest = earlier ? page : current;
  const newest = earlier ? current : page;
  const overlap = oldest.messages.findIndex((message) => message.id === newest.messages[0]?.id);
  if (!earlier && (overlap <= 0 || !page.nextCursor)) return page;
  return {
    ...oldest,
    messages: [...oldest.messages.slice(0, overlap < 0 ? undefined : overlap), ...newest.messages],
  };
}

function Conversation({
  draft,
  expected,
}: {
  readonly draft: ForkConversationDraft;
  readonly expected: ForkCommaDraftVersion;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestamp = useClientSettings((settings) => settings.timestampFormat);
  const view = useOwnerWindow();
  const [open, setOpen] = useState(draft.platform !== "gmail");
  const [large, setLarge] = useState(false);
  const [visible, setVisible] = useState(false);
  const [history, setHistory] = useState<ForkCommaDraftHistoryResult>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const anchor = useRef<number | null>(null);
  const pinned = useRef(true);
  const list = useRef<HTMLOListElement>(null);
  const request = useRef<AbortController | null>(null);
  const read = useAtomCommand(serverEnvironment.getCommaDraftHistory, { reportFailure: false });
  const load = useStableCallback(async (cursor?: string) => {
    if (request.current || view.document.hidden) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    const result = await read(
      {
        environmentId: draft.environmentId,
        input: {
          threadId: draft.threadId,
          turnItemId: draft.turnItemId,
          expected,
          ...(cursor ? { cursor } : {}),
        },
      },
      { signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    request.current = null;
    setBusy(false);
    setFailed(result._tag !== "Success");
    if (result._tag !== "Success") return;
    const el = scroller.current;
    anchor.current =
      !el || el.scrollHeight - el.clientHeight - el.scrollTop < 4
        ? null
        : el.scrollTop - (cursor ? el.scrollHeight : 0);
    setHistory((prev) => mergePage(prev, result.value, !!cursor));
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only visible conversations subscribe to the Comma feed.
  useEffect(() => {
    if (!visible) return;
    const refresh = () => void load();
    // A folded email thread loads once too. The read also has the server check the draft with Comma.
    refresh();
    if (!open) return;
    const timer = view.setInterval(refresh, 30_000);
    view.document.addEventListener("visibilitychange", refresh);
    return () => {
      view.clearInterval(timer);
      view.document.removeEventListener("visibilitychange", refresh);
      request.current?.abort();
      request.current = null;
    };
  }, [load, open, visible, view]);

  const movedAt = draft.moved?.at;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the card just said somebody wrote, so their message has to be here
  useEffect(() => {
    if (movedAt !== undefined && open && visible) void load();
  }, [load, movedAt, open, visible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain the reading position when earlier messages are inserted.
  useLayoutEffect(() => {
    const el = scroller.current;
    const rows = list.current;
    if (!el || !rows || !open || !history) return;
    const size = () => {
      const start = rows.children[Math.max(0, rows.children.length - 2)];
      if (!start) return;

      const height = rows.getBoundingClientRect().bottom - start.getBoundingClientRect().top;
      el.style.setProperty("--exchange", Math.ceil(height) + "px");
      if (pinned.current) el.scrollTop = el.scrollHeight;
    };
    size();

    const y = anchor.current;
    el.scrollTop = y === null ? el.scrollHeight : y < 0 ? el.scrollHeight + y : y;
    return observeResize([rows, el], size);
  }, [history, open]);

  const chat = draft.platform !== "gmail";
  const resize = large ? gt`Shrink conversation` : gt`Expand conversation`;
  return (
    <div
      className="min-w-0"
      ref={(node) =>
        node ? observeIntersection(node, (entry) => setVisible(entry.isIntersecting)) : undefined
      }
    >
      <div className="flex items-center justify-between">
        <Button
          size="xs"
          variant="ghost-muted"
          aria-expanded={open}
          onClick={() => {
            anchor.current = null;
            setOpen(!open);
          }}
        >
          <ChevronDownIcon className={open ? undefined : "-rotate-90"} aria-hidden />
          <T>Conversation</T>
        </Button>
        {open && (
          <div className="flex items-center gap-1">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              title={gt`Refresh`}
              aria-label={gt`Refresh`}
              disabled={busy}
              onClick={() => void load()}
            >
              <RefreshCwIcon aria-hidden />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              title={resize}
              aria-label={resize}
              onClick={() => {
                const el = scroller.current;
                if (el) {
                  const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
                  el.style.height = large ? "min(calc(var(--exchange) + 0.5rem), 28dvh)" : "48dvh";
                  if (atEnd) el.scrollTop = el.scrollHeight;
                }
                setLarge(!large);
              }}
            >
              {large ? <ChevronsDownUpIcon aria-hidden /> : <ChevronsUpDownIcon aria-hidden />}
            </Button>
          </div>
        )}
      </div>
      {open && failed && (
        <div role="status" className="text-xs text-muted-foreground">
          <T>Could not refresh conversation.</T>
        </div>
      )}
      {open &&
        history &&
        (history.messages.length || history.nextCursor ? (
          <div
            ref={scroller}
            tabIndex={0}
            role="group"
            aria-label={gt`Conversation`}
            aria-busy={busy}
            className={cn(
              "min-h-16 max-h-[65dvh] resize-y overflow-y-auto overscroll-contain px-1 py-1 [overflow-anchor:none]",
              large ? "h-[48dvh]" : "h-[min(calc(var(--exchange)+0.5rem),28dvh)]",
            )}
            onScroll={(event) => {
              const el = event.currentTarget;
              pinned.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
              if (
                el.scrollTop < 20 &&
                el.scrollHeight > el.clientHeight &&
                history.nextCursor &&
                !failed
              )
                void load(history.nextCursor);
            }}
          >
            {history.nextCursor && (
              <div className="flex justify-center">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={busy}
                  onClick={() => void load(history.nextCursor)}
                >
                  <T>Earlier messages</T>
                </Button>
              </div>
            )}
            <ol ref={list} className="flex flex-col gap-2">
              {history.messages.map((message) => {
                const date = new Date(message.sentAt).toISOString();
                return (
                  <li
                    key={message.id}
                    className={cn(
                      "flex min-w-0 flex-col",
                      chat ? "max-w-[82%]" : "max-w-[88%]",
                      message.isFromMe ? "items-end self-end" : "items-start self-start",
                    )}
                  >
                    <div className="flex max-w-full items-baseline gap-2 px-1 text-xs text-muted-foreground">
                      <span className="wrap-anywhere font-medium">
                        {message.isFromMe ? <T>You</T> : message.sender}
                      </span>
                      <time className="shrink-0" dateTime={date}>
                        {formatDayAwareTimestamp(date, timestamp, undefined, undefined, m)}
                      </time>
                    </div>
                    <div
                      className={cn(
                        "mt-0.5 max-w-full px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere",
                        chat
                          ? message.isFromMe
                            ? "rounded-2xl rounded-br-sm bg-primary text-primary-foreground"
                            : "rounded-2xl rounded-bl-sm bg-foreground/10 text-foreground"
                          : "rounded-xl",
                        !chat &&
                          (message.isFromMe
                            ? "rounded-br-sm bg-primary/10"
                            : "rounded-bl-sm bg-muted"),
                      )}
                    >
                      {message.text}
                      {Array.from(new Set(message.attachments)).map((name) => (
                        <span key={name} className="flex items-center gap-1">
                          <PaperclipIcon className="size-3 shrink-0" aria-hidden />
                          {name}
                        </span>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            <T>No messages yet</T>
          </p>
        ))}
    </div>
  );
}
