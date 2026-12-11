// oxlint-disable effecttsgo/node-builtin-import -- The scenario stages a tone outside the project.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CommandId, ThreadId } from "@t3tools/contracts";
import { expect } from "e2e";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

/** Five seconds of a quiet 440 Hz tone as an 8-bit mono WAV. */
function toneWav(): Uint8Array {
  const rate = 8000;
  const samples = rate * 5;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) =>
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  for (let sample = 0; sample < samples; sample += 1) {
    bytes[44 + sample] = 128 + Math.round(4 * Math.sin((2 * Math.PI * 440 * sample) / rate));
  }
  return bytes;
}

const uuid = Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4());

const ask = (id: string, track: string, question: string, tonePath: string) => ({
  id,
  kind: "decide" as const,
  summary: `Sign ${track}?`,
  question,
  context: `**${track}** came in on Tuesday.\n\n![${track}](${tonePath})`,
  options: [
    { label: "Sign (Recommended)", description: "Offer the usual single deal." },
    { label: "Pass", description: "Send the polite no." },
  ],
});

/** The bot's end-of-run report: its whole queue, every time. */
const report = Effect.fn("scenario.report")(
  function* (origin: string, threadId: ThreadId, firstQuestion: string, tonePath: string) {
    const client = yield* rpcClient(T3_HOME, origin);
    yield* client["orchestration.dispatchCommand"]({
      type: "thread.bot.set",
      commandId: CommandId.make(yield* uuid),
      threadId,
      botId: "label-manager",
    });
    yield* client["orchestration.dispatchCommand"]({
      type: "thread.bot.report",
      commandId: CommandId.make(yield* uuid),
      threadId,
      asks: 0,
      status: "Two demos to decide",
      due: false,
      items: [
        ask("DEMO-1", "Night Drive", firstQuestion, tonePath),
        ask("DEMO-2", "Low Tide", "Sign Low Tide?", tonePath),
      ],
    });
  },
  Effect.scoped,
  Effect.provide(NodeCrypto.layer),
);

test(
  "A snoozed bot question leaves the page and the counts, then returns at its time",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const toneDirectory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-bot-snooze-"));
    try {
      const tonePath = NodePath.join(toneDirectory, "demo-tone.wav");
      await NodeFSP.writeFile(tonePath, toneWav());
      const project = await t3.project("label");
      const thread = await t3.thread({ project, title: "Label manager", messages: ["Hello"] });
      const threadId = ThreadId.make(thread.threadId);
      const origin = app.baseUrl ?? "";
      await runPromise(report(origin, threadId, "Sign Night Drive?", tonePath));
      await t3.open("/bots/questions");

      const cards = browser.locator('[data-testid="fork-bot-question-card"]');
      const snoozedRows = browser.locator('[data-testid="fork-bot-snoozed-ask"]');
      const snoozeMenus = browser.locator(
        '[data-testid="fork-bot-question-card"] [data-slot="menu-trigger"]',
      );
      const sidebarCount = (label: string) =>
        browser.locator(`[role="img"][aria-label="${label}"]`).first();
      await expect(cards).toHaveCount(2);
      await expect(sidebarCount("2 decisions waiting on you")).toBeVisible();
      await expect(browser.locator('button[aria-label="Play demo-tone.wav"]')).toHaveCount(2);

      // Snooze DEMO-1 for 36 seconds through the thread snooze menu's custom time.
      await snoozeMenus.first().tap();
      await screen.getByRole("menuitem", "Custom…", { exact: true }).waitFor();
      await app.screenshot("snooze-menu-desktop");
      await screen.getByRole("menuitem", "Custom…", { exact: true }).tap();
      await screen.getByText("Duration", { exact: true }).tap();
      await browser.locator('[role="dialog"] input').first().fill("0.01");
      await browser.locator('[role="dialog"] button[type="submit"]').tap();

      await expect(cards).toHaveCount(1);
      await expect(sidebarCount("1 decision waiting on you")).toBeVisible();
      await browser.locator('[data-testid="fork-bot-snoozed-asks"] button').first().tap();
      await expect(snoozedRows).toHaveCount(1);
      await expect(snoozedRows.first()).toContainText("DEMO-1");
      // The list opens with a height transition; a capture mid-way would cut the row off.
      const settled = () =>
        browser.evaluate(async () => {
          await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
          return null;
        });
      await settled();
      await app.screenshot("snoozed-desktop");
      await browser.setViewport({ width: 390, height: 844 });
      await expect(snoozedRows).toHaveCount(1);
      await settled();
      await app.screenshot("snoozed-phone");
      await browser.setViewport({ width: 1280, height: 800 });

      // The snooze is the server's: a reload and the bot's next report both keep it.
      await runPromise(report(origin, threadId, "Sign Night Drive, second mix?", tonePath));
      await t3.open("/bots/questions");
      await expect(cards).toHaveCount(1);
      await expect(browser.locator('[data-testid="fork-bot-snoozed-asks"]')).toBeVisible();

      // The page reads the minute clock, as thread snooze does, so the ask returns within two.
      await cards.nth(1).waitFor({ timeout: 150_000 });
      await expect(cards).toHaveCount(2);
      await expect(sidebarCount("2 decisions waiting on you")).toBeVisible();
      await expect(browser.locator('[data-testid="fork-bot-snoozed-asks"]')).toHaveCount(0);
      // A returning ask joins at the bottom, so nothing moves under the user.
      await expect(cards.nth(1)).toContainText("Sign Night Drive, second mix?");
      await app.screenshot("returned-desktop");

      // Waking by hand: snooze with the first preset, then wake it from the Snoozed list.
      await snoozeMenus.first().tap();
      await browser.locator('[data-slot="menu-item"]').first().tap();
      await expect(cards).toHaveCount(1);
      await browser.locator('[data-testid="fork-bot-snoozed-asks"] button').first().tap();
      await browser.locator('[data-testid="fork-bot-snoozed-ask"] button').first().tap();
      await expect(cards).toHaveCount(2);
      await browser.setViewport({ width: 390, height: 844 });
      await expect(cards).toHaveCount(2);
      await app.screenshot("returned-phone");
    } finally {
      await NodeFSP.rm(toneDirectory, { recursive: true, force: true });
    }
  },
);
