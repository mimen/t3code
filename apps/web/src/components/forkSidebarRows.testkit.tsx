import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts/orchestrationV2";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import { messageIsOneShot } from "@t3tools/shared/forkOneShot";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import "~/index.css";
import { openCommandPalette } from "~/commandPaletteBus";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { ForkBotRowLayoutRow } from "~/components/settings/ForkBotRowLayout";
import { SidebarRowLayoutRow } from "~/components/settings/SidebarRowLayoutRow";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

const failedTitle = "Broken build";
const draftBody = "Soundcheck is at 4";

const thread = (
  name: string,
  title: string,
  forkShell: NonNullable<FakeThread["forkShell"]> = {},
): FakeThread => ({ ...threadWithHistory(name, 1), title, forkShell: { title, ...forkShell } });

/** The real app on these threads, opened at the first one unless `path` says otherwise. */
async function openApp(
  threads: ReadonlyArray<FakeThread>,
  settings: Partial<ClientSettings> = {},
  {
    path = `/${ENVIRONMENT_ID}/${threads[0]?.id}`,
    ...options
  }: Parameters<typeof installFakeEnvironment>[1] & { readonly path?: string } = {},
) {
  await page.viewport(1400, 900);
  const environment = installFakeEnvironment(threads, { acceptCommands: true, ...options });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...settings,
  });
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    async [Symbol.asyncDispose]() {
      await app[Symbol.asyncDispose]();
      environment[Symbol.dispose]();
    },
  };
}

const rowOf = (title: string) =>
  page
    .getByText(title, { exact: true })
    .first()
    .element()
    .closest<HTMLElement>("[data-thread-item], li")!;

it("keeps open bot chats in their own section", async () => {
  const bot = ThreadId.make("bot-labels");
  await using _app = await openApp([
    thread("plain", "Plan the trip"),
    thread("bot-labels", "Label manager", {
      botId: "label-manager",
      botChatAt: "2026-03-17T19:12:28.000Z",
    }),
    thread("owned", "Listen to demos", { ownerBotThreadId: bot }),
  ]);
  const heading = page.getByTestId("sidebar-bots-header");
  await expect.element(page.getByText("Plan the trip").first()).toBeVisible();
  await expect.element(heading, { timeout: 5_000 }).toBeVisible();
  await expect.element(page.getByText("Label manager").first()).toBeVisible();
  const order = [heading.element(), rowOf("Label manager")];
  expect(order[0]!.compareDocumentPosition(order[1]!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  // An ordinary thread stays in the ordinary list.
  expect(rowOf("Plan the trip")).not.toBe(rowOf("Label manager"));
});

it("offers a thread's bot entries in its row's menu and in its header's", async () => {
  await using _app = await openApp([thread("plain", "Plan the trip")]);
  const make = page.getByText("Make this thread a bot…");
  await expect.element(page.getByText("Plan the trip").first()).toBeVisible();
  for (const open of [
    () => userEvent.click(rowOf("Plan the trip"), { button: "right" }),
    () => userEvent.click(page.getByRole("button", { name: "Thread actions for Plan the trip" })),
  ]) {
    await open();
    await expect.element(page.getByText("Bots", { exact: true }).last()).toBeVisible();
    await expect.element(page.getByText("Copy link", { exact: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText("Copy link", { exact: true })).not.toBeInTheDocument();
  }
  await expect.element(make).not.toBeInTheDocument();
});

it("shows a pin where the row layout puts it", async () => {
  await using _app = await openApp(
    [
      thread("pinned", "Pay the band", {
        pinnedAt: DateTime.makeUnsafe("2026-03-17T19:12:28.000Z"),
      }),
    ],
    { sidebarRowLayout: { top: ["pin", "projectName"], title: ["title"], bottom: [], hidden: [] } },
  );
  await expect.element(page.getByText("Pay the band").first()).toBeVisible();
  expect(
    rowOf("Pay the band").querySelector('[aria-label="Unpin thread"], [aria-label="Pinned"]'),
  ).not.toBeNull();
});

const SETTINGS_KEY = "t3code:client-settings:v1";
const savedSettings = () =>
  JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<ClientSettings>;
const forgetSettings = () => ({
  [Symbol.dispose]: () => localStorage.removeItem(SETTINGS_KEY),
});
const HIDDEN_THREAD_ITEMS = [
  "projectIcon",
  "pin",
  "owner:compact",
  "environment:wide",
  "branch:wide",
  "terminals",
  "subagents",
  "pullRequest",
  "issues",
];
const THREAD_ROWS = {
  sidebarRowLayout: {
    top: ["projectName", "time:wide"],
    middle: ["title:wrap"],
    bottom: ["agents"],
    hidden: HIDDEN_THREAD_ITEMS,
    keep: [],
  },
  sidebarRowLayoutSetAt: "2026-01-01T00:00:00.000Z",
};
const HIDDEN_BOT_ITEMS = [
  "botNextRun",
  "botGroup",
  "agents",
  "projectName",
  "branch:wide",
  "pullRequest",
  "botHubReport",
];

const button = (name: string) => page.getByRole("button", { name, exact: true });
const line = (name: string) => page.getByRole("group", { name, exact: true });
/** Waits until the editor shows an item in this line. */
const waitForLine = (item: string, to: string) =>
  vi.waitFor(
    () => {
      const chip = document.querySelector<HTMLElement>(`[aria-label="Move ${item}"]`);
      expect(chip?.dataset.layoutItemLine).toBe(to);
    },
    { timeout: 5_000 },
  );
/** Sends the arrow key to the item itself, because the app moves focus around while rows redraw. */
async function moveItem(item: string, key: "ArrowUp" | "ArrowDown", to: string) {
  const chip = button(`Move ${item}`).element();
  chip.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  await waitForLine(item, to);
}

it("saves what Settings, Bots, Customize moves and hides, and leaves the thread rows alone", async () => {
  using _settings = forgetSettings();
  await using _app = await openApp([thread("plain", "Plan the trip")], THREAD_ROWS, {
    path: "/settings/bots",
  });
  await userEvent.click(button("Customize"));
  await waitForLine("Status line", "hidden");
  await moveItem("Status line", "ArrowUp", "bottom");
  for (const to of ["middle", "bottom", "hidden"]) await moveItem("Inbox", "ArrowDown", to);
  await vi.waitFor(() =>
    expect(savedSettings().forkBotRowLayoutV2).toEqual({
      top: ["botIcon", "title:truncate", "spacer", "pin", "time:wide"],
      middle: [],
      bottom: ["botStatus"],
      hidden: ["botAsks", ...HIDDEN_BOT_ITEMS],
      keep: [],
    }),
  );
  expect(savedSettings()).toMatchObject(THREAD_ROWS);
});

it("keeps the two row editors' layouts apart, whichever control saves, and across a reload", async () => {
  using _settings = forgetSettings();
  await page.viewport(1400, 900);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, ...THREAD_ROWS });
  const botRows = {
    top: ["botIcon", "title:truncate", "botAsks", "spacer", "pin", "time:compact"],
    middle: [],
    bottom: ["botStatus", "spacer"],
    hidden: HIDDEN_BOT_ITEMS,
    keep: ["middle", "bottom"],
  };
  const editors = (
    <>
      <ForkBotRowLayoutRow />
      <SidebarRowLayoutRow />
    </>
  );
  {
    await using _screen = await render(editors);
    await userEvent.click(button("Customize").first());
    await waitForLine("Status line", "hidden");
    await userEvent.dragAndDrop(button("Move Status line"), line("Bottom"));
    await waitForLine("Status line", "bottom");
    await userEvent.click(button("Spacer"));
    await userEvent.click(button("Show Time and status as"));
    await userEvent.click(page.getByRole("menuitemradio", { name: "Icon only" }));
    await userEvent.click(page.getByRole("radio", { name: "Same height" }));
    await vi.waitFor(() => expect(savedSettings().forkBotRowLayoutV2).toEqual(botRows));
    expect(savedSettings()).toMatchObject(THREAD_ROWS);

    await userEvent.click(button("Done"));
    await expect.element(line("Hidden"), { timeout: 5_000 }).not.toBeInTheDocument();
    await userEvent.click(button("Customize").last());
    await waitForLine("Provider", "bottom");
    await moveItem("Provider", "ArrowDown", "hidden");
    await vi.waitFor(() =>
      expect(savedSettings().sidebarRowLayout).toEqual({
        ...THREAD_ROWS.sidebarRowLayout,
        bottom: [],
        hidden: ["agents", ...HIDDEN_THREAD_ITEMS],
      }),
    );
    expect(savedSettings().forkBotRowLayoutV2).toEqual(botRows);
  }

  __resetClientSettingsPersistenceForTests();
  await using _reloaded = await render(editors);
  await userEvent.click(button("Customize").first());
  await waitForLine("Status line", "bottom");
});

it("snoozes a row until a time typed in words", async () => {
  await using _app = await openApp([
    thread("current", "Open conversation"),
    thread("later", "Chase the invoice"),
  ]);
  await expect.element(page.getByText("Chase the invoice").first()).toBeVisible();
  await userEvent.hover(rowOf("Chase the invoice"));
  await userEvent.click(
    page.elementLocator(rowOf("Chase the invoice")).getByRole("button", { name: "Snooze thread" }),
  );
  await expect.element(page.getByRole("menuitem", { name: /Custom/ })).toBeVisible();
  const field = page.getByRole("textbox", { name: "Snooze until" });
  await expect.element(field, { timeout: 5_000 }).toBeVisible();
  await userEvent.fill(field, "in 3 days");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(
      dispatchedCommands().filter((command) => command.type === "thread.snooze"),
    ).toMatchObject([{ threadId: "later", snoozedUntil: expect.any(String) }]),
  );
});

it("goes to Today and to the Inbox from the command palette", async () => {
  // Both pages load on demand, and on a busy machine a first load can outlast the waits below.
  await Promise.all([
    import("~/components/today/TodayPage"),
    import("~/components/inbox/InboxPage"),
  ]);
  await using _app = await openApp([thread("current", "Open conversation")]);
  await expect.element(page.getByText("Open conversation").first()).toBeVisible();
  for (const [query, title, seen] of [
    ["briefing", "Today", page.getByRole("heading", { name: "Today", exact: true })],
    ["decisions", "Inbox", page.getByRole("heading", { name: "Inbox", exact: true })],
  ] as const) {
    openCommandPalette({ query });
    const choice = page.getByRole("option", { name: title, exact: true });
    await expect.element(choice, { timeout: 3_000 }).toBeVisible();
    await userEvent.click(choice);
    await expect.element(seen, { timeout: 3_000 }).toBeVisible();
  }
});

it("names no project on a thread that has none", async () => {
  await using _app = await openApp(
    [thread("scratch", "Quick question")],
    // The default layout drops the project's line altogether. This one keeps it.
    {
      sidebarRowLayout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: ["title:wrap"],
        bottom: [],
        hidden: [],
      },
    },
    {
      extraProjects: [],
      scratchWorkspaceRoot: "/workspace/render",
    },
  );
  await expect.element(page.getByText("Quick question").first()).toBeVisible();
  expect(rowOf("Quick question").textContent).not.toMatch(/render|No project/);
});

it("a draft sent with One-shot on starts a thread that settles by itself", async () => {
  const launches: Array<OrchestrationV2ThreadLaunchInput> = [];
  const draftId = DraftId.make("draft-one-shot");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("one-shot"),
    });
  await using _app = await openApp([], {}, { path: `/draft/${draftId}` });
  using _launch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    (input: OrchestrationV2ThreadLaunchInput) => {
      launches.push(input);
      return Effect.never;
    },
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  const oneShot = page.getByRole("button", { name: "One-shot" });
  await expect.element(oneShot, { timeout: 5_000 }).toBeVisible();
  await userEvent.click(oneShot);
  await userEvent.click(editor);
  await userEvent.keyboard("Rename the folder{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(messageIsOneShot(launches[0]!.initialMessage?.context)).toBe(true);
});

it("can show a row's status as its icon alone, and still says it to a screen reader", async () => {
  const failed = threadWithHistory("failed", 1);
  await using _app = await openApp(
    [
      thread("current", "Open conversation"),
      {
        ...failed,
        title: failedTitle,
        runs: [{ ...failed.runs[0]!, status: "failed" }],
        forkShell: {
          title: failedTitle,
          status: "failed",
          lastVisitedAt: DateTime.makeUnsafe("2022-01-01T00:00:00.000Z"),
        },
      },
    ],
    { sidebarRowLayout: { top: ["time:compact"], title: ["title"], bottom: [], hidden: [] } },
  );
  await expect.element(page.getByText(failedTitle).first()).toBeVisible();
  const words = rowOf(failedTitle).querySelector("[data-status-text]");
  expect(words?.textContent).toBeTruthy();
  expect(words!.getBoundingClientRect().width).toBeLessThanOrEqual(1);
});

it("shows a message an agent drafted as a card that can be sent", async () => {
  const base = threadWithHistory("draft", 1);
  const [first] = base.items;
  await using _app = await openApp([
    {
      ...base,
      items: [
        ...base.items,
        {
          ...(first as object),
          id: TurnItemId.make("comma-draft:1"),
          ordinal: 2,
          type: "comma_draft",
          conversationId: "conversation",
          draftId: "draft",
          draftUpdatedAt: 1,
          platform: "imessage",
          recipientName: "Sam Rivera",
          recipientAddress: "",
          text: draftBody,
          attachments: [],
          url: "https://comma.test",
          draftStatus: "open",
        } as unknown as FakeThread["items"][number],
      ],
    },
  ]);
  await expect.element(page.getByText("Answer 0 for draft.")).toBeVisible();
  await expect.element(page.getByText("Sam Rivera").first(), { timeout: 5_000 }).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Send/ }).last()).toBeEnabled();
});
