import * as Config from "effect/Config";
import * as Option from "effect/Option";
import * as Flag from "effect/cli/Flag";

export const LIVE_PROVIDERS_DISABLED_MESSAGE =
  "Live providers are disabled in this server instance (--disable-providers / T3CODE_DISABLE_PROVIDERS).";

export interface ForkLiveTurnGuardConfig {
  readonly disableProviders?: boolean | undefined;
  readonly noRestartContinuation?: boolean | undefined;
}

export const forkLiveTurnGuardFlags = {
  disableProviders: Flag.Boolean("disable-providers").pipe(
    Flag.withDescription(
      "Block live provider sessions (keeps Replay only) and disable restart continuations (equivalent to T3CODE_DISABLE_PROVIDERS).",
    ),
    Flag.optional,
  ),
  noRestartContinuation: Flag.Boolean("no-restart-continuation").pipe(
    Flag.withDescription(
      "Disable automatic restart continuation and startup resends (equivalent to T3CODE_NO_RESTART_CONTINUATION).",
    ),
    Flag.optional,
  ),
} as const;

export const forkLiveTurnGuardEnv = {
  disableProviders: Config.Boolean("T3CODE_DISABLE_PROVIDERS").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
  noRestartContinuation: Config.Boolean("T3CODE_NO_RESTART_CONTINUATION").pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
  ),
} as const;

function envTruthy(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export function isRestartContinuationDisabled(
  config?: ForkLiveTurnGuardConfig,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (config?.disableProviders === true || config?.noRestartContinuation === true) return true;
  if (config?.disableProviders === false && config?.noRestartContinuation === false) return false;
  return (
    envTruthy("T3CODE_DISABLE_PROVIDERS", env) || envTruthy("T3CODE_NO_RESTART_CONTINUATION", env)
  );
}

export function isLiveProviderDisabled(
  driver: string,
  config?: Pick<ForkLiveTurnGuardConfig, "disableProviders">,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (driver === "replay") return false;
  if (config?.disableProviders !== undefined) return config.disableProviders;
  return envTruthy("T3CODE_DISABLE_PROVIDERS", env);
}
