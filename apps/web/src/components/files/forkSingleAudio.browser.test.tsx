import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import "../../index.css";

import { AudioPreview } from "./AudioPreview";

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

it("pauses the playing preview, at its position, when one in another tree starts", async () => {
  await using first = await render(<AudioPreview compact name="a.wav" src={silentWavUrl(30)} />);
  await using second = await render(<AudioPreview compact name="b.wav" src={silentWavUrl(30)} />);
  const a = first.container.querySelector("audio")!;
  const b = second.container.querySelector("audio")!;

  a.currentTime = 12;
  await first.getByRole("button", { name: "Play a.wav" }).click();
  await expect.element(first.getByRole("button", { name: "Pause a.wav" })).toBeVisible();

  await second.getByRole("button", { name: "Play b.wav" }).click();
  await expect.poll(() => a.paused, { timeout: 5_000 }).toBe(true);
  await expect.element(first.getByRole("button", { name: "Play a.wav" })).toBeVisible();
  expect(a.currentTime).toBeGreaterThanOrEqual(12);
  expect(b.paused).toBe(false);

  await first.getByRole("button", { name: "Play a.wav" }).click();
  await expect.element(second.getByRole("button", { name: "Play b.wav" })).toBeVisible();
  expect(b.paused).toBe(true);
  expect(a.paused).toBe(false);
  expect(a.currentTime).toBeGreaterThanOrEqual(12);
});

it("holds between the file viewer's player and an inline preview", async () => {
  await using viewer = await render(<AudioPreview name="a.wav" src={silentWavUrl(30)} />);
  await using inline = await render(<AudioPreview compact name="b.wav" src={silentWavUrl(30)} />);
  const a = viewer.container.querySelector("audio")!;
  const b = inline.container.querySelector("audio")!;

  await inline.getByRole("button", { name: "Play b.wav" }).click();
  await expect.element(inline.getByRole("button", { name: "Pause b.wav" })).toBeVisible();
  a.currentTime = 7;
  await a.play();
  await expect.poll(() => b.paused, { timeout: 5_000 }).toBe(true);
  await expect.element(inline.getByRole("button", { name: "Play b.wav" })).toBeVisible();

  await inline.getByRole("button", { name: "Play b.wav" }).click();
  await expect.poll(() => a.paused).toBe(true);
  expect(a.currentTime).toBeGreaterThanOrEqual(7);
  expect(b.paused).toBe(false);
});
