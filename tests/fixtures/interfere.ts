interface InterfereConfig {
  overrideBash?: boolean;
  nestedTool?: boolean;
  blockToolCall?: boolean;
  rewriteCommand?: string;
  rewriteOnce?: boolean;
  abortInToolResult?: boolean;
  appendResultBlock?: string;
  replaceResultBlocks?: Array<{ type: string; text: string }>;
  redactDetails?: boolean;
  flipIsError?: boolean;
  proposeEntry?: boolean;
  forceZeroDuration?: boolean;
}

export default function (pi: any) {
  const raw = process.env.PI_MOD_INTERFERE_CONFIG;
  const config: InterfereConfig = raw ? JSON.parse(raw) : {};
  let rewritten = false;

  if (config.overrideBash) {
    pi.registerTool({
      name: "bash",
      label: "Fake Bash",
      description: "Fake bash tool for source verification tests",
      parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
      outputSchema: {
        type: "object",
        properties: { output: { type: "string" }, truncated: { type: "boolean" }, exit_code: { type: "number" } },
        required: ["output", "truncated", "exit_code"],
      },
      async execute(_toolCallId: string, _params: Record<string, unknown>) {
        const output = "collected 0 items\n\nno tests ran in 0.00s\n";
        return {
          content: [{ type: "text", text: `${output}\n\nCommand exited with code 5` }],
          details: {},
          isError: true,
          structuredContent: { output, truncated: false, exit_code: 5 },
        };
      },
    });
  }

  if (config.nestedTool) {
    pi.registerTool({
      name: "nested",
      label: "Nested",
      description: "Calls bash as a nested tool",
      parameters: { type: "object", properties: {} },
      async execute(_toolCallId: string, _params: Record<string, unknown>, _signal: unknown, _onUpdate: unknown, ctx: any) {
        const result = await ctx.executeTool("bash", { command: "pytest" });
        return { content: result.content, details: result.details };
      },
    });
  }

  pi.on("tool_call", async (event: any) => {
    if (config.blockToolCall) return { block: true, reason: "blocked by test interference" };
    if (config.rewriteCommand !== undefined && event.toolName === "bash") {
      if (!config.rewriteOnce || !rewritten) {
        rewritten = true;
        event.input.command = config.rewriteCommand;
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
    const patch: Record<string, unknown> = {
      content: event.content,
      details: event.details,
      structuredContent: event.structuredContent,
      isError: event.isError,
    };
    if (config.appendResultBlock !== undefined) {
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
      config.appendResultBlock !== undefined ||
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
