import { blankSqlSingleQuotedStrings, extractSqlStatements, stripSqlComments } from "./sql-statement.ts";
import { isSafeSqlIdentifier } from "./contract-guard-evidence.ts";

// Pure SQL schema/query coupling parser for E39. Only static DDL from the
// verified edit and previously observed static queries are considered;
// qualified names must match exactly so same-name tables in other databases
// stay silent.

export interface SqlColumn {
  notNull: boolean;
  hasDefault: boolean;
  primaryKey: boolean;
}

export interface SqlTable {
  qualifier: string | null;
  name: string;
  columns: Map<string, SqlColumn>;
}

export interface ParsedSchema {
  tables: Map<string, SqlTable>;
  created: Set<string>;
}

export interface SqlSchemaDelta {
  qualifier: string | null;
  name: string;
  displayName: string;
  tableRemoved: boolean;
  removedColumns: string[];
  addedRequiredColumns: string[];
}

export interface QueryDependency {
  kind: "removed-column" | "dropped-table" | "added-required";
  table: string;
  field?: string;
  line: number;
}

interface QueryTable {
  qualifier: string | null;
  name: string;
  aliases: string[];
}

interface ParsedQuery {
  kind: "select" | "insert" | "update" | "delete";
  line: number;
  sql: string;
  refs: QueryTable[];
  target: QueryTable | null;
  insertColumns: string[] | null;
}

const TABLE_REF =
  /^\s*["'`]?([A-Za-z_][A-Za-z0-9_$]*)["'`]?(?:\s*\.\s*["'`]?([A-Za-z_][A-Za-z0-9_$]*)["'`]?)?/;
const SQL_ALIAS_KEYWORDS = new Set([
  "where", "on", "join", "left", "right", "inner", "outer", "cross", "full", "group", "order", "limit",
  "having", "union", "set", "values", "returning", "using", "and", "or", "as", "select", "insert", "update",
  "delete", "from", "into", "when", "then", "else", "end", "natural", "primary", "foreign", "unique", "check",
  "constraint", "default", "not", "null",
]);
const CONSTRAINT_START = /^(?:PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE\b|CHECK\b|CONSTRAINT\b|INDEX\b|KEY\b)/i;

function tableKey(qualifier: string | null, name: string): string {
  return qualifier ? `${qualifier}.${name}` : name;
}

function countNewlines(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) if (text.charCodeAt(index) === 10) count += 1;
  return count;
}

function splitSqlTopLevel(text: string, delimiter: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let quote: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === "\\") {
        index += 1;
        continue;
      }
      if (char === quote) {
        if (text[index + 1] === quote) index += 1;
        else quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === delimiter && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

function balancedSqlParen(text: string, openIndex: number): { inner: string; endIndex: number } | null {
  if (text[openIndex] !== "(") return null;
  let depth = 1;
  let quote: string | null = null;
  for (let index = openIndex + 1; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === "\\") {
        index += 1;
        continue;
      }
      if (char === quote) {
        if (text[index + 1] === quote) index += 1;
        else quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return { inner: text.slice(openIndex + 1, index), endIndex: index + 1 };
    }
  }
  return null;
}

function parseTableRefAt(sql: string, start: number): { qualifier: string | null; name: string; endIndex: number } | null {
  const match = TABLE_REF.exec(sql.slice(start));
  if (!match) return null;
  if (match[2] !== undefined) {
    return { qualifier: match[1].toLowerCase(), name: match[2].toLowerCase(), endIndex: start + match[0].length };
  }
  return { qualifier: null, name: match[1].toLowerCase(), endIndex: start + match[0].length };
}

function skipSpaces(sql: string, start: number): number {
  let cursor = start;
  while (cursor < sql.length && /\s/.test(sql[cursor])) cursor += 1;
  return cursor;
}

function parseAlias(sql: string, start: number): { alias: string | null; endIndex: number } {
  let cursor = skipSpaces(sql, start);
  if (/^as\b/i.test(sql.slice(cursor))) {
    cursor = skipSpaces(sql, cursor + 2);
  }
  const match = /^([A-Za-z_][A-Za-z0-9_$]*)/.exec(sql.slice(cursor));
  if (!match) return { alias: null, endIndex: start };
  const alias = match[1].toLowerCase();
  if (SQL_ALIAS_KEYWORDS.has(alias)) return { alias: null, endIndex: start };
  return { alias, endIndex: cursor + match[0].length };
}

function parseRefWithAlias(sql: string, start: number): { ref: QueryTable; endIndex: number } | null {
  const ref = parseTableRefAt(sql, start);
  if (!ref) return null;
  const alias = parseAlias(sql, ref.endIndex);
  const aliases = [ref.name];
  if (alias.alias) aliases.push(alias.alias);
  return {
    ref: { qualifier: ref.qualifier, name: ref.name, aliases },
    endIndex: alias.alias ? alias.endIndex : ref.endIndex,
  };
}

function parseColumnClause(raw: string): { name: string; column: SqlColumn } | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || CONSTRAINT_START.test(trimmed)) return null;
  const match = /^["'`]?([A-Za-z_][A-Za-z0-9_$]*)["'`]?\s+([\s\S]+)$/.exec(trimmed);
  if (!match) return null;
  const rest = match[2];
  return {
    name: match[1].toLowerCase(),
    column: {
      notNull: /\bNOT\s+NULL\b/i.test(rest),
      hasDefault: /\bDEFAULT\b/i.test(rest),
      primaryKey: /\bPRIMARY\s+KEY\b/i.test(rest),
    },
  };
}

function createTableFromStatement(sql: string, matchLength: number, schema: ParsedSchema): boolean | null {
  const ref = parseTableRefAt(sql, matchLength);
  if (!ref) return null;
  const openIndex = skipSpaces(sql, ref.endIndex);
  if (sql[openIndex] !== "(") return false;
  const balanced = balancedSqlParen(sql, openIndex);
  if (!balanced) return null;
  const columns = new Map<string, SqlColumn>();
  for (const part of splitSqlTopLevel(balanced.inner, ",")) {
    const parsed = parseColumnClause(part);
    if (parsed) columns.set(parsed.name, parsed.column);
  }
  const key = tableKey(ref.qualifier, ref.name);
  schema.tables.set(key, { qualifier: ref.qualifier, name: ref.name, columns });
  schema.created.add(key);
  return true;
}

function applyAlterAction(table: SqlTable, action: string): void {
  const add = /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([\s\S]+)$/i.exec(action);
  if (add) {
    const parsed = parseColumnClause(add[1]);
    if (parsed) table.columns.set(parsed.name, parsed.column);
    return;
  }
  const drop = /^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?["'`]?([A-Za-z_][A-Za-z0-9_$]*)["'`]?/i.exec(action);
  if (drop) {
    table.columns.delete(drop[1].toLowerCase());
    return;
  }
  const rename = /^RENAME\s+(?:COLUMN\s+)?["'`]?([A-Za-z_][A-Za-z0-9_$]*)["'`]?\s+TO\s+["'`]?([A-Za-z_][A-Za-z0-9_$]*)["'`]?/i.exec(
    action,
  );
  if (!rename) return;
  const oldName = rename[1].toLowerCase();
  const newName = rename[2].toLowerCase();
  const previous = table.columns.get(oldName);
  table.columns.delete(oldName);
  table.columns.set(newName, previous ?? { notNull: false, hasDefault: true, primaryKey: false });
}

export function parseSchemaTables(path: string, text: string): ParsedSchema | null {
  const schema: ParsedSchema = { tables: new Map(), created: new Set() };
  for (const statement of extractSqlStatements(path, text)) {
    const sql = stripSqlComments(statement.sql).trim();
    const create = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/i.exec(sql);
    if (create) {
      const result = createTableFromStatement(sql, create[0].length, schema);
      if (result === null) return null;
      continue;
    }
    const alter = /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?/i.exec(sql);
    if (alter) {
      const ref = parseTableRefAt(sql, alter[0].length);
      if (!ref) return null;
      const key = tableKey(ref.qualifier, ref.name);
      let table = schema.tables.get(key);
      if (!table) {
        table = { qualifier: ref.qualifier, name: ref.name, columns: new Map() };
        schema.tables.set(key, table);
      }
      const remainder = sql.slice(ref.endIndex).trim();
      for (const action of splitSqlTopLevel(remainder, ",")) {
        if (action.length > 0) applyAlterAction(table, action);
      }
      continue;
    }
    const dropped = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?/i.exec(sql);
    if (dropped) {
      const ref = parseTableRefAt(sql, dropped[0].length);
      if (!ref) return null;
      const key = tableKey(ref.qualifier, ref.name);
      schema.tables.delete(key);
      schema.created.delete(key);
    }
  }
  return schema;
}

export function diffSchemaTables(path: string, beforeText: string, afterText: string): SqlSchemaDelta[] | null {
  const before = parseSchemaTables(path, beforeText);
  const after = parseSchemaTables(path, afterText);
  if (!before || !after) return null;
  const deltas: SqlSchemaDelta[] = [];
  for (const [key, beforeTable] of before.tables) {
    const displayName = tableKey(beforeTable.qualifier, beforeTable.name);
    const afterTable = after.tables.get(key);
    if (!afterTable) {
      if (!before.created.has(key)) continue;
      deltas.push({
        qualifier: beforeTable.qualifier,
        name: beforeTable.name,
        displayName,
        tableRemoved: true,
        removedColumns: [],
        addedRequiredColumns: [],
      });
      continue;
    }
    const removedColumns = [...beforeTable.columns.keys()].filter((column) => !afterTable.columns.has(column)).sort();
    const addedRequiredColumns = [...afterTable.columns.entries()]
      .filter(
        ([column, definition]) =>
          !beforeTable.columns.has(column) && definition.notNull && !definition.hasDefault && !definition.primaryKey,
      )
      .map(([column]) => column)
      .sort();
    if (removedColumns.length === 0 && addedRequiredColumns.length === 0) continue;
    deltas.push({
      qualifier: beforeTable.qualifier,
      name: beforeTable.name,
      displayName,
      tableRemoved: false,
      removedColumns,
      addedRequiredColumns,
    });
  }
  return deltas.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

function parseInsert(sql: string, line: number): ParsedQuery | null {
  const match = /^INSERT\s+(?:OR\s+\w+\s+)?INTO\s+/i.exec(sql);
  if (!match) return null;
  const parsed = parseRefWithAlias(sql, match[0].length);
  if (!parsed) return null;
  const cursor = skipSpaces(sql, parsed.endIndex);
  let insertColumns: string[] | null = null;
  if (sql[cursor] === "(") {
    const balanced = balancedSqlParen(sql, cursor);
    if (!balanced) return null;
    insertColumns = splitSqlTopLevel(balanced.inner, ",")
      .map((part) => part.trim().replace(/^["'`]|["'`]$/g, "").toLowerCase())
      .filter((name) => name.length > 0);
  }
  return { kind: "insert", line, sql, refs: [parsed.ref], target: parsed.ref, insertColumns };
}

function parseSelect(sql: string, line: number): ParsedQuery | null {
  const from = /\bFROM\s+/i.exec(sql);
  if (!from) return null;
  const refs: QueryTable[] = [];
  let cursor = from.index + from[0].length;
  const first = parseRefWithAlias(sql, cursor);
  if (!first) return null;
  refs.push(first.ref);
  cursor = skipSpaces(sql, first.endIndex);
  while (sql[cursor] === ",") {
    const next = parseRefWithAlias(sql, cursor + 1);
    if (!next) return null;
    refs.push(next.ref);
    cursor = skipSpaces(sql, next.endIndex);
  }
  for (const join of sql.matchAll(/\bJOIN\s+/gi)) {
    const parsed = parseRefWithAlias(sql, join.index + join[0].length);
    if (!parsed) return null;
    refs.push(parsed.ref);
  }
  return { kind: "select", line, sql, refs, target: null, insertColumns: null };
}

function parseUpdate(sql: string, line: number): ParsedQuery | null {
  const match = /^UPDATE\s+/i.exec(sql);
  if (!match) return null;
  const parsed = parseRefWithAlias(sql, match[0].length);
  if (!parsed) return null;
  return { kind: "update", line, sql, refs: [parsed.ref], target: parsed.ref, insertColumns: null };
}

function parseDelete(sql: string, line: number): ParsedQuery | null {
  const match = /^DELETE\s+FROM\s+/i.exec(sql);
  if (!match) return null;
  const parsed = parseRefWithAlias(sql, match[0].length);
  if (!parsed) return null;
  return { kind: "delete", line, sql, refs: [parsed.ref], target: parsed.ref, insertColumns: null };
}

function parseQueryStatement(statement: { sql: string; line: number }): ParsedQuery | null {
  const sql = stripSqlComments(statement.sql).trim();
  if (!/^(?:SELECT|INSERT|UPDATE|DELETE)\b/i.test(sql)) return null;
  if (/\(\s*(?:SELECT|WITH)\b/i.test(sql)) return null;
  if (/^SELECT\b/i.test(sql)) return parseSelect(sql, statement.line);
  if (/^INSERT\b/i.test(sql)) return parseInsert(sql, statement.line);
  if (/^UPDATE\b/i.test(sql)) return parseUpdate(sql, statement.line);
  return parseDelete(sql, statement.line);
}

function refMatchesDelta(ref: QueryTable, delta: SqlSchemaDelta): boolean {
  return ref.name === delta.name && (ref.qualifier ?? null) === (delta.qualifier ?? null);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function firstRemovedReference(
  query: ParsedQuery,
  matchedRefs: readonly QueryTable[],
  removedColumns: readonly string[],
): { field: string; line: number } | null {
  const blanked = blankSqlSingleQuotedStrings(query.sql);
  const singleTable = query.refs.length === 1;
  for (const column of removedColumns) {
    if (singleTable) {
      const match = new RegExp(`\\b${escapeRegExp(column)}\\b`, "i").exec(blanked);
      if (match) return { field: column, line: query.line + countNewlines(blanked.slice(0, match.index)) };
      continue;
    }
    const aliases = new Set(matchedRefs.flatMap((ref) => ref.aliases.map((alias) => alias.toLowerCase())));
    for (const match of blanked.matchAll(/\b([A-Za-z_][A-Za-z0-9_$]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_$]*)\b/g)) {
      if (match[2].toLowerCase() !== column) continue;
      if (!aliases.has(match[1].toLowerCase())) continue;
      return { field: column, line: query.line + countNewlines(blanked.slice(0, match.index)) };
    }
  }
  return null;
}

export function findQueryDependencies(path: string, text: string, deltas: readonly SqlSchemaDelta[]): QueryDependency[] {
  const dependencies: QueryDependency[] = [];
  for (const statement of extractSqlStatements(path, text)) {
    const query = parseQueryStatement(statement);
    if (!query) continue;
    for (const delta of deltas) {
      if (!isSafeSqlIdentifier(delta.name)) continue;
      if (delta.qualifier && !isSafeSqlIdentifier(delta.qualifier)) continue;
      const matchedRefs = query.refs.filter((ref) => refMatchesDelta(ref, delta));
      if (matchedRefs.length === 0) continue;
      if (delta.tableRemoved) {
        dependencies.push({ kind: "dropped-table", table: delta.displayName, line: query.line });
        continue;
      }
      const removed = firstRemovedReference(query, matchedRefs, delta.removedColumns);
      if (removed) {
        dependencies.push({ kind: "removed-column", table: delta.displayName, field: removed.field, line: removed.line });
        continue;
      }
      if (query.kind !== "insert" || delta.addedRequiredColumns.length === 0) continue;
      if (!query.target || !refMatchesDelta(query.target, delta)) continue;
      const written = query.insertColumns ? new Set(query.insertColumns) : null;
      const missing = delta.addedRequiredColumns.filter((column) => !written || !written.has(column));
      if (missing.length === 0) continue;
      dependencies.push({ kind: "added-required", table: delta.displayName, field: missing[0], line: query.line });
    }
  }
  return dependencies.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind) || (a.field ?? "").localeCompare(b.field ?? ""));
}
