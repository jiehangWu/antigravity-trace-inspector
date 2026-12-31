import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  getBrainDir,
  getStepDetail,
  listTraces,
  parseTrace,
  searchTraces,
  type ParsedTrace,
  type TraceSummary,
} from "./trace-parser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = "ui://trace-inspector/app.html";
const APP_MIME_TYPE = "text/html;profile=mcp-app";

const PANE_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      {
        type: "aux_pane",
        title: "Trace Inspector",
        hideFloatingComposer: true,
      },
      {
        type: "global",
        title: "Trace Inspector",
      },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] },
};

function resolveAppHtmlPath(): string {
  if (process.env.TRACE_INSPECTOR_APP_HTML) {
    return process.env.TRACE_INSPECTOR_APP_HTML;
  }
  const candidates = [
    path.join(__dirname, "app.html"),
    path.join(__dirname, "..", "dist", "app.html"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function fmtDur(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (min < 60) return `${min}m ${remSec}s`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr}h ${remMin}m`;
}

function fmtTok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function buildCompactOpenPayload(
  traces: TraceSummary[],
  totalFound: number,
  brainDir: string,
  activeTrace: ParsedTrace | null,
  initialStepIndex: number | null,
  initialFilter: string | null,
  initialSearch: string | null,
): Record<string, unknown> {
  // Keep trajectory CallToolResult safely well below the 1 MiB host cap.
  let safeTrace = activeTrace;
  if (safeTrace) {
    const testJson = JSON.stringify(safeTrace);
    if (testJson.length > 420_000) {
      safeTrace = {
        ...safeTrace,
        steps: safeTrace.steps.slice(-220),
        stepsTruncated: true,
      };
    }
  }
  return {
    traces,
    totalFound,
    brainDir,
    activeTrace: safeTrace,
    initialStepIndex,
    initialFilter,
    initialSearch,
    fetchedAt: new Date().toISOString(),
  };
}

function formatTraceSummaryText(trace: ParsedTrace): string {
  const s = trace.summary;
  const lines: string[] = [
    `# Trace: ${s.title}`,
    `- **Conversation ID**: \`${s.conversationId}\``,
    `- **Steps**: ${s.stepCount} (${s.turnCount} turns, ${s.llmCallCount} LLM calls, ${s.toolCallCount} tool calls, ${s.errorCount} errors${s.subagentCount > 0 ? `, ${s.subagentCount} subagents` : ""})`,
    `- **Tokens**: ${fmtTok(s.totalTokens)} total (${fmtTok(s.totalInputTokens)} input, ${fmtTok(s.totalCacheReadTokens)} cached [${s.cacheHitRate}% hit rate], ${fmtTok(s.totalOutputTokens)} output)`,
    `- **Active Duration**: ${fmtDur(s.activeDurationMs)} (wall span: ${fmtDur(s.durationMs)})`,
    `- **Models**: ${s.models.length > 0 ? s.models.join(", ") : "unknown"}`,
  ];

  if (trace.toolStats.length > 0) {
    lines.push("", "## Top Tools");
    for (const t of trace.toolStats.slice(0, 8)) {
      lines.push(
        `- \`${t.name}\`: ${t.count}x, total ${fmtDur(t.totalDurationMs)} (avg ${fmtDur(t.avgDurationMs)}, max ${fmtDur(t.maxDurationMs)})${t.errorCount > 0 ? `, **${t.errorCount} errors**` : ""}`,
      );
    }
  }

  if (trace.errorSteps.length > 0) {
    lines.push("", "## Errors");
    for (const e of trace.errorSteps.slice(0, 10)) {
      lines.push(
        `- Step #${e.stepIndex} (\`${e.label}\`${e.exitCode !== null ? `, exit ${e.exitCode}` : ""}): ${e.errorPreview}`,
      );
    }
  }

  if (trace.subagents.length > 0) {
    lines.push("", "## Linked Subagents");
    for (const sub of trace.subagents) {
      lines.push(
        `- \`${sub.conversationId}\` (${sub.typeName ?? "subagent"}${sub.role ? ` / ${sub.role}` : ""}): ${sub.stepCount} steps, ${fmtTok(sub.totalTokens)} tokens, ${sub.errorCount} errors`,
      );
    }
  }

  return lines.join("\n");
}

const server = new McpServer(
  {
    name: "trace-inspector",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  },
);

// 1. Register the self-contained MCP App HTML resource
server.registerResource(
  "Trace Inspector App",
  APP_URI,
  {
    title: "Antigravity Trace Inspector",
    description:
      "Interactive trace waterfall, token analytics, and step inspector for Antigravity agent conversations.",
    mimeType: APP_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = resolveAppHtmlPath();
    const html = await fsp.readFile(htmlPath, "utf8");
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: APP_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

// 2. Primary UI entrypoint tool (Side Pane + Sidebar + Model callable)
server.registerTool(
  "open_trace_inspector",
  {
    title: "Trace Inspector",
    description:
      "Open the interactive Antigravity Trace Inspector UI in the side pane (or sidebar). Optionally focus a specific conversation_id, step_index, filter, or search query. Safe to call with empty arguments {} to inspect the most recent conversation.",
    inputSchema: {
      conversation_id: z
        .string()
        .optional()
        .describe(
          "Conversation UUID to open. Defaults to the most recently updated conversation.",
        ),
      step_index: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Optional step_index to select and inspect immediately."),
      filter: z
        .enum(["all", "user", "llm", "tool", "error", "subagent", "checkpoint"])
        .optional()
        .describe("Optional initial step kind filter."),
      search: z
        .string()
        .optional()
        .describe("Optional initial search filter inside the trace."),
    },
    _meta: PANE_META,
  },
  async (args) => {
    const listed = await listTraces({ limit: 60, sortBy: "recent" });
    const targetId =
      args?.conversation_id ||
      listed.traces[0]?.conversationId ||
      null;

    let activeTrace: ParsedTrace | null = null;
    if (targetId) {
      try {
        activeTrace = await parseTrace(targetId, { maxSteps: 600 });
      } catch {
        activeTrace = null;
      }
    }

    const structured = buildCompactOpenPayload(
      listed.traces,
      listed.totalFound,
      listed.brainDir,
      activeTrace,
      args?.step_index ?? null,
      args?.filter ?? null,
      args?.search ?? null,
    );

    const textSummary = activeTrace
      ? `Opened Trace Inspector (${listed.totalFound} local traces found).\n\n${formatTraceSummaryText(activeTrace)}`
      : `Opened Trace Inspector. Found ${listed.totalFound} local conversation traces in ${listed.brainDir}.`;

    return {
      content: [{ type: "text", text: textSummary }],
      structuredContent: structured,
    };
  },
);

// 3. Model-callable tool: list_traces
server.registerTool(
  "list_traces",
  {
    title: "List Conversation Traces",
    description:
      "List Antigravity agent conversation traces from local brain logs with token usage, step counts, tool call counts, error counts, active duration, and models used.",
    inputSchema: {
      query: z
        .string()
        .optional()
        .describe("Optional text filter on conversation ID, title, prompt, model, or tags."),
      only_errors: z
        .boolean()
        .optional()
        .describe("If true, only return traces that contain at least one error step."),
      sort_by: z
        .enum(["recent", "tokens", "errors", "duration", "steps"])
        .optional()
        .describe("Sort order (default: recent)."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe("Maximum traces to return (default: 30, max: 200)."),
    },
  },
  async (args) => {
    const result = await listTraces({
      query: args?.query,
      onlyErrors: args?.only_errors,
      sortBy: args?.sort_by ?? "recent",
      limit: args?.limit ?? 30,
    });

    const lines = [
      `Found ${result.totalFound} local Antigravity traces (showing ${result.traces.length}):`,
      "",
    ];
    for (const t of result.traces) {
      const errBadge = t.errorCount > 0 ? ` | ${t.errorCount} err` : "";
      const liveBadge = t.isLive ? " [LIVE]" : "";
      lines.push(
        `- **${t.title}**${liveBadge} (\`${t.conversationId}\`) — ${t.stepCount} steps, ${t.toolCallCount} tools, ${fmtTok(t.totalTokens)} tok (${t.cacheHitRate}% cache), ${fmtDur(t.activeDurationMs)}${errBadge}`,
      );
    }

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: {
        traces: result.traces,
        totalFound: result.totalFound,
        brainDir: result.brainDir,
      },
    };
  },
);

// 4. Model-callable tool: inspect_trace
server.registerTool(
  "inspect_trace",
  {
    title: "Inspect Trace Summary & Timeline",
    description:
      "Parse and summarize a specific Antigravity conversation trace: turn-by-turn metrics, token & cache hit rate breakdown, tool latency stats, slowest steps, errors, linked subagents, and compact step timeline.",
    inputSchema: {
      conversation_id: z
        .string()
        .describe("Conversation UUID to inspect (use list_traces to find IDs)."),
      only_errors: z
        .boolean()
        .optional()
        .describe("If true, only include error steps in the timeline."),
      tool_name: z
        .string()
        .optional()
        .describe("Optional tool name filter (e.g. run_command, read_file)."),
      kinds: z
        .array(z.string())
        .optional()
        .describe("Optional step kinds filter: user, llm, tool, subagent, error, checkpoint, system."),
      offset: z.number().int().min(0).optional().describe("Step pagination offset."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(300)
        .optional()
        .describe("Max timeline steps to include (default: 100)."),
    },
  },
  async (args) => {
    const trace = await parseTrace(args.conversation_id, {
      onlyErrors: args.only_errors,
      toolName: args.tool_name,
      kinds: args.kinds,
      offset: args.offset ?? 0,
      maxSteps: args.limit ?? 100,
    });

    const lines = [formatTraceSummaryText(trace), "", "## Timeline"];
    for (const st of trace.steps) {
      const dur = st.durationMs !== null ? ` (${fmtDur(st.durationMs)})` : "";
      const tok =
        st.inputTokens + st.cacheReadTokens + st.outputTokens > 0
          ? ` [${fmtTok(st.inputTokens)} in / ${fmtTok(st.cacheReadTokens)} cache / ${fmtTok(st.outputTokens)} out]`
          : "";
      const err = st.isError ? " **[ERROR]**" : "";
      lines.push(
        `- #${st.stepIndex} [T${st.turnIndex + 1} · ${st.kind}] **${st.label}**${dur}${tok}${err}: ${st.subtitle}`,
      );
    }
    if (trace.stepsTruncated) {
      lines.push(
        "",
        `*(Showing ${trace.steps.length} of ${trace.totalStepsCount} matching steps. Pass \`offset\` to paginate.)*`,
      );
    }

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: trace as unknown as Record<string, unknown>,
    };
  },
);

// 5. Model-callable tool: get_trace_step
server.registerTool(
  "get_trace_step",
  {
    title: "Get Full Trace Step Detail",
    description:
      "Read full untruncated details (thinking, prompt, response, tool call arguments, tool output, exit code, error, timestamps) for a specific step_index from transcript_full.jsonl.",
    inputSchema: {
      conversation_id: z.string().describe("Conversation UUID."),
      step_index: z.number().int().min(0).describe("Step index to read."),
      max_chars: z
        .number()
        .int()
        .min(1000)
        .max(200_000)
        .optional()
        .describe("Maximum content characters to return (default: 40000)."),
      offset: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Character offset into step content for paging large outputs."),
    },
  },
  async (args) => {
    const detail = await getStepDetail(args.conversation_id, args.step_index, {
      maxChars: args.max_chars ?? 40_000,
      offset: args.offset ?? 0,
    });

    const parts: string[] = [
      `# Step #${detail.stepIndex} (${detail.rawType}${detail.toolName ? ` · ${detail.toolName}` : ""})`,
      `- **Status**: ${detail.status}${detail.exitCode !== null ? ` (exit code ${detail.exitCode})` : ""}${detail.durationMs !== null ? ` | **Duration**: ${fmtDur(detail.durationMs)}` : ""}`,
      `- **Source**: ${detail.sourceFile}${detail.model ? ` | **Model**: ${detail.model}` : ""}`,
    ];
    if (detail.inputTokens + detail.cacheReadTokens + detail.outputTokens > 0) {
      parts.push(
        `- **Tokens**: ${detail.inputTokens} input, ${detail.cacheReadTokens} cache read, ${detail.outputTokens} output`,
      );
    }
    if (detail.errorText) {
      parts.push("", "## Error", detail.errorText);
    }
    if (detail.thinking) {
      parts.push("", "## Thinking", detail.thinking);
    }
    if (detail.toolArgs) {
      parts.push(
        "",
        "## Tool Arguments",
        "```json\n" + JSON.stringify(detail.toolArgs, null, 2) + "\n```",
      );
    }
    if (detail.toolCalls.length > 0) {
      parts.push("", "## Tool Calls");
      for (const tc of detail.toolCalls) {
        parts.push(
          `- \`${tc.name}\` → step #${tc.resultStepIndex ?? "?"}${tc.durationMs !== null ? ` (${fmtDur(tc.durationMs)})` : ""}${tc.isError ? " [ERROR]" : ""}\n\`\`\`json\n${JSON.stringify(tc.args, null, 2)}\n\`\`\``,
        );
      }
    }
    if (detail.content) {
      parts.push(
        "",
        `## Content (${detail.contentOffset}..${detail.contentOffset + detail.content.length} of ${detail.contentTotalLength} chars)`,
        detail.content,
      );
    }

    return {
      content: [{ type: "text", text: parts.join("\n") }],
      structuredContent: detail as unknown as Record<string, unknown>,
    };
  },
);

// 6. Model-callable tool: search_traces
server.registerTool(
  "search_traces",
  {
    title: "Search Conversation Traces",
    description:
      "Search across Antigravity conversation traces (or within a single conversation_id) for text or regex matches across prompts, thinking, tool calls, outputs, and errors.",
    inputSchema: {
      query: z.string().min(1).describe("Search substring or regex pattern."),
      conversation_id: z
        .string()
        .optional()
        .describe("Optional conversation UUID to restrict search to one trace."),
      regex: z
        .boolean()
        .optional()
        .describe("Treat query as a case-insensitive regular expression."),
      use_full_transcript: z
        .boolean()
        .optional()
        .describe("Search untruncated transcript_full.jsonl (default: false for multi-trace, true for single trace)."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe("Max matches to return (default: 40)."),
    },
  },
  async (args) => {
    const res = await searchTraces({
      query: args.query,
      conversationId: args.conversation_id,
      regex: args.regex,
      limit: args.limit ?? 40,
      useFullTranscript:
        args.use_full_transcript ?? Boolean(args.conversation_id),
    });

    const lines = [
      `Found ${res.matches.length} match(es) across ${res.totalScannedTraces} trace(s) for \`${args.query}\`:`,
      "",
    ];
    for (const m of res.matches) {
      lines.push(
        `- \`${m.conversationId.slice(0, 8)}\` #${m.stepIndex} [${m.label} · ${m.field}]${m.isError ? " [ERR]" : ""}: ${m.snippet}`,
      );
    }

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: res as unknown as Record<string, unknown>,
    };
  },
);

// ============================================================================
// App-Only Tools (hidden from model, fast data fetching for the UI iframe)
// ============================================================================

server.registerTool(
  "app_list_traces",
  {
    title: "App List Traces",
    description: "App-only: list and filter local traces for the UI sidebar.",
    inputSchema: {
      query: z.string().optional(),
      onlyErrors: z.boolean().optional(),
      sortBy: z
        .enum(["recent", "tokens", "errors", "duration", "steps"])
        .optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const result = await listTraces({
      query: args?.query,
      onlyErrors: args?.onlyErrors,
      sortBy: args?.sortBy ?? "recent",
      limit: args?.limit ?? 100,
    });
    return {
      content: [{ type: "text", text: `${result.totalFound} traces` }],
      structuredContent: result as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  "app_get_trace",
  {
    title: "App Get Trace",
    description:
      "App-only: load complete parsed trace timeline, turns, analytics, and subagents.",
    inputSchema: {
      conversationId: z.string(),
      maxSteps: z.number().int().min(1).max(5000).optional(),
      offset: z.number().int().min(0).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const trace = await parseTrace(args.conversationId, {
      maxSteps: args.maxSteps ?? 2000,
      offset: args.offset ?? 0,
    });
    return {
      content: [
        {
          type: "text",
          text: `${trace.summary.title} (${trace.summary.stepCount} steps)`,
        },
      ],
      structuredContent: trace as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  "app_get_step_detail",
  {
    title: "App Get Step Detail",
    description:
      "App-only: fetch full untruncated step detail from transcript_full.jsonl.",
    inputSchema: {
      conversationId: z.string(),
      stepIndex: z.number().int().min(0),
      maxChars: z.number().int().min(1000).max(250_000).optional(),
      offset: z.number().int().min(0).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const detail = await getStepDetail(args.conversationId, args.stepIndex, {
      maxChars: args.maxChars ?? 80_000,
      offset: args.offset ?? 0,
    });
    return {
      content: [{ type: "text", text: `Step #${detail.stepIndex}` }],
      structuredContent: detail as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  "app_search_in_trace",
  {
    title: "App Search In Trace",
    description:
      "App-only: search inside a single trace (reads transcript_full.jsonl).",
    inputSchema: {
      conversationId: z.string(),
      query: z.string(),
      regex: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = await searchTraces({
      conversationId: args.conversationId,
      query: args.query,
      regex: args.regex,
      limit: args.limit ?? 100,
      useFullTranscript: true,
    });
    return {
      content: [{ type: "text", text: `${res.matches.length} matches` }],
      structuredContent: res as unknown as Record<string, unknown>,
    };
  },
);

server.registerTool(
  "app_read_step_output_file",
  {
    title: "App Read Step Output File",
    description:
      "App-only: read spilled output file at .system_generated/steps/<stepIndex>/output.txt.",
    inputSchema: {
      conversationId: z.string(),
      stepIndex: z.number().int().min(0),
      offset: z.number().int().min(0).optional(),
      maxChars: z.number().int().min(1000).max(250_000).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    if (
      !args.conversationId ||
      args.conversationId.includes("/") ||
      args.conversationId.includes("\\") ||
      args.conversationId.includes("..")
    ) {
      throw new Error("Invalid conversationId");
    }
    const outputPath = path.join(
      getBrainDir(),
      args.conversationId,
      ".system_generated",
      "steps",
      String(args.stepIndex),
      "output.txt",
    );
    const raw = await fsp.readFile(outputPath, "utf8");
    const offset = Math.max(0, args.offset ?? 0);
    const maxChars = Math.max(1000, Math.min(args.maxChars ?? 80_000, 250_000));
    const slice = raw.slice(offset, offset + maxChars);
    return {
      content: [{ type: "text", text: `${slice.length} chars` }],
      structuredContent: {
        path: outputPath,
        content: slice,
        offset,
        totalLength: raw.length,
        hasMore: offset + slice.length < raw.length,
      },
    };
  },
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("[trace-inspector] fatal error:", err);
  process.exit(1);
});
