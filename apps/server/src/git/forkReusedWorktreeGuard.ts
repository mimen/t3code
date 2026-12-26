// fork: live-turn-guard — lease and idle-check reused PR worktrees before refreshing HEAD or running setup scripts.
import type { GitCommandError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { withGitCheckoutLease } from "../workspace/workspaceLease.ts";

export interface ForkPreparePullRequestOptions {
  readonly beforeWorktreeRefresh?: (worktreePath: string) => Effect.Effect<void, GitCommandError>;
}

/** What this version's checkout actions take for a check that runs once the lease is held. */
export interface ForkCheckoutOptions extends ForkPreparePullRequestOptions {
  readonly beforeCheckout?: Effect.Effect<void, GitCommandError>;
}

export const forkCaptureBeforeCheckout = <R>(
  check: Effect.Effect<void, GitCommandError, R>,
): Effect.Effect<Effect.Effect<void, GitCommandError>, never, R> =>
  Effect.context<R>().pipe(Effect.map((services) => Effect.provide(check, services)));

export const forkCaptureWorktreeRefreshGuard = <R>(
  check: (worktreePath: string) => Effect.Effect<void, GitCommandError, R>,
): Effect.Effect<ForkPreparePullRequestOptions, never, R> =>
  Effect.context<R>().pipe(
    Effect.map((services) => ({
      beforeWorktreeRefresh: (wt: string) => check(wt).pipe(Effect.provide(services)),
    })),
  );

export const forkGuardReusedWorktree =
  <PR, E, R>(
    options: ForkPreparePullRequestOptions | undefined,
    pullRequest: PR,
    branch: string,
    reuse: (worktreePath: string) => Effect.Effect<
      {
        readonly pullRequest: PR;
        readonly branch: string;
        readonly worktreePath: string;
        readonly isOnPullRequestHead: boolean;
      },
      E,
      R
    >,
  ) =>
  (worktreePath: string) =>
    withGitCheckoutLease(
      worktreePath,
      options?.beforeWorktreeRefresh === undefined
        ? reuse(worktreePath)
        : options.beforeWorktreeRefresh(worktreePath).pipe(
            Effect.andThen(reuse(worktreePath)),
            Effect.catch((error) =>
              Effect.logWarning(
                "GitManager.preparePullRequestThread skipped refresh on busy worktree",
                { worktreePath, cause: error },
              ).pipe(Effect.as({ pullRequest, branch, worktreePath, isOnPullRequestHead: false })),
            ),
          ),
    );
