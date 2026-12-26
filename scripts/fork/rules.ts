#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A plain script the release check runs before anything is built.
// Keeps the fork easy to update. Runs before a push (`vp run check:changed`) and before a release.
// The rules, with examples, are in FORK.md under "How to add to this fork".
//
//   node scripts/fork/rules.ts [--upstream <ref>] [--before <ref>]
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import {
  explained,
  forkEdits,
  git,
  isExplained,
  isGenerated,
  isSignificant,
  lostEdits,
  readFiles,
  type Edit,
} from "./edits.ts";
import { BUILD_LABELS, FEATURES, forkReasons, rowLabels } from "./features.ts";
import { lastRelease } from "./guard.ts";

const root = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");

/** The most code one new edit may put in an upstream file. An import and a call fit easily. */
export const MAX_HOOK_LINES = 6;

const LABEL = /fork: ?([a-z][a-z0-9-]*)/;
const isCode = (path: string) => /\.(tsx?|swift|kt)$/.test(path);
const isTest = (path: string) =>
  /\.(test|story|e2e)\.tsx?$|\/(testkit|test|evals)\//.test(path) || path.startsWith("evals/");

export interface Problem {
  readonly where: string;
  readonly problem: string;
  readonly fix: string;
}

const knownLabels = () =>
  new Set([...FEATURES.flatMap((feature) => feature.labels), ...BUILD_LABELS]);

function newEditProblems(edit: Edit, labels: ReadonlySet<string>): ReadonlyArray<Problem> {
  if (!isCode(edit.path) || isTest(edit.path) || isGenerated(edit.path)) return [];
  const where = `${edit.path}:${edit.line}`;
  const code = edit.added.filter(isSignificant);
  if (code.length === 0) return [];
  const problems: Array<Problem> = [];
  if (code.length > MAX_HOOK_LINES)
    problems.push({
      where,
      problem: `puts ${code.length} lines of fork code in an upstream file, and ${MAX_HOOK_LINES} is the most`,
      fix: "Move the code into a file only the fork has, next to this one and named fork<Something>, and call it from here.",
    });
  const label = edit.added
    .map((line) => LABEL.exec(line)?.[1])
    .find((found) => found !== undefined);
  if (label === undefined)
    problems.push({
      where,
      problem: "has no mark saying which feature it belongs to",
      fix: "End the line with `// fork: <feature>`, using a label from scripts/fork/features.ts.",
    });
  else if (!labels.has(label))
    problems.push({
      where,
      problem: `is marked \`fork: ${label}\`, which is not in scripts/fork/features.ts`,
      fix: "Add the feature there: what it does for the user, this label, and a test that fails when it is gone.",
    });
  return problems;
}

/** Tests that read source on purpose, because reading it is what the feature does. */
const MAY_READ_SOURCE = new Set([
  "apps/mobile/app.config.fork.test.ts", // Runs the brand step on upstream's files.
  "scripts/build-desktop-artifact.test.ts", // Upstream's own test of its release files.
]);

/**
 * Whether a test looks at the code's text instead of running it. Such a test fails when the edit is
 * gone and still passes when the feature is broken.
 */
export function readsSource(test: string): boolean {
  if (/from ["'][^"']+\?raw["']/.test(test)) return true;
  const here = String.raw`import\.meta\.(?:url|dirname|filename)|__dirname`;
  const folders = [...test.matchAll(new RegExp(`const (\\w+) = [^;]*?(?:${here})`, "g"))]
    .filter((match) => !match[0].includes("createRequire"))
    .map((match) => String.raw`\b${match[1]}\b`);
  const source = String.raw`["'\x60](?:\.{0,2}/)*(?:apps|packages|scripts|src)/[^"'\x60]*\.(?:tsx?|swift|kt|css)["'\x60]`;
  return new RegExp(
    `readFile(?:Sync|String)?\\((?:(?!readFile)[^;]){0,300}?(?:${[here, source, ...folders].join("|")})`,
  ).test(test);
}

export function ruleProblems(
  cwd: string,
  options: { readonly upstream?: string | undefined; readonly before?: string | undefined } = {},
): ReadonlyArray<Problem> {
  const upstream = options.upstream ?? "upstream/main";
  const before = options.before ?? lastRelease(cwd, upstream);
  const base = (ref: string) => git(cwd, "merge-base", ref, upstream).trim();
  const problems: Array<Problem> = FEATURES.flatMap((feature) => {
    const missing = [...feature.tests, ...(feature.also ?? [])].filter(
      (path) => !NodeFS.existsSync(NodePath.join(root, path)),
    );
    return feature.tests.length > 0 && missing.length === 0
      ? []
      : [
          {
            where: `scripts/fork/features.ts, "${feature.id}"`,
            problem:
              missing.length === 0
                ? "names no test"
                : `names a test that isn't there: ${missing.join(", ")}`,
            fix: "Name a test that fails once the feature's edits are taken out. Try it with `node scripts/fork/prove.ts lost-features <id>`.",
          },
        ];
  });
  for (const path of new Set(FEATURES.flatMap(({ tests }) => tests))) {
    const file = NodePath.join(root, path);
    if (MAY_READ_SOURCE.has(path) || !NodeFS.existsSync(file)) continue;
    if (readsSource(NodeFS.readFileSync(file, "utf8")))
      problems.push({
        where: path,
        problem: "reads the code's text, so it would still pass with the feature broken",
        fix: "Run the feature instead, and check what the user would see.",
      });
  }
  const labels = knownLabels();
  const inventory = forkReasons(cwd);
  for (const path of inventory.keys()) {
    for (const label of new Set(rowLabels(inventory, path))) {
      if (labels.has(label)) continue;
      problems.push({
        where: `FORK.md, ${path}`,
        problem: `lists "${label}" without a registered feature`,
        fix: "Add the feature and its behavior test in scripts/fork/features.ts, or correct the label.",
      });
    }
  }
  const newUpstream = base("HEAD");
  const listed = new Set(FEATURES.flatMap(({ tests, also }) => [...tests, ...(also ?? [])]));
  for (const path of git(
    cwd,
    "diff",
    "--name-only",
    "--no-renames",
    "--diff-filter=A",
    newUpstream,
    "HEAD",
  ).split("\n"))
    if (/\.(test|story)\.tsx?$/.test(path) && !path.startsWith("scripts/") && !listed.has(path))
      problems.push({
        where: path,
        problem: "is a test only the fork has, and no feature names it, so no release runs it",
        fix: "Add it in scripts/fork/features.ts: under `tests` if it fails once the feature's edits are gone, else under `also`.",
      });
  // The desktop app's own test run covers its folder. A line that only fits upstream's test to the
  // fork, such as a mock, has nothing to prove.
  for (const { path, added } of forkEdits(cwd, newUpstream, "HEAD"))
    if (
      /\.(test|story)\.tsx?$/.test(path) &&
      !path.startsWith("apps/desktop/") &&
      !listed.has(path) &&
      added.some((line) => /\b(it|test)(\.\w+)?\(/.test(line))
    )
      problems.push({
        where: path,
        problem: "has a test of the fork's, and no feature names the file, so no release runs it",
        fix: "Name the file in scripts/fork/features.ts, or better, move the test into a file of the fork's own.",
      });
  // An update moves every edit it touches, so scripts/fork/guard.ts judges those instead.
  if (base(before) !== newUpstream) return problems;

  const known = new Set(forkEdits(cwd, newUpstream, before).map((edit) => edit.id));
  for (const edit of forkEdits(cwd, newUpstream, "HEAD"))
    if (!known.has(edit.id)) problems.push(...newEditProblems(edit, labels));

  const reasons = explained(cwd, before, "HEAD");
  const gone = lostEdits(cwd, {
    before,
    after: "HEAD",
    oldUpstream: newUpstream,
    newUpstream,
  }).filter(({ edit }) => !isExplained(reasons, edit));
  // Rewriting a test is everyday work. Ending up with fewer of them needs a reason.
  const testsAt = (ref: string, path: string) =>
    readFiles(cwd, ref, [path])
      .get(path)
      ?.match(/^\s*(?:it|test)\b/gm)?.length ?? 0;
  for (const [path, lost] of Map.groupBy(gone, ({ edit }) => edit.path)) {
    if (isTest(path) && testsAt("HEAD", path) >= Math.max(1, testsAt(before, path))) continue;
    problems.push({
      where: path,
      problem: `no longer has ${lost.length === 1 ? "a fork edit" : `${lost.length} fork edits`} it had in ${before}, starting with: ${lost[0]!.lost[0]!.trim()}`,
      fix: `If that is on purpose, say why in a commit message:\n      Fork-Dropped: ${path} <why, in a few words>`,
    });
  }
  return problems;
}

function main() {
  const { values } = NodeUtil.parseArgs({
    options: { upstream: { type: "string" }, before: { type: "string" } },
  });
  const problems = ruleProblems(root, values);
  for (const { where, problem, fix } of problems)
    console.error(`\n${where}\n    ${problem}.\n    ${fix}`);
  if (problems.length === 0) console.log("The fork's rules hold.");
  else
    console.error(
      `\n${problems.length} to fix. The rules are in FORK.md, "How to add to this fork".`,
    );
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) process.exit(main());
