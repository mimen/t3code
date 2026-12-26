import { phoneChatRest } from "@t3tools/client-runtime/state/fork-bots-phone";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";
import { filterCommandPaletteItems } from "../keyboard/commandPaletteItems";
import { resolveForkBotsTab } from "./forkBotsTabTree";
const ran = {
  status: "completed",
  completedAt: "2026-12-01T10:00:00.000Z",
} as const;

function thread(title: string, extra: Record<string, unknown> = {}) {
  return {
    environmentId: "env",
    id: title,
    title,
    botId: null,
    settledOverride: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    interactionMode: "default",
    runtime: null,
    lastVisitedAt: "2026-12-01T11:00:00.000Z",
    latestRun: ran,
    ...extra,
  } as never as Parameters<typeof resolveForkBotsTab>[0][number];
}

const bot = (title: string, extra: Record<string, unknown> = {}) =>
  thread(title, { botId: title.toLowerCase(), ...extra });

const threads = [
  bot("Chief", { botChatAt: ran.completedAt }),
  bot("Email"),
  bot("Notes"),
  bot("Finance", { hasPendingUserInput: true }),
  bot("Music"),
  thread("Reply", { ownerBotThreadId: "Email", hasPendingApprovals: true }),
  thread("Draft", { ownerBotThreadId: "Email" }),
];

const files = new Map([
  ["env\nemail", { id: "email", name: "Email", group: "Office", path: "email.md" }],
  ["env\nnotes", { id: "notes", name: "Notes", group: "Office", path: "notes.md" }],
]);
const defaultLists = [
  {
    environmentId: "env" as never,
    recommendations: [
      { botId: "notes", reason: "Summarize today's notes", expiresAt: "2026-12-02T12:00:00.000Z" },
      { botId: "music", reason: "Review tracklist", expiresAt: "2026-12-02T12:00:00.000Z" },
    ],
  },
];

const resolve = (options: Partial<Parameters<typeof resolveForkBotsTab>[1]> = {}) =>
  resolveForkBotsTab(threads, {
    files,
    inboxCount: (each) => (each.title === "Chief" ? 2 : 0),
    open: new Set(),
    teams: new Set(),
    directory: false,
    query: "",
    lists: defaultLists,
    routeThreadKey: null,
    resolve: mSource,
    nowMs: Date.parse("2026-12-01T12:00:00.000Z"),
    ...options,
  }).entries;

const outline = (result: ReturnType<typeof resolve>) =>
  result.map((entry) =>
    entry.kind === "heading"
      ? entry.label
      : entry.kind === "team"
        ? entry.name
        : entry.thread.title,
  );

describe("resolveForkBotsTab", () => {
  it("keeps waiting work visible and lists a conversation once, with its inbox count", () => {
    const rows = resolve();
    expect(outline(rows)).toEqual([
      "Needs you",
      "Email",
      "Reply",
      "Finance",
      "Open chats",
      "Chief",
      "Suggested",
      "Notes",
      "Music",
    ]);
    expect(rows.find((entry) => entry.key === "env:Chief")).toMatchObject({
      kind: "bot",
      inboxCount: 2,
    });
    expect(outline(resolve({ open: new Set(["env:Email"]) }))).toContain("Draft");
    expect(outline(resolve({ collapsed: new Set(["open", "suggested"]) }))).toEqual([
      "Needs you",
      "Email",
      "Reply",
      "Finance",
      "Open chats",
      "Suggested",
    ]);
    expect(outline(resolve({ lists: [] }))).not.toContain("Suggested");
  });
  it("preserves the active route and waiting work when a suggestion is dismissed", () => {
    const choices = {
      forkDismissedBots: ["env:Notes", "env:Finance"],
      forkKeptBots: ["env:Music"],
    };
    expect(outline(resolve({ choices }))).toEqual([
      "Needs you",
      "Email",
      "Reply",
      "Finance",
      "Open chats",
      "Chief",
      "Suggested",
      "Music",
    ]);
    expect(outline(resolve({ choices, routeThreadKey: "env:Notes" }))).toContain("Notes");
  });
  it("keeps snoozed chats in Later and avoids repeating chats already in Needs you", () => {
    const later = bot("Later", {
      botChatAt: ran.completedAt,
      snoozedUntil: "2026-12-02T10:00:00.000Z",
    });
    const candidates = [threads[0]!, later];
    expect(phoneChatRest(candidates, ran.completedAt, false)).toEqual([later]);
    expect(phoneChatRest(candidates, ran.completedAt, true)).toBe(candidates);
    expect(outline(resolve({ waitingElsewhere: [threads[0]!] }))).not.toContain("Chief");
  });
  it("finds the same team in the phone palette and excludes ordinary chats", () => {
    const rows = threads.map((thread) => ({
      key: thread.title,
      title: thread.title,
      kind: "thread" as const,
      searchTerms: [],
      run: () => {},
      ...(thread.botId ? { bot: files.get("env\n" + thread.botId) ?? null } : {}),
    }));
    expect(filterCommandPaletteItems(rows, "@office", []).map((row) => row.title)).toEqual([
      "Email",
      "Notes",
    ]);
    expect(filterCommandPaletteItems(rows, "@Reply", [])).toEqual([]);
  });
  it("opens teams and searches across closed teams", () => {
    expect(outline(resolve({ directory: true }))).toEqual(["Teams", "Other bots", "Office"]);
    expect(outline(resolve({ directory: true, teams: new Set(["team:Office"]) }))).toEqual([
      "Teams",
      "Other bots",
      "Office",
      "Email",
      "Reply",
      "Notes",
    ]);
    expect(outline(resolve({ directory: true, query: "off" }))).toEqual([
      "Office",
      "Email",
      "Reply",
      "Notes",
    ]);
    expect(outline(resolve({ directory: true, query: "Music" }))).toEqual(["Other bots", "Music"]);
  });
});
