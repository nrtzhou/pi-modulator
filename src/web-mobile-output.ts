const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;

const NEXT_CLIENT_HOOK_PATTERN =
  /nextjs\.org\/docs\/messages\/react-client-hook-in-server-component\b|You're importing a component that needs.{0,16}\buse(?:State|Effect|Ref|Context|Reducer|LayoutEffect)\b/i;

const EXPO_DEPENDENCY_MISMATCH_PATTERN =
  /^(?:The following packages should be updated for best compatibility with the installed expo version:|[ \t]*[\w@.\/-]{1,96}@[\w.-]+ - expected version: [~^]?\d|[ \t]*✖ Check that packages match versions required by installed Expo SDK)/im;

const FLUTTER_ASYNC_CONTEXT_PATTERN =
  /^[^\r\n]{0,600}\.dart:\d+:\d+[^\r\n]{0,400}(?:•| - )\s*use_build_context_synchronously[ \t]*\r?$/m;

function normalizeAnalyzerOutput(text: unknown): string | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  return text.replace(ANSI_ESCAPE, "").replace(/\r\n?/g, "\n");
}

export function isNextClientHookErrorOutput(text: unknown): boolean {
  const cleaned = normalizeAnalyzerOutput(text);
  return cleaned !== null && NEXT_CLIENT_HOOK_PATTERN.test(cleaned);
}

export function isExpoDependencyMismatchOutput(text: unknown): boolean {
  const cleaned = normalizeAnalyzerOutput(text);
  return cleaned !== null && EXPO_DEPENDENCY_MISMATCH_PATTERN.test(cleaned);
}

export function isFlutterAsyncContextOutput(text: unknown): boolean {
  const cleaned = normalizeAnalyzerOutput(text);
  return cleaned !== null && FLUTTER_ASYNC_CONTEXT_PATTERN.test(cleaned);
}
