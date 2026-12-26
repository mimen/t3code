import type { SyntheticEvent } from "react";

let playing: HTMLAudioElement | null = null;

/**
 * One audio preview plays at a time across the app, whichever React tree or route mounted it.
 * The earlier one is paused, not reset, so it resumes where it stopped.
 */
export function forkPauseOtherAudio(event: SyntheticEvent<HTMLAudioElement>) {
  const audio = event.currentTarget;
  if (playing !== audio) playing?.pause();
  playing = audio;
}
