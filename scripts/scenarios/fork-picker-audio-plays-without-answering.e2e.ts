// @effect-diagnostics nodeBuiltinImport:off -- The scenario stages a local ACP fixture and a tone outside the project.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

/** One second of a 440 Hz tone as an 8-bit mono WAV. */
function toneWav(): Uint8Array {
  const rate = 8000;
  const bytes = new Uint8Array(44 + rate);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) =>
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + rate, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, rate, true);
  for (let sample = 0; sample < rate; sample += 1) {
    bytes[44 + sample] = 128 + Math.round(60 * Math.sin((2 * Math.PI * 440 * sample) / rate));
  }
  return bytes;
}

const acpAgent = (tonePath: string) => `
import { createInterface } from "node:readline";

const sessionId = "picker-audio-session";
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
      id: "ask-demo",
      method: "elicitation/create",
      params: {
        sessionId,
        mode: "form",
        message: ${JSON.stringify(`Sign this demo?\n\n![Demo tone](${tonePath})`)},
        requestedSchema: {
          type: "object",
          properties: {
            verdict: {
              type: "string",
              title: "Demo",
              oneOf: [
                { const: "yes", title: "Yes" },
                { const: "pass", title: "Pass" },
                { const: "hold", title: "Hold" },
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
  "Audio embedded in a question plays in the picker without answering it",
  WEB,
  async ({ t3, app, browser }) => {
    const toneDirectory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-picker-audio-"));
    try {
      const tonePath = NodePath.join(toneDirectory, "demo-tone.wav");
      await NodeFSP.writeFile(tonePath, toneWav());
      const project = await t3.project("demo", { "demo-agent.mjs": acpAgent(tonePath) });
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
            "Ask about the demo.",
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
      await browser.locator(`${picker} button[aria-label="Play demo-tone.wav"]`).tap();
      await expect(
        browser.locator(`${picker} input[type="range"][aria-label="Seek demo-tone.wav"]`),
      ).toBeVisible();
      await app.screenshot("picker-audio-desktop");
      await expect(browser.locator(`${picker} button[aria-pressed="true"]`)).toHaveCount(0);
      await expect(browser.locator(`${picker} [data-pending-user-input-toggle]`)).toBeVisible();

      await browser.setViewport({ width: 390, height: 844 });
      await expect(
        browser.locator(`${picker} input[type="range"][aria-label="Seek demo-tone.wav"]`),
      ).toBeVisible();
      await app.screenshot("picker-audio-phone");
    } finally {
      await NodeFSP.rm(toneDirectory, { recursive: true, force: true });
    }
  },
);
