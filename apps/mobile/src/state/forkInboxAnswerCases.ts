import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { RuntimeRequestId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { useSelectedThreadRequests } from "./use-selected-thread-requests";

export function forkInboxAnswerCases(state: {
  pendingRequests: PendingThreadRequests;
  grantedEnvironments: Set<string>;
  answer: unknown;
  dismiss: unknown;
}) {
  const requestId = RuntimeRequestId.make("fork:task:studio");
  const open = (forkRevision: number) => {
    state.grantedEnvironments.add("secondary");
    state.pendingRequests = {
      approvals: [],
      userInputs: [
        {
          requestId,
          createdAt: "2026-09-05T00:00:00.000Z",
          responseCapability: "live",
          dismissible: true,
          questions: [
            {
              id: "studio",
              header: "Studio",
              question: "Unlock the studio",
              options: [],
              multiSelect: false,
              forkTask: true,
              forkRevision,
            },
          ],
        },
      ],
    };
  };

  it("sends Done with the typed reply when the phone user completes an Inbox task", async () => {
    open(1);
    useSelectedThreadRequests().onChangeUserInputCustomAnswer(requestId, "studio", "Door is open");
    await useSelectedThreadRequests().onSubmitUserInput(true);
    expect(state.answer).toHaveBeenCalledExactlyOnceWith({
      environmentId: "secondary",
      input: { threadId: "thread", requestId, answers: { studio: "Done\nDoor is open" } },
    });
  });

  it("ignores a dismissal from an old card and dismisses only the current revision", async () => {
    open(1);
    const stale = useSelectedThreadRequests();
    open(2);
    await stale.onDismissUserInput();
    expect(state.dismiss).not.toHaveBeenCalled();
    await useSelectedThreadRequests().onDismissUserInput();
    expect(state.dismiss).toHaveBeenCalledExactlyOnceWith({
      environmentId: "secondary",
      input: { threadId: "thread", requestId, forkRevision: 2 },
    });
  });
}
