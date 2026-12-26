#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- The release check runs this before anything is built.
// Refuses an upstream update that dropped one of the fork's edits, or one of upstream's changes.
//
//   node scripts/fork/guard.ts [--upstream <ref>] [--before <ref>]
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { explained, git, isExplained, lostEdits, type LostEdit } from "./edits.ts";
import { featureOfEdits, forkReasons } from "./features.ts";
import { besideRules, reportBeside } from "./beside.ts";
import { reportThrownAway, thrownAway } from "./update.ts";

const root = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");

/** The newest fork release that HEAD builds on. Upstream's own tags match the same pattern. */
export function lastRelease(cwd: string, upstream: string): string {
  const head = git(cwd, "rev-parse", "HEAD").trim();
  const tags = (merged: string) =>
    git(
      cwd,
      "for-each-ref",
      `--merged=${merged}`,
      "--sort=-creatordate",
      "--format=%(refname:short) %(objectname) %(*objectname)",
      "refs/tags/v*-nightly.*",
    )
      .split("\n")
      .filter(Boolean)
      .map((row) => row.split(" "));
  const theirs = new Set(tags(upstream).map(([name]) => name));
  const release = tags("HEAD").find(
    ([name, object, peeled]) => !theirs.has(name) && (peeled || object) !== head,
  );
  // Comparing with nothing would pass every update, so it has to stop the release instead.
  if (release === undefined)
    throw new Error(
      "There is no earlier fork release to compare this update with. Fetch the tags, or name one with --before.",
    );
  return release[0]!;
}

/** The fork as it was just before the first upstream update that `release` doesn't have. */
function beforeUpdate(cwd: string, release: string, upstream: string): string {
  const base = (ref: string) => git(cwd, "merge-base", ref, upstream).trim();
  const start = base(release);
  if (base("HEAD") === start) return release;
  // A branch can take a release through its second parent. A first-parent walk alone
  // also visits work from before that release and mistakes it for an upstream update.
  const descendants = new Set(
    git(cwd, "rev-list", "--ancestry-path", `${release}..HEAD`).split("\n"),
  );
  const commits = git(cwd, "rev-list", "--first-parent", "--reverse", `${release}..HEAD`)
    .split("\n")
    .filter(Boolean);
  const update = commits.find((commit) => descendants.has(commit) && base(commit) !== start);
  if (update === undefined)
    throw new Error("Cannot locate the first upstream update since the release");
  const parent = git(cwd, "rev-parse", `${update}^1`).trim();
  return descendants.has(parent) ? parent : release;
}

export interface GuardResult {
  readonly before: string;
  /** Undefined when no upstream change came in since the last release. */
  readonly lost: ReadonlyArray<LostEdit> | undefined;
  readonly explained: ReadonlyMap<string, string>;
}

export function guard(
  cwd: string,
  options: { readonly upstream?: string | undefined; readonly before?: string | undefined } = {},
): GuardResult {
  const upstream = options.upstream ?? "upstream/main";
  const release = options.before ?? lastRelease(cwd, upstream);
  const before = options.before ?? beforeUpdate(cwd, release, upstream);
  const oldUpstream = git(cwd, "merge-base", before, upstream).trim();
  const newUpstream = git(cwd, "merge-base", "HEAD", upstream).trim();
  if (oldUpstream === newUpstream)
    return { before: release, lost: undefined, explained: new Map() };
  const reasons = explained(cwd, before, "HEAD");
  const lost = lostEdits(
    cwd,
    { before, after: "HEAD", oldUpstream, newUpstream },
    { inPlace: true },
  );
  return {
    before,
    lost: lost.filter(({ edit }) => !isExplained(reasons, edit)),
    explained: reasons,
  };
}

const WHY: Record<LostEdit["reason"], string> = {
  gone: "is gone",
  "file-gone": "went with its file, which upstream removed",
  "old-lines-back": "is there, but so is the upstream code it replaced",
  displaced: "is in the file, but not where it was, though upstream did not touch that spot",
  twice: "is there twice",
  changed: "reads differently, or the code around it does, though upstream did not touch that spot",
};

function main() {
  const { values } = NodeUtil.parseArgs({
    options: { upstream: { type: "string" }, before: { type: "string" } },
  });
  const { before, lost } = guard(root, values);
  if (lost === undefined) {
    console.log(`No upstream update since ${before}, so there is nothing to lose.`);
    return 0;
  }
  const update = { before, after: "HEAD", upstream: values.upstream ?? "upstream/main" };
  const kept = reportThrownAway(thrownAway(root, update));
  const read = reportBeside(besideRules(root, update));
  if (lost.length === 0) {
    console.log(`Every fork edit in ${before} came through the upstream update.`);
    return kept && read ? 0 : 1;
  }
  const owners = featureOfEdits(
    lost.map(({ edit }) => edit),
    forkReasons(root),
  );
  for (const { edit, reason, lost: gone } of lost) {
    const owner = owners.get(edit);
    const name =
      owner === undefined
        ? ""
        : ` (${owner === "build" ? "build" : owner.map(({ id }) => id).join(", ")})`;
    console.error(`\n${edit.id} ${edit.path}${name}: this edit ${WHY[reason]}`);
    for (const line of gone.slice(0, 6)) console.error(`    ${line.trim()}`);
    if (gone.length > 6) console.error(`    and ${gone.length - 6} more lines`);
  }
  console.error(
    `\n${lost.length} fork edits from ${before} did not come through the upstream update.` +
      `\nPut each one back where upstream's new code needs it: git show ${before}:<path>` +
      `\nIf upstream now does the same thing itself, or the edit moved, say so in a commit message:` +
      `\n    Fork-Dropped: <id> <why, in a few words>`,
  );
  return 1;
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) process.exit(main());
