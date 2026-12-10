import { expect, it, vi } from "vite-plus/test";

import {
  acquireAudioSession,
  createAudioPlaybackSession,
  isAudioSessionOwner,
} from "./audioSession";

vi.mock("expo-audio", () => ({
  AudioModule: { setAudioSessionOwner: vi.fn() },
  setAudioModeAsync: vi.fn(async () => {}),
  setIsAudioActiveAsync: vi.fn(async () => {}),
}));

const player = () => ({ play: vi.fn(), pause: vi.fn(), seekTo: vi.fn() });

it("pauses the file viewer's audio, without seeking it, when another player starts", async () => {
  const first = player();
  const second = player();
  const firstPlayback = createAudioPlaybackSession(first);
  const secondPlayback = createAudioPlaybackSession(second);

  await firstPlayback.play();
  expect(first.play).toHaveBeenCalledTimes(1);

  await secondPlayback.play();
  expect(first.pause).toHaveBeenCalled();
  expect(first.seekTo).not.toHaveBeenCalled();
  expect(firstPlayback.requested).toBe(false);
  expect(second.play).toHaveBeenCalledTimes(1);
  expect(second.pause).not.toHaveBeenCalled();
});

it("cancels a thread's inline audio when another player takes the session", () => {
  const cancelInline = vi.fn();
  const inline = acquireAudioSession("playback", cancelInline);
  const other = acquireAudioSession("playback");

  expect(cancelInline).toHaveBeenCalledTimes(1);
  expect(isAudioSessionOwner(inline)).toBe(false);
  expect(isAudioSessionOwner(other)).toBe(true);
});
