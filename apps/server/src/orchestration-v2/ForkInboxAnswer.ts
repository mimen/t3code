import type {
  OrchestrationV2Command,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { inboxReplyLabel } from "./ForkInbox.ts";
import { readOffer } from "./ForkInboxCalendar.ts";
import { readLanding } from "./ForkInboxLanding.ts";

type Respond = Extract<OrchestrationV2Command, { type: "runtime-request.respond" }>;

/** Fork: what the Inbox adds to an answer. It refuses one for an older version of the question. */
export const readInboxAnswer = Effect.fn("ForkInboxAnswer.read")(function* (
  command: Respond,
  item: OrchestrationV2TurnItem | null | undefined,
  repliesByMessage: boolean,
) {
  const question = item?.type === "user_input_request" ? item.questions[0] : undefined;
  const dismissed = command.decision === "decline" || command.decision === "cancel";
  // Old dismissals carry no revision. Answers carry it in their question id.
  if (
    question?.forkRevision &&
    dismissed &&
    (command.forkRevision ?? 1) !== question.forkRevision
  ) {
    return yield* Effect.fail(
      "The question changed. Review the latest revision before dismissing.",
    );
  }
  const landing = yield* readLanding(command, item);
  const offer = yield* readOffer(command, item);
  // Client provenance is stamped as user even if it claims server origin.
  if (
    question?.forkSignInInstanceId &&
    repliesByMessage &&
    !dismissed &&
    (command.createdBy !== "system" || command.creationSource !== "server")
  ) {
    return yield* Effect.fail("Complete the provider sign-in or dismiss the request.");
  }
  return {
    answers: offer?.answers ?? landing?.answers ?? undefined,
    /** Recorded on the closed item. */
    recorded: {
      // Only use the responder stamped at intake.
      ...(question?.forkRevision && command.createdBy ? { forkResolvedBy: command.createdBy } : {}),
      ...(landing ? { forkLanding: landing.landing } : {}),
      ...(offer ? { forkOffered: offer.offered } : {}),
    },
    /** The questions as the agent reads them back above their answers. */
    labelled: (questions: ReadonlyArray<OrchestrationV2UserInputQuestion>) =>
      questions.map((asked) => ({
        ...asked,
        question: inboxReplyLabel(
          asked,
          command.requestId,
          landing !== undefined && asked.id in landing.answers,
        ),
      })),
  };
});
