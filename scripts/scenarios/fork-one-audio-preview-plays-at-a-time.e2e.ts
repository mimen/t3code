// oxlint-disable effecttsgo/node-builtin-import -- The scenario stages a local ACP fixture and tones outside the project.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

/** Thirty seconds of a quiet 440 Hz tone as an 8-bit mono WAV, long enough to still be playing when checked. */
function toneWav(): Uint8Array {
  const rate = 8000;
  const samples = rate * 30;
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

const acpAgent = (messageTone: string, pickerTone: string) => `
import { createInterface } from "node:readline";

const sessionId = "one-audio-session";
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
let promptId;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line);
  if (method === "session/cancel" && promptId !== undefined) {
    send({ id: promptId, result: { stopReason: "cancelled" } });
    promptId = undefined;
  }
  if (id === undefined || method === undefined) continue;
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [],
      agentInfo: { name: "Demo fixture", version: "1.0.0" } } });
  } else if (method === "session/new") {
    send({ id, result: { sessionId } });
  } else if (method === "session/prompt") {
    promptId = id;
    send({
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: ${JSON.stringify(`The first demo.\n\n![Demo A](${messageTone})`)} },
        },
      },
    });
    send({
      id: "ask-demo",
      method: "elicitation/create",
      params: {
        sessionId,
        mode: "form",
        message: ${JSON.stringify(`Or this one?\n\n![Demo B](${pickerTone})`)},
        requestedSchema: {
          type: "object",
          properties: {
            verdict: {
              type: "string",
              title: "Demo",
              oneOf: [
                { const: "a", title: "Demo A" },
                { const: "b", title: "Demo B" },
              ],
            },
          },
          required: ["verdict"],
        },
      },
    });
  } else {
    send({ id, error: { code: -32601, message: "Method not found" } });
  }
}
`;

test(
  "Starting an audio preview in the picker pauses the one playing in a message",
  WEB,
  async ({ t3, app, browser }) => {
    const toneDirectory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-one-audio-"));
    try {
      const messageTone = NodePath.join(toneDirectory, "demo-a.wav");
      const pickerTone = NodePath.join(toneDirectory, "demo-b.wav");
      await NodeFSP.writeFile(messageTone, toneWav());
      await NodeFSP.writeFile(pickerTone, toneWav());
      const project = await t3.project("demo", {
        "demo-agent.mjs": acpAgent(messageTone, pickerTone),
      });
      const instanceId = ProviderInstanceId.make("scenario-demo-agent");
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          yield* client["server.updateSettings"]({
            patch: {},
            providerInstanceMutation: {
              operation: "upsert",
              instanceId,
              instance: {
                driver: ProviderDriverKind.make("acpRegistry"),
                displayName: "Demo fixture",
                enabled: true,
                config: {
                  source: "local",
                  commandPath: process.execPath,
                  commandArgs: [NodePath.join(project, "demo-agent.mjs")],
                },
              },
            },
          });
        }).pipe(Effect.scoped),
      );
      const started = await runPromise(
        makeState(T3_HOME).cli(
          [
            "thread",
            "start",
            project,
            "Play me the demos.",
            "--title",
            "Demo verdict",
            "--provider",
            instanceId,
            "--model",
            "default",
            "--wait",
            "--json",
          ],
          [2],
        ),
      );
      const { threadId } = JSON.parse(started.stdout) as { threadId: string };
      await t3.open({ threadId });

      const picker = '[data-chat-composer-form="true"]';
      await browser.locator('input[type="range"][aria-label="Seek demo-a.wav"]').fill("12");
      await browser.locator('button[aria-label="Play demo-a.wav"]').tap();
      await expect(browser.locator('button[aria-label="Pause demo-a.wav"]')).toBeVisible();

      await browser.locator(`${picker} button[aria-label="Play demo-b.wav"]`).tap();
      await expect(
        browser.locator(`${picker} button[aria-label="Pause demo-b.wav"]`),
      ).toBeVisible();
      await expect(browser.locator('button[aria-label="Play demo-a.wav"]')).toBeVisible();
      const players = await browser.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll("audio")].map((audio) => [
            audio.getAttribute("aria-label"),
            { paused: audio.paused, seconds: audio.currentTime },
          ]),
        ),
      );
      expect(players["demo-a.wav"]?.paused).toBe(true);
      expect(players["demo-a.wav"]?.seconds).toBeGreaterThan(11);
      expect(players["demo-b.wav"]?.paused).toBe(false);
      await app.screenshot("one-audio-desktop");

      await browser.setViewport({ width: 390, height: 844 });
      await expect(
        browser.locator(`${picker} button[aria-label="Pause demo-b.wav"]`),
      ).toBeVisible();
      await expect(browser.locator('button[aria-label="Play demo-a.wav"]')).toBeVisible();
      await app.screenshot("one-audio-phone");
    } finally {
      await NodeFSP.rm(toneDirectory, { recursive: true, force: true });
    }
  },
);
