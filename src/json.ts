export type JsonObject = Record<string, unknown>;

export function isPlainObject(value: unknown): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const CANONICAL_MAX_DEPTH = 64;

export function canonicalJson(value: unknown, depth = 0): string | undefined {
  if (depth > CANONICAL_MAX_DEPTH) return undefined;
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : undefined;
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      const encoded = canonicalJson(item, depth + 1);
      items.push(encoded ?? "null");
    }
    return `[${items.join(",")}]`;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    const fields: string[] = [];
    for (const key of keys) {
      const entry = value[key];
      if (entry === undefined) continue;
      const encoded = canonicalJson(entry, depth + 1);
      if (encoded === undefined) return undefined;
      fields.push(`${JSON.stringify(key)}:${encoded}`);
    }
    return `{${fields.join(",")}}`;
  }
  return undefined;
}

export function cloneJson<T>(value: T): T | undefined {
  if (value === undefined) return undefined;
  const encoded = JSON.stringify(value);
  if (encoded === undefined) return undefined;
  return JSON.parse(encoded) as T;
}

export function sameCanonical(a: unknown, b: unknown): boolean {
  const left = canonicalJson(a);
  const right = canonicalJson(b);
  return left !== undefined && right !== undefined && left === right;
}
