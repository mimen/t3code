/** Set where a bot lands the pull request: approving the version shown replaces every way to merge. */
export interface ForkLanding {
  readonly approve: ((headSha: string) => Promise<boolean>) | null | undefined;
}

/** Upstream's answer to what the viewer may do, without merging where a bot lands it. */
export const whileLanding =
  <Subject, Action extends string>(canPerform: (subject: Subject, action: Action) => boolean) =>
  (landing: ForkLanding | undefined) =>
  (subject: Subject, action: Action) =>
    !(landing && (action === "merge" || action === "enable-auto-merge")) &&
    canPerform(subject, action);
