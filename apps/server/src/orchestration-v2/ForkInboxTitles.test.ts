import { expect, it } from "@effect/vitest";
import type { ForkBotItem } from "@t3tools/contracts/forkBots";

import {
  inboxCategory,
  inboxDraftTitle,
  inboxItemTitle,
  inboxQuestionTitle,
} from "./ForkInboxTitles.ts";

const asked = (header: string, question: string, forkTask = false) =>
  inboxQuestionTitle({ header, question, forkTask });
const reported = (summary: string, question: string) =>
  inboxItemTitle({ id: "AR-1", kind: "decide", summary, question } as ForkBotItem);

// Every bot's queue is older than the title field, so these rules are what the whole list reads like.
it("says what to do from a header, question or summary written without a title", () => {
  expect([
    asked("Load-in · Pier", "How do you want to handle the pier load-in?"),
    asked("HL-14 · Dentist", "How should the dentist's office be told?"),
    asked("Blood draw", "It was never booked. How should the agent reschedule it?"),
    asked("Rivera offer", "Ana Rivera wrote twice this week. What now?"),
    asked("Portal", "Clear the portal sign-in", true),
    asked("Tent sync", "Check (Recommended)", true),
    reported("#2368 sync drops late tickets; 37 missing. Land it? Default: hold", "Land #2368?"),
    reported("Sam still has the old role: revoke it?", "Sam still has the old role. Revoke it?"),
    reported("Ana offered Friday. Reply?", "Ana offered Friday. How do you want to reply?"),
    reported("Tent quote is in", "Should I accept the tent quote?"),
    reported("Menu fix", "Land acme/festival.example#42 so menus open on touch?"),
  ]).toEqual([
    "Decide how to handle the pier load-in",
    "Decide on Dentist",
    "Decide how to reschedule Blood draw",
    "Decide on Rivera offer",
    "Clear the portal sign-in",
    "Check Tent sync",
    "Land #2368: sync drops late tickets; 37 missing",
    "Revoke it: Sam still has the old role",
    "Decide how to reply: Ana offered Friday",
    "Accept the tent quote",
    "Land #42 so menus open on touch",
  ]);
});

it("never cuts a title inside a bracket, and lets the request's own shape decide its kind", () => {
  const long = reported(
    "Vendors",
    "Send the vendor packet to every supplier who replied (Pier Nine Audio, Dock Street Tents, Harbor Ice and five more)?",
  );
  expect(long).toBe("Send the vendor packet to every supplier who replied");
  expect(inboxCategory({ title: long })).toBe("decision");
  expect(inboxCategory({ title: "Pick a gift under $30" })).toBe("decision");
  expect(inboxCategory({ title: "Land #2368", task: true, category: "date" })).toBe("task");
});

it("tells two drafts to one person apart by their title, or by how they start", () => {
  const draft = {
    platform: "sms",
    recipientName: "Ana Rivera",
    recipientAddress: "",
    subject: null,
  };
  expect(inboxDraftTitle({ ...draft, title: "Tell Ana who to find Friday", text: "Hi" })).toBe(
    "Tell Ana who to find Friday",
  );
  expect(
    inboxDraftTitle({ ...draft, text: "Hey Ana! The van can load at 3.\nAsk for Jonah." }),
  ).toBe("Text Ana Rivera: The van can load at 3. Ask for Jonah.");
  expect(inboxDraftTitle({ ...draft, text: null })).toBe("Text Ana Rivera");
});
