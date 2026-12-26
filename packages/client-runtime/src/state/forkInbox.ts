import { EnvironmentId, type RuntimeRequestId } from "@t3tools/contracts";
import type { ForkBot } from "@t3tools/contracts/forkBots";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { createForkInboxAtoms } from "./forkBots.ts";
import type { ThreadPendingUserInput } from "./threadRequests.ts";

export function forkInboxSelection(
  requests: readonly ThreadPendingUserInput[],
  selected: string | null,
) {
  // Provider forms share a question cursor and one submission for the whole bundle.
  const forms = requests.filter(
    (request) => request.responseMode !== "message" || request.questions.length !== 1,
  );
  if (forms.length) return { choices: [], active: forms };
  return {
    choices: requests,
    active: requests.filter((request) => request.requestId === selected),
  };
}

export function forkInboxLabel(request: ThreadPendingUserInput) {
  const q = request.questions[0];
  const header = q?.header.trim();
  return header && !/^question(\s+\d+)?$/i.test(header) ? header : q?.question;
}

import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ProviderInstanceId } from "@t3tools/contracts";

export interface ForkSignInTarget {
  readonly threadRef: ScopedThreadRef;
  readonly requestId: RuntimeRequestId;
  readonly questionId: string;
  readonly instanceId: ProviderInstanceId;
}

export function forkSignInInput(target?: ForkSignInTarget) {
  return target
    ? {
        forkInbox: {
          threadId: target.threadRef.threadId,
          requestId: target.requestId,
          questionId: target.questionId,
        },
      }
    : {};
}

export type QuestionCursor = {
  readonly id: ThreadPendingUserInput["requestId"] | null;
  readonly index: number;
  readonly reviewing: boolean;
};

// Keep the same question through inserts and removals. If it closes, take the next
// question in its old slot, wrapping to the start when the last one closes.
export function resolveQuestionCursor(
  choices: readonly Pick<ThreadPendingUserInput, "requestId">[],
  cursor: QuestionCursor,
): QuestionCursor {
  const current = choices.findIndex((q) => q.requestId === cursor.id);
  const index = current >= 0 ? current : cursor.index < choices.length ? cursor.index : 0;
  const id = choices[index]?.requestId ?? null;
  const reviewing = cursor.reviewing && id !== null;
  return id === cursor.id && index === cursor.index && reviewing === cursor.reviewing
    ? cursor
    : { id, index, reviewing };
}

type Reported = { readonly kind: string; readonly manualAuth?: boolean | undefined };
type Asked = {
  readonly questions: readonly {
    readonly forkSignInInstanceId?: string | undefined;
    readonly forkTask?: boolean | undefined;
    readonly forkManualAuth?: boolean | undefined;
  }[];
};

export function forkInboxKind(request: Reported | Asked) {
  if (!("questions" in request)) {
    if (request.kind !== "do") return "question";
    return request.manualAuth ? "auth" : "task";
  }
  if (request.questions.some((q) => q.forkSignInInstanceId || (q.forkTask && q.forkManualAuth)))
    return "auth";
  return request.questions.some((q) => q.forkTask) ? "task" : "question";
}

// Subscribe to bot metadata only while the Inbox is on screen.
export function forkInboxDirectory(
  source: Pick<ReturnType<typeof createForkInboxAtoms>, "inboxEnvironmentIdsAtom" | "list">,
) {
  return Atom.make((get) => {
    const bots = new Map<string, ForkBot>();
    for (const id of get(source.inboxEnvironmentIdsAtom).split(",").filter(Boolean)) {
      const result = get(source.list({ environmentId: EnvironmentId.make(id), input: {} }));
      for (const bot of AsyncResult.getOrElse(result, () => null)?.bots ?? [])
        bots.set(id + "\n" + bot.id, bot);
    }
    return bots;
  });
}
