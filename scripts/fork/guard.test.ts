// oxlint-disable effecttsgo/node-builtin-import -- Builds small real git repositories.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { besideRules } from "./beside.ts";
import { guard } from "./guard.ts";
import { resolveImports } from "./resolveImports.ts";
import { readsSource, ruleProblems } from "./rules.ts";
import { answersIn, landings, thrownAway } from "./update.ts";

type Files = Readonly<Record<string, string>>;

const UPSTREAM: Files = {
  "apps/a.ts": [
    'import { Option } from "effect";',
    "export function open(threadId: string) {",
    "  const title = threadId.trim();",
    "  return title;",
    "}",
    "",
  ].join("\n"),
  "apps/b.ts": "export const other = 1;\n",
};

/** One upstream line, one fork line released from it, and the update that merges the two. */
class Repo {
  readonly dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-guard-"));
  constructor() {
    this.git("init", "-q", "-b", "main");
    this.git("config", "user.email", "test@example.com");
    this.git("config", "user.name", "Test");
    this.git("config", "commit.gpgsign", "false");
    this.git("config", "core.hooksPath", "/dev/null");
  }
  [Symbol.dispose]() {
    NodeFS.rmSync(this.dir, { recursive: true, force: true });
  }
  /** Each command a minute after the last, so nothing depends on two commits in one second. */
  minute = 0;
  git(...args: ReadonlyArray<string>) {
    this.minute += 1;
    const date = `2026-01-01T${String(Math.floor(this.minute / 60)).padStart(2, "0")}:${String(this.minute % 60).padStart(2, "0")}:00Z`;
    return NodeChildProcess.execFileSync("git", args, {
      cwd: this.dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    }).trim();
  }
  commit(files: Files, message: string) {
    for (const [path, text] of Object.entries(files)) {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(this.dir, path)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(this.dir, path), text);
    }
    this.git("add", "-A");
    this.git("commit", "-q", "--allow-empty", "-m", message);
    return this.git("rev-parse", "HEAD");
  }
  /** Upstream's first version, the fork's release on top of it, and upstream's next version. */
  setUp(fork: Files, next: Files, afterRelease?: Files) {
    const first = this.commit(UPSTREAM, "upstream 1");
    this.git("branch", "upstream");
    this.commit({ "FORK.md": "# Test fork\n", ...fork }, "fork feature");
    this.git("tag", "v1.0.0-nightly.20260101.11200");
    if (afterRelease) this.commit(afterRelease, "fork feature after the release");
    const forkHead = this.git("rev-parse", "HEAD");
    this.git("checkout", "-q", "upstream");
    this.commit({ ...UPSTREAM, ...next }, "upstream 2");
    this.git("tag", "v1.0.0-nightly.20260102.2");
    this.git("checkout", "-q", "main");
    return { first, forkHead };
  }
  /** Commits `result` as the merge of upstream's next version, whatever git itself would do. */
  update(result: Files, message = "Merge upstream v1.0.0-nightly.20260102.2") {
    this.git("merge", "-q", "--no-commit", "--no-ff", "-s", "ours", "upstream");
    this.commit(result, message);
  }
  lost() {
    return guard(this.dir, { upstream: "upstream" }).lost?.flatMap(({ lost }) =>
      lost.map((line) => line.trim()),
    );
  }
}

const withLines = (path: string, after: string, ...added: ReadonlyArray<string>): Files => ({
  [path]: UPSTREAM[path]!.replace(after, [after, ...added].join("\n")),
});
const TRIM = "  const title = threadId.trim();";

describe("an update that dropped a fork edit", () => {
  it("is refused, and one that kept it is not", () => {
    using repo = new Repo();
    const fork = withLines("apps/a.ts", TRIM, "  announceBot(threadId);");
    repo.setUp(fork, { "apps/b.ts": "export const other = 2;\n" });
    repo.update({ ...fork, "apps/b.ts": "export const other = 2;\n" });
    expect(repo.lost()).toEqual([]);
    repo.commit({ "apps/a.ts": UPSTREAM["apps/a.ts"]! }, "a repair that went wrong");
    expect(repo.lost()).toEqual(["announceBot(threadId);"]);
  });

  it("is refused when upstream starts using the same word in another file", () => {
    using repo = new Repo();
    const next = {
      "apps/b.ts": "export const settledOverride = 1;\nexport const other = settledOverride;\n",
    };
    repo.setUp(withLines("apps/a.ts", TRIM, "  settledOverride();"), next);
    repo.update({ ...UPSTREAM, ...next });
    expect(repo.lost()).toEqual(["settledOverride();"]);
  });

  it("is refused when upstream adds the same line elsewhere in the file", () => {
    using repo = new Repo();
    const line = "  if (threadId === '') return '';";
    const next = {
      "apps/a.ts": `${UPSTREAM["apps/a.ts"]}export function close(threadId: string) {\n${line}\n  return threadId;\n}\n`,
    };
    repo.setUp(withLines("apps/a.ts", TRIM, line), next);
    repo.update({ ...UPSTREAM, ...next });
    expect(repo.lost()).toEqual([line.trim()]);
  });

  it("does not mistake an unrelated fork export for a moved call", () => {
    using repo = new Repo();
    repo.setUp(withLines("apps/a.ts", TRIM, "  announceBot(threadId);"), {});
    repo.update({
      ...UPSTREAM,
      "apps/b.ts": UPSTREAM["apps/b.ts"] + "export const announceBot = false;\n",
    });
    expect(repo.lost()).toEqual(["announceBot(threadId);"]);
  });

  it("is refused when a local helper and its only call both went", () => {
    using repo = new Repo();
    const next = { "apps/b.ts": "export const other = 2;\n" };
    repo.setUp(withLines("apps/a.ts", TRIM, "  const tidy = () => {};", "  tidy();"), next);
    repo.update({ ...UPSTREAM, ...next });
    expect(repo.lost()).toContain("tidy();");
  });

  const guarded = "  if (isBot(threadId)) return title;";
  it.each([
    ["put the edit below the code it ran before", ["  return title;", guarded]],
    ["kept the edit twice", [guarded, guarded, "  return title;"]],
    [
      "narrowed when the edit applies",
      ["  if (!title && isBot(threadId)) return title;", "  return title;"],
    ],
    ["changed upstream's code beside the edit", [guarded, "  return threadId;"]],
  ])("is refused when it %s", (_, body) => {
    using repo = new Repo();
    const next = { "apps/b.ts": "export const other = 2;\n" };
    repo.setUp(withLines("apps/a.ts", TRIM, guarded), next);
    const merged = UPSTREAM["apps/a.ts"]!.replace("  return title;", body.join("\n"));
    repo.update({ "apps/a.ts": merged, ...next });
    expect(repo.lost()?.[0]).toBe(guarded.trim());
  });

  it("is refused when the edit was added after the last release", () => {
    using repo = new Repo();
    const next = { "apps/b.ts": "export const other = 2;\n" };
    const later = withLines("apps/a.ts", TRIM, "  announceBot(threadId);");
    repo.setUp({ "apps/fork.ts": "export const announceBot = () => {};\n" }, next, later);
    repo.update({ ...UPSTREAM, ...next });
    expect(repo.lost()).toEqual(["announceBot(threadId);"]);
  });
});

describe("an update that tidied a fork edit up", () => {
  const next = { "apps/b.ts": "export const other = 2;\n" };
  it.each([
    [
      "renames a local",
      ["  const shown = botName(title);", "  report(shown);"],
      ["  const label = botName(title);", "  report(label);"],
    ],
    [
      "wraps a line",
      ["  announceBot(threadId, title);"],
      ["  announceBot(", "    threadId,", "    title,", "  );"],
    ],
    ["drops the mark", ["  announceBot(threadId); // fork: bots"], ["  announceBot(threadId);"]],
  ] as const)("passes when it %s", (_, before, after) => {
    using repo = new Repo();
    repo.setUp(withLines("apps/a.ts", TRIM, ...before), next);
    repo.update({ ...withLines("apps/a.ts", TRIM, ...after), ...next });
    expect(repo.lost()).toEqual([]);
  });

  it("passes when upstream rewrote the code around the edit and the edit moved with it", () => {
    using repo = new Repo();
    const upstream = UPSTREAM["apps/a.ts"]!.replace(
      `${TRIM}\n  return title;`,
      "  if (!threadId) return threadId;\n  return threadId.trim();",
    );
    repo.setUp(withLines("apps/a.ts", TRIM, "  announceBot(threadId);"), { "apps/a.ts": upstream });
    repo.update({
      "apps/a.ts": upstream.replace("  if (", "  announceBot(threadId);\n  if ("),
      "apps/b.ts": UPSTREAM["apps/b.ts"]!,
    });
    expect(repo.lost()).toEqual([]);
  });

  it("passes when the edit followed its code into another upstream file", () => {
    using repo = new Repo();
    const moved = {
      "apps/a.ts": 'export { open } from "./c.ts";\n',
      "apps/c.ts": UPSTREAM["apps/a.ts"]!,
    };
    repo.setUp(withLines("apps/a.ts", TRIM, "  announceBot(threadId);"), moved);
    repo.update({
      ...UPSTREAM,
      ...moved,
      "apps/c.ts": withLines("apps/a.ts", TRIM, "  announceBot(threadId);")["apps/a.ts"]!,
    });
    expect(repo.lost()).toEqual([]);
  });

  it("passes once a commit message says why the edit went", () => {
    using repo = new Repo();
    repo.setUp(withLines("apps/a.ts", TRIM, "  announceBot(threadId);"), next);
    repo.update({ ...UPSTREAM, ...next });
    const [lost] = guard(repo.dir, { upstream: "upstream" }).lost!;
    repo.commit({}, `note\n\nFork-Dropped: ${lost!.edit.id} upstream announces bots itself now`);
    expect(repo.lost()).toEqual([]);
  });
});

describe("what the update is compared with", () => {
  it("ignores older branch history when the release arrived through a second parent", () => {
    using repo = new Repo();
    const fork = withLines("apps/a.ts", TRIM, "  announceBot(threadId);");
    const { forkHead } = repo.setUp(fork, { "apps/b.ts": "export const other = 2;\n" });
    repo.update({ ...fork, "apps/b.ts": "export const other = 2;\n" });
    repo.git("tag", "v1.0.0-nightly.20260103.11201");
    repo.git("checkout", "-qb", "work", forkHead);
    repo.commit({ "work.ts": "export const work = true;\n" }, "independent fork work");
    repo.git("merge", "-q", "--no-edit", "main");
    expect(repo.lost()).toBeUndefined();
    repo.commit(
      withLines("apps/a.ts", TRIM, "  announceBot(threadId);", "  notifyOwner(threadId);"),
      "new fork hook",
    );
    repo.git("checkout", "-q", "upstream");
    repo.commit({ "apps/b.ts": "export const other = 3;\n" }, "upstream 3");
    repo.git("checkout", "-q", "work");
    repo.update({ ...fork, "apps/b.ts": "export const other = 3;\n" });
    expect(repo.lost()).toEqual(["notifyOwner(threadId);"]);
  });

  it("still finds the last release behind many upstream tags", () => {
    using repo = new Repo();
    const next = { "apps/b.ts": "export const other = 2;\n" };
    repo.setUp(withLines("apps/a.ts", TRIM, "  announceBot(threadId);"), next);
    for (let day = 0; day < 80; day += 1)
      repo.git("tag", `v1.0.0-nightly.20260201.${day}`, "upstream");
    repo.update({ ...UPSTREAM, ...next });
    expect(repo.lost()).toEqual(["announceBot(threadId);"]);
  });

  it("fails rather than checking nothing when there is no release to compare with", () => {
    using repo = new Repo();
    repo.setUp(withLines("apps/a.ts", TRIM, "  announceBot(threadId);"), {});
    repo.git("tag", "-d", "v1.0.0-nightly.20260101.11200");
    expect(() => repo.lost()).toThrow(/no earlier fork release/i);
  });

  it("has nothing to check when no upstream change came in", () => {
    using repo = new Repo();
    repo.setUp(withLines("apps/a.ts", TRIM, "  announceBot(threadId);"), {});
    repo.commit({ "apps/a.ts": UPSTREAM["apps/a.ts"]! }, "remove the feature on purpose");
    expect(repo.lost()).toBeUndefined();
  });
});

describe("contributing a fork hook", () => {
  const problems = (repo: Repo) => ruleProblems(repo.dir, { upstream: "upstream" });

  it("rejects an unregistered second feature in the inventory even during a merge", () => {
    using repo = new Repo();
    repo.setUp({}, {});
    repo.update({
      "FORK.md": "| `apps/a.ts` | inbox: open cards; missing-feature: mark cards |\n",
    });
    expect(problems(repo)).toMatchObject([
      { where: "FORK.md, apps/a.ts", problem: expect.stringContaining("missing-feature") },
    ]);
  });

  it("rejects a fork test that no feature names, since no release would run it", () => {
    using repo = new Repo();
    const theirs = "it('trims', () => {});\n";
    repo.commit({ "apps/a.test.ts": theirs }, "upstream 0");
    repo.setUp({}, {});
    const own = "it('works', () => {}); // fork: bots\n";
    repo.commit({ "apps/forkLost.test.ts": own, "apps/a.test.ts": theirs + own }, "add two tests");
    expect(problems(repo)).toMatchObject([
      { where: "apps/forkLost.test.ts", problem: expect.stringContaining("no feature names it") },
      { where: "apps/a.test.ts", problem: expect.stringContaining("no feature names the file") },
    ]);
  });

  it("allows a small registered hook and a separate implementation", () => {
    using repo = new Repo();
    repo.setUp({}, {});
    repo.commit(
      {
        ...withLines("apps/a.ts", TRIM, "  announceBot(threadId); // fork: inbox"),
        "apps/forkBot.ts": "export function announceBot(id: string) { notify(id); }",
      },
      "add a hook",
    );
    expect(problems(repo)).toEqual([]);
  });

  it("identifies unmarked, unknown and oversized edits", () => {
    using repo = new Repo();
    repo.setUp({}, {});
    repo.commit(withLines("apps/a.ts", TRIM, "  announceBot(threadId);"), "missing label");
    expect(problems(repo)).toMatchObject([{ problem: expect.stringContaining("no mark") }]);
    repo.commit(
      withLines("apps/a.ts", TRIM, "  announceBot(threadId); // fork: mystery"),
      "unknown",
    );
    expect(problems(repo)).toMatchObject([{ problem: expect.stringContaining("mystery") }]);
    const lines = Array.from({ length: 7 }, (_, n) => `  notify(${n}); // fork: inbox`);
    repo.commit(withLines("apps/a.ts", TRIM, ...lines), "too much inline code");
    expect(problems(repo)).toMatchObject([{ problem: expect.stringContaining("7 lines") }]);
  });

  it("requires a reason for a lost hook even without an upstream merge", () => {
    using repo = new Repo();
    repo.setUp(withLines("apps/a.ts", TRIM, "  announceBot(threadId); // fork: inbox"), {});
    repo.commit(UPSTREAM, "remove the hook");
    expect(problems(repo)).toMatchObject([{ where: "apps/a.ts" }]);
    repo.commit(
      {},
      "explain removal\n\nFork-Dropped: apps/a.ts moved the call into the bot service",
    );
    expect(problems(repo)).toEqual([]);
  });

  it("lets a fork test be rewritten, and asks why when one is deleted", () => {
    using repo = new Repo();
    // A feature names this file.
    const file = "packages/provider-pi/src/server/mcpExtensionSource.test.ts";
    const upstream = 'it("trims", () => {\n  expect(open(" x ")).toBe("x");\n});\n';
    const own = (name: string, body: string) =>
      `${upstream}it("${name}", () => {\n  ${body}\n});\n`;
    repo.commit({ [file]: upstream }, "upstream 0");
    repo.setUp({ [file]: own("announces the bot", "expect(announced).toEqual([bot]);") }, {});
    repo.commit({ [file]: own("names every bot", "expect(names).toEqual(bots);") }, "rewrite it");
    expect(problems(repo)).toEqual([]);
    repo.commit({ [file]: upstream }, "delete it");
    expect(problems(repo)).toMatchObject([{ where: file }]);
  });
});

describe("independent import conflicts", () => {
  const ours = 'import { own } from "./fork.ts"; // fork: inbox\n';
  const theirs = 'import { other } from "./upstream.ts";\n';
  const conflict = (incoming: string, base = "") =>
    `<<<<<<< HEAD\n${ours}||||||| base\n${base}=======\n${incoming}>>>>>>> nightly\n`;

  it("keeps both additions in a separate candidate", () => {
    const body = "export const both = [own, other];\n";
    expect(resolveImports(conflict(theirs) + body, "file.ts")).toBe(ours + theirs + body);
  });

  it("leaves collisions, replacements, side effects and unrelated conflicts for review", () => {
    for (const text of [
      conflict('import { other as own } from "./upstream.ts";\n'),
      conflict('import { other } from "./fork.ts";\n'),
      conflict('import "./side-effect.ts";\n'),
      conflict(theirs, "import { old } from './base.ts';\n"),
      conflict(theirs) + conflict("call();\n"),
      "const example = `\n" + conflict(theirs) + "`;\n",
    ])
      expect(resolveImports(text, "file.ts")).toBeUndefined();
  });
});

describe("an update that threw away something of upstream's", () => {
  const HOOK = withLines("apps/a.ts", TRIM, "  announceBot(threadId); // fork: inbox");
  const next: Files = {
    "apps/a.ts": UPSTREAM["apps/a.ts"]!.replace("return title", "return checked(title)"),
    "apps/new.ts": "export const added = 1;\n",
  };
  const missing = (repo: Repo, before: string) =>
    thrownAway(repo.dir, { before, after: "HEAD", upstream: "upstream" }).missing;

  it("names each change and file that did not come through", () => {
    using repo = new Repo();
    const { forkHead } = repo.setUp(HOOK, next);
    repo.update(HOOK);
    const found = missing(repo, forkHead);
    expect(found.map(({ path }) => path)).toEqual(["apps/new.ts", "apps/a.ts:4"]);
    repo.commit(
      { "apps/new.ts": next["apps/new.ts"]! },
      `note\n\nUpstream-Dropped: ${found[1]!.id} the fork checks titles when they are made`,
    );
    expect(missing(repo, forkHead)).toEqual([]);
  });

  it("passes when a fork edit on the same line holds what upstream added", () => {
    using repo = new Repo();
    const own = (title: string) => UPSTREAM["apps/a.ts"]!.replace("return title", title);
    const { forkHead } = repo.setUp({ "apps/a.ts": own("return withBot(title)") }, next);
    repo.update({ ...next, "apps/a.ts": own("return withBot(checked(title))") });
    expect(missing(repo, forkHead)).toEqual([]);
    repo.commit({ "apps/a.ts": own("return withBot(title)") }, "a repair that went wrong");
    expect(missing(repo, forkHead)).toHaveLength(1);
  });

  it("names an older upstream line that went with the update", () => {
    using repo = new Repo();
    const { forkHead } = repo.setUp({}, next);
    const old = "  const title = threadId.trim();\n";
    repo.update({ ...next, "apps/a.ts": next["apps/a.ts"]!.replace(old, "") });
    const [found] = missing(repo, forkHead);
    expect(found).toMatchObject({ path: "apps/a.ts:2", lines: [old.trimEnd()] });
  });

  it("knows the fork's own line again in a file upstream moved it to", () => {
    using repo = new Repo();
    const own = (text: string) => text.replace("threadId.trim()", "botTitle(threadId)");
    const code = UPSTREAM["apps/a.ts"]!;
    const { forkHead } = repo.setUp({ "apps/a.ts": own(code) }, { "apps/moved.ts": code });
    repo.update({ "apps/moved.ts": own(code).replace("  return title;\n", "") });
    expect(missing(repo, forkHead).map(({ lines }) => lines)).toEqual([["  return title;"]]);
  });

  it("shows a repair afterwards", () => {
    using repo = new Repo();
    using origin = new Repo();
    const { forkHead } = repo.setUp(HOOK, next);
    origin.git("config", "core.logAllRefUpdates", "always");
    const push = () => origin.git("fetch", "-q", repo.dir, "+main:refs/heads/practice");
    push();
    repo.update({ ...HOOK, ...next });
    push();
    expect(landings(NodePath.join(origin.dir, ".git"), forkHead, "practice")).toHaveLength(1);
    repo.commit({ "apps/b.ts": "export const other = 2;\n" }, "repair");
    push();
    expect(landings(NodePath.join(origin.dir, ".git"), forkHead, "practice")).toHaveLength(2);
  });

  it("shows a practice clone that can read what came after its nightly", () => {
    using repo = new Repo();
    using clone = new Repo();
    const { first } = repo.setUp(HOOK, next);
    clone.git("fetch", "-q", "--no-tags", repo.dir, "+main:refs/remotes/origin/main");
    // An old side branch that ended where the nightly already was gives nothing away.
    repo.git("branch", "old-side", repo.git("commit-tree", `${first}^{tree}`, "-m", "same files"));
    expect(answersIn(clone.dir, repo.dir, first)).toEqual([]);
    clone.git("fetch", "-q", "--no-tags", repo.dir, "+upstream:refs/remotes/upstream/main");
    expect(answersIn(clone.dir, repo.dir, first)).toHaveLength(2);
  });
});

describe("upstream's new code beside a fork rule", () => {
  const boundary = (rule: string) =>
    `import { isSide } from "./b.ts";\nexport const boundary = (run: string) =>\n  ${rule};\n`;
  const start = {
    "apps/b.ts": "export const isSide = (run: string) => run !== '';\n",
    "apps/c.ts": boundary("isSide(run)"),
  };
  const retired = (rule: string) => `\nexport const retired = (run: string) =>\n  ${rule};\n`;
  const fork = "!isBot(run) && isSide(run)";
  const update = (merged: string) => {
    const repo = new Repo();
    repo.commit({ ...UPSTREAM, ...start }, "upstream 1");
    repo.git("branch", "upstream");
    const before = repo.commit({ "apps/c.ts": boundary(fork) }, "fork: bots are never a side run");
    repo.git("checkout", "-q", "upstream");
    repo.commit({ "apps/c.ts": boundary("isSide(run)") + retired("isSide(run)") }, "upstream 2");
    repo.git("checkout", "-q", "main");
    repo.git("merge", "-q", "--no-commit", "-s", "ours", "upstream");
    repo.commit({ "apps/c.ts": boundary(fork) + retired(merged) }, "Merge upstream 2");
    return Object.assign(repo, {
      found: () => besideRules(repo.dir, { before, after: "HEAD", upstream: "upstream" }),
    });
  };

  it("is named until the rule stands there too, or a commit message says why not", () => {
    using missed = update("isSide(run)");
    const [found] = missed.found();
    expect(found).toMatchObject({ name: "isSide", rules: ["apps/c.ts:3"] });
    expect(found!.places).toEqual(["apps/c.ts:6  isSide(run);"]);
    missed.commit({}, `note\n\nRule-Checked: ${found!.id} a bot never gets to this list`);
    expect(missed.found()).toEqual([]);

    using applied = update(fork);
    expect(applied.found()).toEqual([]);
  });
});

describe("a feature test", () => {
  it("may not read the code's text instead of running it", () => {
    for (const test of [
      'import sidebar from "./Sidebar.tsx?raw";',
      'const text = NodeFS.readFileSync("apps/web/src/components/Sidebar.tsx", "utf8");',
      'const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));\nconst text = NodeFS.readFileSync(NodePath.join(here, "Sidebar.tsx"), "utf8");',
    ])
      expect(readsSource(test), test).toBe(true);
    for (const test of [
      'expect(yield* fs.readFileString(path.join(worktree, "app.ts"))).toBe("kept");',
      'const brand = NodeModule.createRequire(import.meta.url)("./brand.cjs");\nNodeFS.readFileSync(target);',
    ])
      expect(readsSource(test), test).toBe(false);
  });
});
