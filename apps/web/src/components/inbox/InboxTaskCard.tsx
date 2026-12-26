import {
  forkInboxFactAction,
  forkInboxFactLines,
  forkTaskNotesPlaceholder,
} from "@t3tools/client-runtime/state/fork-inbox-text";
import type { ForkInboxFacts } from "@t3tools/contracts/forkInboxFacts";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, MapPinIcon, PhoneIcon, Undo2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { InboxKindIcon } from "./InboxFacts";

/** A number to call, a place to find or a page to open gets its button beside it. */
function FactAction({ label, value }: { label: string; value: string }) {
  const gt = useGT();
  const action = forkInboxFactAction(label, value);
  if (!action) return null;
  const [text, icon] = {
    call: [gt({ context: "verb, phone" })`Call`, <PhoneIcon key="i" />] as const,
    open: [gt({ context: "verb, open a link" })`Open`, <ArrowUpRightIcon key="i" />] as const,
    directions: [gt`Directions`, <MapPinIcon key="i" />] as const,
  }[action.type];
  return (
    <Button
      size="xs"
      variant="outline"
      render={<a href={action.href} target="_blank" rel="noopener noreferrer" />}
    >
      {icon}
      {text}
    </Button>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 text-sm sm:grid-cols-[8.25rem_minmax(0,1fr)]">
      <dt dir="auto" className="py-0.5 text-muted-foreground">
        {label}
      </dt>
      <dd className="flex min-w-0 flex-col gap-1">{children}</dd>
    </div>
  );
}

/** Something the user agreed to do: what they need for it, then a place to say how it went. */
export function InboxTaskCard(props: {
  question: OrchestrationV2UserInputQuestion;
  outcome: string;
  onOutcome: (outcome: string) => void;
  disabled: boolean;
  onDone: () => void;
  onHandBack: () => void;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const facts: ForkInboxFacts = props.question.forkFacts ?? {};
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-xs">
      <header className="flex min-h-11 items-center gap-2 px-4 pt-1">
        <InboxKindIcon category="task" />
        <h3 dir="auto" className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">
          {props.question.question}
        </h3>
        {facts.agreedAt && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {gt`Agreed ${{
              date: new Date(facts.agreedAt).toLocaleDateString(locale, {
                weekday: "short",
                month: "long",
                day: "numeric",
              }),
            }}`}
          </span>
        )}
      </header>
      <dl className="flex flex-col gap-3 px-4 pt-1.5 pb-3.5">
        {forkInboxFactLines(facts.facts).map(({ label, lines }) => (
          <Fact key={label} label={label}>
            {lines.map((line) => (
              <span key={line} className="flex min-h-6 flex-wrap items-center gap-2">
                <span dir="auto" className="wrap-anywhere">
                  {line}
                </span>
                <FactAction label={label} value={line} />
              </span>
            ))}
          </Fact>
        ))}
        {props.children}
        <Fact label={gt`Notes`}>
          <Textarea
            size="sm"
            rows={1}
            aria-label={gt`Notes (optional)`}
            placeholder={forkTaskNotesPlaceholder(facts.outcome, m)}
            value={props.outcome}
            disabled={props.disabled}
            onChange={(event) => props.onOutcome(event.currentTarget.value)}
          />
        </Fact>
      </dl>
      <footer className="flex items-center gap-2 border-t bg-muted/40 px-3 py-2">
        <Button
          size="xs"
          variant="ghost-muted"
          disabled={props.disabled}
          onClick={props.onHandBack}
        >
          <Undo2Icon />
          {gt`Hand back`}
        </Button>
        {props.footer}
        <span className="flex-1" />
        <Button size="sm" disabled={props.disabled} onClick={props.onDone}>
          <CheckIcon />
          {gt`Mark done`}
        </Button>
      </footer>
    </section>
  );
}
