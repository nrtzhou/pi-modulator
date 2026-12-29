// Shared bounded source scanning for E19/E20 (independent implementation).
// Comments and string literals are masked with spaces while keeping offsets,
// so structural braces and direct declarations can be scanned without echoing
// source text or treating examples as code.

export type MobileSourceLanguage = "kotlin" | "swift";

export function maskMobileCode(text: string, language: MobileSourceLanguage): string {
  const chars = text.split("");
  const length = text.length;
  const blank = (start: number, end: number) => {
    for (let index = start; index < end && index < length; index += 1) {
      if (chars[index] !== "\n" && chars[index] !== "\r") chars[index] = " ";
    }
  };
  let index = 0;
  while (index < length) {
    if (text.startsWith("//", index)) {
      let end = text.indexOf("\n", index + 2);
      if (end < 0) end = length;
      blank(index, end);
      index = end;
      continue;
    }
    if (text.startsWith("/*", index)) {
      let depth = 1;
      blank(index, index + 2);
      index += 2;
      while (index < length && depth > 0) {
        if (text.startsWith("/*", index)) {
          depth += 1;
          blank(index, index + 2);
          index += 2;
        } else if (text.startsWith("*/", index)) {
          depth -= 1;
          blank(index, index + 2);
          index += 2;
        } else {
          blank(index, index + 1);
          index += 1;
        }
      }
      continue;
    }
    if (language === "swift" && text[index] === "#") {
      let hashes = 0;
      while (text[index + hashes] === "#") hashes += 1;
      const quoteIndex = index + hashes;
      if (text[quoteIndex] === '"') {
        let delimiter: string;
        let contentStart: number;
        if (text.startsWith('"""', quoteIndex)) {
          delimiter = `"""${"#".repeat(hashes)}`;
          contentStart = quoteIndex + 3;
        } else {
          delimiter = `"${"#".repeat(hashes)}`;
          contentStart = quoteIndex + 1;
        }
        const end = text.indexOf(delimiter, contentStart);
        const stop = end < 0 ? length : end + delimiter.length;
        blank(index, stop);
        index = stop;
        continue;
      }
    }
    if (text.startsWith('"""', index)) {
      blank(index, index + 3);
      index += 3;
      while (index < length) {
        if (text.startsWith('"""', index)) {
          blank(index, index + 3);
          index += 3;
          break;
        }
        blank(index, index + 1);
        index += 1;
      }
      continue;
    }
    if (text[index] === '"') {
      blank(index, index + 1);
      index += 1;
      while (index < length) {
        if (text[index] === "\\") {
          blank(index, Math.min(index + 2, length));
          index += 2;
          continue;
        }
        if (text[index] === '"') {
          blank(index, index + 1);
          index += 1;
          break;
        }
        blank(index, index + 1);
        index += 1;
      }
      continue;
    }
    if (language === "kotlin" && text[index] === "'") {
      blank(index, index + 1);
      index += 1;
      while (index < length) {
        if (text[index] === "\\") {
          blank(index, Math.min(index + 2, length));
          index += 2;
          continue;
        }
        if (text[index] === "'") {
          blank(index, index + 1);
          index += 1;
          break;
        }
        if (text[index] === "\n") break;
        blank(index, index + 1);
        index += 1;
      }
      continue;
    }
    index += 1;
  }
  return chars.join("");
}

export function findMatchingBrace(code: string, openIndex: number): number {
  let depth = 0;
  for (let index = openIndex; index < code.length; index += 1) {
    const char = code[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

export function directBodySegments(code: string, bodyStart: number, bodyEnd: number): string[] {
  const segments: string[] = [];
  let segmentStart = bodyStart + 1;
  let depth = 1;
  for (let index = bodyStart + 1; index < bodyEnd; index += 1) {
    const char = code[index];
    if (char === "{") {
      if (depth === 1) segments.push(code.slice(segmentStart, index));
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 1) segmentStart = index + 1;
    }
  }
  if (depth === 1) segments.push(code.slice(segmentStart, bodyEnd));
  return segments;
}

export function countPatternInSegments(segments: string[], pattern: RegExp): number {
  let count = 0;
  for (const segment of segments) {
    const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
    const matcher = new RegExp(pattern.source, flags);
    while (matcher.exec(segment)) count += 1;
  }
  return count;
}
