import { type AssetResource, EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import "../index.css";

import { ComposerPendingUserInputPanel } from "./chat/ComposerPendingUserInputPanel";
import { QuestionBlock } from "./ForkBotQuestions";

const assets = vi.hoisted(() => ({ url: "", requested: [] as unknown[] }));
vi.mock(import("~/assets/assetUrls"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useAssetUrlState: ((_environmentId, resource) => {
      if (resource === null) return { _tag: "Loading" };
      assets.requested.push(resource);
      return { _tag: "Success", url: assets.url };
    }) as typeof actual.useAssetUrlState,
  };
});

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const question = {
  id: "demo",
  header: "Demo",
  question: "Sign this demo?\n\n![Demo A](/music/demo-a.wav)",
  options: [
    { label: "Yes", description: "Sign it", preview: "![Demo B](/music/demo-b.wav)" },
    { label: "Pass", description: "Not for the label" },
  ],
  multiSelect: true,
};

function silentWavUrl(seconds: number) {
  const rate = 8000;
  const samples = rate * seconds;
  const bytes = new Uint8Array(44 + samples).fill(128);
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
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

function setup() {
  assets.url = silentWavUrl(4);
  assets.requested.length = 0;
}

const mediaFile = (path: string): AssetResource => ({
  _tag: "media-file",
  threadId: threadRef.threadId,
  path,
});

it("plays and seeks audio in a thread picker without answering it", async () => {
  setup();
  const onToggleOption = vi.fn(() => true);
  const onAdvance = vi.fn();
  await using screen = await render(
    <ComposerPendingUserInputPanel
      pendingUserInputs={[
        {
          requestId: RuntimeRequestId.make("picker-audio"),
          createdAt: "2026-12-09T00:00:00.000Z",
          dismissible: false,
          responseCapability: "live",
          questions: [question],
        },
      ]}
      cwd={undefined}
      threadRef={threadRef}
      respondingRequestIds={[]}
      answers={{}}
      questionIndex={0}
      onToggleOption={onToggleOption}
      onAdvance={onAdvance}
      onDismiss={vi.fn()}
    />,
  );

  await expect.element(screen.getByRole("button", { name: "Play demo-a.wav" })).toBeVisible();
  await screen.getByRole("button", { name: "Play demo-b.wav" }).click();
  await screen.getByRole("slider", { name: "Seek demo-b.wav" }).fill("2");
  const playing = screen.container.querySelectorAll("audio")[1]!;
  expect(playing.currentTime).toBeGreaterThanOrEqual(2);
  expect(onToggleOption).not.toHaveBeenCalled();
  expect(assets.requested).toContainEqual(mediaFile("/music/demo-a.wav"));
  expect(assets.requested).toContainEqual(mediaFile("/music/demo-b.wav"));

  await screen.getByRole("button", { name: /Pass/ }).click();
  expect(onToggleOption.mock.calls).toEqual([["demo", "Pass"]]);
  expect(onAdvance).not.toHaveBeenCalled();
  expect(playing.paused).toBe(false);
});

it("plays an option's audio on the bot questions page without picking the option", async () => {
  setup();
  const onChange = vi.fn();
  await using screen = await render(
    <QuestionBlock
      question={question}
      draft={undefined}
      disabled={false}
      threadRef={threadRef}
      onChange={onChange}
    />,
  );

  await expect.element(screen.getByRole("button", { name: "Play demo-a.wav" })).toBeVisible();
  await screen.getByRole("button", { name: "Play demo-b.wav" }).click();
  await expect.element(screen.getByRole("button", { name: "Pause demo-b.wav" })).toBeVisible();
  expect(onChange).not.toHaveBeenCalled();
  expect(assets.requested).toContainEqual(mediaFile("/music/demo-b.wav"));
});

it("leaves a text-only picker without audio controls", async () => {
  setup();
  await using screen = await render(
    <QuestionBlock
      question={{
        ...question,
        question: "Sign this demo?",
        options: [
          { label: "Yes", description: "Sign it" },
          { label: "Pass", description: "Not for the label" },
        ],
      }}
      draft={undefined}
      disabled={false}
      threadRef={threadRef}
      onChange={vi.fn()}
    />,
  );

  await expect.element(screen.getByRole("button", { name: /Pass/ })).toBeVisible();
  expect(screen.container.querySelector("audio, input[type=range]")).toBeNull();
  expect(assets.requested).toEqual([]);
});
