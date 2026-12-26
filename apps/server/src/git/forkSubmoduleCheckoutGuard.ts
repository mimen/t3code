// oxlint-disable effecttsgo/node-builtin-import -- keep assertCheckoutIdle's R requirements unchanged
// fork: live-turn-guard — walk initialized Git submodules to their enclosing superproject checkouts.
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";

const MAX_SUBMODULE_DEPTH = 8;

const readGitFileTarget = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  repoRoot: string,
) {
  const dotGit = NodePath.join(repoRoot, ".git");
  const info = yield* fs.lstat(dotGit).pipe(Effect.orElseSucceed(() => null));
  if (info === null || info.type !== "File") return null;
  const content = yield* fs.readFileString(dotGit).pipe(Effect.orElseSucceed(() => ""));
  const prefix = "gitdir: ";
  if (!content.startsWith(prefix)) return null;
  const raw = content.slice(prefix.length).replace(/[\r\n]+$/u, "");
  if (raw.length === 0) return null;
  const resolved = NodePath.resolve(repoRoot, raw);
  return yield* fs.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved));
});

const resolveParentGitDirs = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  parentRoot: string,
) {
  const dotGit = NodePath.join(parentRoot, ".git");
  const info = yield* fs.lstat(dotGit).pipe(Effect.orElseSucceed(() => null));
  if (info === null) return [] as Array<string>;
  if (info.type === "Directory") {
    const realDir = yield* fs.realPath(dotGit).pipe(Effect.orElseSucceed(() => dotGit));
    return [realDir];
  }
  const gitDir = yield* readGitFileTarget(fs, parentRoot);
  if (gitDir === null) return [] as Array<string>;
  const dirs = [gitDir];
  const commonRaw = yield* fs
    .readFileString(NodePath.join(gitDir, "commondir"))
    .pipe(Effect.orElseSucceed(() => ""));
  const trimmed = commonRaw.trim();
  if (trimmed.length > 0) {
    const common = NodePath.resolve(gitDir, trimmed);
    const realCommon = yield* fs.realPath(common).pipe(Effect.orElseSucceed(() => common));
    if (realCommon !== gitDir) dirs.push(realCommon);
  }
  return dirs;
});

const isStrictlyInsideDir = (child: string, parent: string) => {
  const rel = NodePath.relative(parent, child);
  return (
    rel.length > 0 &&
    !NodePath.isAbsolute(rel) &&
    rel !== ".." &&
    !rel.startsWith(`..${NodePath.sep}`)
  );
};

/**
 * If `root` is an initialized Git submodule (its `.git` file points into an enclosing repository's
 * Git dir), returns the enclosing superproject checkout roots (and their resolved real paths).
 * Standalone nested repositories have a `.git` directory or unrelated gitdir and return `[]`.
 */
export const forkSubmoduleSuperprojectRoots = Effect.fnUntraced(function* (input: {
  readonly root: string | null;
  readonly fs: FileSystem.FileSystem;
  readonly repositoryRoot: (cwd: string) => Effect.Effect<string | null>;
}) {
  if (input.root === null) return [] as Array<string>;
  const collected: Array<string> = [];
  let current = input.root;
  for (let depth = 0; depth < MAX_SUBMODULE_DEPTH; depth++) {
    const subGitDir = yield* readGitFileTarget(input.fs, current);
    if (subGitDir === null) break;
    const parentDir = NodePath.dirname(current);
    if (parentDir === current) break;
    const parentRoot = yield* input.repositoryRoot(parentDir);
    if (parentRoot === null || parentRoot === current) break;
    const parentGitDirs = yield* resolveParentGitDirs(input.fs, parentRoot);
    const belongsToParent = parentGitDirs.some((dir) => isStrictlyInsideDir(subGitDir, dir));
    if (!belongsToParent) break;
    collected.push(parentRoot);
    const realParent = yield* input.fs
      .realPath(parentRoot)
      .pipe(Effect.orElseSucceed(() => parentRoot));
    if (realParent !== parentRoot) collected.push(realParent);
    current = parentRoot;
  }
  return collected;
});
