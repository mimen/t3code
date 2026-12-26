// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Plain helpers for guard.ts, which runs before anything is built.
// Where upstream's new code calls something the fork changes the meaning of elsewhere, so that a rule
// such as "not for bots" reaches the new place too. No conflict and no missing line points there.
import * as NodeCrypto from "node:crypto";

import { forkEdits, git, readFiles } from "./edits.ts";
import { explained } from "./update.ts";

export interface Beside {
  readonly id: string;
  /** The call the fork's rule stands on. */
  readonly name: string;
  readonly rules: ReadonlyArray<string>;
  readonly places: ReadonlyArray<string>;
}

/** A name called more often than this is a general helper, and says nothing about a rule. */
const RARE = 12;
const isCode = (path: string) =>
  /\.[jt]sx?$/.test(path) && !/\.(test|story)\.|\/(testkit|translations|testing)\//.test(path);
const isSpoken = (line: string) => !/^\s*(\/\/|\*|\/\*|import |export \{|\} from)/.test(line);
const callsIn = (lines: ReadonlyArray<string>) =>
  new Set(
    lines
      .filter(isSpoken)
      .flatMap((line) => [...line.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)(?=\()/g)])
      .map((match) => match[1]!),
  );

/** Every line that differs, with its number in the version it stands in. */
function changes(cwd: string, from: string, to: string) {
  const found: Array<{ readonly path: string; readonly line: number; readonly text: string }> = [];
  let path = "";
  let [old, now] = [0, 0];
  for (const text of git(cwd, "diff", "-U0", "--no-renames", "--no-color", from, to).split("\n")) {
    const hunk = /^@@ -(\d+)\S* \+(\d+)/.exec(text);
    if (text.startsWith("diff --git ")) path = "";
    else if (path === "" && text.startsWith("+++ ")) path = text.slice(6).replace(/\t$/, "");
    else if (hunk) [old, now] = [Number(hunk[1]), Number(hunk[2])];
    else if (text.startsWith("-") && path !== "") found.push({ path, line: old++, text });
    else if (text.startsWith("+") && path !== "") found.push({ path, line: now++, text });
  }
  return found;
}

/** Upstream's calls that came in with the update, beside a call the fork has a rule about. */
export function besideRules(
  cwd: string,
  options: { readonly before: string; readonly after: string; readonly upstream: string },
): ReadonlyArray<Beside> {
  const { before, after, upstream } = options;
  const base = (ref: string) => git(cwd, "merge-base", ref, upstream).trim();
  const [from, to] = [base(before), base(after)];
  const edits = forkEdits(cwd, to, after).filter((edit) => isCode(edit.path));
  const own = git(cwd, "diff", "--name-only", "--no-renames", "--diff-filter=A", to, after)
    .split("\n")
    .filter(isCode);
  const forkCalls = callsIn([
    ...edits.flatMap((edit) => edit.added),
    ...[...readFiles(cwd, after, own).values()].flatMap((source) => source.split("\n")),
  ]);
  const rules = new Map<string, Array<string>>();
  for (const { path, line, removed } of edits)
    for (const name of callsIn(removed).intersection(forkCalls))
      rules.set(name, [...(rules.get(name) ?? []), `${path}:${line}`]);
  if (rules.size === 0) return [];

  const uses = new Map<string, number>();
  const names = [...rules.keys()].join("|").replaceAll("$", "\\$");
  const found = git(cwd, "grep", "-wnoI", "-E", names, to, "--", "apps", "packages", "scripts");
  for (const row of found.split("\n")) {
    const [, path, , name] = row.split(":");
    if (name !== undefined && isCode(path!)) uses.set(name, (uses.get(name) ?? 0) + 1);
  }

  // A line the fork edits already has its rule, or someone read it and left it.
  const edited = new Set(
    changes(cwd, to, after)
      .filter(({ text }) => text.startsWith("-"))
      .map(({ path, line }) => `${path}:${line}`),
  );
  const places = new Map<string, Array<string>>();
  for (const { path, line, text } of changes(cwd, from, to)) {
    if (!text.startsWith("+") || !isCode(path) || edited.has(`${path}:${line}`)) continue;
    const code = text.slice(1).trim();
    for (const name of callsIn([code]))
      if (rules.has(name) && !new RegExp(`(function|const) ${name}\\b`).test(code))
        places.set(name, [...(places.get(name) ?? []), `${path}:${line}  ${code}`]);
  }
  const reasons = explained(cwd, before, after, "Rule-Checked");
  return [...places]
    .filter(([name]) => (uses.get(name) ?? 0) <= RARE)
    .map(([name, at]) => ({
      id: NodeCrypto.createHash("sha256")
        .update([name, ...at.map((place) => place.replace(/:\d+ /, " "))].join("\n"))
        .digest("hex")
        .slice(0, 10),
      name,
      rules: rules.get(name)!,
      places: at,
    }))
    .filter(({ id }) => !reasons.has(id));
}

/** Says where to look, and how to answer. True when nothing is left to look at. */
export function reportBeside(found: ReadonlyArray<Beside>): boolean {
  for (const { id, name, rules, places } of found) {
    console.error(`\nCHECK ${id} ${name}: the fork has a rule on this call at ${rules.join(", ")}`);
    console.error("  and upstream's new code calls it too:");
    for (const place of places) console.error(`    ${place.slice(0, 200)}`);
  }
  if (found.length > 0)
    console.error(
      `\n${found.length} calls to read. If the fork's rule belongs at the new place, put it there.` +
        "\nIf it doesn't, say why in a commit message:" +
        "\n    Rule-Checked: <id> <why, in a few words>",
    );
  return found.length === 0;
}
