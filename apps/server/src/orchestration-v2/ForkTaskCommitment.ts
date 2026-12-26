import type { OrchestrationV2ThreadProjection, OrchestrationV2TurnItem } from "@t3tools/contracts";
import type { TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { isForkAgentSentMessage } from "./ForkBotsShell.ts";

type Inputs = Pick<OrchestrationV2ThreadProjection, "turnItems"> & {
  readonly thread: Pick<OrchestrationV2ThreadProjection["thread"], "id" | "botReport">;
};
type Message = Extract<OrchestrationV2TurnItem, { type: "user_message" }>;
type Decision = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;

const firstPerson = /^i(?:['’]ll| will) /i;
const assignment =
  /^(?:please )?(?:remind me|(?:put|add|create) a task(?: in my inbox| for me)?) to /i;
const uncertain =
  /\b(?:if|unless|maybe|probably|possibly|perhaps|might|never|not|instead|but|or|rather|unsure|tentatively|depending|provided|assuming|whether|except|joking|never ?mind|scratch that|changed my mind)\b|n['’]t\b/i;
const indirect =
  /^(?:let|have|(?:get|ask|tell) you|want|need|think|see|decide|consider|try|approve|authorize|allow|agree|confirm|decline|pass|skip|wait|defer|delegate|hope|plan|prefer|just|only|be)\b/i;
const ambiguous = /^(?:do|handle|take care of) (?:it|that|this)\b/i;

// Derive the title from the human's words. An ambiguous utterance can be clarified with a decision.
export function commitmentAction(quote: string) {
  const prefix = firstPerson.exec(quote) ?? assignment.exec(quote);
  if (!prefix || quote.length > 240) return "";
  const action = quote
    .slice(prefix[0].length)
    .replace(/\s*\(recommended\)[.!]?$/i, "")
    .replace(/(?: myself)?[.!]?$/i, "");
  if (
    !/^[a-z]+ \S/i.test(action) ||
    /[\n?!;"“”`]|\.(?:\s|$)/.test(action) ||
    uncertain.test(action) ||
    indirect.test(action)
  )
    return "";
  return action[0]!.toUpperCase() + action.slice(1);
}

function decisionQuote(item: Decision) {
  if (item.forkReopenedAs) return;
  const question = item.questions[0];
  if (
    item.forkResolvedBy !== "user" ||
    !item.requestId.startsWith("fork:inbox:") ||
    item.questionAnswer?.requestId !== item.requestId ||
    item.questions.length !== 1 ||
    !question?.forkRevision ||
    question.id !== `decision-${question.forkRevision}` ||
    question.forkTask ||
    question.forkSignInInstanceId ||
    question.multiSelect
  )
    return;
  const answer = item.questionAnswer.answers[question.id];
  if (
    typeof answer === "string" &&
    firstPerson.test(answer) &&
    question.options.some((o) => o.label === answer && (o.value ?? o.label) === answer)
  )
    return answer;
}

export function directHuman(item: Message) {
  return (
    item.createdBy === "user" &&
    (item.creationSource === "web" || item.creationSource === "mobile") &&
    !item.scheduledTaskId &&
    !item.workflowScript &&
    !item.idleCompaction &&
    !isForkAgentSentMessage(item) &&
    !item.messageId.startsWith("async-answer:") &&
    !item.messageId.startsWith("approval-feedback:")
  );
}

function messageQuote(item: Message, thread: Inputs["thread"]) {
  if (item.textOmitted) return;
  const text = item.text.trim();
  if (assignment.test(text)) {
    const first = text.split(/(?<=[.!])\s+/, 1)[0]!;
    const rest = text.slice(first.length);
    if (
      !uncertain.test(rest) &&
      !/\b(?:no|cancel|stop|forget|wait|ignore|actually)\b|\?/i.test(rest)
    )
      return first;
  }
  if (firstPerson.test(text)) return text;
  // A direct reply to a reported decision arrives as "ID: <answer>".
  const [id, answer] = text.split(": ", 2);
  if (
    answer &&
    text === id + ": " + answer &&
    thread.botReport?.resolvedItems?.some((r) => r.itemId === id)
  )
    return answer;
}

export function taskCommitments({ thread, turnItems }: Inputs) {
  const candidates: {
    itemId: TurnItemId;
    quote: string;
    sourceQuestion?: string;
    at: number;
    ordinal: number;
  }[] = [];
  let latest = -1;
  let ordinal = -1;
  for (const item of turnItems) {
    if (item.threadId !== thread.id || item.status !== "completed" || !item.completedAt) continue;
    const at = DateTime.toEpochMillis(item.completedAt);
    let quote;
    if (item.type === "user_input_request") {
      quote = decisionQuote(item);
    } else if (item.type === "user_message" && directHuman(item)) {
      const inboxReply = /^\[Inbox reply · /.test(item.text);
      if (!inboxReply && (at > latest || (at === latest && item.ordinal > ordinal))) {
        latest = at;
        ordinal = item.ordinal;
      }
      quote = inboxReply ? undefined : messageQuote(item, thread);
    }
    if (!quote) continue;
    const action = commitmentAction(quote);
    if (!action || (item.type === "user_message" && ambiguous.test(action))) continue;
    candidates.push({
      itemId: item.id,
      quote,
      ...(item.type === "user_input_request"
        ? { sourceQuestion: item.questions[0]!.question }
        : {}),
      at,
      ordinal: item.ordinal,
    });
  }
  // A later user message may change the plan. Use answer time, not when the question was asked.
  return candidates
    .filter((c) => c.at > latest || (c.at === latest && c.ordinal >= ordinal))
    .sort((a, b) => b.at - a.at || b.ordinal - a.ordinal)
    .slice(0, 8)
    .map(({ at: _at, ordinal: _ordinal, ...evidence }) => evidence);
}
