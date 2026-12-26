import { assert, describe, it } from "@effect/vitest";
import { type MessageId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkGatePickerPush } from "./ForkPickerPush.ts";

const CHIEF = ThreadId.make("900fb89d-b896-40cd-abb5-a46c6da89ab5");
const RUN = RunId.make("run-1");
const INBOX = RuntimeRequestId.make("fork:inbox:mix:0");
const waiting = { state: { phase: "waiting_for_input" } };

const threadsOpenedBy = (message: {
  readonly text: string;
  readonly scheduledTaskId?: string;
  readonly senderThreadId?: string;
}) =>
  ({
    getTurnItem: ({ threadId, itemId }: { threadId: ThreadId; itemId: string }) =>
      Effect.succeed({
        item:
          threadId === CHIEF && itemId === "item:" + INBOX
            ? { type: "user_input_request", requestId: INBOX, runId: RUN }
            : null,
      }),
    getThreadRecords: (_threadId: ThreadId, _fields: unknown, filter: { runIds: RunId[] }) =>
      Effect.succeed({ runs: filter.runIds.map((id) => ({ id, userMessageId: id })) }),
    getMessagesById: (_threadId: ThreadId, ids: ReadonlyArray<MessageId>) =>
      Effect.succeed(
        new Map(ids.map((id) => [id, String(id) === RUN ? message : { text: "/here" }])),
      ),
  }) as unknown as ThreadManagement.ThreadManagementService["Service"];

const picker = (
  id: ThreadId,
  userOnly?: true,
): Pick<OrchestrationV2ThreadShell, "id" | "activeRunId" | "pendingRuntimeRequest"> => ({
  id,
  activeRunId: RUN,
  pendingRuntimeRequest: {
    id: RuntimeRequestId.make("request-1"),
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
      const inbox = {
        id: CHIEF,
        activeRunId: null,
        pendingRuntimeRequest: {
          ...picker(CHIEF).pendingRuntimeRequest!,
          id: INBOX,
          blocking: false,
        },
      };
      assert.isNull((yield* forkGatePickerPush(here, inbox, waiting)).state);
      const later = { ...inbox, activeRunId: RunId.make("later-user-run") };
      assert.isNotNull((yield* forkGatePickerPush(scheduled, later, waiting)).state);
      const other = picker(ThreadId.make("other-thread"));
      assert.isNull((yield* forkGatePickerPush(scheduled, other, waiting)).state);
      // A secret card is not a picker; only the user can answer it, so it still pushes.
      const secret = picker(ThreadId.make("other-thread"), true);
      assert.isNotNull((yield* forkGatePickerPush(scheduled, secret, waiting)).state);

      // Non-blocking suppressed pickers fall back to underlying run/subagent state (I1),
      // while blocking suppressed pickers stay null.
      const running = { state: { phase: "running" } };
      assert.deepStrictEqual(
        yield* forkGatePickerPush(here, inbox, waiting, () => running),
        running,
      );
      assert.isNull((yield* forkGatePickerPush(here, other, waiting, () => running)).state);
    }),
  );
});
