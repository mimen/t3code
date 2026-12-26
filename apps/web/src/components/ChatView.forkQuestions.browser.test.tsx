import "./forkSidebarRows.testkit";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { NodeId, RuntimeRequestId, TurnItemId } from "@t3tools/contracts";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  updateFakeThread,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it.each([
  ["/q", "Work through my questions (/q)"],
  ["/squeeze", "Find what’s still worth pursuing (/squeeze)"],
])("the %s shortcut waits for an empty draft and sends once", async (command, name) => {
  const thread = threadWithHistory("questions-button", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const button = page.getByRole("button", { name });
  await expect.element(button, { timeout: 5_000 }).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("half-typed");
  await expect.element(button).toBeDisabled();
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");

  await userEvent.click(button);
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().filter((command) => command.type === "message.dispatch"),
    ).toMatchObject([{ text: command }]),
  );
});

it("the questions button sends /q on an interrupted thread instead of resuming it", async () => {
  const history = threadWithHistory("questions-interrupted", 1);
  const interruptedRun = { ...history.runs[0]!, status: "interrupted" as const };
  const thread = { ...history, runs: [interruptedRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByRole("button", { name: "Resume thread" })).toBeVisible();

  const questions = page.getByRole("button", { name: "Work through my questions (/q)" });
  await expect.element(questions, { timeout: 5_000 }).toBeVisible();
  await userEvent.click(questions);

  await vi.waitFor(() =>
    expect(
      dispatchedCommands().filter((command) => command.type === "message.dispatch"),
    ).toMatchObject([{ text: "/q" }]),
  );
  expect(
    dispatchedCommands().some(
      (command) =>
        command.type === "message.dispatch" && command.manualContinuationOfRunId !== undefined,
    ),
  ).toBe(false);
});

function threadAsking(name: string, version: number, answer?: string) {
  const thread = threadWithHistory(name, 1);
  const { messageId: _, ...base } = thread.items[0] as Extract<
    (typeof thread.items)[number],
    { type: "user_message" }
  >;
  const requestId = RuntimeRequestId.make(`fork:inbox:${name}:0`);
  const question = {
    id: `decision-${version}`,
    header: "Fee",
    question: `Fee, version ${version}?`,
    options: [{ label: "Fifteen", description: "Low" }],
    forkRevision: version,
    forkContext: "The fee is open.",
  };
  return {
    ...thread,
    items: [
      ...thread.items,
      {
        ...base,
        type: "user_input_request" as const,
        id: TurnItemId.make(`item:${requestId}`),
        ordinal: 2,
        requestId,
        questions: [question],
        responseMode: "message" as const,
        status: answer === undefined ? ("waiting" as const) : ("completed" as const),
        ...(answer === undefined
          ? { completedAt: null }
          : {
              questionAnswer: {
                requestId,
                answers: { [question.id]: answer },
                attachmentsByQuestionId: {},
                questionTextById: { [question.id]: question.question },
              },
            }),
      },
    ],
    runtimeRequests: [
      {
        id: requestId,
        nodeId: NodeId.make(`node:${requestId}`),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input" as const,
        status: answer === undefined ? ("pending" as const) : ("resolved" as const),
        responseCapability: { type: "message" as const },
        createdAt: base.updatedAt,
        resolvedAt: answer === undefined ? null : base.updatedAt,
      },
    ],
  };
}

it("a reply outlives a revision and a lost race without going anywhere by itself", async () => {
  const name = "question-reply";
  using _environment = installFakeEnvironment([threadAsking(name, 1)], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "runtime-request.respond",
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${name}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const answers = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "runtime-request.respond" || command.type === "message.dispatch"
        ? [command]
        : [],
    );
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${name}.`)).toBeVisible();
  // The question is a card in the conversation, and the composer says it answers that one.
  await expect.element(page.getByText("Reply to Fee"), { timeout: 5_000 }).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("No cabin");

  updateFakeThread(threadAsking(name, 2));
  await expect
    .element(page.getByText("This question changed while you were writing"))
    .toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  expect(answers()).toEqual([]);

  await userEvent.click(page.getByRole("button", { name: "Reply to the new version" }));
  await expect.element(editor).toHaveTextContent("No cabin");
  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(answers()).toMatchObject([{ answers: { "decision-2": "No cabin" } }]),
  );

  updateFakeThread(threadAsking(name, 2, "Fifteen"));
  await rejectPendingCommand("Runtime request is resolved.");
  await expect.element(page.getByText(/Already answered somewhere else/)).toBeVisible();
  await expect.element(editor).toHaveTextContent("No cabin");
  await userEvent.click(page.getByRole("button", { name: "Move to message" }));
  await expect.element(page.getByText("Reply to Fee")).not.toBeInTheDocument();
  await expect.element(editor).toHaveTextContent("No cabin");
  expect(answers()).toHaveLength(1);
});
