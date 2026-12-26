// oxlint-disable effecttsgo/node-builtin-import -- The release check runs this before anything is built.
// The fork's edits inside upstream's files, and which of them an upstream merge dropped.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";

import ts from "typescript-legacy";

export interface Edit {
  /** Stable while the edit's own lines stay the same. */
  readonly id: string;
  readonly path: string;
  readonly line: number;
  readonly added: ReadonlyArray<string>;
  readonly removed: ReadonlyArray<string>;
}

export interface LostEdit {
  readonly edit: Edit;
  /** The fork lines that are gone, or upstream's old lines that came back. */
  readonly lost: ReadonlyArray<string>;
  readonly reason: "gone" | "file-gone" | "old-lines-back" | "displaced" | "twice" | "changed";
}

/** Written by a generator that has its own check, so a merge rebuilds them. */
const GENERATED = [/\.gen\.ts$/, /\/agentContextBudget\.json$/, /(^|\/)pnpm-lock\.yaml$/];
export const isGenerated = (path: string) => GENERATED.some((pattern) => pattern.test(path));

export function git(cwd: string, ...args: ReadonlyArray<string>): string {
  return NodeChildProcess.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

/** Contents of many files at one commit, in one git process. A missing file is absent. */
export function readFiles(cwd: string, ref: string, paths: Iterable<string>): Map<string, string> {
  const wanted = [...new Set(paths)];
  const found = new Map<string, string>();
  if (wanted.length === 0) return found;
  const out = NodeChildProcess.execFileSync("git", ["cat-file", "--batch"], {
    cwd,
    input: wanted.map((path) => `${ref}:${path}\n`).join(""),
    maxBuffer: 1024 * 1024 * 1024,
  });
  let at = 0;
  for (const path of wanted) {
    const end = out.indexOf(10, at);
    const header = out.toString("utf8", at, end);
    at = end + 1;
    if (header.endsWith(" missing")) continue;
    const size = Number(header.split(" ").at(-1));
    found.set(path, out.toString("utf8", at, at + size));
    at += size + 1;
  }
  return found;
}

const editId = (path: string, added: ReadonlyArray<string>, removed: ReadonlyArray<string>) =>
  NodeCrypto.createHash("sha256")
    .update([path, ...added, "\0", ...removed].map((line) => line.trim()).join("\n"))
    .digest("hex")
    .slice(0, 10);

/** The fork's edits in files upstream also has: `upstream` against `fork`. */
export function forkEdits(cwd: string, upstream: string, fork: string): ReadonlyArray<Edit> {
  const diff = git(
    cwd,
    "diff",
    "-U0",
    "--no-renames",
    "--no-color",
    "--no-ext-diff",
    "--diff-filter=M",
    upstream,
    fork,
  );
  const edits: Array<Edit> = [];
  let path = "";
  let hunk: { line: number; added: Array<string>; removed: Array<string> } | undefined;
  const flush = () => {
    if (hunk === undefined) return;
    edits.push({ id: editId(path, hunk.added, hunk.removed), path, ...hunk });
    hunk = undefined;
  };
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      flush();
      path = "";
    } else if (path === "" && line.startsWith("+++ b/")) {
      path = line.slice(6).replace(/\t$/, "");
    } else if (line.startsWith("@@ ")) {
      flush();
      hunk = { line: Number(/\+(\d+)/.exec(line)?.[1] ?? 0), added: [], removed: [] };
    } else if (hunk !== undefined && line.startsWith("+")) {
      hunk.added.push(line.slice(1));
    } else if (hunk !== undefined && line.startsWith("-")) {
      hunk.removed.push(line.slice(1));
    }
  }
  flush();
  return edits;
}

type Counts = Map<string, number>;
const bump = (counts: Counts, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);

const COMMENT_LINE = /^(\/\/|\/\*|\*|\{\/\*|<!--|#(?!!))/;
/** A line as compared: without indentation, and without the `// fork: <feature>` mark at its end. */
const plain = (line: string) => line.replace(/\s*\/\/ ?fork:.*$/, "").trim();
/** Lines whose loss changes nothing: blank, only punctuation, or only a comment. */
export const isSignificant = (line: string) =>
  /\w/.test(plain(line)) && !COMMENT_LINE.test(line.trim());

const lineCounts = (source: string): Counts => {
  const counts: Counts = new Map();
  for (const line of source.split("\n")) bump(counts, plain(line));
  return counts;
};

const isScript = (path: string) => /\.[cm]?[jt]sx?$/.test(path);
const isTest = (path: string) => /\.(test|story|e2e)\.[jt]sx?$|\/testkit\//.test(path);

interface Token {
  readonly kind: "word" | "other";
  readonly text: string;
}

interface Script {
  /** Every word in code, and how often. Comments don't count. */
  readonly words: Counts;
  /** Names declared here and not exported, which a tidy-up may rename. */
  readonly locals: ReadonlySet<string>;
  /** The code as tokens with local names blanked, so renames and reformatting read the same. */
  readonly shape: string;
  readonly tokensByLine: ReadonlyMap<number, ReadonlyArray<Token>>;
}

const SEPARATOR = "\u0001";
const BLANK = "$";

/** Trailing commas and wrapping parentheses come and go with the formatter. */
const shapeOf = (tokens: ReadonlyArray<Token>, locals: ReadonlySet<string>) =>
  SEPARATOR +
  tokens
    .filter((token) => !/^[,()]$/.test(token.text))
    .map((token) => (token.kind === "word" && locals.has(token.text) ? BLANK : token.text))
    .join(SEPARATOR) +
  SEPARATOR;

function script(path: string, source: string): Script {
  const file = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const locals = new Set<string>();
  const addName = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) {
      locals.add(name.text);
      return;
    }
    for (const element of name.elements) {
      // `{ given: own }` declares `own`. `{ given }` still names someone else's property.
      if (
        ts.isBindingElement(element) &&
        (element.propertyName !== undefined || ts.isArrayBindingPattern(name))
      )
        addName(element.name);
    }
  };
  const words: Counts = new Map();
  const tokens: Array<Token> = [];
  const tokensByLine = new Map<number, Array<Token>>();
  const visit = (node: ts.Node, exported: boolean) => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && !exported) addName(node.name);
    const children = node.getChildren(file);
    if (children.length > 0) {
      const inExport =
        ts.isVariableStatement(node) &&
        node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;
      const passOn = ts.isVariableDeclarationList(node) || node.kind === ts.SyntaxKind.SyntaxList;
      for (const child of children) visit(child, inExport || (exported && passOn));
      return;
    }
    const raw = node.getText(file);
    if (raw === "") return;
    const isText = ts.isStringLiteralLike(node) || ts.isJsxText(node);
    const token: Token = isText
      ? { kind: "word", text: node.text.trim() }
      : { kind: /^[A-Za-z_$][\w$]*$/.test(raw) ? "word" : "other", text: raw };
    if (token.text === "") return;
    tokens.push(token);
    if (token.kind === "word") bump(words, token.text);
    const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    const known = tokensByLine.get(line);
    if (known === undefined) tokensByLine.set(line, [token]);
    else known.push(token);
  };
  visit(file, false);
  return { words, locals, shape: shapeOf(tokens, locals), tokensByLine };
}

function occurrences(haystack: string, needle: string): number {
  let count = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1))
    count += 1;
  return count;
}

interface Version {
  readonly lines: Counts;
  readonly script: Script | undefined;
}

/** Parsed only when asked: most lines are found as written. */
function version(path: string, source: string | undefined): Version {
  let parsed: Script | undefined;
  return {
    lines: source === undefined ? new Map() : lineCounts(source),
    get script() {
      if (source === undefined || !isScript(path)) return undefined;
      parsed ??= script(path, source);
      return parsed;
    },
  };
}

interface Sides<A> {
  /** Upstream's file the fork's edit was written against, and the newer one it has to survive. */
  readonly oldUpstream: A;
  readonly newUpstream: A;
  readonly before: A;
  readonly after: A;
}
type Versions = Sides<Version>;

/** How many there should be now: the fork's own, on top of however many upstream has today. */
const expected = <A>(count: (version: A) => number, at: Sides<A>) =>
  count(at.before) - count(at.oldUpstream) + count(at.newUpstream);

const survives = (count: (version: Version) => number, at: Versions) =>
  count(at.after) >= Math.max(1, expected(count, at));

interface ForkLine {
  readonly text: string;
  readonly number: number;
}

const forkLines = (edit: Edit): ReadonlyArray<ForkLine> =>
  edit.added
    .map((text, index) => ({ text, number: edit.line + index }))
    .filter((line) => isSignificant(line.text));

const tokensOf = (line: ForkLine, at: Versions) =>
  at.before.script?.tokensByLine.get(line.number) ?? [];

/** Words on a line that upstream's file never had, other than names local to the file. */
function forkWords(line: ForkLine, at: Versions): ReadonlyArray<string> {
  const { before, oldUpstream } = at;
  const own = tokensOf(line, at)
    .filter((token) => token.kind === "word" && token.text.length > 1)
    .map((token) => token.text)
    .filter((word) => !oldUpstream.script?.words.has(word) && !before.script!.locals.has(word));
  return [...new Set(own)];
}

/** Whether one fork line is still there, as written or tidied up. */
function lineSurvives(line: ForkLine, at: Versions): boolean {
  const text = plain(line.text);
  if (survives((version) => version.lines.get(text) ?? 0, at)) return true;
  if (at.after.script === undefined || at.before.script === undefined) return false;
  const wordCount = (word: string) => (version: Version) => version.script?.words.get(word) ?? 0;
  const words = forkWords(line, at);
  if (words.length > 0) return words.every((word) => survives(wordCount(word), at));
  const tokens = tokensOf(line, at);
  // A later line of a multi-line string has no token of its own, so only its text can match.
  if (tokens.length === 0) return false;
  if (!tokens.some((token) => token.kind === "word")) return true;
  const { locals } = at.before.script;
  const shape = shapeOf(tokens, locals);
  return survives((v) => (v.script === undefined ? 0 : occurrences(v.script.shape, shape)), at);
}

/** Lines the fork took out that are back, other than ones upstream added itself. */
const returned = (edit: Edit, at: Versions) =>
  edit.removed.filter((line) => {
    const text = plain(line);
    if (!isSignificant(line) || text.length < 12) return false;
    const count = (version: Version) => version.lines.get(text) ?? 0;
    const upstreamAdded = Math.max(0, count(at.newUpstream) - count(at.oldUpstream));
    return count(at.after) > count(at.before) + upstreamAdded;
  });

/** How many upstream lines on each side of an edit say where it belongs, and how far up to look for more when those repeat. */
const SPOT_LINES = 3;
const MAX_SPOT_LINES = 12;

interface Layout {
  /** The lines that say something, as compared. */
  readonly text: ReadonlyArray<string>;
  /** The same lines with their indentation, which changes when upstream wraps them in a block. */
  readonly raw: ReadonlyArray<string>;
  /** Their line numbers in the file. */
  readonly number: ReadonlyArray<number>;
}

function layoutOf(source: string): Layout {
  const rows = source
    .split("\n")
    .map((line, index) => ({ text: plain(line), raw: line.trimEnd(), number: index + 1 }))
    .filter(({ text }) => text !== "");
  return {
    text: rows.map((row) => row.text),
    raw: rows.map((row) => row.raw),
    number: rows.map((row) => row.number),
  };
}

function indexesOf(text: ReadonlyArray<string>, wanted: ReadonlyArray<string>, from = 0) {
  const found: Array<number> = [];
  for (let at = from; at + wanted.length <= text.length; at += 1)
    if (wanted.every((line, offset) => text[at + offset] === line)) found.push(at);
  return found;
}

/**
 * Whether an edit whose text is all still in the file has left its place, or stands there twice.
 * Asked only where upstream left the lines around it alone: then the edit has to come through where
 * it was, and anything else is a merge that put it out of reach. Says nothing when it can't tell.
 */
function outOfPlace(
  edit: Edit,
  at: Versions,
  layouts: { readonly before: Layout; readonly newUpstream: Layout; readonly after: Layout },
  isFork: (line: number) => boolean,
):
  | {
      readonly reason: "displaced" | "twice" | "changed";
      readonly lost: ReadonlyArray<string>;
    }
  | undefined {
  const { before, newUpstream, after } = layouts;
  const own = forkLines(edit);
  if (own.every((line) => /^\s*(import|export) /.test(line.text))) return undefined;
  const first = before.number.findIndex((line) => line >= edit.line);
  const past = before.number.findIndex((line) => line >= edit.line + edit.added.length);
  if (first < 0 || past < 0) return undefined;
  const above: Array<string> = [];
  for (let row = first - 1; row >= 0 && above.length < MAX_SPOT_LINES; row -= 1) {
    if (isFork(before.number[row]!)) break;
    if (above.length >= SPOT_LINES && indexesOf(before.text, above).length === 1) break;
    above.unshift(before.text[row]!);
  }
  const below: Array<string> = [];
  for (let row = past; row < before.text.length && below.length < SPOT_LINES; row += 1) {
    if (isFork(before.number[row]!)) break;
    below.push(before.text[row]!);
  }
  if (!above.some(isSignificant) || below.length === 0) return undefined;

  const untouched = [
    ...before.raw.slice(first - above.length, first),
    ...edit.removed.map((line) => line.trimEnd()).filter((line) => plain(line) !== ""),
    ...before.raw.slice(past, past + below.length),
  ];
  if (indexesOf(newUpstream.raw, untouched).length !== 1) return undefined;
  const starts = indexesOf(after.text, above);
  if (starts.length !== 1) return undefined;
  const start = starts[0]! + above.length;
  const added = edit.added.map(plain).filter((line) => line !== "");
  // The edit can hold the same lines itself, and those don't end its place.
  const end =
    indexesOf(after.text, below, start)[indexesOf(added, below).length] ??
    (added.includes(below[0]!) ? undefined : indexesOf(after.text, below.slice(0, 1), start)[0]);
  // Upstream still has the code below the edit, and the merge doesn't.
  if (end === undefined)
    return added.includes(below[0]!)
      ? undefined
      : { reason: "changed", lost: own.map((line) => line.text) };
  const spot = after.text.slice(start, end);
  const spotText = spot.join("\n");

  const left = own.filter((line) => {
    const words = forkWords(line, at);
    return words.length > 0 && !words.some((word) => spotText.includes(word));
  });
  if (left.length > 0) return { reason: "displaced", lost: left.map((line) => line.text) };

  const times = (lines: ReadonlyArray<string>, text: string) =>
    lines.filter((line) => line === text).length;
  const twice = own.filter(
    (line) =>
      forkWords(line, at).length > 0 &&
      times(spot, plain(line.text)) > times(added, plain(line.text)),
  );
  if (twice.length > 0) return { reason: "twice", lost: twice.map((line) => line.text) };

  // Lines found once on both sides keep their order: a hook after the `return` it stood above is lost.
  const placed = own
    .filter((line) => times(added, plain(line.text)) === 1 && times(spot, plain(line.text)) === 1)
    .map((line) => ({ line, row: spot.indexOf(plain(line.text)) }));
  const swapped = placed.find(({ row }, index) => index > 0 && row < placed[index - 1]!.row);
  if (swapped !== undefined) return { reason: "displaced", lost: [swapped.line.text] };

  // Upstream gave this spot no reason to change, so the code has to be the same, tidied or not.
  const [was, now] = [at.before.script, at.after.script];
  if (was === undefined || now === undefined) return undefined;
  const locals = was.locals.union(now.locals);
  const shape = (version: Script, from: number, to: number) => {
    const tokens: Array<Token> = [];
    for (let line = from; line <= to; line += 1)
      tokens.push(...(version.tokensByLine.get(line) ?? []));
    return shapeOf(tokens, locals);
  };
  const last = edit.line + edit.added.length - 1;
  const same =
    spot.length > 0 &&
    shape(was, edit.line, last) === shape(now, after.number[start]!, after.number[end - 1]!);
  if (same) return undefined;
  const missing = own.filter((line) => !spot.includes(plain(line.text)));
  return { reason: "changed", lost: (missing.length > 0 ? missing : own).map((line) => line.text) };
}

/** Remembers one answer. Edits come file by file, and everything about every file doesn't fit in memory. */
function lastOnly<K, A>(make: (key: K) => A): (key: K) => A {
  let last: { readonly key: K; readonly made: A } | undefined;
  return (key) => {
    if (last?.key !== key) last = { key, made: make(key) };
    return last.made;
  };
}

/** How many files are read in one go. */
const BATCH = 300;

export interface Merge {
  /** The fork before the merge, and the result. */
  readonly before: string;
  readonly after: string;
  /** The upstream commit each of them contains. */
  readonly oldUpstream: string;
  readonly newUpstream: string;
}

/**
 * Every fork edit in `before` that `after` no longer has. With `inPlace` also the ones that are
 * there but not where they were, which is right for a merge and too strict for a change on purpose.
 */
export function lostEdits(
  cwd: string,
  merge: Merge,
  options: { readonly inPlace?: boolean } = {},
): ReadonlyArray<LostEdit> {
  const edits = forkEdits(cwd, merge.oldUpstream, merge.before).filter(
    (edit) => !isGenerated(edit.path),
  );
  const paths = new Set(edits.map((edit) => edit.path));
  const renamed = new Map<string, string>();
  for (const row of lines(
    git(
      cwd,
      "diff",
      "-M",
      "--name-status",
      "--diff-filter=R",
      merge.oldUpstream,
      merge.newUpstream,
    ),
  )) {
    const [, from, to] = row.split("\t");
    if (from !== undefined && to !== undefined && paths.has(from)) renamed.set(from, to);
  }
  const nowAt = (path: string) => renamed.get(path) ?? path;

  const batchOf = new Map([...paths].map((path, index) => [path, Math.floor(index / BATCH)]));
  const batch = lastOnly((index: number): Sides<ReadonlyMap<string, string>> => {
    const some = [...paths].slice(index * BATCH, (index + 1) * BATCH);
    return {
      oldUpstream: readFiles(cwd, merge.oldUpstream, some),
      before: readFiles(cwd, merge.before, some),
      newUpstream: readFiles(cwd, merge.newUpstream, some.map(nowAt)),
      after: readFiles(cwd, merge.after, some.map(nowAt)),
    };
  });
  const textOf = (path: string): Sides<string | undefined> => {
    const { oldUpstream, before, newUpstream, after } = batch(batchOf.get(path)!);
    return {
      oldUpstream: oldUpstream.get(path),
      before: before.get(path),
      newUpstream: newUpstream.get(nowAt(path)),
      after: after.get(nowAt(path)),
    };
  };
  const versions = lastOnly((path: string): Versions => {
    const text = textOf(path);
    return {
      oldUpstream: version(path, text.oldUpstream),
      before: version(path, text.before),
      newUpstream: version(nowAt(path), text.newUpstream),
      after: version(nowAt(path), text.after),
    };
  });

  const byPath = Map.groupBy(edits, (edit) => edit.path);
  const layoutsOf = lastOnly((path: string): Parameters<typeof outOfPlace>[2] | undefined => {
    const text = textOf(path);
    // An untouched file has every edit where it was.
    if (!text.before || !text.newUpstream || !text.after || text.before === text.after)
      return undefined;
    return {
      before: layoutOf(text.before),
      newUpstream: layoutOf(text.newUpstream),
      after: layoutOf(text.after),
    };
  });

  const suspects: Array<LostEdit> = [];
  for (const edit of edits) {
    const at = versions(edit.path);
    const gone = forkLines(edit).filter((line) => !lineSurvives(line, at));
    if (gone.length > 0) {
      suspects.push({
        edit,
        lost: gone.map((line) => line.text),
        reason: textOf(edit.path).after === undefined ? "file-gone" : "gone",
      });
      continue;
    }
    const back = returned(edit, at);
    if (back.length > 0) {
      suspects.push({ edit, lost: back, reason: "old-lines-back" });
      continue;
    }
    const checked = options.inPlace && isScript(edit.path) && !isTest(edit.path);
    const files = checked ? layoutsOf(edit.path) : undefined;
    const misplaced =
      files &&
      outOfPlace(edit, at, files, (line) =>
        byPath
          .get(edit.path)!
          .some((other) => line >= other.line && line < other.line + other.added.length),
      );
    if (misplaced) suspects.push({ edit, ...misplaced });
  }
  if (suspects.length === 0) return [];
  // A move changes its destination and leaves a difference from the new upstream file.
  const changed = new Set(
    lines(git(cwd, "diff", "--name-only", "--no-renames", merge.before, merge.after)),
  );
  const destinations = lines(
    git(
      cwd,
      "diff",
      "--name-only",
      "--no-renames",
      "--diff-filter=M",
      merge.newUpstream,
      merge.after,
    ),
  ).filter((path) => changed.has(path) && isScript(path) && !isTest(path));
  const sources = readFiles(cwd, merge.after, destinations);
  /** Many edits ask about the same few files, so what they compare is kept, and only that. */
  const elsewhere = new Map<string, Sides<string>>();
  const shapesOf = (path: string): Sides<string> => {
    const known = elsewhere.get(path);
    if (known !== undefined) return known;
    const read = (ref: string) =>
      version(path, readFiles(cwd, ref, [path]).get(path)).script?.shape ?? "";
    const made: Sides<string> = {
      oldUpstream: read(merge.oldUpstream),
      before: read(merge.before),
      newUpstream: read(merge.newUpstream),
      after: read(merge.after),
    };
    elsewhere.set(path, made);
    return made;
  };
  /** Upstream often splits a file, and the edit follows its code into another one. */
  const moved = ({ edit, reason }: LostEdit): boolean => {
    if (reason !== "gone" && reason !== "file-gone") return false;
    const here = versions(edit.path);
    return forkLines(edit)
      .filter((line) => !lineSurvives(line, here))
      .every((line) => {
        const words = forkWords(line, here);
        // Without a word of the fork's own, a line could match anywhere and proves no move.
        if (words.length === 0) return false;
        const shape = shapeOf(tokensOf(line, here), here.before.script!.locals);
        return destinations.some((path) => {
          if (
            path === nowAt(edit.path) ||
            !words.every((word) => sources.get(path)?.includes(word))
          )
            return false;
          const there = shapesOf(path);
          const count = (code: string) => occurrences(code, shape);
          return count(there.after) > Math.max(count(there.before), expected(count, there));
        });
      });
  };
  return suspects.filter((suspect) => !moved(suspect));
}

/**
 * What commit messages say was dropped on purpose, by edit or by file:
 * `Fork-Dropped: <edit id or path> <why>`.
 */
export function explained(cwd: string, before: string, after: string): ReadonlyMap<string, string> {
  const messages = git(cwd, "log", "--format=%B", `${before}..${after}`);
  return new Map(
    [...messages.matchAll(/^Fork-Dropped: (\S+) (\S.{9,})$/gm)].map((match) => [
      match[1]!,
      match[2]!,
    ]),
  );
}

export const isExplained = (reasons: ReadonlyMap<string, string>, edit: Edit) =>
  reasons.has(edit.id) || reasons.has(edit.path);
