// fork: fork-default-origin — default unmarked FORK.md checkouts to `origin` in RepositoryIdentityResolver.
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";

const GH_RESOLVED_LINE = /^remote\.[^ ]+\.gh-resolved\s+\S+/u;

function joinSegment(dir: string, segment: string): string {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  const trimmed = dir.length > 1 ? dir.replace(/[/\\]+$/u, "") : dir;
  return trimmed === "/" ? `/${segment}` : `${trimmed}${sep}${segment}`;
}

export const forkResolveIdentityDefaultOrigin = Effect.fnUntraced(function* (
  rootPath: string,
  remotes: ReadonlyMap<string, string>,
  resolved: string,
  fileSystem?: FileSystem.FileSystem,
) {
  if (fileSystem === undefined) return resolved;
  const hasMark = resolved.split("\n").some((line) => GH_RESOLVED_LINE.test(line.trim()));
  if (hasMark) return resolved;
  let originName: string | undefined;
  let hasUpstreamOrGithub = false;
  for (const name of remotes.keys()) {
    const lower = name.toLowerCase();
    if (lower === "origin" && originName === undefined) originName = name;
    if (lower === "upstream" || lower === "github") hasUpstreamOrGithub = true;
  }
  if (originName === undefined || !hasUpstreamOrGithub) return resolved;
  const hasForkDoc = yield* fileSystem
    .exists(joinSegment(rootPath, "FORK.md"))
    .pipe(Effect.orElseSucceed(() => false));
  if (!hasForkDoc) return resolved;
  const mark = `remote.${originName}.gh-resolved base`;
  return resolved.trim().length > 0 ? `${resolved}\n${mark}` : mark;
});
