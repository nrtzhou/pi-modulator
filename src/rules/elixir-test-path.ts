import { SOURCE_LABEL } from "../budget.ts";
import { isPlainObject } from "../json.ts";
import { extractMixMissingTestPath, parseMixTestSinglePath } from "../mix-diagnostic.ts";
import type { Candidate, VerifiedTurn } from "../types.ts";

// Upstream ID: elixir / elixir-test-path (independent implementation).
export const ELIXIR_TEST_PATH_HINT =
  `${SOURCE_LABEL} mix test 唯一字面路径与 Mix 报告的未匹配路径一致（文件或相对目录不在当前工程）；请核对所在 Mix 工程与路径后重新运行预期文件。`;

export function evaluateElixirTestPath(result: VerifiedTurn): Candidate | null {
  if (result.toolName !== "bash") return null;
  if (result.isError !== true) return null;
  if (typeof result.exitCode !== "number" || result.exitCode === 0) return null;
  if (typeof result.bashOutput !== "string") return null;
  if (!isPlainObject(result.input) || typeof result.input.command !== "string") return null;
  const parsed = parseMixTestSinglePath(result.input.command);
  if (!parsed) return null;
  const missingPath = extractMixMissingTestPath(result.bashOutput);
  if (missingPath === null || missingPath !== parsed.path) return null;
  return {
    ruleId: "F12",
    upstreamId: "elixir-test-path",
    priority: 50,
    factKey: "F12:elixir-test-path",
    hint: ELIXIR_TEST_PATH_HINT,
  };
}
