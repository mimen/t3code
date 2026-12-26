// What the fork adds to ws.ts, behind one import there.
import { AuthOrchestrationOperateScope, type AuthEnvironmentScope } from "@t3tools/contracts";
import type { EnvironmentAuthorizationError } from "@t3tools/contracts";
import type { AuthSessionId } from "@t3tools/contracts";
import type { OrchestrationV2MessageSender } from "@t3tools/contracts/forkMessageSender";
import type { ProviderAuthStartInput } from "@t3tools/contracts";
import { WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import { resolveMessageSender } from "./auth/messageSender.ts";
import * as SessionStore from "./auth/SessionStore.ts";
import * as CommaDrafts from "./forkCommaDrafts/CommaDrafts.ts";
import * as ForkBotQuestions from "./orchestration-v2/ForkBotQuestions.ts";
import * as ForkBotQueue from "./orchestration-v2/ForkBotQueue.ts";
import * as ForkBots from "./orchestration-v2/ForkBots.ts";
import * as ForkInboxIndex from "./orchestration-v2/ForkInboxIndex.ts";
import * as ThreadManagementService from "./orchestration-v2/ThreadManagementService.ts";
import { startInboxSignIn } from "./provider/ForkInboxSignIn.ts";
import * as ProviderAuthService from "./provider/ProviderAuthService.ts";

export {
  forkCaptureBeforeCheckout,
  forkCaptureWorktreeRefreshGuard,
} from "./git/forkReusedWorktreeGuard.ts";
export { landingChecked } from "./orchestration-v2/ForkInboxLandingCheck.ts";
export { writeInboxAction } from "./terminal/ForkInboxAction.ts";

type Session = EnvironmentAuth.AuthenticatedSession;

// A connection's session goes everywhere its messages do, so the device it speaks for goes with it.
const senders = new WeakMap<Session, OrchestrationV2MessageSender>();

/** This connection's own copy of the session, which knows the device the server verified. */
export const withSender = Effect.fn("ws.withSender")(function* (
  session: Session,
  ...[request, surface]: [
    Parameters<typeof resolveMessageSender>[0],
    Parameters<typeof resolveMessageSender>[2],
  ]
) {
  const own: Session = { ...session };
  senders.set(own, yield* resolveMessageSender(request, session.client, surface));
  return own;
});

/** The `sender` field of a message this connection sends. */
export function sentFrom(session: Session): { readonly sender?: OrchestrationV2MessageSender } {
  const sender = senders.get(session);
  return sender === undefined ? {} : { sender };
}

export const makeHandlers = Effect.fn("ws.forkHandlers")(function* (
  sessionId: AuthSessionId,
  authorizeEffect: <A, E, R>(
    scope: AuthEnvironmentScope,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | EnvironmentAuthorizationError, R>,
) {
  const bots = yield* ForkBots.ForkBots;
  // The queue of what bots wait on the user for.
  const botQueue = yield* ForkBotQueue.makeForkBotQueue;
  const botQuestions = yield* ForkBotQuestions.makeForkBotQuestions;
  const inbox = yield* ForkInboxIndex.makeForkInboxIndex;
  const commaDrafts = yield* CommaDrafts.CommaDrafts;
  const sessions = yield* SessionStore.SessionStore;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const providerAuth = yield* ProviderAuthService.ProviderAuthService;
  return {
    /** A sign-in an Inbox request asks for resumes that request once it is done. */
    startSignIn: (input: ProviderAuthStartInput) =>
      input.forkInbox
        ? authorizeEffect(
            AuthOrchestrationOperateScope,
            startInboxSignIn(input, input.forkInbox, sessionId, sessions, providerAuth, threads),
          )
        : providerAuth.start(input, sessionId),
    handlers: {
      [WS_METHODS.forkBotsList]: () => bots.list,
      [WS_METHODS.forkBotQueue]: () => botQueue,
      [WS_METHODS.forkBotQuestions]: botQuestions,
      [WS_METHODS.forkInboxList]: inbox.list,
      [WS_METHODS.forkInboxItem]: inbox.item,
      [WS_METHODS.forkInboxHistory]: inbox.history,
      [WS_METHODS.forkInboxBriefings]: inbox.briefings,
      [WS_METHODS.forkCommaDraftHistory]: commaDrafts.history,
      [WS_METHODS.forkCommaDraftAct]: commaDrafts.act,
    },
  };
});
