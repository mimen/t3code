export interface ForkPreferences {
  /** fork: bots. Suggestions the user kept, and the ones they turned down. */
  readonly forkKeptBots?: readonly string[];
  readonly forkDismissedBots?: readonly string[];
  /** fork: scratch-machine. Where the last scratch thread was started. */
  readonly forkScratchEnvironmentId?: string;
}

const uniqueKeys = (keys: readonly unknown[]) => [
  ...new Set(keys.filter((key): key is string => typeof key === "string" && key.length > 0)),
];

/** The fork's settings out of a saved file, without any that hold something else. */
export function forkPreferences(parsed: ForkPreferences): ForkPreferences {
  const { forkKeptBots, forkDismissedBots, forkScratchEnvironmentId } = parsed;
  return {
    ...(Array.isArray(forkKeptBots) ? { forkKeptBots: uniqueKeys(forkKeptBots) } : {}),
    ...(Array.isArray(forkDismissedBots)
      ? { forkDismissedBots: uniqueKeys(forkDismissedBots) }
      : {}),
    ...(typeof forkScratchEnvironmentId === "string" ? { forkScratchEnvironmentId } : {}),
  };
}
