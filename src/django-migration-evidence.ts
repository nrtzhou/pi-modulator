import { addImportedNames, importClause, neutralizePythonStrings, stripPythonCommentsAndDocstrings } from "./python-code.ts";

// Recognizes conventional direct RemoveField/DeleteModel operations in the
// top-level operations list of a Django numbered migration. State-only or
// nested operations and string/comment samples are ignored.

function hasDjangoMigrationsImport(code: string): boolean {
  const lines = code.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^[ \t]*from[ \t]+django\.db[ \t]+import[ \t]+(.+)$/.exec(lines[index]);
    if (!match) continue;
    const collected = importClause(lines, index, match[1]);
    index = collected.next;
    let found = false;
    addImportedNames(collected.clause, (name, alias) => {
      if (name === "migrations" && alias === "migrations") found = true;
    });
    if (found) return true;
  }
  return false;
}

function isDirectDjangoRemoval(element: string): boolean {
  const text = element.trim();
  return /^migrations\.(?:RemoveField|DeleteModel)\s*\(\s*(?:(?:name|model_name)\s*=\s*)?""[\s\S]*\)$/.test(text);
}

function operationsContent(code: string): string | null {
  const header = /^class[ \t]+Migration[ \t]*\([ \t]*migrations\.Migration[ \t]*\)[ \t]*:/m.exec(code);
  if (!header) return null;
  const lines = code.slice(header.index + header[0].length).split("\n");
  let memberIndent: string | null = null;
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === "") continue;
    const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
    if (indent.length === 0) break;
    if (memberIndent === null) memberIndent = indent;
    if (indent !== memberIndent) continue;
    const list = /^([ \t]*)operations\s*(?::[^=\n]+)?=\s*\[/.exec(line);
    if (!list) continue;
    const start = line.indexOf("[") + 1;
    return [line.slice(start), ...lines.slice(index + 1)].join("\n");
  }
  return null;
}

export function countDjangoDirectRemovals(text: string): number {
  const code = neutralizePythonStrings(stripPythonCommentsAndDocstrings(text));
  if (!hasDjangoMigrationsImport(code)) return 0;
  const content = operationsContent(code);
  if (content === null) return 0;
  let depth = 0;
  let element = "";
  let count = 0;
  for (const ch of content) {
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      element += ch;
      continue;
    }
    if (ch === ")" || ch === "}" || ch === "]") {
      if (depth === 0) {
        if (ch !== "]") return 0;
        if (isDirectDjangoRemoval(element)) count += 1;
        return count;
      }
      depth -= 1;
      element += ch;
      continue;
    }
    if (ch === "," && depth === 0) {
      if (isDirectDjangoRemoval(element)) count += 1;
      element = "";
      continue;
    }
    element += ch;
  }
  return 0;
}
