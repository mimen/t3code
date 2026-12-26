import { assert, describe, it } from "@effect/vitest";
import { activeForkBotLimit, ForkBotId } from "@t3tools/contracts/forkBots";
import { ProviderInstanceId } from "@t3tools/contracts";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import type { ThreadId } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import type { CommandBuilder } from "../testkit/story/ThreadCommands.ts";

const claudeModel = { instanceId: ProviderInstanceId.make("claude"), model: "claude-opus-5-5" };

const setBot = (threadId: ThreadId): CommandBuilder => ({
  _tag: "CommandBuilder",
  threadId,
  label: "thread.bot.set",
  build: (ctx, tid) =>
    Effect.succeed({
      type: "thread.bot.set" as const,
      commandId: ctx.nextCommandId("bot-set"),
      threadId: tid,
      botId: ForkBotId.make("ads"),
    }),
});

/** Where the bot is, as its row says it: the provider it borrows, "waiting", or null at home. */
const place = (p: OrchestrationV2ThreadProjection) => {
  const limit = activeForkBotLimit(p.thread);
  return limit === null ? null : (limit.on?.name ?? "waiting");
};

describe("Spec: bots keep working when a subscription runs out", () => {
  const story = Story.make({
    name: "fork-bot-limits",
    forkBots: true,
    defaultModel: claudeModel,
    providers: {
      claude: { driver: "claudeAgent" },
      codex: { driver: "codex" },
      antigravity: { driver: "antigravity" },
    },
  });
  const { claude, codex, antigravity } = story.providers;

  const limited = (threadId: ThreadId, resetInMs?: number) =>
    Story.emit(
      Provider.turnFailed(threadId, {
        message: "Claude API rate limit reached. Try again later.",
        class: "usage_limit",
        code: "api_error_429",
        ...(resetInMs === undefined ? {} : { resetInMs }),
      }),
    );
  /** A bot with one finished run on Claude and nothing waiting. */
  const idleBot = (threadId: ThreadId) => [
    Story.runningTurn(threadId, "Hello"),
    Story.when(setBot(threadId)),
    Story.emit(Provider.turnCompleted(threadId)),
  ];
  const leaves = (provider: typeof claude, threadId: ThreadId) => [
    Story.call(provider.unloadThread, { threadId }),
    Story.succeed(provider.unloadThread),
  ];
  const at = (threadId: ThreadId, expected: string | null) =>
    Story.projection(threadId, (p) => assert.strictEqual(place(p), expected));

  it.effect("moves limited work to Neon at once, then back once Claude has reset", () => {
    const bot = Thread.ref("limit-switch-back");
    return story(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "Check the ad spend")),
      Story.turnStarts(bot, "Check the ad spend", { provider: claude }),
      limited(bot, 60 * 60_000),

      ...leaves(claude, bot),
      Story.turnStarts(bot, /reached its usage limit[\s\S]*Check the ad spend/, {
        provider: antigravity,
        model: "gemini-4-neon",
      }),
      Story.projection(bot, (p) => {
        assert.strictEqual(place(p), "Antigravity");
        assert.deepStrictEqual(p.thread.botLimit?.home, claudeModel);
      }),
      Story.emit(Provider.turnCompleted(bot)),

      // Still limited, so its next run stays on Neon even though the client names Claude.
      Story.when(Thread.send(bot, "And yesterday?", { modelSelection: claudeModel })),
      Story.turnStarts(bot, "And yesterday?", { provider: antigravity }),
      Story.emit(Provider.turnCompleted(bot)),
      at(bot, "Antigravity"),

      Story.advance("61 minutes"),
      at(bot, null),
      Story.projection(bot, (p) => assert.deepStrictEqual(p.thread.modelSelection, claudeModel)),
      Story.when(Thread.send(bot, "Any change?")),
      Story.turnStarts(bot, /Any change\?/, { provider: claude, model: "claude-opus-5-5" }),
      Story.emit(Provider.turnCompleted(bot)),
      Story.runs(bot, ["completed", "failed", "completed", "completed", "completed"]),
    );
  });

  const HOUR = 60 * 60_000;
  const codexModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.3-astra" };
  const twoStory = Story.make({
    name: "fork-bot-limits-two",
    forkBots: true,
    defaultModel: claudeModel,
    settings: { forkBotFallbacks: [codexModel] },
    providers: { claude: { driver: "claudeAgent" }, codex: { driver: "codex" } },
  });

  it.effect("tells every other bot, so none finds the limit out by failing", () => {
    const first = Thread.ref("limit-first");
    const second = Thread.ref("limit-second");
    const person = Thread.ref("limit-person");
    return story(
      ...idleBot(first),
      ...idleBot(second),
      Story.when(Thread.send(first, "First check")),
      Story.turnStarts(first, "First check", { provider: claude }),
      limited(first),
      ...leaves(claude, first),
      Story.turnStarts(first, /First check/, { provider: antigravity }),

      Story.when(Thread.send(second, "Second check")),
      ...leaves(claude, second),
      Story.turnStarts(second, /Second check/, { provider: antigravity }),
      Story.runs(second, ["completed", "running"]),

      // Ordinary threads keep T3's own behavior.
      Story.when(Thread.create(person), Thread.send(person, "My question")),
      Story.turnStarts(person, "My question", { provider: claude }),
      limited(person),
      Story.runs(person, ["failed"]),
      Story.projection(person, (p) => assert.isUndefined(p.thread.botLimit)),
    );
  });

  it.effect("holds work while every provider is limited, then runs it oldest first", () => {
    const bot = Thread.ref("limit-both");
    return twoStory(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "ADS-1: Approved")),
      Story.turnStarts(bot, "ADS-1: Approved", { provider: claude }),
      limited(bot, 2 * HOUR),
      ...leaves(claude, bot),
      Story.turnStarts(bot, /ADS-1: Approved/, { provider: codex }),
      limited(bot, HOUR),
      Story.runs(bot, ["completed", "failed", "failed"]),
      at(bot, "waiting"),

      // Answers that arrive meanwhile wait their turn behind the work already held.
      Story.when(Thread.send(bot, "ADS-2: Hold")),
      Story.when(Thread.send(bot, "ADS-3: Ship it")),
      Story.runs(bot, ["completed", "failed", "failed", "queued", "queued"]),

      Story.advance("61 minutes"),
      at(bot, "Codex"),
      // The takeover names the original answer, not the takeover that was refused.
      Story.turnStarts(bot, /The user's message it was working on:\s+ADS-1: Approved$/, {
        provider: codex,
      }),
      Story.runs(bot, ["completed", "failed", "failed", "queued", "queued", "running"]),
      Story.emit(Provider.turnCompleted(bot)),
      Story.turnStarts(bot, "ADS-2: Hold", { provider: codex }),
      Story.emit(Provider.turnCompleted(bot)),
      Story.turnStarts(bot, "ADS-3: Ship it", { provider: codex }),
      Story.emit(Provider.turnCompleted(bot)),
      Story.advance("60 minutes"),
      at(bot, null),
    );
  });

  it.effect("keeps held work and its order through a server restart", () => {
    const bot = Thread.ref("limit-restart");
    return twoStory(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "ADS-1: Approved")),
      Story.turnStarts(bot, "ADS-1: Approved", { provider: claude }),
      limited(bot, 2 * HOUR),
      ...leaves(claude, bot),
      Story.turnStarts(bot, /ADS-1: Approved/, { provider: codex }),
      limited(bot, HOUR),
      Story.when(Thread.send(bot, "ADS-2: Hold")),

      Story.reconcile("startup"),
      Story.resumeQueuedRuns(),
      Story.runs(bot, ["completed", "failed", "failed", "queued"]),
      at(bot, "waiting"),

      Story.advance("61 minutes"),
      Story.turnStarts(bot, /ADS-1: Approved$/, { provider: codex }),
      Story.emit(Provider.turnCompleted(bot)),
      Story.turnStarts(bot, "ADS-2: Hold", { provider: codex }),
      Story.emit(Provider.turnCompleted(bot)),
      Story.runs(bot, ["completed", "failed", "failed", "completed", "completed"]),
    );
  });

  it.effect("hands work over again when a restart cancels the handover before it starts", () => {
    const bot = Thread.ref("limit-restart-handover");
    return story(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "Check the ad spend")),
      Story.turnStarts(bot, "Check the ad spend", { provider: claude }),
      limited(bot, HOUR),
      Story.call(claude.unloadThread, { threadId: bot }),
      Story.reconcile("startup", { abortInFlightCalls: true }),
      Story.turnStarts(bot, /Check the ad spend/, { provider: antigravity }),
      Story.emit(Provider.turnCompleted(bot)),
      Story.projection(bot, (p) => {
        assert.strictEqual(p.runs.filter((run) => run.status === "completed").length, 2);
        assert.isFalse(p.runs.some((run) => run.status === "queued"));
      }),
    );
  });

  it.effect("hands over once, with what the cut-short run already did", () => {
    const bot = Thread.ref("limit-partial");
    return story(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "Approved: send the invoice")),
      Story.turnStarts(bot, "Approved: send the invoice", { provider: claude }),
      Story.emit(Provider.assistantMessage(bot, "Sent the invoice, now filing it")),
      limited(bot),
      ...leaves(claude, bot),
      Story.turnStarts(
        bot,
        /Sent the invoice, now filing it[\s\S]*check whether it already took effect[\s\S]*Approved: send the invoice/,
        { provider: antigravity },
      ),
      // Neither a restart of the reactor nor the passing of time hands the same work over again.
      Story.advance("10 minutes"),
      Story.emit(Provider.turnCompleted(bot)),
      Story.advance("2 hours"),
      Story.runs(bot, ["completed", "failed", "completed"]),
      at(bot, null),
    );
  });

  it.effect("waits when no fallback is set, and lets bots back a few at a time", () => {
    const waitStory = Story.make({
      name: "fork-bot-limits-wait",
      forkBots: true,
      defaultModel: claudeModel,
      settings: { forkBotFallbacks: [] },
      providers: { claude: { driver: "claudeAgent" }, codex: { driver: "codex" } },
    });
    const bots = ["a", "b", "c", "d", "e"].map((name) => Thread.ref(`limit-wait-${name}`));
    const [first, ...others] = bots as [ThreadId, ...Array<ThreadId>];
    const running = (count: number) => {
      let seen = 0;
      return [
        ...bots.map((bot) =>
          Story.projection(bot, (p) => {
            if (p.runs.at(-1)?.status !== "queued" && p.runs.at(-1)?.status !== "failed") seen += 1;
          }),
        ),
        Story.projection(first, () => assert.strictEqual(seen, count)),
      ];
    };
    return waitStory(
      ...bots.flatMap(idleBot),
      Story.when(Thread.send(first, "Work")),
      Story.turnStarts(first, "Work"),
      limited(first, HOUR),
      ...others.flatMap((bot) => [
        Story.when(Thread.send(bot, "Work")),
        Story.runs(bot, ["completed", "queued"]),
        at(bot, "waiting"),
      ]),
      Story.advance("60 minutes"),
      ...running(3),
      ...bots.slice(0, 3).flatMap((bot) => Story.turnStarts(bot, /Work$/, { provider: claude })),
      Story.advance("61 seconds"),
      ...bots.slice(3).flatMap((bot) => Story.turnStarts(bot, "Work", { provider: claude })),
      ...bots.map((bot) => at(bot, null)),
    );
  });

  it.effect("tries a limit with no reset time again with one bot, backing off each time", () => {
    const bot = Thread.ref("limit-undated");
    const other = Thread.ref("limit-undated-other");
    return twoStory(
      ...idleBot(bot),
      ...idleBot(other),
      Story.when(Thread.send(bot, "Check one")),
      Story.turnStarts(bot, "Check one", { provider: claude }),
      limited(bot),
      ...leaves(claude, bot),
      Story.turnStarts(bot, /Check one/, { provider: codex }),
      Story.emit(Provider.turnCompleted(bot)),

      Story.advance("4 minutes"),
      at(bot, "Codex"),
      Story.when(Thread.send(bot, "Check two")),
      Story.turnStarts(bot, /Check two/, { provider: claude }),
      Story.when(Thread.send(other, "Check three")),
      Story.turnStarts(other, /Check three/, { provider: codex }),
      Story.emit(Provider.turnCompleted(other)),
      at(other, "Codex"),

      // A run that lasts a minute was accepted, so Claude is back for everyone.
      Story.advance("61 seconds"),
      at(other, null),
      Story.emit(Provider.turnCompleted(bot)),
      Story.runs(bot, ["completed", "failed", "completed", "completed"]),
    );
  });

  it.effect("covers a Neon bot with Claude 5.6", () => {
    const neonStory = Story.make({
      name: "fork-bot-limits-neon",
      forkBots: true,
      defaultModel: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
      },
      providers: {
        antigravity: { driver: "antigravity" },
        claudeAgent: { driver: "claudeAgent" },
      },
    });
    const bot = Thread.ref("limit-neon");
    return neonStory(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "Check")),
      Story.turnStarts(bot, "Check", { provider: neonStory.providers.antigravity }),
      limited(bot),
      ...leaves(neonStory.providers.antigravity, bot),
      Story.turnStarts(bot, /Check/, {
        provider: neonStory.providers.claudeAgent,
        model: "claude-opus-5-6",
      }),
    );
  });

  it.effect("holds work the borrowed subscription cannot open, and runs it back home", () => {
    const bot = Thread.ref("limit-no-open");
    const shut = Story.make({
      name: "fork-bot-limits-shut",
      forkBots: true,
      defaultModel: claudeModel,
      settings: { forkBotFallbacks: [codexModel] },
      providers: {
        claude: { driver: "claudeAgent" },
        codex: { driver: "codex", scriptOpenSession: true },
      },
    });
    const refuses = [
      Story.call(shut.providers.codex.openSession, { threadId: bot }),
      Story.fail(
        shut.providers.codex.openSession,
        Provider.openSessionError(new Error("Sign in first.")),
      ),
    ];
    return shut(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "ADS-1: Approved")),
      Story.turnStarts(bot, "ADS-1: Approved", { provider: claude }),
      limited(bot, 10 * 60_000),
      ...leaves(claude, bot),
      ...refuses,
      ...[100, 200, 400, 800].flatMap((delay) => [
        Story.advance(Duration.millis(delay)),
        ...refuses,
      ]),
      Story.runs(bot, ["completed", "failed", "failed"]),
      at(bot, "waiting"),
      Story.when(Thread.send(bot, "ADS-2: Hold")),

      Story.advance("11 minutes"),
      Story.turnStarts(bot, /could not start the previous run[\s\S]*ADS-1: Approved$/),
      Story.emit(Provider.turnCompleted(bot)),
      Story.turnStarts(bot, "ADS-2: Hold"),
      Story.emit(Provider.turnCompleted(bot)),
      Story.projection(bot, (p) => {
        assert.strictEqual(p.runs.filter((run) => run.status === "completed").length, 3);
        assert.isFalse(p.runs.some((run) => run.status === "queued"));
      }),
    );
  });

  it.effect("drops held work the user stopped, and follows a model they pick meanwhile", () => {
    const stopped = Thread.ref("limit-stopped");
    const picked = Thread.ref("limit-picked");
    const waitStory = Story.make({
      name: "fork-bot-limits-user",
      forkBots: true,
      defaultModel: claudeModel,
      settings: { forkBotFallbacks: [] },
      providers: { claude: { driver: "claudeAgent" }, codex: { driver: "codex" } },
    });
    return waitStory(
      ...idleBot(stopped),
      ...idleBot(picked),
      Story.when(Thread.send(stopped, "Work")),
      Story.turnStarts(stopped, "Work"),
      limited(stopped, HOUR),
      Story.when(Thread.send(picked, "Work")),
      at(stopped, "waiting"),
      at(picked, "waiting"),

      Story.when(Thread.switchProvider(picked, codexModel)),
      Story.when(Thread.stop(stopped)),
      ...leaves(claude, picked),
      Story.turnStarts(picked, /Work/, { provider: codex }),
      at(picked, null),
      Story.advance("2 hours"),
      Story.runs(stopped, ["completed", "failed"]),
      at(stopped, null),
    );
  });
});

describe("Spec: bots try again after an outage", () => {
  const story = Story.make({
    name: "fork-bot-outage",
    forkBots: true,
    defaultModel: claudeModel,
    providers: { claude: { driver: "claudeAgent" } },
  });
  const noAccount = (threadId: ThreadId) =>
    Story.emit(
      Provider.turnFailed(threadId, {
        message: "API Error: 400 unknown provider for model claude-opus-5-5",
        class: "provider_error",
        code: "api_error_400",
        retryable: null,
      }),
    );
  const idleBot = (threadId: ThreadId) => [
    Story.runningTurn(threadId, "Hello"),
    Story.when(setBot(threadId)),
    Story.emit(Provider.turnCompleted(threadId)),
  ];

  it.effect("retries when the gateway had no account, though a message is held behind it", () => {
    const bot = Thread.ref("outage-held");
    return story(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "ADS-1: Approved")),
      Story.turnStarts(bot, "ADS-1: Approved"),
      Story.when(Thread.queue(bot, "A teammate's note", { createdBy: "agent" })),
      noAccount(bot),
      Story.runs(bot, ["completed", "failed", "queued:held"]),

      Story.advance("31 seconds"),
      Story.turnStarts(bot, /ADS-1: Approved/),
      Story.emit(Provider.turnCompleted(bot)),
      Story.turnStarts(bot, "A teammate's note"),
      Story.emit(Provider.turnCompleted(bot)),
    );
  });

  it.effect("keeps a retry that a restart cuts short", () => {
    const bot = Thread.ref("outage-restart");
    return story(
      ...idleBot(bot),
      Story.when(Thread.send(bot, "ADS-1: Approved")),
      Story.turnStarts(bot, "ADS-1: Approved"),
      noAccount(bot),
      Story.advance("10 seconds"),
      Story.reconcile("startup"),
      Story.runs(bot, ["completed", "failed"]),

      Story.advance("21 seconds"),
      Story.turnStarts(bot, /ADS-1: Approved/),
      Story.emit(Provider.turnCompleted(bot)),
      Story.advance("2 hours"),
      Story.runs(bot, ["completed", "failed", "completed"]),
    );
  });
});

describe("Spec: historical limits and idle compactions do not lock out bots", () => {
  const story = Story.make({
    name: "fork-bot-limits-regressions",
    forkBots: true,
    defaultModel: claudeModel,
    providers: {
      claude: { driver: "claudeAgent" },
      antigravity: { driver: "antigravity" },
    },
  });
  const { claude, antigravity } = story.providers;

  const limited = (threadId: ThreadId, resetInMs?: number) =>
    Story.emit(
      Provider.turnFailed(threadId, {
        message: "Claude API rate limit reached. Try again later.",
        class: "usage_limit",
        code: "api_error_429",
        ...(resetInMs === undefined ? {} : { resetInMs }),
      }),
    );

  const idleBot = (threadId: ThreadId) => [
    Story.runningTurn(threadId, "Hello"),
    Story.when(setBot(threadId)),
    Story.emit(Provider.turnCompleted(threadId)),
  ];

  const idleCompact = (threadId: ThreadId): CommandBuilder => ({
    _tag: "CommandBuilder",
    threadId,
    label: "message.dispatch:idleCompaction",
    build: (ctx, tid) =>
      Effect.succeed({
        type: "message.dispatch" as const,
        commandId: ctx.nextCommandId("idle-compact"),
        threadId: tid,
        messageId: ctx.nextMessageId("idle-compact"),
        text: "/compact",
        attachments: [],
        dispatchMode: { type: "start_immediately" as const },
        createdBy: "agent" as const,
        creationSource: "server" as const,
        idleCompaction: "beforeCacheExpires" as const,
      }),
  });

  it.effect(
    "ignores a stale multi-day resetAt once an intervening accepted run proved the earlier limit over",
    () => {
      const bot = Thread.ref("stale-reset-episode");
      const user = Thread.ref("user-claude-accepted");
      return story(
        ...idleBot(bot),
        // Episode 1: long 5-day resetAt fails on Claude.
        Story.when(Thread.send(bot, "Episode 1")),
        Story.turnStarts(bot, "Episode 1", { provider: claude }),
        limited(bot, 5 * 24 * 60 * 60_000),
        Story.call(claude.unloadThread, { threadId: bot }),
        Story.succeed(claude.unloadThread),
        Story.turnStarts(bot, /Episode 1/, { provider: antigravity }),
        Story.emit(Provider.turnCompleted(bot)),

        // Two hours later, Claude recovers (e.g. reset credit / hub account) and accepts a user run.
        Story.advance("2 hours"),
        Story.runningTurn(user, "Claude is back"),
        Story.advance("2 minutes"),
        Story.emit(Provider.turnCompleted(user)),

        // Now the bot can return to Claude and hits Episode 2: a short 1-hour limit.
        // Must NOT resurrect Episode 1's 5-day resetAt.
        Story.advance("10 minutes"),
        Story.when(Thread.send(bot, "Episode 2")),
        Story.turnStarts(bot, /Episode 2/, { provider: claude }),
        limited(bot, 60 * 60_000),
        Story.call(claude.unloadThread, { threadId: bot }),
        Story.succeed(claude.unloadThread),
        Story.turnStarts(bot, /Episode 2/, { provider: antigravity }),
        Story.emit(Provider.turnCompleted(bot)),

        // After 61 minutes, Episode 2's reset has passed and the bot returns to Claude
        // (would have stayed stuck on Neon for 5 days if Episode 1's resetAt leaked).
        Story.advance("61 minutes"),
        Story.when(Thread.send(bot, "Episode 3")),
        Story.turnStarts(bot, /Episode 3/, { provider: claude }),
        Story.emit(Provider.turnCompleted(bot)),
      );
    },
  );

  it.effect("an idle compaction leaves a limited bot's place alone", () => {
    const bot = Thread.ref("idle-compact-bot");
    return story(
      ...idleBot(bot),
      // Put the Claude subscription in a limited state via a sibling bot.
      ...idleBot(Thread.ref("sibling-limiter")),
      Story.when(Thread.send(Thread.ref("sibling-limiter"), "Hit limit")),
      Story.turnStarts(Thread.ref("sibling-limiter"), "Hit limit", { provider: claude }),
      limited(Thread.ref("sibling-limiter"), 60 * 60_000),
      Story.call(claude.unloadThread, { threadId: Thread.ref("sibling-limiter") }),
      Story.succeed(claude.unloadThread),
      Story.turnStarts(Thread.ref("sibling-limiter"), /Hit limit/, { provider: antigravity }),
      Story.emit(Provider.turnCompleted(Thread.ref("sibling-limiter"))),

      // It tends the bot's own session, so it must not mark the bot limited or move it to another provider.
      Story.when(idleCompact(bot)),
      Story.projection(bot, (p) => {
        assert.strictEqual(place(p), null);
        assert.strictEqual(p.thread.providerInstanceId, claudeModel.instanceId);
        assert.strictEqual(p.runs.at(-1)?.providerInstanceId, claudeModel.instanceId);
      }),
      Story.call(claude.compactThread, { threadId: bot }),
      Story.succeed(claude.compactThread),
    );
  });
});
