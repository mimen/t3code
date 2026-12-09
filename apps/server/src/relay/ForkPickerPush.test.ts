import { assert, describe, it } from "@effect/vitest";
import {
  type MessageId,
  type OrchestrationV2ThreadShell,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkGatePickerPush } from "./ForkPickerPush.ts";

const CHIEF = ThreadId.make("900fb89d-b896-40cd-abb5-a46c6da89ab5");
const RUN = RunId.make("run-1");
const waiting = { state: { phase: "waiting_for_input" } };

const threadsOpenedBy = (message: {
  readonly text: string;
  readonly scheduledTaskId?: string;
  readonly senderThreadId?: string;
}) =>
  ({
    getThreadRecords: () =>
      Effect.succeed({ runs: [{ id: RUN, userMessageId: "message-1" as MessageId }] }),
    getMessagesById: (_threadId: ThreadId, ids: ReadonlyArray<MessageId>) =>
      Effect.succeed(new Map(ids.map((id) => [id, message]))),
  }) as unknown as ThreadManagement.ThreadManagementService["Service"];

const picker = (
  id: ThreadId,
  userOnly?: true,
): Pick<OrchestrationV2ThreadShell, "id" | "activeRunId" | "pendingRuntimeRequest"> => ({
  id,
  activeRunId: RUN,
  pendingRuntimeRequest: {
    id: "request-1" as never,
    kind: "user_input",
    createdAt: DateTime.makeUnsafe("2026-12-09T12:00:00.000Z"),
    ...(userOnly ? { userOnly } : {}),
  },
});

describe("forkGatePickerPush", () => {
  it.effect("pushes only the Chief of staff's pickers from runs the user did not start", () =>
    Effect.gen(function* () {
      const scheduled = threadsOpenedBy({ text: "Morning sweep", scheduledTaskId: "task-1" });
      const botSent = threadsOpenedBy({ text: "From Finance", senderThreadId: "other" });
      const typed = threadsOpenedBy({ text: "what's next?" });
      const here = threadsOpenedBy({ text: "/here" });

      assert.isNotNull((yield* forkGatePickerPush(scheduled, picker(CHIEF), waiting)).state);
      assert.isNotNull((yield* forkGatePickerPush(botSent, picker(CHIEF), waiting)).state);
      assert.isNull((yield* forkGatePickerPush(typed, picker(CHIEF), waiting)).state);
      assert.isNull((yield* forkGatePickerPush(here, picker(CHIEF), waiting)).state);
      const other = picker(ThreadId.make("other-thread"));
      assert.isNull((yield* forkGatePickerPush(scheduled, other, waiting)).state);
      // A secret card is not a picker; only the user can answer it, so it still pushes.
      const secret = picker(ThreadId.make("other-thread"), true);
      assert.isNotNull((yield* forkGatePickerPush(scheduled, secret, waiting)).state);
    }),
  );
});
