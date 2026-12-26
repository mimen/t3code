import {
  MessageId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { recentUserMessages } from "./ForkInboxDecisions.ts";
import { commitmentAction, taskCommitments } from "./ForkTaskCommitment.ts";

const thread = { id: ThreadId.make("printing") };
const now = DateTime.makeUnsafe(100);
const base = {
  id: TurnItemId.make("prompt"),
  threadId: thread.id,
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed",
  title: null,
  startedAt: now,
  completedAt: now,
  updatedAt: now,
} as const;
const message = {
  ...base,
  type: "user_message",
  createdBy: "user",
  creationSource: "mobile",
  messageId: MessageId.make("chat"),
  inputIntent: "turn_start",
  text: "I’ll call the printer myself.",
  attachments: [],
} as const satisfies OrchestrationV2TurnItem;
const requestId = RuntimeRequestId.make("fork:inbox:printer:0");
const label = "I’ll take care of that tomorrow";
const question = "Who will check the print proof?";
const answer = {
  ...base,
  id: TurnItemId.make("answered"),
  type: "user_input_request",
  requestId,
  forkResolvedBy: "user",
  questions: [
    {
      id: "decision-2",
      forkRevision: 2,
      header: "Print",
      question,
      options: [{ label, description: "Check the proof in person." }],
    },
  ],
  questionAnswer: { requestId, answers: { "decision-2": label }, attachmentsByQuestionId: {} },
} as const satisfies OrchestrationV2TurnItem;

it("binds the task title to a single explicit commitment", () => {
  expect(commitmentAction(message.text)).toBe("Call the printer");
  expect(commitmentAction("I'll ask Mateo myself")).toBe("Ask Mateo");
  expect(commitmentAction("I'll tell Mateo myself")).toBe("Tell Mateo");
  expect(commitmentAction("I'll get the paperwork myself")).toBe("Get the paperwork");
  expect(commitmentAction("I'll reply to Mauni myself (Recommended)")).toBe("Reply to Mauni");
  expect(commitmentAction("I'll switch my iPhone to Gmail Contacts (Recommended).")).toBe(
    "Switch my iPhone to Gmail Contacts",
  );
  expect(commitmentAction("I'll check (Recommended)")).toBe("");
  expect(commitmentAction("Remind me to cancel the order.")).toBe("Cancel the order");
  const command =
    "Put a task in my Inbox to check the printed sleeve against the blue proof on my desk.";
  expect(
    taskCommitments({
      thread,
      turnItems: [{ ...message, text: command + " I have to do that part in person." }],
    }),
  ).toEqual([{ itemId: message.id, quote: command }]);
  for (const text of [
    "You can call them.",
    "Go ahead.",
    "I'll let you call.",
    "I will not call.",
    "I'll never call.",
    "I'll have you call.",
    "I'll ask you to call.",
    "I'll tell you to call.",
    "I'll get you to call.",
    "Remind me to pay the printer. Actually don't.",
    "Remind me to pay the printer. Never mind.",
    "I'll do it myself.",
    "I'll call if needed.",
    "I'll probably call.",
    "I'll call them?",
    "I'll try to call.",
    "I'll approve your call.",
    "She said: I'll call.",
    "“I'll call.”",
    "I'll call. Actually no.",
    "REPORT-1: I'll call them.",
  ])
    expect(taskCommitments({ thread, turnItems: [{ ...message, text }] }), text).toEqual([]);
});

it("ignores machine deliveries and invalidates earlier evidence on a newer human correction", () => {
  const automated: OrchestrationV2TurnItem[] = [
    { ...message, scheduledTaskId: ScheduledTaskId.make("scheduled") },
    { ...message, senderThreadId: ThreadId.make("foreign") },
    { ...message, creationSource: "mcp" },
    { ...message, messageId: MessageId.make("async-answer:earlier") },
    { ...message, messageId: MessageId.make("approval-feedback:earlier") },
  ];
  expect(taskCommitments({ thread, turnItems: automated })).toEqual([]);
  // t3_list_requests shows these as the user's own words, so an agent's must never be among them.
  expect(recentUserMessages(thread.id, [...automated, message])).toEqual([
    { text: message.text, sentAt: DateTime.formatIso(now) },
  ]);
  const correction = { ...message, ordinal: 2, text: "Never mind." };
  const later = { ...answer, completedAt: DateTime.makeUnsafe(101) };
  expect(taskCommitments({ thread, turnItems: [later, correction, message] })).toEqual([
    { itemId: answer.id, quote: label, sourceQuestion: question },
  ]);
  expect(taskCommitments({ thread, turnItems: [answer, correction, message] })).toEqual([]);
});

it("requires the current option on the specific decision the human answered", () => {
  const turnItems: OrchestrationV2TurnItem[] = [
    { ...answer, forkResolvedBy: "system" },
    { ...answer, forkResolvedBy: "agent" },
    { ...answer, questionAnswer: { ...answer.questionAnswer, requestId: "another" } },
    { ...answer, questionAnswer: { ...answer.questionAnswer, answers: { "decision-1": label } } },
    {
      ...answer,
      questionAnswer: { ...answer.questionAnswer, answers: { "decision-2": message.text } },
    },
    { ...answer, questions: [{ ...answer.questions[0], forkTask: true }] },
    { ...answer, forkReopenedAs: RuntimeRequestId.make("fork:inbox:reopened") },
  ];
  expect(taskCommitments({ thread, turnItems })).toEqual([]);
  // Commenting on an unrelated Inbox item must not invalidate an earlier commitment (G11).
  const inboxComment = {
    ...message,
    ordinal: 3,
    completedAt: DateTime.makeUnsafe(200),
    text: "[Inbox reply · Unrelated item · rev 1]\nLooks good.",
  };
  expect(taskCommitments({ thread, turnItems: [answer, inboxComment] })).toEqual([
    { itemId: answer.id, quote: label, sourceQuestion: question },
  ]);
});
