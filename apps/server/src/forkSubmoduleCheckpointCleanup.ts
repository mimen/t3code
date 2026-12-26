// fork: live-turn-guard — remove parent root-scope checkpoint refs inside Git submodules before erasing scope rows.
import type { GitCommandError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

const MAX_MODULE_DEPTH = 16;
const SKIP_GIT_ENTRIES = new Set([
  "objects",
  "logs",
  "hooks",
  "info",
  "worktrees",
  "refs",
  "branches",
]);

const discoverSubmoduleGitDirs = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  commonDir: string,
) {
  const modulesRoot = path.join(commonDir, "modules");
  if (!(yield* fs.exists(modulesRoot))) return [] as Array<string>;
  const found: Array<string> = [];
  const queue: Array<{ readonly dir: string; readonly depth: number }> = [
    { dir: modulesRoot, depth: 0 },
  ];
  while (queue.length > 0) {
    const next = queue.pop()!;
    if (next.depth > MAX_MODULE_DEPTH) continue;
    const isGitDir =
      (yield* fs.exists(path.join(next.dir, "HEAD"))) &&
      (yield* fs.exists(path.join(next.dir, "refs")));
    if (isGitDir) {
      found.push(next.dir);
      const nestedModules = path.join(next.dir, "modules");
      if (yield* fs.exists(nestedModules)) {
        queue.push({ dir: nestedModules, depth: next.depth + 1 });
      }
      continue;
    }
    const entries = yield* fs
      .readDirectoryEntries(next.dir)
      .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<{ name: string; type: string }>));
    for (const entry of entries) {
      if (entry.type !== "Directory" || SKIP_GIT_ENTRIES.has(entry.name)) continue;
      queue.push({ dir: path.join(next.dir, entry.name), depth: next.depth + 1 });
    }
  }
  return found;
});

interface SubmoduleGitExecute {
  readonly execute: (input: {
    readonly operation: string;
    readonly cwd: string;
    readonly args: ReadonlyArray<string>;
    readonly stdin?: string;
    readonly maxOutputBytes?: number;
  }) => Effect.Effect<
    { readonly stdout: string; readonly stdoutTruncated: boolean },
    GitCommandError
  >;
}

/**
 * Deletes checkpoint refs for parent repository `scopeIds` inside every submodule git dir under
 * `<commonDir>/modules`. Returns `false` if any submodule failed or truncated so the caller
 * retains the SQLite scope rows for a later sweep.
 */
export const forkCleanSubmoduleCheckpointRefs = Effect.fnUntraced(function* (
  env: {
    readonly fs: FileSystem.FileSystem;
    readonly path: Path.Path;
    readonly git: SubmoduleGitExecute;
    readonly scopeIdByPrefix: ReadonlyMap<string, string>;
  },
  commonDir: string,
  prefixes: ReadonlySet<string>,
  scopeIds: ReadonlySet<string>,
) {
  const { fs, path, git, scopeIdByPrefix } = env;
  const parentPrefixes = new Set(
    [...prefixes].filter((prefix) => {
      const scopeId = scopeIdByPrefix.get(prefix);
      return scopeId !== undefined && scopeIds.has(scopeId);
    }),
  );
  if (parentPrefixes.size === 0) return true;
  const subGitDirs = yield* discoverSubmoduleGitDirs(fs, path, commonDir);
  if (subGitDirs.length === 0) return true;
  const patterns =
    parentPrefixes.size <= 64
      ? [...parentPrefixes].map((prefix) => prefix.slice(0, -1))
      : ["refs/t3/checkpoints/", "refs/t3/orchestration-v2/checkpoints/"];
  let allCleaned = true;
  for (const subGitDir of subGitDirs) {
    const listed = yield* git
      .execute({
        operation: "StorageCleanup.listSubmoduleCheckpointRefs",
        cwd: subGitDir,
        args: ["--git-dir", subGitDir, "for-each-ref", "--format=%(refname)", ...patterns],
        maxOutputBytes: 16 * 1024 * 1024,
      })
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("submodule checkpoint ref cleanup failed", {
            subGitDir,
            cause,
          }).pipe(Effect.as(null)),
        ),
      );
    if (listed === null) {
      allCleaned = false;
      continue;
    }
    const refs = listed.stdout.split("\n").filter((ref) => {
      const ordinalStart = ref.lastIndexOf("/") + 1;
      const prefix = ref.slice(0, ordinalStart);
      return (
        parentPrefixes.has(prefix) &&
        (/^(0|[1-9]\d*)$/.test(ref.slice(ordinalStart)) ||
          (scopeIdByPrefix.has(prefix) && /^[1-9]\d*-start$/.test(ref.slice(ordinalStart))))
      );
    });
    if (refs.length > 0) {
      const deleted = yield* git
        .execute({
          operation: "StorageCleanup.deleteSubmoduleCheckpointRefs",
          cwd: subGitDir,
          args: ["--git-dir", subGitDir, "update-ref", "--no-deref", "-z", "--stdin"],
          stdin: refs.map((ref) => `delete ${ref}\0\0`).join(""),
        })
        .pipe(
          Effect.as(true),
          Effect.catch((cause) =>
            Effect.logWarning("submodule checkpoint ref deletion failed", {
              subGitDir,
              cause,
            }).pipe(Effect.as(false)),
          ),
        );
      if (!deleted) {
        allCleaned = false;
        continue;
      }
    }
    if (listed.stdoutTruncated) {
      allCleaned = false;
    }
  }
  return allCleaned;
});
