import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { resolveForkDefaultOrigin } from "./forkDefaultOrigin.ts";
import { resolveGitHubRepository } from "./gitHubRepositoryResolution.ts";

const forkRemotes = [
  "origin\tgit@github.com:mimen/sproutcode.git (fetch)",
  "origin\tgit@github.com:mimen/sproutcode.git (push)",
  "upstream\thttps://github.com/pingdotgg/t3code.git (fetch)",
  "upstream\thttps://github.com/pingdotgg/t3code.git (push)",
].join("\n");

it.layer(NodeServices.layer)("resolveForkDefaultOrigin", (it) => {
  it.effect("defaults unmarked FORK.md checkouts to origin instead of upstream", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "fork-default-origin-" });
      yield* fileSystem.writeFileString(path.join(root, "FORK.md"), "# fork\n");
      yield* fileSystem.makeDirectory(path.join(root, ".git"));
      const nested = path.join(root, "apps", "server");
      yield* fileSystem.makeDirectory(nested, { recursive: true });

      const resolvedRoot = yield* resolveForkDefaultOrigin({
        cwd: root,
        remotes: forkRemotes,
        resolved: "",
        fileSystem,
      });
      const resolvedNested = yield* resolveForkDefaultOrigin({
        cwd: nested,
        remotes: forkRemotes,
        resolved: "",
        fileSystem,
      });

      assert.deepStrictEqual(
        resolveGitHubRepository({
          remotes: forkRemotes,
          resolved: resolvedRoot,
          hostHint: undefined,
          defaultHost: "github.com",
        }).locator,
        { host: "github.com", owner: "mimen", name: "sproutcode" },
      );
      assert.strictEqual(resolvedNested, "remote.origin.gh-resolved base");
    }),
  );

  it.effect("keeps explicit gh-resolved marks and non-fork upstream behavior", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const outer = yield* fileSystem.makeTempDirectoryScoped({ prefix: "fork-default-origin-" });
      yield* fileSystem.writeFileString(path.join(outer, "FORK.md"), "# outer\n");
      const inner = path.join(outer, "nested-repo");
      yield* fileSystem.makeDirectory(path.join(inner, ".git"), { recursive: true });

      const explicit = yield* resolveForkDefaultOrigin({
        cwd: outer,
        remotes: forkRemotes,
        resolved: "remote.upstream.gh-resolved base",
        fileSystem,
      });
      assert.deepStrictEqual(
        resolveGitHubRepository({
          remotes: forkRemotes,
          resolved: explicit,
          hostHint: undefined,
          defaultHost: "github.com",
        }).locator,
        { host: "github.com", owner: "pingdotgg", name: "t3code" },
      );

      const nonFork = yield* resolveForkDefaultOrigin({
        cwd: inner,
        remotes: forkRemotes,
        resolved: "",
        fileSystem,
      });
      assert.strictEqual(nonFork, "");
      assert.deepStrictEqual(
        resolveGitHubRepository({
          remotes: forkRemotes,
          resolved: nonFork,
          hostHint: undefined,
          defaultHost: "github.com",
        }).locator,
        { host: "github.com", owner: "pingdotgg", name: "t3code" },
      );
    }),
  );
});
