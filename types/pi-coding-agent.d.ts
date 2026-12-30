declare module "@earendil-works/pi-coding-agent" {
  export interface ToolSourceInfo {
    source?: string;
    path?: string;
    scope?: string;
    origin?: string;
    [key: string]: unknown;
  }

  export interface ToolInfo {
    name: string;
    description?: string;
    parameters?: unknown;
    sourceInfo?: ToolSourceInfo;
    [key: string]: unknown;
  }

  export interface SessionMessage {
    role?: string;
    content?: unknown;
    toolCallId?: string;
    toolName?: string;
    isError?: boolean;
    durationMs?: number;
    [key: string]: unknown;
  }

  export interface ContextEditReplacement {
    content?: unknown;
    [key: string]: unknown;
  }

  export interface SessionEntry {
    type: string;
    id: string;
    parentId: string | null;
    timestamp?: string;
    message?: SessionMessage;
    targetId?: string;
    replacement?: ContextEditReplacement | null;
    provider?: string;
    modelId?: string;
    [key: string]: unknown;
  }

  export interface ContextEntry {
    sourceEntry: SessionEntry;
    messages: SessionMessage[];
    [key: string]: unknown;
  }

  export interface SessionManager {
    getCwd(): string;
    getSessionId(): string;
    getEntries(): SessionEntry[];
    getBranch(): SessionEntry[];
    getEntry(id: string): SessionEntry | undefined;
    getLeafId(): string | null;
    [key: string]: unknown;
  }

  export interface ExtensionUI {
    setStatus(key: string, text: string | undefined): void;
    notify(message: string, level?: string): void;
    [key: string]: unknown;
  }

  export interface ExtensionContext {
    cwd: string;
    mode: string;
    hasUI: boolean;
    ui: ExtensionUI;
    isProjectTrusted(): boolean;
    signal?: { aborted?: boolean };
    model?: { provider?: string; id?: string; modelId?: string };
    sessionManager: SessionManager;
    [key: string]: unknown;
  }

  export interface CommandOptions {
    description?: string;
    handler(args: string, ctx: ExtensionContext): Promise<void> | void;
    [key: string]: unknown;
  }

  export interface ExtensionAPI {
    on(event: string, handler: (event: any, ctx: ExtensionContext) => any): void;
    getAllTools(): ToolInfo[];
    registerCommand(name: string, options: CommandOptions): void;
    [key: string]: unknown;
  }
}
