// oxlint-disable effecttsgo/node-builtin-import -- git CLI fixture setup for submodule tests
import * as NodeChildProcess from "node:child_process";

import { GitCommandError } from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";

import * as ServerConfig from "./config.ts";
import { forkSubmoduleSuperprojectRoots } from "./git/forkSubmoduleCheckoutGuard.ts";
import { forkGuardReusedWorktree } from "./git/forkReusedWorktreeGuard.ts";
import { forkCleanSubmoduleCheckpointRefs } from "./forkSubmoduleCheckpointCleanup.ts";
import { forkIsValidSystemCertificate } from "./forkSafeX509.ts";
import * as KnownWorkspaces from "./workspace/KnownWorkspaces.ts";
import * as WorkspaceEntries from "./workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "./workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "./workspace/WorkspacePaths.ts";

const FIXED_NOW_MS = 1_798_142_400_000;

const runGit = (cwd: string, args: ReadonlyArray<string>, stdin?: string) =>
  NodeChildProcess.execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    input: stdin,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_ALLOW_PROTOCOL: "file",
    },
  }).trim();

describe("Area 3 server reliability fixes (L2/L4/L6/N4)", () => {
  it("N4: a malformed OS certificate is not valid, and reading it does not crash", () => {
    expect(forkIsValidSystemCertificate("not-a-valid-pem", FIXED_NOW_MS)).toBe(false);
  });

  it.effect(
    "L2: forkGuardReusedWorktree skips refresh and returns isOnPullRequestHead=false when busy",
    () =>
      Effect.gen(function* () {
        let refreshed = false;
        const result = yield* forkGuardReusedWorktree(
          {
            beforeWorktreeRefresh: () =>
              Effect.fail(
                new GitCommandError({
                  operation: "GitWorkflowService.preparePullRequestThread",
                  command: "assertCheckoutIdle",
                  cwd: "/tmp/fake-wt",
                  detail: "Checkout is busy",
                }),
              ),
          },
          { number: 1 },
          "pr-1",
          (worktreePath) =>
            Effect.sync(() => {
              refreshed = true;
              return {
                pullRequest: { number: 1 },
                branch: "pr-1",
                worktreePath,
                isOnPullRequestHead: true,
              };
            }),
        )("/tmp/fake-wt");
        expect(refreshed).toBe(false);
        expect(result.isOnPullRequestHead).toBe(false);
        expect(result.worktreePath).toBe("/tmp/fake-wt");
      }),
  );

  it.live(
    "L4 & L6: cleans parent root-scope refs inside submodule git dir and resolves submodule superproject root",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "t3-submod-" });
        const subSrc = path.join(tmp, "sub-src");
        const parent = path.join(tmp, "parent");
        const standalone = path.join(parent, "standalone-nested");
        yield* fs.makeDirectory(subSrc, { recursive: true });
        yield* fs.makeDirectory(parent, { recursive: true });

        runGit(subSrc, ["init", "-b", "main"]);
        yield* fs.writeFileString(path.join(subSrc, "a.txt"), "hello\n");
        runGit(subSrc, ["add", "."]);
        runGit(subSrc, ["commit", "-m", "sub init"]);

        runGit(parent, ["init", "-b", "main"]);
        yield* fs.writeFileString(path.join(parent, "README.md"), "root\n");
        runGit(parent, ["add", "."]);
        runGit(parent, ["commit", "-m", "root init"]);
        runGit(parent, [
          "-c",
          "protocol.file.allow=always",
          "submodule",
          "add",
          subSrc,
          "libs/sub",
        ]);
        runGit(parent, ["commit", "-m", "add sub"]);

        // Standalone nested repo inside parent must NOT be treated as a submodule.
        yield* fs.makeDirectory(standalone, { recursive: true });
        runGit(standalone, ["init", "-b", "main"]);
        yield* fs.writeFileString(path.join(standalone, "b.txt"), "nested\n");
        runGit(standalone, ["add", "."]);
        runGit(standalone, ["commit", "-m", "nested init"]);

        const subCheckout = path.join(parent, "libs/sub");
        const subHead = runGit(subCheckout, ["rev-parse", "HEAD"]);
        const prefix = "refs/t3/orchestration-v2/checkpoints/deadbeef/ordinal/";
        const refName = `${prefix}1`;
        runGit(subCheckout, ["update-ref", refName, subHead]);
        expect(runGit(subCheckout, ["for-each-ref", "--format=%(refname)", refName])).toBe(refName);

        const commonDir = yield* fs.realPath(path.join(parent, ".git"));
        const realParent = yield* fs.realPath(parent);

        const gitExec = {
          execute: (input: {
            readonly operation: string;
            readonly cwd: string;
            readonly args: ReadonlyArray<string>;
            readonly stdin?: string;
          }) =>
            Effect.try({
              try: () => ({
                stdout: runGit(input.cwd, input.args, input.stdin),
                stdoutTruncated: false,
              }),
              catch: (cause) =>
                new GitCommandError({
                  operation: input.operation,
                  command: input.args.join(" "),
                  cwd: input.cwd,
                  detail: String(cause),
                }),
            }),
        };
        const subOk = yield* forkCleanSubmoduleCheckpointRefs(
          { fs, path, git: gitExec, scopeIdByPrefix: new Map([[prefix, "scope:1"]]) },
          commonDir,
          new Set([prefix]),
          new Set(["scope:1"]),
        );
        const repoRoot = (dir: string) =>
          Effect.try({
            try: () => runGit(dir, ["rev-parse", "--show-toplevel"]),
            catch: () => null,
          }).pipe(Effect.orElseSucceed(() => null));
        const superRootsSub = yield* forkSubmoduleSuperprojectRoots({
          root: subCheckout,
          fs,
          repositoryRoot: repoRoot,
        });
        const superRootsStandalone = yield* forkSubmoduleSuperprojectRoots({
          root: standalone,
          fs,
          repositoryRoot: repoRoot,
        });

        expect(subOk).toBe(true);
        expect(runGit(subCheckout, ["for-each-ref", "--format=%(refname)", refName])).toBe("");
        expect(superRootsSub).toContain(realParent);
        expect(superRootsStandalone).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("refuses to write the server's own state and secrets from a project around them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const files = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      yield* fs.makeDirectory(config.secretsDir, { recursive: true });
      const cwd = config.baseDir;
      const secret = path.join(config.secretsDir, "planted");
      const write = (file: string) =>
        files
          .writeFile({ cwd, relativePath: path.relative(cwd, file), contents: "planted" })
          .pipe(Effect.result);

      expect(Result.isFailure(yield* write(secret)), "the secret was written").toBe(true);
      expect(yield* fs.exists(secret)).toBe(false);
      expect(Result.isSuccess(yield* write(path.join(cwd, "notes.txt")))).toBe(true);
    }).pipe(
      Effect.provide(
        WorkspaceFileSystem.layer.pipe(
          Layer.provide(
            Layer.succeed(KnownWorkspaces.KnownWorkspaces, {
              contains: () => Effect.succeed(true),
              assertContains: () => Effect.void,
            }),
          ),
          Layer.provideMerge(WorkspaceEntries.layer),
          Layer.provideMerge(WorkspacePaths.layer),
          Layer.provideMerge(
            ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-fork-internal-" }),
          ),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );
});
