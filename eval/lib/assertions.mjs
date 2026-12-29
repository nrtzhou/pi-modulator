import { isDeepStrictEqual } from "node:util";

function numbersClose(actual, expected, tolerance) {
  return (
    typeof actual === "number" &&
    typeof expected === "number" &&
    Math.abs(actual - expected) <= tolerance
  );
}

export function createAssertions() {
  const errors = [];
  let count = 0;
  return {
    errors,
    get count() {
      return count;
    },
    check(condition, message) {
      count += 1;
      if (!condition) errors.push(message);
    },
    checkEqual(actual, expected, message) {
      count += 1;
      if (!isDeepStrictEqual(actual, expected)) {
        errors.push(
          `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
        );
      }
    },
    checkClose(actual, expected, tolerance, message) {
      count += 1;
      if (!numbersClose(actual, expected, tolerance)) {
        errors.push(`${message}: expected ${String(expected)}, got ${JSON.stringify(actual)}`);
      }
    },
  };
}
