import { normalizeDiagnosticText } from "./diagnostic-text.ts";
import { isIgnoredSchemaPath, findNearestVisibleProjectFile } from "./seen-project.ts";
import type { VerifiedTurn } from "./types.ts";

// Rails project, migration and generated snapshot evidence derived only from
// visible session reads. Recognizes conventional Ruby declarations without
// executing project code or running Ruby.

const RAILS_MIGRATION_PATH = /(?:^|\/)db\/migrate\/\d{3,14}_[A-Za-z0-9_]+\.rb$/;
const RAILS_SCHEMA_PATH = /(?:^|\/)db\/schema\.rb$/;
const MIGRATION_CLASS =
  /^[ \t]*class[ \t]+[\w:]+[ \t]*<[ \t]*(?:::)?ActiveRecord::Migration(?:\[[\d.]+\])?[ \t]*$/m;
const SCHEMA_DEFINITION = /^[ \t]*ActiveRecord::Schema(?:\[[\d.]+\])?\.define\b/m;
const GENERATED_HEADER = /^# This file is auto-generated from the current state of the database\./m;
const RUBY_TOKENS = /#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[ \t]+/g;

function normalizeNewlines(text: string): string {
  return normalizeDiagnosticText(text) ?? "";
}

export function isRailsMigrationPath(path: string): boolean {
  return RAILS_MIGRATION_PATH.test(path) && !isIgnoredSchemaPath(path);
}

export function isRailsSchemaPath(path: string): boolean {
  return RAILS_SCHEMA_PATH.test(path) && !isIgnoredSchemaPath(path);
}

export function rubyCode(text: string): string {
  const lines: string[] = [];
  let skipUntil: string | null = null;
  for (const line of normalizeNewlines(text).split("\n")) {
    if (skipUntil !== null) {
      if (skipUntil === "=end" ? /^=end\b/.test(line) : line.trim() === skipUntil) skipUntil = null;
      continue;
    }
    if (/^__END__\s*$/.test(line)) break;
    if (/^=begin\b/.test(line)) {
      skipUntil = "=end";
      continue;
    }
    const codePart = line.split("#")[0];
    const heredoc = /(?:^|[ \t=(,])<<[-~]?(["']?)([a-zA-Z_]\w*)\1(?=[\s,.)]|$)/.exec(codePart);
    if (heredoc) {
      skipUntil = heredoc[2];
      continue;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

function hasRailsGemDeclaration(text: string, targetPath: string): boolean {
  if (isIgnoredSchemaPath(targetPath)) return false;
  for (const line of rubyCode(text).split("\n")) {
    const declaration = line.split("#")[0].trim();
    const paren = /^gem\((.*)\)$/.exec(declaration);
    const args = paren ? paren[1] : /^gem\s+(.+)$/.exec(declaration)?.[1];
    if (args === undefined) continue;
    if (/^\s*(["'])rails\1(?:\s*,\s*(["'])[^"']+\2)*\s*$/.test(args)) return true;
  }
  return false;
}

export function hasRailsProjectEvidence(result: VerifiedTurn, targetPath: string): boolean {
  if (isIgnoredSchemaPath(targetPath)) return false;
  const nearest = findNearestVisibleProjectFile(result, targetPath, ["Gemfile", "gems.rb"]);
  // Without a visible owning Gemfile, the migration or generated snapshot
  // content itself still has to confirm Active Record declarations.
  if (nearest.status === "none") return true;
  if (nearest.status !== "found") return false;
  return hasRailsGemDeclaration(nearest.file.text, targetPath);
}

function neutralizeRuby(text: string): string {
  return text.replace(RUBY_TOKENS, (token) => {
    if (token.startsWith("#")) return "";
    if (/^\s/.test(token)) return token;
    return /^["']\w+["']$/.test(token) ? '""' : "?";
  });
}

function isForwardRemovalStatement(statement: string): boolean {
  const call = statement.replace(/\sif\s+(?:column|table)_exists\?\([^()]*\)$/, "");
  if (/\s(?:if|unless)\s/.test(call)) return false;
  if (call.includes("*")) return false;
  if (/^drop_table[ \t(]+(?::\w+|"")(?=\s*(?:,|\)|$|do\b))/.test(call)) return true;
  return /^remove_columns?[ \t(]+(?::\w+|"")\s*,\s*(?::\w+|"")(?=\s*(?:,|\)|$))/.test(call);
}

export function countRailsForwardRemovals(text: string): number {
  const code = neutralizeRuby(rubyCode(text));
  const header = MIGRATION_CLASS.exec(code);
  if (!header) return 0;
  const baseIndent = header[0].search(/\S/);
  let methodIndent: number | null = null;
  let bodyIndent: number | null = null;
  let count = 0;
  const lines = code.slice(header.index + header[0].length).split("\n");
  for (const line of lines) {
    const indent = line.search(/\S/);
    if (indent < 0) continue;
    if (indent <= baseIndent) break;
    if (methodIndent !== null && indent <= methodIndent) {
      methodIndent = null;
      bodyIndent = null;
    }
    const statement = line.trim();
    if (/^def (?:self\.)?(?:up|change)(?:\(\s*\))?$/.test(statement)) {
      methodIndent = indent;
      bodyIndent = null;
      continue;
    }
    if (methodIndent === null) continue;
    if (bodyIndent === null) bodyIndent = indent;
    if (indent !== bodyIndent) continue;
    if (isForwardRemovalStatement(statement)) count += 1;
  }
  return count;
}

function normalizeSnapshotLine(line: string): string {
  return line.replace(RUBY_TOKENS, (token) => (/^["']/.test(token) ? token : ""));
}

export function railsSnapshotShape(text: string): string[] | null {
  const code = rubyCode(text);
  if (!GENERATED_HEADER.test(code)) return null;
  const header = SCHEMA_DEFINITION.exec(code);
  if (!header) return null;
  const baseIndent = header[0].search(/\S/);
  const shape: string[] = [];
  for (const line of code.slice(header.index).split("\n").slice(1)) {
    const indent = line.search(/\S/);
    if (indent === baseIndent && line.trim() === "end") return shape;
    if (!/^\s*(?:create_table\b|add_(?:index|foreign_key|check_constraint)\b|t\.\w+\b)/.test(line)) continue;
    shape.push(normalizeSnapshotLine(line));
  }
  return null;
}

export function diffRailsSnapshotShapes(before: string[], after: string[]): number {
  const max = Math.max(before.length, after.length);
  let changes = 0;
  for (let index = 0; index < max; index += 1) {
    if (before[index] !== after[index]) changes += 1;
  }
  return changes;
}
