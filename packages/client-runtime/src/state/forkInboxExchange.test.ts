import { EnvironmentId, CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { forkInboxRequestId } from "@t3tools/contracts/forkInbox";
import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts/orchestrationV2";
import { expect, it } from "vite-plus/test";

import { forkInboxBefore, forkInboxExchange, forkInboxTint } from "./forkInboxExchange.ts";
import {
  followForkInboxEntry,
  type ForkInboxEntry,
  forkInboxEntryId,
  forkInboxLines,
  forkInboxTalkId,
  groupForkInbox,
  splitForkInbox,
  withClosedForkInboxEntry,
} from "./forkInboxList.ts";
import type { ForkInboxQuestionItem } from "./forkInboxText.ts";

const tinted = (before: string, after: string) =>
  forkInboxTint(before, after)
    .map(({ text, fresh }) => (fresh ? `[${text}]` : text))
    .join("");

it("tints what is new, whole sentences where most of one is", () => {
  expect(
    tinted(
      "We can't make Vitess work this year, so please go ahead with New York. Would love to find another date for him.\n\nMilad",
      "We can't make Vitess work in March, so please go ahead with New York. Would Saturday, October 30 work for him instead? It's our Freakuency show in San Diego.\n\nMilad",
    ),
  ).toBe(
    "We can't make Vitess work [in March], so please go ahead with New York. [Would Saturday, October 30 work for him instead? It's our Freakuency show in San Diego.]\n\nMilad",
  );
  expect(tinted("Same words", "Same words")).toBe("Same words");
  expect(tinted("Two lines. One more.", "Two lines.")).toBe("Two lines.");
  expect(tinted("", "All new")).toBe("[All new]");
});

const version = (revision: number, picture: string): OrchestrationV2UserInputQuestion => ({
  id: `decision-${revision}`,
  forkRevision: revision,
  header: "Cover",
  question: "Use this cover?",
  forkContext: `The cover.\n\n![cover](${picture})`,
  options: [],
});
const requestId = forkInboxRequestId(CommandId.make("ask"), 0);
const at = "2027-01-01T12:00:00.000Z";
const said = (from: string, text: string, revision: number) => ({
  id: text,
  from,
  text,
  at,
  revision,
});
const cover = {
  type: "user_input_request",
  requestId,
  questions: [version(3, "/c.jpg")],
  forkPriorQuestions: [version(1, "/a.jpg"), version(2, "/b.jpg")],
  forkTalk: {
    id: requestId,
    messages: [
      said("user", "brighter", 1),
      said("bot", "Brighter now.", 2),
      said("user", "lose the small print", 2),
      said("bot", "Only your names are left.", 3),
    ],
  },
} as unknown as ForkInboxQuestionItem;

it("shows the last exchange, folds the rest, and says which picture became which", () => {
  const { earlier, latest, workingSince } = forkInboxExchange(cover, []);
  expect(earlier.map(({ text }) => text)).toEqual(["brighter", "Brighter now."]);
  expect(latest.map(({ text }) => text)).toEqual([
    "lose the small print",
    "Only your names are left.",
  ]);
  expect(latest[1]!.pictures).toEqual({ before: "/b.jpg", after: ["/c.jpg"] });
  expect(workingSince).toBeNull();
  // The version the last words were about, not the one before it.
  expect(forkInboxBefore(cover)?.context).toContain("/b.jpg");
  const answered = {
    ...cover,
    forkTalk: {
      ...cover.forkTalk!,
      messages: [...cover.forkTalk!.messages, said("user", "good", 3)],
    },
  };
  expect(forkInboxBefore(answered)).toBeNull();
});

it("shows words on their way once, moves the item to bots immediately, and returns it when the bot replies", () => {
  const entry: ForkInboxEntry = {
    environmentId: EnvironmentId.make("mini"),
    threadId: ThreadId.make("bot"),
    botId: "bot",
    key: requestId,
    type: "question",
    title: "Publish the set",
    category: "review",
    createdAt: at,
  };
  const about = forkInboxTalkId(entry);
  const outgoing = (messageId: string) =>
    [
      { id: "1", about, messageId, text: "one more", at, phase: "sending", editable: false },
    ] as const;
  const sent = forkInboxExchange(cover, outgoing("new"));
  expect(sent.latest.map(({ text }) => text)).toEqual(["one more"]);
  expect(sent.workingSince).toBe(at);
  expect(forkInboxExchange(cover, outgoing("lose the small print")).latest).toHaveLength(2);

  const sending = splitForkInbox([entry], Date.parse(at), { sending: new Set([about]) });
  expect([sending.open.length, sending.bots.length]).toEqual([0, 1]);
  const replaced = { ...entry, key: "comma-draft:two", talk: { id: requestId, waitingSince: at } };
  expect(forkInboxTalkId(replaced)).toBe(about);
  expect(splitForkInbox([replaced], Date.parse(at)).bots).toHaveLength(1);
  const returned = { ...entry, talk: { id: requestId, news: "replied" } };
  const back = splitForkInbox([returned], Date.parse(at));
  expect([back.open.length, back.bots.length]).toEqual([1, 0]);
});

it("follows a draft through its rewrite to the settled card, which keeps its place in the list", () => {
  const nowMs = Date.parse(at);
  const entry = (key: string, more: Partial<ForkInboxEntry> = {}): ForkInboxEntry => ({
    environmentId: EnvironmentId.make("mini"),
    threadId: ThreadId.make("bot"),
    botId: `bot-${key}`,
    key,
    type: "draft",
    title: key,
    category: "message",
    createdAt: at,
    ...more,
  });
  const first = entry("a");
  const second = entry("b", { talk: { id: "a", news: "changed" } });
  const others = [entry("0"), entry("c")];
  const id = forkInboxEntryId(first);
  const rewritten = followForkInboxEntry([...others, second], id, first);
  expect(rewritten).toMatchObject({ entry: second, remember: second, replaced: false });
  // Settled, it is in no list any more, and the page still has the card that replaced the first.
  const settled = followForkInboxEntry(others, id, rewritten.remember);
  expect(settled.entry).toBe(second);
  const lines = forkInboxLines(
    groupForkInbox(withClosedForkInboxEntry(others, second, nowMs), "priority", nowMs),
    { nowMs, unfolded: new Set(), fold: true, closed: forkInboxEntryId(second) },
  );
  expect(lines).toMatchObject([
    { type: "group", count: 2 },
    { entry: { key: "0" } },
    { entry: { key: "b" }, closed: true },
    { entry: { key: "c" } },
  ]);
  // Asked anew by its bot alone, the page keeps saying that it changed.
  const reported = entry("r1", { itemId: "mix", type: "question" });
  const again = entry("r2", { itemId: "mix", type: "question" });
  const asked = followForkInboxEntry([again], forkInboxEntryId(reported), reported);
  expect(asked).toMatchObject({ entry: again, remember: reported, replaced: true });
});
