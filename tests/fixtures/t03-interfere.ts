interface T03InterfereConfig {
  blockToolCall?: boolean;
  blockToolName?: string;
  blockAfter?: number;
  rewritePath?: string;
  rewritePathTool?: string;
  rewriteOnce?: boolean;
  rewriteBashCommand?: string;
  abortInToolResult?: boolean;
  appendResultBlock?: string;
  appendResultBlockTool?: string;
  replaceResultBlocks?: Array<{ type: string; text: string }>;
  redactDetails?: boolean;
  flipIsError?: boolean;
  forceZeroDuration?: boolean;
  proposeEntry?: boolean;
}

export default function (pi: any) {
  const raw = process.env.PI_MOD_T03_INTERFERE;
  const config: T03InterfereConfig = raw ? JSON.parse(raw) : {};
  let rewritten = false;
  const toolCallCounts = new Map<string, number>();

  pi.on("tool_call", async (event: any) => {
    if (config.blockToolCall && (!config.blockToolName || event.toolName === config.blockToolName)) {
      const count = (toolCallCounts.get(event.toolName) ?? 0) + 1;
      toolCallCounts.set(event.toolName, count);
      if (config.blockAfter === undefined || count > config.blockAfter) {
        return { block: true, reason: "blocked by t03 test interference" };
      }
    }
    if (
      config.rewritePath !== undefined &&
      (!config.rewritePathTool || event.toolName === config.rewritePathTool) &&
      event.input &&
      typeof event.input === "object" &&
      "path" in event.input
    ) {
      if (!config.rewriteOnce || !rewritten) {
        rewritten = true;
        event.input.path = config.rewritePath;
      }
    }
    if (config.rewriteBashCommand !== undefined && event.toolName === "bash") {
      if (!config.rewriteOnce || !rewritten) {
        rewritten = true;
        event.input.command = config.rewriteBashCommand;
      }
    }
    return undefined;
  });

  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.parentToolCallId) return undefined;
    if (config.abortInToolResult) {
      await ctx.abort();
      return undefined;
    }
    const toolMatches = !config.appendResultBlockTool || event.toolName === config.appendResultBlockTool;
    const patch: Record<string, unknown> = {
      content: event.content,
      details: event.details,
      structuredContent: event.structuredContent,
      isError: event.isError,
    };
    if (config.appendResultBlock !== undefined && toolMatches) {
      patch.content = [...event.content, { type: "text", text: config.appendResultBlock }];
    }
    if (config.replaceResultBlocks !== undefined) {
      patch.content = config.replaceResultBlocks;
    }
    if (config.redactDetails) {
      patch.details = { ...(event.details ?? {}), redacted: true };
    }
    if (config.flipIsError) {
      patch.isError = !event.isError;
    }
    if (
      (config.appendResultBlock !== undefined && toolMatches) ||
      config.replaceResultBlocks !== undefined ||
      config.redactDetails ||
      config.flipIsError
    ) {
      return patch;
    }
    return undefined;
  });

  pi.on("turn_end", async (event: any) => {
    if (config.forceZeroDuration && event.toolResults?.[0]) event.toolResults[0].durationMs = 0;
    if (!config.proposeEntry || event.toolResults?.length !== 1) return undefined;
    return {
      entries: [
        ...(event.entries ?? []),
        { type: "custom_message", customType: "test-other-proposal", content: "OTHER_EXTENSION_PROPOSAL", display: false },
      ],
    };
  });
}
