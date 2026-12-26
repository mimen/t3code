import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { forkPullRequestEnding } from "@t3tools/contracts/forkInboxPullRequest";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import {
  createForkInboxActions,
  type ForkInboxClient,
  type ForkInboxJob,
  replayForkInboxJob,
} from "./forkInboxActions.ts";
import {
  type ForkInboxBriefingEntry,
  forkInboxBriefingId,
  forkInboxBriefingReply,
  forkInboxBriefingSubject,
} from "./forkInboxBriefings.ts";
import type { ForkInboxEntry } from "./forkInboxList.ts";
import { createForkInboxPhone } from "./forkInboxPhone.ts";
import {
  forkInboxLandingControl,
  forkInboxPullRequestLink,
  forkInboxPullRequestTarget,
} from "./forkInboxPullRequest.ts";
import { createForkInboxSession, type ForkInboxSavedSubmission } from "./forkInboxSession.ts";
import { forkInboxClosing } from "./forkInboxText.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const environmentId = EnvironmentId.make("mini");
const threadId = ThreadId.make("bot");
const entry: ForkInboxEntry = {
  environmentId,
  threadId,
  botId: "bot",
  key: "q",
  version: "1",
  type: "question",
  title: "Restart the Mac Mini",
  category: "decision",
  createdAt: "2027-01-01T12:00:00.000Z",
};

const lost = (outcomeUnknown?: true) =>
  AsyncResult.failure(
    Cause.fail(
      new EnvironmentRpcUnavailableError({
        environmentId,
        message: "Connection lost.",
        ...(outcomeUnknown ? { outcomeUnknown } : {}),
      }),
    ),
  );

function app(holds: boolean) {
  const sent: { readonly name: string; readonly input: unknown }[] = [];
  const results: Record<string, unknown[]> = {};
  const command = (name: string) => async (value: { readonly input: unknown }) => {
    sent.push({ name, input: value.input });
    return (results[name]?.shift() ?? AsyncResult.success({ outcome: "sent" })) as never;
  };
  let ids = 0;
  let disk: readonly ForkInboxSavedSubmission<ForkInboxJob>[] = [];
  const notify = vi.fn();
  const client: ForkInboxClient = {
    respond: command("respond"),
    dismiss: command("dismiss"),
    startTurn: command("startTurn"),
    actOnInbox: command("actOnInbox"),
    snoozeQuestion: command("snoozeQuestion"),
    snoozeItem: command("snoozeItem"),
    actOnDraft: command("actOnDraft"),
    answerSecret: command("answerSecret"),
    scheduleTask: command("scheduleTask"),
    interruptTurn: command("interruptTurn"),
    cancelQueuedRun: command("cancelQueuedRun"),
    readThread: () => ({ runtimeMode: "full-access", interactionMode: "default" }) as never,
    refresh: async () => {},
    readItem: async () => null,
    newId: () => `id-${++ids}`,
    messages: mSource,
    notify,
    holds,
  };
  const registry = AtomRegistry.make();
  const session = createForkInboxSession<ForkInboxJob>({
    registry,
    windowMs: 1_000,
    ...(holds
      ? {
          holding: {
            save: async (next: typeof disk) => {
              disk = next;
            },
            reachable: () => true,
            replay: (job: ForkInboxJob) =>
              replayForkInboxJob(client, job, { label: "", closes: [] }),
            stillOpen: () => true,
            retryMs: 1_000,
          },
        }
      : {}),
  });
  return {
    actions: createForkInboxActions(client, session),
    recreate: () => createForkInboxActions(client, session),
    state: () => registry.get(session.stateAtom),
    sent,
    results,
    notify,
    disk: () => disk,
  };
}

it("repeats a lost answer and a lost message under the ids they were made with", async () => {
  const { actions, sent, results, disk, notify } = app(true);
  results.respond = [lost(true)];
  results.startTurn = [lost(true)];
  actions.answer(entry, RuntimeRequestId.make("q"), { answers: { q: "Yes" } });
  actions.reply({ ...entry, key: "d" }, { text: "Which Erin?", attachments: [] });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(disk()).toHaveLength(2);
  // Stored as data, so the next start of the app can send the very same commands.
  expect(JSON.parse(JSON.stringify(disk()))).toEqual(disk());
  await vi.advanceTimersByTimeAsync(1_000);
  for (const name of ["respond", "startTurn"]) {
    const [first, second, ...more] = sent.filter((command) => command.name === name);
    expect(second!.input).toEqual(first!.input);
    expect(first!.input).toMatchObject({ commandId: expect.any(String) });
    expect(more).toEqual([]);
  }
  expect(disk()).toEqual([]);
  expect(notify).not.toHaveBeenCalled();
});

it("takes a rating back wherever it is, and sends only the last word on it before that", async () => {
  const { actions, sent, state } = app(false);
  const update = { environmentId, threadId, botId: "bot", id: "u", text: "Merged", at: "2027" };
  const changes = () => sent.map(({ input }) => (input as { readonly change: unknown }).change);
  actions.rate(update, "less");
  expect(await actions.unrate(update)).toBe(true);
  actions.rate(update, "less");
  actions.rate(update, "less", "Merges");
  await vi.advanceTimersByTimeAsync(1_000);
  const rating = { type: "rate", updateId: "u", rating: "less", reason: "Merges" };
  expect(changes()).toEqual([rating]);
  // The server has the first one, so dropping the unsent change of reason would not undo it.
  actions.rate(update, "less", "Deploys");
  expect(await actions.unrate(update)).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(changes()).toEqual([rating, { type: "rate", updateId: "u", rating: null }]);
  expect(state().closed.size).toBe(0);
});

it("takes a report off the list when it is done, not when it is replied to", async () => {
  const { actions, sent, results, state } = app(false);
  const report: ForkInboxBriefingEntry = {
    environmentId,
    threadId,
    botId: "models",
    id: "dec-23",
    report: "AI plan usage",
    takeaway: "Google AI Ultra has slack.",
    attachmentId: "page-html",
    height: 900,
    at: "2026-12-23T12:00:00.000Z",
  };
  const isClosed = () => state().closed.has(forkInboxBriefingId(report));
  actions.reply(forkInboxBriefingSubject(report), {
    text: forkInboxBriefingReply(report, "Drop it"),
    attachments: [],
  });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(isClosed()).toBe(false);
  expect(sent).toMatchObject([
    { input: { message: { text: "[Inbox reply · AI plan usage, Dec 23, 2026]\nDrop it" } } },
  ]);

  actions.finishBriefing(report);
  expect(isClosed()).toBe(true);
  results.actOnInbox = [lost()];
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sent.at(-1)).toMatchObject({
    name: "actOnInbox",
    input: { threadId, change: { type: "acknowledge", updateIds: ["dec-23"] } },
  });
  expect(isClosed()).toBe(false);
  expect(state().errors.get(forkInboxBriefingId(report))).toBe("Connection lost.");
});

it("returns what the server refused, with the reason", async () => {
  const { actions, results, state, notify } = app(true);
  results.actOnDraft = [AsyncResult.success({ outcome: "changed" })];
  const draft = {
    type: "comma_draft",
    id: TurnItemId.make("d"),
    threadId,
    draftId: "c1",
    draftUpdatedAt: 1,
    recipientName: "Erin",
  } as never;
  actions.sendDraft(entry, draft, { type: "send", text: "hey", seenMovedAt: null });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(state().closed.size).toBe(0);
  expect([...state().errors.values()]).toEqual([
    "The draft to Erin was edited in Comma. Check the new text and submit again.",
  ]);
  expect(notify).toHaveBeenCalledOnce();
});

it("hands a question or a draft to the thread started on it, and leaves a secret in the list", async () => {
  const { actions, sent } = app(false);
  const started = (item: object) => actions.startThread(entry, item as never, "Read up on this.");
  expect(await started({ type: "user_input_request", requestId: "q" })).toBe(true);
  expect(await started({ type: "comma_draft", id: "comma-draft:d" })).toBe(true);
  expect(await started({ type: "secret_request", id: "s" })).toBe(true);
  expect(sent.flatMap(({ name, input }) => (name === "actOnInbox" ? [input] : []))).toMatchObject([
    { change: { type: "hand_off", requestId: "q" } },
    { change: { type: "hand_off", requestId: "comma-draft:d" } },
  ]);
});

it("without a store, brings back what found no connection, as the web app does", async () => {
  const { actions, sent, results, state, notify } = app(false);
  results.respond = [lost()];
  actions.answer(entry, RuntimeRequestId.make("q"), async () => ({ answers: { q: "Yes" } }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sent).toHaveLength(1);
  expect([...state().errors.values()]).toEqual(["Connection lost."]);
  expect(notify).toHaveBeenCalledOnce();
});

it("a phone closed on an answer sends it once at the next start, when its machine is back", async () => {
  const sent: unknown[] = [];
  let disk: string | null = null;
  const start = (connectionState: "connected" | "offline") => {
    const registry = AtomRegistry.make();
    const machines = Atom.make([{ environmentId, connectionState }] as never[]);
    const phone = createForkInboxPhone({
      registry,
      machinesAtom: machines,
      list: {
        inboxAtom: Atom.make({
          entries: [entry],
          updates: [],
          briefings: [],
          more: 0,
          reach: { pending: false, unreached: [] },
        }),
        refresh: async () => {},
      } as never,
      commands: {
        newId: () => "answer-1",
        messages: mSource,
        readThread: () => null,
        respond: async (value: { readonly input: unknown }) => {
          sent.push(value.input);
          return AsyncResult.success({ sequence: 1 });
        },
      } as never,
      read: async () => disk,
      write: async (saved) => void (disk = saved),
    });
    let tell = (_state: string) => {};
    phone.install((listener) => {
      tell = listener;
      return () => {};
    });
    return { registry, machines, phone, tell: (state: string) => tell(state) };
  };
  const before = start("offline");
  const requestId = RuntimeRequestId.make("q");
  before.phone.actions.answer(entry, requestId, { answers: { q: "Yes" } });
  expect(before.registry.get(before.phone.countAtom)).toBe(0);
  before.tell("background");
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual([]);

  const after = start("offline");
  await vi.advanceTimersByTimeAsync(0);
  expect(after.registry.get(after.phone.countAtom)).toBe(0);
  after.registry.set(after.machines, [{ environmentId, connectionState: "connected" }] as never[]);
  after.tell("active");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sent).toMatchObject([{ commandId: "answer-1", requestId: "q", answers: { q: "Yes" } }]);
});

it("sends typed words at once, about the version on screen, and again as the same message", async () => {
  const { actions, sent, results, state } = app(true);
  results.startTurn = [lost(true)];
  const item = {
    type: "comma_draft",
    id: TurnItemId.make("comma-draft:two"),
    text: "Hi",
    forkTalk: { id: "comma-draft:one", messages: [], drafts: [{}] },
  } as unknown as Parameters<typeof actions.say>[1];
  const draft = { ...entry, key: "comma-draft:two", talk: { id: "comma-draft:one" } };
  actions.say(draft, item, "shorter", { text: "shorter", attachments: [] });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(1);
  expect(state().closed.size).toBe(0);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0]!.input).toMatchObject({
    message: { text: "[Inbox reply · Restart the Mac Mini]\nshorter" },
    forkInboxTalk: { requestId: "comma-draft:two", revision: 2, text: "shorter" },
  });
  expect(state().outgoing).toMatchObject([{ about: "mini\nbot\ncomma-draft:one", phase: "sent" }]);
});

const HEAD = "0d4b0f79e2ce58761c0da328051489be04fa6254";
const review = (more: object = {}, status = "waiting") =>
  ({
    type: "user_input_request",
    requestId: "q",
    status,
    questions: [{ id: "decision-2", question: "Merge it?", options: [], forkRevision: 2, ...more }],
  }) as never;

it("closes a request for its merged pull request at once, one time, and says so", async () => {
  const { actions, sent, state, notify } = app(true);
  const asked = { ...entry, key: "merged-here" };
  const pullRequest = { state: "merged", number: 42, headSha: HEAD };
  const seen = { named: true, watched: true };
  // The page sees it end from the merge's own reply and from the read that follows.
  const [first, second] = await Promise.all([
    actions.settlePullRequest(asked, review(), pullRequest, seen),
    actions.settlePullRequest(asked, review(), pullRequest, seen),
  ]);
  expect([first, second]).toEqual([true, false]);
  expect(await actions.settlePullRequest(asked, review(), pullRequest, seen)).toBe(false);
  expect(sent).toEqual([
    {
      name: "respond",
      input: expect.objectContaining({
        answers: { "decision-2": forkPullRequestEnding(pullRequest) },
      }),
    },
  ]);
  expect(notify).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: "success", title: "Merged #42" }),
  );
  // A merge cannot be taken back, so nothing offers to.
  expect(state().pending).toEqual([]);
});

it("approves the version on screen to land, and says when it was refused", async () => {
  const { actions, sent, results, state, notify } = app(true);
  const land = { repository: "acme/app", number: 42, headSha: HEAD, revision: 2 };
  results.respond = [
    AsyncResult.failure(Cause.fail(new Error("#42 has new commits, so nothing was approved."))),
  ];
  expect(await actions.approveLanding(entry, review(), land)).toBe(false);
  expect(notify).toHaveBeenLastCalledWith({
    type: "error",
    title: "#42 was not approved",
    description: "#42 has new commits, so nothing was approved.",
  });
  expect(await actions.approveLanding(entry, review(), land)).toBe(true);
  expect(sent.at(-1)).toEqual({
    name: "respond",
    input: expect.objectContaining({ answers: {}, forkLand: land }),
  });
  expect(notify).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "success", title: "Approved #42 to land" }),
  );
  // It was confirmed before it left, so no Undo pretends it has not gone yet.
  expect(state().pending).toEqual([]);
});

it("hands over the times on screen once, also after the connection was gone", async () => {
  const { actions, sent, results, state, disk } = app(true);
  const windows = [{ start: "2040-01-03T14:00", end: "2040-01-03T16:00" }];
  const item = {
    requestId: RuntimeRequestId.make("q"),
    questions: [{ id: "decision-2", forkRevision: 2 }],
  } as unknown as Parameters<typeof actions.offerTimes>[1];
  actions.offerTimes(entry, item, [], []);
  expect(state().pending).toEqual([]);
  results.respond = [lost()];
  actions.offerTimes(entry, item, windows, ["Tue, Jan 3, 2 to 4 PM"]);
  expect(state().pending).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(0);
  // It is data, so the phone finds it again after a restart.
  expect(disk()[0]?.job).toMatchObject({ forkOffer: { revision: 2, windows } });
  await vi.advanceTimersByTimeAsync(2_500);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0]?.input).toMatchObject({ answers: {}, forkOffer: { revision: 2, windows } });
  expect(state().pending).toEqual([]);
});

it("offers an approval only for a version it can name", () => {
  const pr = {
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    headSha: HEAD.toUpperCase(),
    baseBranch: "main",
    number: 42,
  };
  expect(forkInboxLandingControl(pr, mSource)).toMatchObject({ blocked: null, headSha: HEAD });
  for (const change of [
    { state: "merged" },
    { isDraft: true },
    { mergeability: "conflicting" },
    { headSha: HEAD.slice(0, 7) },
  ])
    expect(forkInboxLandingControl({ ...pr, ...change }, mSource)).toMatchObject({
      blocked: expect.any(String),
      headSha: undefined,
    });
});

it("tries again where the bot's machine was out of reach, and leaves an open one alone", async () => {
  const { actions, sent, results, notify } = app(true);
  results.respond = [lost()];
  const asked = { ...entry, key: "merged-away" };
  const closed = { state: "closed", number: 7, closedAt: "2027-01-02T12:00:00.000Z" };
  const seen = { named: false, watched: false };
  const settle = (pullRequest: Parameters<typeof actions.settlePullRequest>[2]) =>
    actions.settlePullRequest(asked, review(), pullRequest, seen);
  expect(await settle({ state: "open", number: 7 })).toBe(false);
  // Closed before the bot asked, so the question is about something else.
  expect(await settle({ ...closed, closedAt: "2026-12-31T12:00:00.000Z" })).toBe(false);
  expect(sent).toEqual([]);
  expect(await settle(closed)).toBe(false);
  expect(await settle(closed)).toBe(true);
  expect(sent).toHaveLength(2);
  expect(notify).not.toHaveBeenCalled();
});

it("finds the project that can read the pull request, on the bot's machine first", () => {
  const project = (id: string, machine: string, repository: string) => ({
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make(machine),
    repositoryIdentity: {
      canonicalKey: `github.com/${repository}`,
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: `https://github.com/${repository}.git`,
      },
      provider: SourceControlProviderKind.make("github"),
    },
  });
  const find = (item: never, projects: ReturnType<typeof project>[], category = "code") =>
    forkInboxPullRequestTarget({
      entry: { environmentId, category },
      item,
      projects,
      configLoaded: () => true,
      projectId: undefined,
    });
  const named = review({ forkFacts: { pullRequest: { repository: "acme/app", number: 42 } } });
  const laptop = project("laptop-app", "laptop", "acme/app");
  const own = project("app", "mini", "acme/app");
  expect(find(named, [laptop, own])).toEqual({
    environmentId,
    reference: { projectId: "app", repository: "acme/app", number: 42, host: "github.com" },
    url: "https://github.com/acme/app/pull/42",
    named: true,
  });
  expect(find(named, [laptop])?.environmentId).toBe("laptop");
  const pullRequest = { repository: "acme/app", number: 42, botLands: true };
  expect(find(review({ forkFacts: { pullRequest } }), [own])?.landing).toEqual({
    repository: "acme/app",
    number: 42,
    revision: 2,
  });
  expect(find(named, [])).toBeNull();
  // Until bots name it, one link in a pull request review stands for it. Two could be either.
  const url = "https://github.com/acme/app/pull";
  const linked = (forkContext: string) => review({ forkContext });
  expect(find(linked(`Ready: ${url}/42. See ${url}/42/files.`), [own])).toMatchObject({
    reference: { number: 42 },
    named: false,
  });
  expect(find(linked(`${url}/42 or ${url}/43`), [own])).toBeNull();
  expect(find(linked(`${url}/42`), [own], "decision")).toBeNull();
  expect(forkInboxPullRequestLink(named)).toBe(`\n\n[acme/app#42](${url}/42)`);
});

it("shows how a pull request ended, with nothing to take back", () => {
  const closing = (answer: string, forkLanding?: object) =>
    forkInboxClosing(
      {
        ...(review({}, "completed") as object),
        forkResolvedBy: "user",
        forkLanding,
        questionAnswer: { answers: { "decision-2": answer } },
        completedAt: DateTime.makeUnsafe(0),
      } as never,
      { bot: "Engineer", fromHistory: true, m: mSource },
    );
  expect(closing(forkPullRequestEnding({ state: "merged", number: 42 }))).toMatchObject({
    ending: { by: "You", text: "Merged #42" },
    typed: [],
    canTakeBack: false,
  });
  expect(closing("Merged #42 already? Send it on Mondays.")).toMatchObject({ canTakeBack: true });
  // An approval can be taken back until its bot has landed it.
  const landing = { number: 42, headSha: HEAD };
  expect(closing("Approved", landing)).toMatchObject({
    ending: { by: "You", text: "Approved #42 to land at 0d4b0f7. Waiting to land" },
    typed: [],
    canTakeBack: true,
  });
  expect(closing("Approved", { ...landing, endedAs: "merged" })).toMatchObject({
    ending: { by: "You", text: "Approved #42 to land. It has merged" },
    canTakeBack: false,
  });
});

it("sets resendAfterSocketLoss false on held phone messages, surfaces interrupted web submits, and keeps ratings across recreated actions (J2, J3, J6)", async () => {
  // J2: held phone message jobs fail fast on socket loss instead of hanging nextSession.
  const phone = app(true);
  phone.actions.reply(entry, { text: "Check the status", attachments: [] });
  await vi.advanceTimersByTimeAsync(1_000);
  const startTurnCall = phone.sent.find((call) => call.name === "startTurn");
  expect(startTurnCall?.input).toMatchObject({ resendAfterSocketLoss: false });

  // J3: interrupted web RPC reopens the item with an error instead of silently finishing.
  const web = app(false);
  web.results.respond = [AsyncResult.failure(Cause.interrupt(1))];
  web.actions.answer(entry, RuntimeRequestId.make("fork:inbox:q:1"), {
    answers: { "decision-1": "Yes" },
  });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(web.notify).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));

  // J6: recreating actions against the same session preserves server-confirmed ratings.
  const web2 = app(false);
  const update = { environmentId, threadId, botId: "bot", id: "u1", text: "Merged #1", at: "2027" };
  web2.actions.rate(update, "more");
  await vi.advanceTimersByTimeAsync(1_000);
  const recreated = web2.recreate();
  expect(await recreated.unrate(update)).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(web2.sent.filter((call) => call.name === "actOnInbox")).toHaveLength(2);
});

it("reports snooze/takeBack failures, keeps hand_off error visible, and wakes phone badge counts on snooze expiry (K7, K9)", async () => {
  // K9: snooze failure returns false and notifies; takeBack failure notifies; startThread hand_off error is not overwritten by Thread started.
  const web = app(false);
  web.results.snoozeItem = [AsyncResult.failure(Cause.fail(new Error("Snooze failed")))];
  const reportedEntry = { ...entry, reported: true as const, itemId: "item-1" };
  expect(await web.actions.snooze(reportedEntry, null, "2027-01-01T15:00:00.000Z")).toBe(false);
  expect(web.notify).toHaveBeenCalledWith(
    expect.objectContaining({ type: "error", description: "Snooze failed" }),
  );

  web.notify.mockClear();
  web.results.actOnInbox = [AsyncResult.failure(Cause.fail(new Error("Take back failed")))];
  expect(await web.actions.takeBack(entry)).toBe(false);
  expect(web.notify).toHaveBeenCalledWith(
    expect.objectContaining({ type: "error", description: "Take back failed" }),
  );

  web.notify.mockClear();
  web.results.actOnInbox = [AsyncResult.failure(Cause.fail(new Error("Hand-off failed")))];
  const qItem = {
    type: "user_input_request",
    requestId: RuntimeRequestId.make("q"),
    questions: [],
  } as unknown as Parameters<typeof web.actions.startThread>[1];
  expect(await web.actions.startThread(entry, qItem, "Brief")).toBe(false);
  expect(web.notify).toHaveBeenCalledTimes(1);
  expect(web.notify).toHaveBeenCalledWith(
    expect.objectContaining({ type: "error", description: "Hand-off failed" }),
  );

  // K7: snoozed entry wakes up in phone countAtom when wall clock passes snoozedUntil.
  vi.setSystemTime(Date.parse("2027-01-01T12:00:00.000Z"));
  const registry = AtomRegistry.make();
  const machines = Atom.make([{ environmentId, connectionState: "connected" }] as never[]);
  const snoozedEntry = { ...entry, snoozedUntil: "2027-01-01T12:02:00.000Z" };
  const phone = createForkInboxPhone({
    registry,
    machinesAtom: machines,
    list: {
      inboxAtom: Atom.make({
        entries: [snoozedEntry],
        updates: [],
        briefings: [],
        more: 0,
        reach: { pending: false, unreached: [] },
      }),
      refresh: async () => {},
    } as never,
    commands: { newId: () => "id", messages: mSource, readThread: () => null } as never,
    read: async () => null,
    write: async () => {},
  });
  const uninstall = phone.install(() => () => {});
  expect(registry.get(phone.countAtom)).toBe(0);
  await vi.advanceTimersByTimeAsync(121_000);
  expect(registry.get(phone.countAtom)).toBe(1);
  uninstall();
});

it("notifies that a replied item is with the agent and moves it out of open", async () => {
  const { actions, notify, state } = app(false);
  const item = {
    type: "user_input_request",
    requestId: RuntimeRequestId.make("q"),
    questions: [{ id: "q", forkRevision: 1, header: "Ops", question: "Restart?", options: [] }],
  } as never;
  actions.say(entry, item, "Let Mateo handle this.", {
    text: "Let Mateo handle this.",
    attachments: [],
  });
  expect(notify).toHaveBeenCalledWith({
    type: "success",
    title: "With the agent",
    description: entry.title,
  });
  expect(state().outgoing).toMatchObject([{ text: "Let Mateo handle this.", phase: "sending" }]);
});
