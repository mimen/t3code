import { useMediaQuery } from "../hooks/useMediaQuery";
import { Kbd } from "./ui/kbd";
import { Button } from "./ui/button";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { botDirectory, botDirectoryRows } from "@t3tools/client-runtime/state/fork-bots-section";
import type { EnvironmentThreadShell as Thread } from "@t3tools/client-runtime/state/shell";
import { isForkBotChatting, type ForkBot } from "@t3tools/contracts/forkBots";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "../lib/utils";
import { refreshForkBotRanking } from "../state/forkBots";
import { ForkBotIcon } from "./ForkBotIcon";
import { ForkRailBranch } from "./sidebar/ForkBotRail";
import { Input } from "./ui/input";
import { Popover, PopoverTrigger, PopoverPopup, PopoverClose } from "./ui/popover";

type Props = {
  readonly threads: readonly Thread[];
  readonly lookup: (t: Thread) => ForkBot | null;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
};

export function ForkBotDirectory(
  props: Props & { anchor: React.RefObject<HTMLDivElement | null> },
) {
  const narrow = useMediaQuery("max-md");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) refreshForkBotRanking(props.threads);
        setOpen(next);
      }}
    >
      <PopoverTrigger render={<Button size="xs" variant={open ? "outline" : "ghost-muted"} />}>
        <T>All bots</T>
        <ChevronRightIcon aria-hidden className="size-3" />
      </PopoverTrigger>
      <PopoverPopup
        variant="soft"
        side={narrow ? "bottom" : "right"}
        anchor={props.anchor}
        sideOffset={8}
        align="start"
        alignOffset={narrow ? 0 : -4}
        padding="none"
        initialFocus={input}
      >
        <Directory
          {...props}
          inputRef={input}
          onOpenThread={(ref) => {
            setOpen(false);
            props.onOpenThread(ref);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

function Directory({
  threads,
  lookup,
  onOpenThread,
  inputRef,
}: Props & { inputRef: React.RefObject<HTMLInputElement | null> }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string>();
  const results = useRef<HTMLDivElement>(null);
  const groups = botDirectory(threads, lookup, query);
  const searching = Boolean(query.trim());
  const team = groups.find((group) => group.name === selected) ?? groups[0];
  const count = groups.reduce((n, g) => n + g.members.length, 0);
  const choose = (thread: Thread) => onOpenThread(scopeThreadRef(thread.environmentId, thread.id));
  const display = (thread: Thread, heading = false) => {
    const bot = lookup(thread);
    return (
      <button
        type="button"
        key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
        data-bot-result=""
        className="flex h-7.25 w-full cursor-pointer items-center gap-2 rounded-md px-1.75 text-start text-sm hover:bg-foreground/5 focus-visible:bg-foreground/5"
        onClick={() => choose(thread)}
      >
        <ForkBotIcon bot={bot} />
        <span className={cn("min-w-0 flex-1 truncate", heading && "font-medium")}>
          {bot?.name ?? thread.title}
        </span>
        {isForkBotChatting(thread) ? (
          <span className="text-xs text-muted-foreground">
            <T>Open</T>
          </span>
        ) : null}
      </button>
    );
  };
  return (
    <div
      className="flex h-[min(27.75rem,calc(var(--available-height)-2px))] w-104 max-w-[calc(100vw-2rem)] flex-col bg-popover"
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const buttons = results.current?.querySelectorAll<HTMLButtonElement>("[data-bot-result]");
        if (!buttons?.length) return;
        const at = Array.from(buttons).findIndex((btn) => btn === e.target);
        e.preventDefault();
        if (at === 0 && e.key === "ArrowUp") inputRef.current?.focus();
        else
          buttons[
            at < 0
              ? e.key === "ArrowDown"
                ? 0
                : buttons.length - 1
              : (at + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length
          ]?.focus();
      }}
    >
      <div className="flex h-10.75 shrink-0 items-center px-3.5 text-sm">
        <SearchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 text-foreground caret-primary">
          <Input
            unstyled
            size="sm"
            ref={inputRef}
            aria-label={gt`Search bots`}
            placeholder={gt`Search ${{ count }} bots`}
            value={query}
            onValueChange={setQuery}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing)
                results.current?.querySelector<HTMLButtonElement>("[data-bot-result]")?.click();
            }}
          />
        </div>
        <PopoverClose aria-label={gt`Close directory`}>
          <Kbd>Esc</Kbd>
        </PopoverClose>
      </div>
      <div className="flex min-h-0 flex-1">
        {!searching ? (
          <div className="w-[37.75%] min-w-35 shrink-0 overflow-y-auto rounded-se-lg bg-foreground/[0.025] px-1.5 py-2">
            {groups.map(({ name, members }) => (
              <button
                type="button"
                key={name}
                aria-pressed={team?.name === name}
                className={cn(
                  "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.25 text-sm text-foreground/85 hover:bg-foreground/5 max-md:gap-1 max-md:px-1.5 max-md:text-xs",
                  team?.name === name && "bg-foreground/[0.065] font-medium text-foreground",
                )}
                onClick={() => setSelected(name)}
              >
                <span className="flex-1 truncate text-start">{name || <T>Other</T>}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{members.length}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div
          ref={results}
          key={searching ? query : team?.name}
          className="min-w-0 flex-1 overflow-y-auto px-2.25 py-2"
        >
          {!team ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              <T>No matching bots</T>
            </div>
          ) : searching ? (
            groups.map((group) => (
              <div key={group.name} className="mb-1">
                <div className="px-2 py-1 text-xs text-muted-foreground">
                  {group.name || <T>Other</T>}
                </div>
                {group.members.map((thread) => display(thread))}
              </div>
            ))
          ) : (
            botDirectoryRows(team.members, lookup).map(({ thread, children }) =>
              children.length ? (
                <div
                  key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                  className="mb-2.5"
                >
                  {display(thread, true)}
                  {children.map((child, index) => (
                    <div
                      key={scopedThreadKey(scopeThreadRef(child.environmentId, child.id))}
                      className="relative ps-6"
                    >
                      <span
                        aria-hidden
                        className="pointer-events-none absolute inset-0 text-foreground opacity-20"
                      >
                        <ForkRailBranch
                          last={index === children.length - 1}
                          className="start-3.5"
                          elbowClassName="h-3.75 w-2"
                        />
                      </span>
                      {display(child)}
                    </div>
                  ))}
                </div>
              ) : (
                display(thread)
              ),
            )
          )}
        </div>
      </div>
    </div>
  );
}
