import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  type AuthClientSession,
} from "@t3tools/contracts";
import { type AuthSessionId, CommandId, TurnItemId } from "@t3tools/contracts";
import {
  ProviderSetupError,
  type ProviderAuthState,
  type ProviderAuthStartInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Clock from "effect/Clock";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import type { ProviderAuthService } from "./ProviderAuthService.ts";

import type { SessionStore } from "../auth/SessionStore.ts";

type Target = NonNullable<ProviderAuthStartInput["forkInbox"]>;

export function canResumeInboxSignIn(
  sessions: ReadonlyArray<Pick<AuthClientSession, "sessionId" | "scopes" | "expiresAt">>,
  owner: AuthSessionId,
  now: number,
) {
  return sessions.some(
    (session) =>
      session.sessionId === owner &&
      session.expiresAt.epochMilliseconds > now &&
      session.scopes.includes(AuthProvidersManageScope) &&
      session.scopes.includes(AuthOrchestrationOperateScope),
  );
}

// The authentication owner can close the client while the browser completes the flow.
export const waitForInboxSignIn = Effect.fn("ForkInboxSignIn.wait")(function* (
  target: Target,
  started: ProviderAuthState,
  changes: Stream.Stream<ProviderAuthState, ProviderSetupError>,
) {
  if (!started.flowId) return;
  const now = yield* Clock.currentTimeMillis;
  const remaining = started.expiresAt ? Date.parse(started.expiresAt) - now : 30 * 60_000;
  if (remaining <= 0) return;
  const terminal = yield* Stream.concat(Stream.succeed(started), changes).pipe(
    Stream.filter(
      (state) =>
        state.instanceId !== started.instanceId ||
        state.flowId !== started.flowId ||
        state.phase === "succeeded" ||
        state.phase === "failed" ||
        state.phase === "cancelled",
    ),
    Stream.runHead,
    Effect.timeoutOption(remaining),
  );
  if (terminal._tag === "None" || terminal.value._tag === "None") return;
  const state = terminal.value.value;
  if (
    state.instanceId !== started.instanceId ||
    state.flowId !== started.flowId ||
    state.phase !== "succeeded"
  )
    return;
  return {
    type: "runtime-request.respond" as const,
    createdBy: "system" as const,
    creationSource: "server" as const,
    commandId: CommandId.make(
      "inbox-sign-in:" + target.requestId + ":" + target.questionId + ":" + started.flowId,
    ),
    threadId: target.threadId,
    requestId: target.requestId,
    answers: { [target.questionId]: "Signed in to " + started.instanceId + "." },
  };
});

export const startInboxSignIn = Effect.fn("ForkInboxSignIn.start")(function* (
  input: ProviderAuthStartInput,
  target: Target,
  owner: AuthSessionId,
  sessions: Pick<SessionStore["Service"], "listActive">,
  auth: Pick<ProviderAuthService["Service"], "start" | "subscribe">,
  threads: Pick<ThreadManagementServiceShape, "dispatch" | "getTurnItem">,
) {
  const stale = () =>
    new ProviderSetupError({
      instanceId: input.instanceId,
      operation: "start",
      detail: "This sign-in request changed or closed. Refresh the Inbox.",
    });
  if (!target.requestId.startsWith("fork:inbox:")) return yield* stale();
  const { item } = yield* threads
    .getTurnItem({ threadId: target.threadId, itemId: TurnItemId.make("item:" + target.requestId) })
    .pipe(Effect.mapError(stale));
  if (
    item?.type !== "user_input_request" ||
    item.status !== "waiting" ||
    item.requestId !== target.requestId ||
    item.questions[0]?.id !== target.questionId ||
    item.questions[0].forkSignInInstanceId !== input.instanceId
  )
    return yield* stale();
  const state = yield* auth.start(input, owner);
  if (state.instanceId === input.instanceId && state.flowId) {
    yield* waitForInboxSignIn(
      target,
      state,
      auth.subscribe({ instanceId: input.instanceId }, owner),
    ).pipe(
      Effect.flatMap(
        Effect.fn("ForkInboxSignIn.resume")(function* (command) {
          if (!command) return;
          const active = yield* sessions.listActive();
          if (!canResumeInboxSignIn(active, owner, yield* Clock.currentTimeMillis)) return;
          yield* threads.dispatch(command);
        }),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Inbox sign-in could not resume the request.", { cause }),
      ),
      Effect.forkDetach,
    );
  }
  return state;
});
