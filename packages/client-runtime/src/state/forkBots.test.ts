import { EnvironmentId, ProjectId, ThreadId, TurnItemId } from "@t3tools/contracts";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  commaDraftAfterAction,
  commaDraftEdit,
  commaDraftEdits,
  commaDraftFields,
  forkAttachmentQuestionId,
  forkPriorDrafts,
  forkBackgroundActions,
  forkQuestionsPrompt,
  isForkCommaDraftSnoozed,
} from "./forkBots.ts";
import { applyOrchestrationV2ProjectionEvent } from "./orchestrationV2Projection.ts";

const now = DateTime.makeUnsafe("2026-11-23T00:00:00.000Z");
const later = DateTime.makeUnsafe("2026-11-23T01:00:00.000Z");
const threadId = ThreadId.make("thread-bot");
it("keeps the mobile email subject only through the acknowledged body save", () => {
  const environmentId = EnvironmentId.make("primary");
  const item = {
    threadId,
    id: TurnItemId.make("item:email"),
    draftId: "email",
    recipientAddress: "studio@example.invalid",
    draftUpdatedAt: 1,
    text: "Original",
    subject: "Original subject",
  };
  const edit = commaDraftEdit(
    item,
    { subject: "Release" },
    commaDraftEdit(item, { text: "Friday" }, null),
  );
  const saved = { ...item, draftUpdatedAt: 2, text: "Friday" };
  const ack = commaDraftAfterAction(
    item,
    { type: "save", text: "Friday" },
    { outcome: "saved", savedVersion: { draftId: item.draftId, draftUpdatedAt: 2 } },
    edit,
  );
  expect(commaDraftFields(saved, ack)).toEqual({ text: "Friday", subject: "Release" });
  expect(commaDraftFields({ ...saved, draftUpdatedAt: 3 }, ack).subject).toBe(item.subject);
  expect(commaDraftFields({ ...saved, subject: "Remote" }, ack).subject).toBe("Remote");
  expect(
    commaDraftAfterAction(
      item,
      { type: "snooze", snoozedUntil: "2099-01-01T00:00:00.000Z" },
      { outcome: "snoozed" },
      edit,
    ),
  ).toBe(edit);
  const send = { type: "send", text: "Friday", seenMovedAt: null } as const;
  expect(
    commaDraftAfterAction(item, send, { outcome: "changed", moved: { by: "them", at: 5 } }, edit),
  ).toBe(edit);
  expect(commaDraftAfterAction(item, send, { outcome: "changed" }, edit)).toBeNull();
  expect(
    isForkCommaDraftSnoozed(
      { forkSnoozedUntil: "2026-12-05T15:00:00Z" },
      Date.parse("2026-12-05T12:00:00Z"),
    ),
  ).toBe(true);
  expect(
    isForkCommaDraftSnoozed(
      { forkSnoozedUntil: "2026-12-05T12:00:00Z" },
      Date.parse("2026-12-05T12:00:00Z"),
    ),
  ).toBe(false);
  const edits = commaDraftEdits(environmentId, item);
  expect(commaDraftEdits(environmentId, saved)).toBe(edits);
  expect(commaDraftEdits(EnvironmentId.make("other"), item)).not.toBe(edits);
  expect(
    commaDraftEdits(environmentId, { ...item, recipientAddress: "other@example.invalid" }),
  ).not.toBe(edits);
});

it("tracks only live local human waits and never surfaces commands in the Inbox", () => {
  const wait = {
    taskId: "auth",
    kind: "command",
    awaited: true,
    needsUserAction: true,
    description: "Finish sign-in",
    command: "private command",
  } as const;
  const shell = {
    environmentId: EnvironmentId.make("environment-one"),
    id: threadId,
    archivedAt: null,
    pendingBackgroundTasks: [
      wait,
      wait,
      { ...wait, taskId: "inherited", sourceThreadId: ThreadId.make("other") },
      { taskId: "build", kind: "command", awaited: true },
    ],
  } as const;
  const actions = forkBackgroundActions(shell);
  expect(actions).toHaveLength(1);
  const id = actions[0]?.requestId;
  expect(actions[0]?.description).toBe("Finish sign-in");
  expect(JSON.stringify(actions)).not.toContain("private command");
  expect(
    forkBackgroundActions({
      ...shell,
      pendingBackgroundTasks: [{ ...wait, description: "https://example.invalid/private" }],
    })[0],
  ).toMatchObject({ requestId: id, description: null });
  expect(
    forkBackgroundActions({ ...shell, environmentId: EnvironmentId.make("environment-two") })[0]
      ?.requestId,
  ).not.toBe(id);
  expect(
    forkBackgroundActions({ ...shell, id: ThreadId.make("other-thread") })[0]?.requestId,
  ).not.toBe(id);
  expect(forkBackgroundActions({ ...shell, archivedAt: "2026-11-23T00:00:00.000Z" })).toEqual([]);
  expect(
    forkBackgroundActions({
      ...shell,
      pendingBackgroundTasks: [{ ...wait, needsUserAction: undefined }],
    }),
  ).toEqual([]);
  expect(forkBackgroundActions({ ...shell, pendingBackgroundTasks: [] })).toEqual([]);
});

const projection = {
  thread: {
    id: threadId,
    projectId: ProjectId.make("project-bot"),
    title: "Needs you",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  },
  runs: [],
  attempts: [],
  nodes: [],
  subagents: [],
  providerSessions: [],
  providerThreads: [],
  providerTurns: [],
  runtimeRequests: [],
  messages: [],
  plans: [],
  turnItems: [],
  checkpointScopes: [],
  checkpoints: [],
  contextHandoffs: [],
  contextTransfers: [],
  visibleTurnItems: [],
  updatedAt: now,
} as OrchestrationV2ThreadProjection;

const botSet = (botId: string | null) =>
  ({
    id: `event-bot-${botId}`,
    type: "thread.bot-set",
    threadId,
    occurredAt: later,
    payload: { ...projection.thread, botId, updatedAt: later },
  }) as OrchestrationV2DomainEvent;

describe("thread.bot-set", () => {
  it("sets and clears the bot without counting as activity", () => {
    const set = applyOrchestrationV2ProjectionEvent(projection, botSet("coordinator"));
    expect(set?.thread.botId).toBe("coordinator");
    expect(set?.updatedAt).toEqual(now);
    const cleared = applyOrchestrationV2ProjectionEvent(set!, botSet(null));
    expect(cleared?.thread.botId).toBeNull();
  });
});

it("offers earlier drafts for review without seeding the current decision", () => {
  const key = (id: string) => "thread-" + encodeURIComponent(JSON.stringify(["ask", id]));
  expect(forkAttachmentQuestionId(key("decision-2"), key)).toBe("decision-2");
  expect(forkAttachmentQuestionId("other" + key("decision-2"), key)).toBeUndefined();
  const drafts = {
    "decision-1": { customAnswer: "Friday" },
    "decision-3": { selectedOptionValues: ["Mix"] },
    "decision-4": { customAnswer: " " },
    "decision-5": { customAnswer: "Today" },
    "decision-6": { customAnswer: "Future" },
    other: { customAnswer: "native" },
  };
  expect(forkPriorDrafts(undefined, drafts)).toEqual([]);
  expect(forkPriorDrafts(5, drafts, ["decision-2", "decision-3"])).toEqual([
    { questionId: "decision-3", revision: 3, draft: drafts["decision-3"] },
    { questionId: "decision-2", revision: 2, draft: {} },
    { questionId: "decision-1", revision: 1, draft: drafts["decision-1"] },
  ]);
});

describe("forkQuestionsPrompt", () => {
  it("starts a session in a bot's thread, and works through questions anywhere else", () => {
    expect(forkQuestionsPrompt("cfo")).toBe("/here");
    expect(forkQuestionsPrompt(null)).toBe("/q");
    expect(forkQuestionsPrompt(undefined)).toBe("/q");
  });
});
