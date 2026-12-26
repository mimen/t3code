import * as Config from "effect/Config";
import * as Option from "effect/Option";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { git } from "./edits.ts";
import { guard } from "./guard.ts";
import { thrownAway } from "./update.ts";

const Cases = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      file: Schema.NonEmptyString,
      hunk: Schema.NonEmptyString,
    }),
  ),
);

const decodeCases = Schema.decodeEffect(Cases);
class InvalidTrial extends Schema.TaggedError<InvalidTrial>()("InvalidTrial", {
  message: Schema.String,
}) {}

export const proveLostEdits = Effect.fn("proveLostEdits")(function* (
  root: string,
  research: string,
  judge: string,
  controls: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const load = Effect.fn("loadCases")(function* (file: string, count: number) {
    const cases = yield* decodeCases(yield* fs.readFileString(file));
    if (cases.length !== count)
      return yield* new InvalidTrial({
        message: `${file}: expected ${count} cases, got ${cases.length}`,
      });
    return cases;
  });
  const losses = [...(yield* load(research, 70)), ...(yield* load(judge, 30))];
  const harmless = yield* load(controls, 10);
  // Git's environment overrides cwd, including when launched from a commit hook.
  for (const key of [
    "GIT_DIR",
    "GIT_COMMON_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_NAMESPACE",
  ]) {
    if (Option.isSome(yield* Config.option(Config.String(key))))
      return yield* new InvalidTrial({ message: `Unset ${key} before running the proof` });
  }
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "fork-loss-" });
  const repo = path.join(dir, "repo");
  const patch = path.join(dir, "edit.patch");
  const run = (...args: string[]) => git(repo, ...args).trim();
  const attempt = <A>(operation: () => A) =>
    Effect.try({ try: operation, catch: (cause) => new InvalidTrial({ message: String(cause) }) });
  const { head, base, objects } = yield* attempt(() => {
    const head = git(root, "rev-parse", "HEAD").trim();
    const base = git(root, "merge-base", head, "upstream/main").trim();
    const objects = git(
      root,
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "objects",
    ).trim();
    git(dir, "init", "--bare", "-q", repo);
    // A machine without a Git name can't commit.
    run("config", "user.name", "Proof");
    run("config", "user.email", "proof@example.invalid");
    return { head, base, objects };
  });
  // Borrow objects read-only. All refs, synthetic merges and index writes stay in the bare repo.
  yield* fs.writeFileString(path.join(repo, "objects/info/alternates"), objects + "\n");
  const upstream = yield* attempt(() =>
    run("commit-tree", base + "^{tree}", "-p", base, "-m", "Unchanged upstream tree"),
  );
  const check = (tree: string) => {
    const merge = run("commit-tree", tree, "-p", head, "-p", upstream, "-m", "Practice update");
    run("update-ref", "HEAD", merge);
    const { lost } = guard(repo, { before: head, upstream });
    if (!lost) throw new Error("Guard skipped the update");
    const { missing } = thrownAway(repo, { before: head, after: "HEAD", upstream });
    return [
      ...lost.map(({ edit }) => edit.path),
      ...missing.map(({ path }) => path.split(":")[0]!),
    ];
  };
  const original = yield* attempt(() => run("rev-parse", head + "^{tree}"));
  if ((yield* attempt(() => check(original))).length)
    return yield* new InvalidTrial({ message: "Clean update was rejected" });
  yield* Console.log(`Clean update accepted on ${head}`);
  const trees = new Set([original]);
  let errors = 0;
  for (const [index, { file, hunk }] of [...losses, ...harmless].entries()) {
    if (!hunk.startsWith("@@ ") || /[\r\n]/.test(file))
      return yield* new InvalidTrial({ message: `Invalid patch for ${file}` });
    yield* fs.writeFileString(
      patch,
      `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n${hunk}`,
    );
    const tree = yield* attempt(() => {
      run("read-tree", head);
      run("apply", "--cached", "-R", "--whitespace=nowarn", patch);
      return run("write-tree");
    });
    if (trees.has(tree) || (yield* attempt(() => run("diff", "--name-only", head, tree))) !== file)
      return yield* new InvalidTrial({
        message: `Empty, duplicate or misdirected patch for ${file}`,
      });
    trees.add(tree);
    const lost = yield* attempt(() => check(tree));
    const control = index >= losses.length;
    const passed = control ? !lost.length : lost.includes(file);
    if (!passed) errors++;
    yield* Console.log(
      `${index + 1} ${control ? (passed ? "ALLOWED" : "REFUSED") : passed ? "CAUGHT" : "MISSED"} ${file}`,
    );
  }
  return errors === 0;
}, Effect.scoped);
