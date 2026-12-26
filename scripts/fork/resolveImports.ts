#!/usr/bin/env node
// node scripts/fork/resolveImports.ts --input <diff3 file> --output <new path>
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import ts from "typescript-legacy";

const marker = /^(?:<{7}|>{7}|={7}|\|{7})/m;
const imports = (text: string) => {
  const file = ts.createSourceFile("imports.ts", text, ts.ScriptTarget.Latest, true);
  const bindings = new Set<string>();
  const sources = new Set<string>();
  for (const node of file.statements) {
    if (
      !ts.isImportDeclaration(node) ||
      node.attributes ||
      !ts.isStringLiteral(node.moduleSpecifier)
    )
      return;
    const source = node.moduleSpecifier.text;
    if (!source.startsWith("@t3tools/") && !/^\.\.?\/.*\.tsx?$/.test(source)) return;
    const names = node.importClause?.namedBindings;
    if (node.importClause?.name || !names || !ts.isNamedImports(names) || !names.elements.length)
      return;
    for (const entry of names.elements) {
      if (bindings.has(entry.name.text)) return;
      bindings.add(entry.name.text);
    }
    if (sources.has(source)) return;
    sources.add(source);
  }
  return bindings.size ? { bindings, sources } : undefined;
};

/** Only independent additions at an empty base. An unresolved block rejects the entire file. */
export function resolveImports(text: string, fileName: string): string | undefined {
  if (!/\.tsx?$/.test(fileName)) return;
  const starts: number[] = [];
  let removed = 0;
  const result = text.replace(
    /^<<<<<<< [^\n]+\n([\s\S]*?)^\|{7} [^\n]+\n=======\n([\s\S]*?)^>>>>>>> [^\n]+\n/gm,
    (raw: string, left: string, right: string, offset: number) => {
      if (!left.includes("// fork: ") || right.includes("// fork: ") || marker.test(left + right))
        return raw;
      const pair = imports(left + right);
      if (!pair || !imports(left) || !imports(right)) return raw;
      starts.push(offset - removed);
      removed += raw.length - left.length - right.length;
      return left + right;
    },
  );
  if (!starts.length || marker.test(result)) return;
  // Marker-shaped text in a template literal or a comment isn't an import at module scope.
  const file = ts.createSourceFile(fileName, result, ts.ScriptTarget.Latest, true);
  const positions = new Set(
    file.statements.filter(ts.isImportDeclaration).map((node) => node.getStart(file)),
  );
  if (starts.some((start) => !positions.has(start))) return;
  const parsed = ts.transpileModule(result, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.Preserve },
  });
  return parsed.diagnostics?.length ? undefined : result;
}

class UnresolvedImports extends Schema.TaggedError<UnresolvedImports>()("UnresolvedImports", {
  message: Schema.String,
}) {}

const command = Command.make(
  "resolve-imports",
  { input: Flag.String("input"), output: Flag.String("output") },
  ({ input, output }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const candidate = resolveImports(yield* fs.readFileString(input), input);
      if (candidate === undefined)
        return yield* new UnresolvedImports({
          message: "No safe import-only resolution. Leave this file for review.",
        });
      yield* fs.writeFileString(output, candidate, { flag: "wx" });
    }),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
