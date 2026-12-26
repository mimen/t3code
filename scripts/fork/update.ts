// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Plain helpers for prove.ts, which runs before anything is built.
// What makes a finished upstream update painless, apart from the fork's own edits, which guard.ts checks.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  forkEdits,
  git,
  isGenerated,
  isSignificant,
  lostEdits,
  readFiles,
  type LostEdit,
} from "./edits.ts";

const rows = (text: string) => text.split("\n").filter(Boolean);
const wordsOf = (lines: ReadonlyArray<string>) =>
  new Set(
    lines.filter(isSignificant).flatMap((line) => line.match(/[\p{L}_$][\p{L}\p{N}_$]*/gu) ?? []),
  );

export interface ThrownAway {
  readonly id: string;
  readonly path: string;
  readonly problem: string;
  readonly lines: ReadonlyArray<string>;
}

/** What `<key>: <id or path> <why>` lines in the commit messages answer for. */
export function explained(
  cwd: string,
  before: string,
  after: string,
  key: "Upstream-Dropped" | "Rule-Checked",
): ReadonlySet<string> {
  const messages = git(cwd, "log", "--format=%B", `${before}..${after}`);
  return new Set(
    [...messages.matchAll(new RegExp(`^${key}: (\\S+) \\S.{9,}$`, "gm"))].map((match) => match[1]!),
  );
}

const isTest = (path: string) => /\.(test|story)\.[jt]sx?$|\/testkit\//.test(path);

/**
 * Upstream's code that is gone after the update though the fork never took it out: lines older than
 * the update, and lines of files that are new with it. No edit and no change stands there, so nothing
 * else would point at it.
 */
function goneFromUpstream(
  cwd: string,
  options: {
    readonly before: string;
    readonly after: string;
    readonly from: string;
    readonly to: string;
  },
): ReadonlyArray<ThrownAway> {
  const { before, after, from, to } = options;
  const key = (path: string, line: string) => `${path}\0${line.trim()}`;
  const known = new Set<string>();
  const had = new Set(rows(git(cwd, "ls-tree", "-r", "--name-only", from)));
  const ownRemovals = forkEdits(cwd, from, before);
  for (const { path, removed } of ownRemovals)
    for (const line of removed) known.add(key(path, line));
  // Upstream moves code into a new file, and what the fork replaced in it moves along.
  const taken = new Set(ownRemovals.flatMap(({ removed }) => removed.map((line) => line.trim())));
  for (const { path, added } of forkEdits(cwd, from, to))
    for (const line of added) known.add(key(path, line));
  return forkEdits(cwd, to, after)
    .filter(({ path }) => !isTest(path) && !isGenerated(path))
    .flatMap(({ id, path, line, added, removed }) => {
      const held = wordsOf(added);
      const lines = removed.filter(
        (text) =>
          isSignificant(text) &&
          !known.has(key(path, text)) &&
          !(taken.has(text.trim()) && !had.has(path)) &&
          !wordsOf([text]).isSubsetOf(held),
      );
      const problem = "upstream's code is gone here, and the fork never took it out";
      return lines.length === 0 ? [] : [{ id, path: `${path}:${line}`, problem, lines }];
    });
}

/**
 * Upstream's changes that an update should have brought in and didn't. The same question as for a
 * lost fork edit, with the two sides swapped.
 */
export function thrownAway(
  cwd: string,
  options: { readonly before: string; readonly after: string; readonly upstream: string },
): { readonly total: number; readonly missing: ReadonlyArray<ThrownAway> } {
  const { before, after, upstream } = options;
  const base = (ref: string) => git(cwd, "merge-base", ref, upstream).trim();
  const [from, to] = [base(before), base(after)];
  if (from === to) throw new Error(`${after} has no upstream change that ${before} doesn't have`);

  const now = Map.groupBy(forkEdits(cwd, to, after), (edit) => edit.path);
  /** A fork edit can stand on a line upstream changed too. Then it has to hold what upstream added. */
  const isCarried = ({ edit, lost }: LostEdit) => {
    const words = wordsOf(lost);
    const news = words.difference(wordsOf(edit.removed));
    const text = new Set(lost.map((line) => line.trim()));
    const standing = (now.get(edit.path) ?? []).filter((own) =>
      own.removed.some((line) => text.has(line.trim())),
    );
    const held = wordsOf(standing.flatMap((own) => own.added));
    return standing.length > 0 && (news.size > 0 ? news : words).isSubsetOf(held);
  };
  const lost = lostEdits(
    cwd,
    { before: to, after, oldUpstream: from, newUpstream: before },
    { inPlace: true },
  );
  const paths = lost.map(({ edit }) => edit.path);
  const [theirs, ours] = [readFiles(cwd, to, paths), readFiles(cwd, after, paths)];
  const block = (lines: ReadonlyArray<string>) =>
    `\n${lines
      .map((line) => line.trim())
      .filter(Boolean)
      .join("\n")}\n`;
  /** The change stands there word for word, between the same two lines. */
  const isThere = ({ edit }: LostEdit) => {
    const source = theirs.get(edit.path)?.split("\n") ?? [];
    let [first, last] = [edit.line - 2, edit.line - 1 + edit.added.length];
    while (first > 0 && source[first]!.trim() === "") first -= 1;
    while (last < source.length - 1 && source[last]!.trim() === "") last += 1;
    const text = source.slice(Math.max(0, first), last + 1);
    return block((ours.get(edit.path) ?? "").split("\n")).includes(block(text));
  };
  const files = (filter: string, ref: string) =>
    rows(git(cwd, "diff", "--name-only", "--no-renames", `--diff-filter=${filter}`, from, ref));
  const has = new Set(rows(git(cwd, "ls-tree", "-r", "--name-only", after)));
  const forkRemoved = new Set(files("D", before));
  const file = (path: string, problem: string) => ({ id: path, path, problem, lines: [] });
  const missing: ReadonlyArray<ThrownAway> = [
    ...files("A", to)
      .filter((path) => !has.has(path) && !isGenerated(path))
      .map((path) => file(path, "upstream added this file, and it isn't here")),
    ...files("D", to)
      .filter((path) => has.has(path) && !forkRemoved.has(path) && !isGenerated(path))
      .map((path) => file(path, "upstream removed this file, and it is still here")),
    ...lost
      .filter((item) => !isThere(item) && !isCarried(item))
      .map(({ edit, reason, lost: lines }) => ({
        id: edit.id,
        path: `${edit.path}:${edit.line}`,
        problem:
          reason === "old-lines-back" ? "upstream's old code is back" : "not here as written",
        lines,
      })),
    ...goneFromUpstream(cwd, { before, after, from, to }),
  ];
  const reasons = explained(cwd, before, after, "Upstream-Dropped");
  return {
    total: rows(git(cwd, "diff", "-U0", "--no-renames", from, to)).filter((row) =>
      row.startsWith("@@ "),
    ).length,
    missing: missing.filter(
      ({ id, path }) => !reasons.has(id) && !reasons.has(path.split(":")[0]!),
    ),
  };
}

/** Says which of upstream's changes are missing, and how to answer for them. True when none is. */
export function reportThrownAway({ total, missing }: ReturnType<typeof thrownAway>): boolean {
  for (const { id, path, problem, lines } of missing) {
    console.error(`\nMISSING ${id} ${path}: ${problem}`);
    for (const line of lines.slice(0, 6)) console.error(`    ${line.trim()}`);
  }
  console.log(`${missing.length} of ${total} upstream changes did not come through as written`);
  if (missing.length > 0)
    console.error(
      "Read each one. If it is lost, put it back with the fork's edit on it. If a fork edit stands on" +
        "\nthe same line, or the fork leaves it out on purpose, say so in a commit message:" +
        "\n    Upstream-Dropped: <id> <why, in a few words>",
    );
  return missing.length === 0;
}

/** Every value a branch of a bare repository has had since `before`, oldest first. */
export function landings(origin: string, before: string, branch = "main"): ReadonlyArray<string> {
  const log = NodePath.join(origin, "logs/refs/heads", branch);
  if (!NodeFS.existsSync(log))
    throw new Error(`${origin} keeps no log of ${branch}, so a repair afterwards would not show`);
  const values = rows(NodeFS.readFileSync(log, "utf8")).map((row) => row.split(" ")[1]!);
  const start = values.lastIndexOf(git(origin, "rev-parse", `${before}^{commit}`).trim());
  if (start < 0) throw new Error(`${branch} in ${origin} was never at ${before}`);
  return values.slice(start + 1);
}

/** Commits and trees of `source` that `tag` doesn't have, and that a closed practice clone can read before its update. */
export function answersIn(clone: string, source: string, tag: string): ReadonlyArray<string> {
  const folder = git(clone, "rev-parse", "--path-format=absolute", "--git-common-dir").trim();
  const borrowed = NodePath.join(folder, "objects/info/alternates");
  if (NodeFS.existsSync(borrowed)) return [`${borrowed} lends it another clone's files`];
  // Old side branches share trees with the nightly's own history, and the copy starts from one commit
  // of its own. Neither is an answer.
  const known = new Set([
    ...rows(git(source, "log", "--format=%T", tag)),
    ...rows(git(clone, "rev-parse", "origin/main", "origin/main^{tree}")),
  ]);
  const later = rows(git(source, "log", "--all", "--format=%H %T", `^${tag}`))
    .flatMap((row) => row.split(" "))
    .filter((id) => !known.has(id));
  const found = NodeChildProcess.execFileSync("git", ["cat-file", "--batch-check"], {
    cwd: clone,
    encoding: "utf8",
    input: [...new Set(later)].join("\n") + "\n",
    maxBuffer: 1024 * 1024 * 1024,
  });
  return rows(found).filter((row) => !row.endsWith(" missing"));
}
