import { dirnamePosix, joinPosix } from "./esm-import-evidence.ts";
import {
  addImportedNames,
  collapseWhitespaceOutsideStrings,
  importClause,
  normalizeSourceNewlines,
  stripPythonCommentsAndDocstrings,
} from "./python-code.ts";
import { isIgnoredSchemaPath, collectSafeCompleteFiles, findNearestVisibleProjectFile } from "./seen-project.ts";
import type { VerifiedTurn } from "./types.ts";

// Django project, model module and migration evidence derived purely from
// visible session reads. Recognizes conventional declarations without
// importing or executing project code.

const DJANGO_MODEL_PATH = /(?:^|\/)models(?:\/[A-Za-z0-9_]+)?\.py$/;
const DJANGO_MIGRATION_PATH = /(?:^|\/)migrations\/\d{3,}_[A-Za-z0-9_]+\.py$/;
const DJANGO_PROJECT_MARKERS = ["manage.py", "pyproject.toml", "requirements.txt", "setup.cfg", "setup.py", "Pipfile"];
const DJANGO_DECLARATIONS = ["manage.py", "pyproject.toml", "requirements.txt"];
const DJANGO_REQUIREMENT =
  /^django(?:\[[\w,.-]+\])?(?:\s*(?:==|!=|~=|>=?|<=?)\s*[\w.*+-]+(?:,\s*(?:==|!=|~=|>=?|<=?)\s*[\w.*+-]+)*)?$/i;

export function isDjangoModelPath(path: string): boolean {
  return DJANGO_MODEL_PATH.test(path) && !isIgnoredSchemaPath(path);
}

export function isDjangoMigrationPath(path: string): boolean {
  return DJANGO_MIGRATION_PATH.test(path) && !isIgnoredSchemaPath(path);
}

function hasManageDjangoDeclaration(text: string): boolean {
  const code = stripPythonCommentsAndDocstrings(text);
  const match = /^[ \t]*from[ \t]+django\.core\.management[ \t]+import[ \t]+(?:(?:\([^)]*\))|[^\r\n]*)/m.exec(code);
  return match !== null && /\bexecute_from_command_line\b/.test(match[0]);
}

function sectionLines(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of stripPythonCommentsAndDocstrings(text).split("\n")) {
    const header = /^[ \t]*\[([A-Za-z0-9_.-]+)\][ \t]*$/.exec(line);
    if (header) {
      current = [];
      sections.set(header[1], current);
      continue;
    }
    if (current) current.push(line);
  }
  return sections;
}

function parseQuotedString(text: string, start: number): { value: string; next: number } | null {
  const quote = text[start];
  if (quote !== '"' && quote !== "'") return null;
  let value = "";
  let index = start + 1;
  while (index < text.length) {
    const ch = text[index];
    if (quote === '"' && ch === "\\") {
      if (index + 1 >= text.length) return null;
      value += text[index + 1];
      index += 2;
      continue;
    }
    if (ch === quote) return { value, next: index + 1 };
    if (ch === "\n") return null;
    value += ch;
    index += 1;
  }
  return null;
}

function parseTomlStringArray(content: string, openIndex: number): string[] | null {
  if (content[openIndex] !== "[") return null;
  const values: string[] = [];
  let index = openIndex + 1;
  while (index < content.length) {
    while (index < content.length && /\s/.test(content[index])) index += 1;
    if (content[index] === "]") return values;
    const parsed = parseQuotedString(content, index);
    if (!parsed) return null;
    values.push(parsed.value);
    index = parsed.next;
    while (index < content.length && /\s/.test(content[index])) index += 1;
    if (content[index] === ",") {
      index += 1;
      while (index < content.length && /\s/.test(content[index])) index += 1;
      if (content[index] === "]") return values;
      continue;
    }
    if (content[index] === "]") return values;
    return null;
  }
  return null;
}

function hasPyprojectDjango(text: string): boolean {
  const sections = sectionLines(text);
  const poetry = sections.get("tool.poetry.dependencies");
  if (poetry?.some((line) => /^[ \t]*django[ \t]*=[ \t]*(["'])[^"'\r\n]+\1[ \t]*$/i.test(line))) return true;
  const project = sections.get("project");
  if (!project) return false;
  const content = project.join("\n");
  const match = /^[ \t]*dependencies[ \t]*=[ \t]*\[/m.exec(content);
  if (!match) return false;
  const values = parseTomlStringArray(content, match.index + match[0].length - 1);
  return values !== null && values.some((value) => DJANGO_REQUIREMENT.test(value));
}

function hasRequirementsDjango(text: string): boolean {
  return normalizeSourceNewlines(text).split("\n").some((line) => {
    const requirement = line.split("#")[0].trim();
    return requirement.length > 0 && DJANGO_REQUIREMENT.test(requirement);
  });
}

function isDjangoDeclaration(name: string, text: string): boolean {
  if (name === "manage.py") return hasManageDjangoDeclaration(text);
  if (name === "pyproject.toml") return hasPyprojectDjango(text);
  if (name === "requirements.txt") return hasRequirementsDjango(text);
  return false;
}

export function hasDjangoProjectEvidence(result: VerifiedTurn, targetPath: string): boolean {
  if (isIgnoredSchemaPath(targetPath)) return false;
  const nearest = findNearestVisibleProjectFile(result, targetPath, DJANGO_PROJECT_MARKERS);
  // Without a visible owning manifest, the model/migration file content
  // itself still has to confirm Django imports and declarations.
  if (nearest.status === "none") return true;
  if (nearest.status !== "found") return false;
  const dir = dirnamePosix(nearest.file.path);
  const complete = collectSafeCompleteFiles(result);
  for (const name of DJANGO_DECLARATIONS) {
    const file = complete.get(joinPosix(dir, name));
    if (file && isDjangoDeclaration(name, file.text)) return true;
  }
  return false;
}

interface DjangoImports {
  modelsAliases: Set<string>;
  modelBaseNames: Set<string>;
  fieldNames: Set<string>;
}

function isDjangoFieldName(name: string): boolean {
  return name === "ForeignKey" || /Field$/.test(name);
}

function parseDjangoImports(code: string): DjangoImports {
  const imports: DjangoImports = { modelsAliases: new Set(), modelBaseNames: new Set(), fieldNames: new Set() };
  const lines = code.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fromDb = /^[ \t]*from[ \t]+django\.db[ \t]+import[ \t]+(.+)$/.exec(line);
    if (fromDb) {
      const collected = importClause(lines, index, fromDb[1]);
      index = collected.next;
      addImportedNames(collected.clause, (name, alias) => {
        if (name === "models") imports.modelsAliases.add(alias);
      });
      continue;
    }
    const fromModels = /^[ \t]*from[ \t]+django\.db\.models[ \t]+import[ \t]+(.+)$/.exec(line);
    if (fromModels) {
      const collected = importClause(lines, index, fromModels[1]);
      index = collected.next;
      addImportedNames(collected.clause, (name, alias) => {
        if (name === "Model") imports.modelBaseNames.add(alias);
        else if (isDjangoFieldName(name)) imports.fieldNames.add(alias);
      });
      continue;
    }
    const importModels = /^[ \t]*import[ \t]+django\.db\.models(?:[ \t]+as[ \t]+([A-Za-z_][A-Za-z0-9_]*))?[ \t]*$/.exec(
      line,
    );
    if (importModels) imports.modelsAliases.add(importModels[1] ?? "django.db.models");
  }
  return imports;
}

function indentOf(line: string): number {
  const match = /^[ \t]*/.exec(line);
  return match ? match[0].length : 0;
}

function isDataclassDecorated(lines: string[], classIndex: number): boolean {
  for (let index = classIndex - 1; index >= 0; index -= 1) {
    const trimmed = lines[index].trim();
    if (trimmed === "") continue;
    if (!trimmed.startsWith("@")) break;
    if (/^@(?:[A-Za-z_][A-Za-z0-9_]*\.)*dataclass\b/.test(trimmed)) return true;
  }
  return false;
}

function bracketBalance(text: string): number {
  let balance = 0;
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quote !== null) {
      if (ch === "\\") {
        index += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") balance += 1;
    else if (ch === ")" || ch === "]" || ch === "}") balance -= 1;
  }
  return balance;
}

function isDjangoModelBase(baseText: string, imports: DjangoImports): boolean {
  const bases = baseText.split(",").map((item) => item.trim().replace(/\s+/g, ""));
  return bases.some((base) => {
    if (!base || base.includes("=")) return false;
    if (imports.modelBaseNames.has(base)) return true;
    for (const alias of imports.modelsAliases) {
      if (base === `${alias}.Model`) return true;
    }
    return false;
  });
}

interface ParsedFieldCandidate {
  name: string;
  declaration: string;
  explicitDjango: boolean;
}

function isManagerDeclaration(rhs: string): boolean {
  const callee = /^([A-Za-z_][A-Za-z0-9_.]*)\s*\(/.exec(rhs.trim())?.[1] ?? "";
  if (/Manager$/.test(callee)) return true;
  return /(?:^|\.)as_manager$/.test(callee);
}

function explicitDjangoCall(callee: string, imports: DjangoImports): boolean {
  if (imports.fieldNames.has(callee)) return true;
  const dot = callee.indexOf(".");
  if (dot < 0) return false;
  const prefix = callee.slice(0, dot);
  const rest = callee.slice(dot + 1);
  if (!imports.modelsAliases.has(prefix)) return false;
  return !/^Manager$/.test(rest);
}

function collectClassFields(
  lines: string[],
  startIndex: number,
  classIndent: number,
  imports: DjangoImports,
  hasModelBase: boolean,
): ParsedFieldCandidate[] {
  const candidates: ParsedFieldCandidate[] = [];
  let memberIndent: number | null = null;
  let index = startIndex + 1;
  while (index < lines.length) {
    const raw = lines[index];
    if (raw.trim() === "") {
      index += 1;
      continue;
    }
    const indent = indentOf(raw);
    if (indent <= classIndent) break;
    if (memberIndent === null) memberIndent = indent;
    if (indent !== memberIndent) {
      index += 1;
      continue;
    }
    const trimmed = raw.trim();
    const assignment = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^=\n]+)?=(?!=)\s*(.*)$/.exec(trimmed);
    if (!assignment) {
      index += 1;
      continue;
    }
    const fieldName = assignment[1];
    let statement = trimmed;
    let rhs = assignment[2];
    let balance = bracketBalance(rhs);
    while ((balance > 0 || statement.endsWith("\\")) && index + 1 < lines.length) {
      index += 1;
      const continuation = lines[index].trim();
      statement = `${statement}\n${continuation}`;
      rhs = `${rhs}\n${continuation}`;
      balance += bracketBalance(continuation);
    }
    index += 1;
    if (/^__.*__$/.test(fieldName) || fieldName === "objects" || fieldName === "_meta") continue;
    if (!/^[A-Za-z_][A-Za-z0-9_.]*\s*\(/.test(rhs.trim())) continue;
    const callee = /^([A-Za-z_][A-Za-z0-9_.]*)\s*\(/.exec(rhs.trim())?.[1] ?? "";
    const manager = isManagerDeclaration(rhs);
    const explicit = explicitDjangoCall(callee, imports);
    if (!hasModelBase && !explicit) continue;
    if (manager) continue;
    candidates.push({
      name: fieldName,
      declaration: collapseWhitespaceOutsideStrings(statement),
      explicitDjango: explicit,
    });
  }
  return candidates;
}

export type DjangoModelShape = Map<string, Map<string, string>>;

export function parseDjangoModelShape(text: string): DjangoModelShape {
  const code = stripPythonCommentsAndDocstrings(text);
  const imports = parseDjangoImports(code);
  const lines = code.split("\n");
  const shape: DjangoModelShape = new Map();
  let index = 0;
  while (index < lines.length) {
    const raw = lines[index];
    const trimmed = raw.trim();
    const header = /^class[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*(?:\(([^)]*)\))?[ \t]*:[ \t]*$/.exec(trimmed);
    if (!header) {
      index += 1;
      continue;
    }
    const className = header[1];
    const classIndent = indentOf(raw);
    const hasModelBase = isDjangoModelBase(header[2] ?? "", imports);
    const dataclass = isDataclassDecorated(lines, index);
    const candidates = collectClassFields(lines, index, classIndent, imports, hasModelBase);
    const isModel = !dataclass && (hasModelBase || candidates.some((item) => item.explicitDjango));
    if (isModel && candidates.length > 0) {
      const fields = new Map<string, string>();
      for (const item of candidates) fields.set(item.name, item.declaration);
      shape.set(className, fields);
    }
    let next = index + 1;
    while (next < lines.length) {
      if (lines[next].trim() === "") {
        next += 1;
        continue;
      }
      if (indentOf(lines[next]) <= classIndent) break;
      next += 1;
    }
    index = next;
  }
  return shape;
}

export function diffDjangoModelShapes(before: DjangoModelShape, after: DjangoModelShape): string[] {
  const changed: string[] = [];
  const classNames = new Set([...before.keys(), ...after.keys()]);
  for (const className of [...classNames].sort()) {
    const beforeFields = before.get(className) ?? new Map<string, string>();
    const afterFields = after.get(className) ?? new Map<string, string>();
    const fieldNames = new Set([...beforeFields.keys(), ...afterFields.keys()]);
    for (const fieldName of [...fieldNames].sort()) {
      if (beforeFields.get(fieldName) !== afterFields.get(fieldName)) changed.push(`${className}.${fieldName}`);
    }
  }
  return changed;
}
