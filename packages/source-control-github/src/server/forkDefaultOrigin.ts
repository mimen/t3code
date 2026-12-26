import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import { parseFetchRemotes, resolveGitHubRepository } from "./gitHubRepositoryResolution.ts";

function joinSegment(dir: string, segment: string): string {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  const trimmed = dir.length > 1 ? dir.replace(/[/\\]+$/u, "") : dir;
  return trimmed === "/" ? `/${segment}` : `${trimmed}${sep}${segment}`;
}

function parentDir(dir: string): string | null {
  const trimmed = dir.length > 1 ? dir.replace(/[/\\]+$/u, "") : dir;
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (slash < 0) return null;
  if (slash === 0) return trimmed === "/" ? null : "/";
  const next = trimmed.slice(0, slash);
  return next === trimmed ? null : next;
}

const GH_RESOLVED_LINE = /^remote\.[^ ]+\.gh-resolved\s+\S+/u;

// Fork repos (marked by FORK.md at the checkout root) default to `origin` instead of `upstream`
// unless `gh repo set-default` wrote a `remote.<name>.gh-resolved` mark.
export const resolveForkDefaultOrigin = Effect.fn("GitHubSourceControlProvider.forkDefaultOrigin")(
  function* (input: {
    readonly cwd: string;
    readonly remotes: string;
    readonly resolved: string;
    readonly fileSystem: FileSystem.FileSystem;
  }) {
    const hasMark = input.resolved.split("\n").some((line) => GH_RESOLVED_LINE.test(line.trim()));
    if (hasMark) return input.resolved;
    const fetchRemotes = parseFetchRemotes(input.remotes);
    const origin = fetchRemotes.find((remote) => remote.name.toLowerCase() === "origin");
    const hasUpstreamOrGithub = fetchRemotes.some((remote) => {
      const lower = remote.name.toLowerCase();
      return lower === "upstream" || lower === "github";
    });
    if (!origin || !hasUpstreamOrGithub) {
      return input.resolved;
    }
    let current: string | null = input.cwd;
    while (current !== null) {
      const hasForkDoc = yield* input.fileSystem
        .exists(joinSegment(current, "FORK.md"))
        .pipe(Effect.orElseSucceed(() => false));
      if (hasForkDoc) {
        const mark = `remote.${origin.name}.gh-resolved base`;
        return input.resolved.trim().length > 0 ? `${input.resolved}\n${mark}` : mark;
      }
      const hasGit = yield* input.fileSystem
        .exists(joinSegment(current, ".git"))
        .pipe(Effect.orElseSucceed(() => false));
      if (hasGit) return input.resolved;
      current = parentDir(current);
    }
    return input.resolved;
  },
);

export const resolveForkGitHubRepository = Effect.fnUntraced(function* (
  cwd: string,
  remotes: string,
  resolved: string,
  defaultHost: string,
) {
  const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const effective = Option.isSome(fs)
    ? yield* resolveForkDefaultOrigin({ cwd, remotes, resolved, fileSystem: fs.value })
    : resolved;
  return resolveGitHubRepository({
    remotes,
    resolved: effective,
    hostHint: undefined,
    defaultHost,
  });
});
