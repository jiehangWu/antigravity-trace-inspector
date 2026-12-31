import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const UUID_REGEX =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export interface RawToolCall {
  name: string;
  args?: Record<string, unknown> | string;
}

export interface RawStep {
  step_index: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  content?: string;
  thinking?: string;
  model?: string;
  input_tokens?: number;
  cache_read_tokens?: number;
  output_tokens?: number;
  tool_calls?: RawToolCall[];
  exit_code?: number;
  error?: unknown;
  error_code?: unknown;
  truncated_fields?: string[];
  media?: unknown;
  [key: string]: unknown;
}

export interface ConversationServiceMeta {
  id: string;
  title?: string;
  summary?: string;
  runState?: string;
  updateTime?: string;
  parentConversationId?: string;
  rootConversationId?: string;
  tags?: string[];
}

export interface TraceSummary {
  conversationId: string;
  title: string;
  firstPromptPreview: string;
  createdAt: string | null;
  updatedAt: string | null;
  mtimeMs: number;
  isLive: boolean;
  runState: string | null;
  parentConversationId: string | null;
  rootConversationId: string | null;
  tags: string[];
  stepCount: number;
  turnCount: number;
  llmCallCount: number;
  toolCallCount: number;
  errorCount: number;
  checkpointCount: number;
  subagentCount: number;
  totalInputTokens: number;
  totalCacheReadTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  cacheHitRate: number;
  durationMs: number;
  activeDurationMs: number;
  models: string[];
  transcriptBytes: number;
  hasFullTranscript: boolean;
}

export interface ParsedToolCallRef {
  callIndex: number;
  name: string;
  argsPreview: string;
  filePath: string | null;
  resultStepIndex: number | null;
  durationMs: number | null;
  isError: boolean;
  exitCode: number | null;
}

export interface TraceStepSummary {
  stepIndex: number;
  turnIndex: number;
  kind:
    | "user"
    | "llm"
    | "tool"
    | "subagent"
    | "checkpoint"
    | "system"
    | "error"
    | "other";
  rawType: string;
  source: string;
  status: string;
  createdAt: string | null;
  startMs: number | null;
  endMs: number | null;
  durationMs: number | null;
  turnOffsetMs: number;
  label: string;
  subtitle: string;
  preview: string;
  hasThinking: boolean;
  thinkingPreview: string;
  hasResponse: boolean;
  model: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  toolName: string | null;
  toolArgsPreview: string | null;
  plannerStepIndex: number | null;
  toolCalls: ParsedToolCallRef[];
  exitCode: number | null;
  isError: boolean;
  errorPreview: string | null;
  isTruncated: boolean;
  filePath: string | null;
  linkedConversationIds: string[];
  contentLength: number;
}

export interface TraceTurnSummary {
  turnIndex: number;
  userStepIndex: number | null;
  promptPreview: string;
  startMs: number | null;
  endMs: number | null;
  durationMs: number;
  gapFromPreviousMs: number | null;
  stepCount: number;
  llmCalls: number;
  toolCalls: number;
  errorCount: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  cacheHitRate: number;
}

export interface ToolStat {
  name: string;
  count: number;
  totalDurationMs: number;
  avgDurationMs: number;
  maxDurationMs: number;
  errorCount: number;
}

export interface ModelStat {
  model: string;
  calls: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  cacheHitRate: number;
}

export interface LinkedSubagent {
  conversationId: string;
  role: string | null;
  typeName: string | null;
  spawnedAtStep: number;
  title: string;
  stepCount: number;
  totalTokens: number;
  errorCount: number;
  durationMs: number;
}

export interface ParsedTrace {
  summary: TraceSummary;
  turns: TraceTurnSummary[];
  steps: TraceStepSummary[];
  toolStats: ToolStat[];
  modelStats: ModelStat[];
  slowestSteps: Array<{
    stepIndex: number;
    kind: string;
    label: string;
    durationMs: number;
    turnIndex: number;
  }>;
  errorSteps: Array<{
    stepIndex: number;
    kind: string;
    label: string;
    exitCode: number | null;
    errorPreview: string;
    turnIndex: number;
  }>;
  subagents: LinkedSubagent[];
  stepsTruncated: boolean;
  totalStepsCount: number;
}

export interface StepDetail {
  conversationId: string;
  stepIndex: number;
  sourceFile: "transcript_full.jsonl" | "transcript.jsonl";
  rawType: string;
  source: string;
  status: string;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  model: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  exitCode: number | null;
  isError: boolean;
  errorText: string | null;
  thinking: string | null;
  content: string | null;
  contentTotalLength: number;
  contentOffset: number;
  contentHasMore: boolean;
  userRequestText: string | null;
  toolName: string | null;
  toolArgs: unknown;
  plannerStepIndex: number | null;
  toolCalls: Array<{
    callIndex: number;
    name: string;
    args: unknown;
    filePath: string | null;
    resultStepIndex: number | null;
    resultPreview: string | null;
    exitCode: number | null;
    isError: boolean;
    durationMs: number | null;
  }>;
  filePath: string | null;
  linkedConversationIds: string[];
  stepOutputFile: { path: string; bytes: number } | null;
  rawJson: string;
}

export interface TraceSearchMatch {
  conversationId: string;
  title: string;
  stepIndex: number;
  kind: string;
  label: string;
  field: string;
  snippet: string;
  createdAt: string | null;
  isError: boolean;
}

export function getBrainDir(): string {
  if (process.env.TRACE_INSPECTOR_BRAIN_DIR) {
    return process.env.TRACE_INSPECTOR_BRAIN_DIR;
  }
  const appDataDir =
    process.env.ANTIGRAVITY_APP_DATA_DIR ||
    path.join(os.homedir(), ".gemini", "antigravity");
  return path.join(appDataDir, "brain");
}

function parseTimestampMs(ts: string | undefined | null): number | null {
  if (!ts || typeof ts !== "string") return null;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

function extractUserRequest(content: string | undefined): string {
  if (!content) return "";
  const match = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  const text = match ? match[1] : content;
  return text.replace(/\s+/g, " ").trim();
}

function extractRawUserRequest(content: string | undefined): string | null {
  if (!content) return null;
  const match = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  return match ? match[1].trim() : null;
}

function parseToolContentHeader(content: string | undefined): {
  startedAt: string | null;
  completedAt: string | null;
  startMs: number | null;
  endMs: number | null;
  cleanBody: string;
} {
  if (!content) {
    return {
      startedAt: null,
      completedAt: null,
      startMs: null,
      endMs: null,
      cleanBody: "",
    };
  }
  const match = content.match(
    /^Created At:\s*([^\n\r]+)(?:\r?\nCompleted At:\s*([^\n\r]+))?\r?\n?([\s\S]*)$/,
  );
  if (!match) {
    return {
      startedAt: null,
      completedAt: null,
      startMs: null,
      endMs: null,
      cleanBody: content,
    };
  }
  const startedAt = match[1].trim();
  const completedAt = match[2] ? match[2].trim() : null;
  return {
    startedAt,
    completedAt,
    startMs: parseTimestampMs(startedAt),
    endMs: parseTimestampMs(completedAt),
    cleanBody: match[3] ?? "",
  };
}

function normalizeArgs(rawArgs: unknown): unknown {
  if (!rawArgs) return {};
  if (typeof rawArgs === "string") {
    try {
      return JSON.parse(rawArgs);
    } catch {
      return rawArgs;
    }
  }
  if (typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawArgs as Record<string, unknown>)) {
      if (typeof v === "string") {
        // transcript.jsonl double-encodes JSON values inside args
        const trimmed = v.trim();
        if (
          (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
          (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
          (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
          trimmed === "true" ||
          trimmed === "false" ||
          /^-?\d+(\.\d+)?$/.test(trimmed)
        ) {
          try {
            out[k] = JSON.parse(trimmed);
            continue;
          } catch {
            // keep raw string
          }
        }
      }
      out[k] = v;
    }
    return out;
  }
  return rawArgs;
}

function extractFilePathFromArgs(
  toolName: string | null,
  args: unknown,
): string | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  const rec = args as Record<string, unknown>;
  const candidates = [
    rec.Path,
    rec.path,
    rec.ScriptPath,
    rec.file_path,
    rec.filePath,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.startsWith("/")) {
      return c;
    }
  }
  if (toolName === "run_command" && typeof rec.CommandLine === "string") {
    return null;
  }
  return null;
}

function summarizeToolArgs(toolName: string, args: unknown): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return typeof args === "string" ? truncateStr(args, 140) : "";
  }
  const rec = args as Record<string, unknown>;
  if (toolName === "run_command") {
    const summary =
      typeof rec.toolSummary === "string" ? rec.toolSummary : "";
    const cmd = typeof rec.CommandLine === "string" ? rec.CommandLine : "";
    return truncateStr(summary ? `${summary}: ${cmd}` : cmd, 160);
  }
  if (
    toolName === "read_file" ||
    toolName === "write_file" ||
    toolName === "edit_file"
  ) {
    const p = typeof rec.Path === "string" ? rec.Path : "";
    const range =
      rec.StartLine !== undefined || rec.EndLine !== undefined
        ? ` (L${rec.StartLine ?? 1}-${rec.EndLine ?? "end"})`
        : "";
    return truncateStr(`${p}${range}`, 160);
  }
  if (toolName === "invoke_subagent") {
    const role = typeof rec.Role === "string" ? rec.Role : "";
    const typeName = typeof rec.TypeName === "string" ? rec.TypeName : "";
    const prompt = typeof rec.Prompt === "string" ? rec.Prompt : "";
    return truncateStr(
      `${typeName}${role ? ` (${role})` : ""}: ${prompt}`,
      160,
    );
  }
  if (toolName === "search_web") {
    return truncateStr(String(rec.query ?? ""), 160);
  }
  if (toolName === "update_focus") {
    return truncateStr(String(rec.focus ?? ""), 160);
  }
  if (toolName === "ask_question" && Array.isArray(rec.questions)) {
    const qs = rec.questions
      .map((q) => (q && typeof q === "object" ? (q as Record<string, unknown>).question : ""))
      .filter(Boolean)
      .join(" | ");
    return truncateStr(qs, 160);
  }
  if (toolName === "call_mcp_tool") {
    return truncateStr(`${rec.ServerName ?? ""}.${rec.ToolName ?? ""}`, 160);
  }
  try {
    const compact = JSON.stringify(rec);
    return truncateStr(compact, 160);
  } catch {
    return "";
  }
}

function truncateStr(s: string, maxLen: number): string {
  if (!s) return "";
  const cleaned = s.replace(/\r\n/g, "\n");
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen - 1) + "…";
}

function oneLine(s: string, maxLen: number): string {
  return truncateStr(s.replace(/\s+/g, " ").trim(), maxLen);
}

function isStepError(step: RawStep): boolean {
  if (step.type === "ERROR_MESSAGE") return true;
  if (step.status === "ERROR" || step.status === "INVALID") return true;
  if (step.error !== undefined && step.error !== null && step.error !== "") {
    return true;
  }
  if (
    typeof step.exit_code === "number" &&
    Number.isFinite(step.exit_code) &&
    step.exit_code !== 0
  ) {
    return true;
  }
  return false;
}

function formatErrorValue(step: RawStep): string | null {
  if (step.error !== undefined && step.error !== null && step.error !== "") {
    const errStr =
      typeof step.error === "string"
        ? step.error
        : JSON.stringify(step.error);
    const code =
      step.error_code !== undefined && step.error_code !== null
        ? `[${step.error_code}] `
        : "";
    return `${code}${errStr}`;
  }
  if (step.type === "ERROR_MESSAGE" && step.content) {
    return step.content;
  }
  if (typeof step.exit_code === "number" && step.exit_code !== 0) {
    return `Command exited with code ${step.exit_code}`;
  }
  if (step.status === "ERROR" || step.status === "INVALID") {
    return `Step status: ${step.status}`;
  }
  return null;
}

async function readJsonlSteps(filePath: string): Promise<RawStep[]> {
  const raw = await fsp.readFile(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  const steps: RawStep[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      steps.push(JSON.parse(trimmed) as RawStep);
    } catch {
      // Ignore partial trailing line while a live trace is still being appended
    }
  }
  return steps;
}

// Optional enrichment from Antigravity's local ConversationService
let cachedConvServiceMap: Map<string, ConversationServiceMeta> = new Map();
let cachedConvServiceAt = 0;

async function fetchConversationServiceMetadata(): Promise<
  Map<string, ConversationServiceMeta>
> {
  const now = Date.now();
  if (now - cachedConvServiceAt < 5000 && cachedConvServiceMap.size > 0) {
    return cachedConvServiceMap;
  }
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) {
    return cachedConvServiceMap;
  }

  const nextMap = new Map<string, ConversationServiceMeta>();
  try {
    let pageToken: string | undefined;
    for (let page = 0; page < 3; page++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        const body: Record<string, unknown> = {
          pageSize: 100,
          includeArchived: true,
        };
        if (pageToken) body.pageToken = pageToken;
        const res = await fetch(
          `http://${addr}/product.v1.ConversationService/ListConversations`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Connect-Protocol-Version": "1",
              "x-antigravity-csrf-token": csrf,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          },
        );
        if (!res.ok) break;
        const data = (await res.json()) as {
          conversations?: Array<{
            id?: string;
            annotations?: { title?: string; tags?: string[] };
            state?: { summary?: string; runState?: string; updateTime?: string };
            metadata?: {
              parentConversationId?: string;
              rootConversationId?: string;
              tags?: string[];
            };
          }>;
          nextPageToken?: string;
        };
        for (const c of data.conversations ?? []) {
          if (!c.id) continue;
          const tags = [
            ...(c.metadata?.tags ?? []),
            ...(c.annotations?.tags ?? []),
          ];
          nextMap.set(c.id, {
            id: c.id,
            title: c.annotations?.title || undefined,
            summary: c.state?.summary || undefined,
            runState: c.state?.runState || undefined,
            updateTime: c.state?.updateTime || undefined,
            parentConversationId: c.metadata?.parentConversationId || undefined,
            rootConversationId: c.metadata?.rootConversationId || undefined,
            tags: Array.from(new Set(tags)),
          });
        }
        if (!data.nextPageToken) break;
        pageToken = data.nextPageToken;
      } finally {
        clearTimeout(timer);
      }
    }
    if (nextMap.size > 0) {
      cachedConvServiceMap = nextMap;
      cachedConvServiceAt = now;
    }
  } catch {
    // Gracefully fall back to disk-only metadata
  }
  return cachedConvServiceMap;
}

interface CachedSummaryEntry {
  mtimeMs: number;
  size: number;
  baseSummary: TraceSummary;
}

const summaryCache = new Map<string, CachedSummaryEntry>();

function getTranscriptPaths(brainDir: string, conversationId: string): {
  compactPath: string;
  fullPath: string;
} {
  const logsDir = path.join(
    brainDir,
    conversationId,
    ".system_generated",
    "logs",
  );
  return {
    compactPath: path.join(logsDir, "transcript.jsonl"),
    fullPath: path.join(logsDir, "transcript_full.jsonl"),
  };
}

function assertValidConversationId(conversationId: string): void {
  if (
    !conversationId ||
    conversationId.includes("/") ||
    conversationId.includes("\\") ||
    conversationId.includes("..")
  ) {
    throw new Error(`Invalid conversation ID: ${conversationId}`);
  }
}

async function listKnownConversationIds(brainDir: string): Promise<Set<string>> {
  const ids = new Set<string>();
  try {
    const entries = await fsp.readdir(brainDir, { withFileTypes: true });
    for (const entry of entries) {
      if (
        (!entry.isDirectory() && !entry.isSymbolicLink()) ||
        entry.name.startsWith(".")
      ) {
        continue;
      }
      ids.add(entry.name);
    }
  } catch {
    // directory missing or inaccessible
  }
  return ids;
}

async function buildBaseTraceSummary(
  brainDir: string,
  conversationId: string,
  knownIds: Set<string>,
): Promise<TraceSummary | null> {
  const { compactPath, fullPath } = getTranscriptPaths(
    brainDir,
    conversationId,
  );

  let activePath = compactPath;
  let stat: fs.Stats | null = null;
  let hasFullTranscript = false;

  try {
    stat = await fsp.stat(compactPath);
  } catch {
    try {
      stat = await fsp.stat(fullPath);
      activePath = fullPath;
      hasFullTranscript = true;
    } catch {
      return null;
    }
  }

  if (!hasFullTranscript) {
    try {
      await fsp.access(fullPath);
      hasFullTranscript = true;
    } catch {
      hasFullTranscript = false;
    }
  }

  const cached = summaryCache.get(conversationId);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return { ...cached.baseSummary };
  }

  const steps = await readJsonlSteps(activePath);
  let firstPrompt = "";
  let createdAt: string | null = null;
  let updatedAt: string | null = null;
  let firstMs: number | null = null;
  let lastMs: number | null = null;
  let turnCount = 0;
  let llmCallCount = 0;
  let toolCallCount = 0;
  let errorCount = 0;
  let checkpointCount = 0;
  let totalInputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalOutputTokens = 0;
  let activeDurationMs = 0;
  const models = new Set<string>();
  const childConvIds = new Set<string>();

  let currentTurnStart: number | null = null;
  let currentTurnEnd: number | null = null;

  for (const step of steps) {
    const tsMs = parseTimestampMs(step.created_at);
    if (step.created_at) {
      if (!createdAt) createdAt = step.created_at;
      updatedAt = step.created_at;
    }
    let stepEndMs = tsMs;

    if (step.type === "GENERIC") {
      const hdr = parseToolContentHeader(step.content);
      if (hdr.endMs !== null) {
        stepEndMs = hdr.endMs;
        updatedAt = hdr.completedAt ?? updatedAt;
      }
    }

    if (tsMs !== null) {
      if (firstMs === null || tsMs < firstMs) firstMs = tsMs;
    }
    if (stepEndMs !== null) {
      if (lastMs === null || stepEndMs > lastMs) lastMs = stepEndMs;
    }

    if (step.type === "USER_INPUT") {
      if (currentTurnStart !== null && currentTurnEnd !== null) {
        activeDurationMs += Math.max(0, currentTurnEnd - currentTurnStart);
      }
      currentTurnStart = tsMs;
      currentTurnEnd = stepEndMs;
      turnCount++;
      if (!firstPrompt) {
        firstPrompt = extractUserRequest(step.content);
      }
    } else {
      if (currentTurnStart === null && tsMs !== null) currentTurnStart = tsMs;
      if (stepEndMs !== null) currentTurnEnd = stepEndMs;
    }

    if (step.type === "PLANNER_RESPONSE") {
      llmCallCount++;
      if (step.model) models.add(step.model);
      totalInputTokens += step.input_tokens ?? 0;
      totalCacheReadTokens += step.cache_read_tokens ?? 0;
      totalOutputTokens += step.output_tokens ?? 0;
      if (Array.isArray(step.tool_calls)) {
        toolCallCount += step.tool_calls.length;
        for (const tc of step.tool_calls) {
          if (
            tc.name === "invoke_subagent" ||
            tc.name === "send_message" ||
            tc.name === "swarm"
          ) {
            const rawText = JSON.stringify(tc.args ?? "");
            for (const m of rawText.match(UUID_REGEX) ?? []) {
              const id = m.toLowerCase();
              if (id !== conversationId.toLowerCase() && knownIds.has(id)) {
                childConvIds.add(id);
              }
            }
          }
        }
      }
    }

    if (step.type === "CHECKPOINT") {
      checkpointCount++;
      totalInputTokens += step.input_tokens ?? 0;
      totalCacheReadTokens += step.cache_read_tokens ?? 0;
      totalOutputTokens += step.output_tokens ?? 0;
    }

    if (step.type === "GENERIC" && step.content) {
      if (step.content.includes("conversationId") || step.content.includes("subagent")) {
        for (const m of step.content.match(UUID_REGEX) ?? []) {
          const id = m.toLowerCase();
          if (id !== conversationId.toLowerCase() && knownIds.has(id)) {
            childConvIds.add(id);
          }
        }
      }
    }

    if (isStepError(step)) {
      errorCount++;
    }
  }

  if (currentTurnStart !== null && currentTurnEnd !== null) {
    activeDurationMs += Math.max(0, currentTurnEnd - currentTurnStart);
  }

  const promptDenom = totalInputTokens + totalCacheReadTokens;
  const cacheHitRate =
    promptDenom > 0 ? Math.round((totalCacheReadTokens / promptDenom) * 1000) / 10 : 0;

  const baseSummary: TraceSummary = {
    conversationId,
    title: firstPrompt
      ? truncateStr(firstPrompt, 96)
      : `Conversation ${conversationId.slice(0, 8)}`,
    firstPromptPreview: truncateStr(firstPrompt, 240),
    createdAt,
    updatedAt,
    mtimeMs: stat.mtimeMs,
    isLive: Date.now() - stat.mtimeMs < 60_000,
    runState: null,
    parentConversationId: null,
    rootConversationId: null,
    tags: [],
    stepCount: steps.length,
    turnCount,
    llmCallCount,
    toolCallCount,
    errorCount,
    checkpointCount,
    subagentCount: childConvIds.size,
    totalInputTokens,
    totalCacheReadTokens,
    totalOutputTokens,
    totalTokens: totalInputTokens + totalCacheReadTokens + totalOutputTokens,
    cacheHitRate,
    durationMs:
      firstMs !== null && lastMs !== null ? Math.max(0, lastMs - firstMs) : 0,
    activeDurationMs,
    models: Array.from(models),
    transcriptBytes: stat.size,
    hasFullTranscript,
  };

  summaryCache.set(conversationId, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    baseSummary,
  });

  return { ...baseSummary };
}

function applyServiceMeta(
  summary: TraceSummary,
  meta: ConversationServiceMeta | undefined,
): TraceSummary {
  if (!meta) return summary;
  const merged = { ...summary };
  if (meta.title) merged.title = meta.title;
  else if (meta.summary && merged.title.startsWith("Conversation ")) {
    merged.title = truncateStr(meta.summary, 96);
  }
  if (meta.runState) {
    merged.runState = meta.runState;
    merged.isLive =
      meta.runState === "RUN_STATE_RUNNING" ||
      Date.now() - merged.mtimeMs < 60_000;
  }
  if (meta.parentConversationId) {
    merged.parentConversationId = meta.parentConversationId;
  }
  if (meta.rootConversationId) {
    merged.rootConversationId = meta.rootConversationId;
  }
  if (meta.tags && meta.tags.length > 0) {
    merged.tags = meta.tags;
  }
  return merged;
}

export async function listTraces(options?: {
  query?: string;
  limit?: number;
  onlyErrors?: boolean;
  sortBy?: "recent" | "tokens" | "errors" | "duration" | "steps";
}): Promise<{ traces: TraceSummary[]; totalFound: number; brainDir: string }> {
  const brainDir = getBrainDir();
  const knownIds = await listKnownConversationIds(brainDir);
  const serviceMeta = await fetchConversationServiceMetadata();

  const summaries: TraceSummary[] = [];
  const tasks = Array.from(knownIds).map(async (id) => {
    const base = await buildBaseTraceSummary(brainDir, id, knownIds);
    if (!base) return;
    summaries.push(applyServiceMeta(base, serviceMeta.get(id)));
  });
  await Promise.all(tasks);

  let filtered = summaries;
  if (options?.onlyErrors) {
    filtered = filtered.filter((t) => t.errorCount > 0);
  }
  if (options?.query && options.query.trim()) {
    const q = options.query.trim().toLowerCase();
    filtered = filtered.filter(
      (t) =>
        t.conversationId.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.firstPromptPreview.toLowerCase().includes(q) ||
        t.models.some((m) => m.toLowerCase().includes(q)) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q)),
    );
  }

  const sortBy = options?.sortBy ?? "recent";
  filtered.sort((a, b) => {
    if (sortBy === "tokens") return b.totalTokens - a.totalTokens;
    if (sortBy === "errors") return b.errorCount - a.errorCount || b.mtimeMs - a.mtimeMs;
    if (sortBy === "duration") return b.activeDurationMs - a.activeDurationMs;
    if (sortBy === "steps") return b.stepCount - a.stepCount;
    return b.mtimeMs - a.mtimeMs;
  });

  const limit = Math.max(1, Math.min(options?.limit ?? 50, 200));
  return {
    traces: filtered.slice(0, limit),
    totalFound: filtered.length,
    brainDir,
  };
}

export async function parseTrace(
  conversationId: string,
  options?: {
    maxSteps?: number;
    offset?: number;
    kinds?: string[];
    toolName?: string;
    onlyErrors?: boolean;
  },
): Promise<ParsedTrace> {
  assertValidConversationId(conversationId);
  const brainDir = getBrainDir();
  const knownIds = await listKnownConversationIds(brainDir);
  const serviceMeta = await fetchConversationServiceMetadata();

  const { compactPath, fullPath } = getTranscriptPaths(
    brainDir,
    conversationId,
  );
  let activePath = compactPath;
  try {
    await fsp.access(compactPath);
  } catch {
    activePath = fullPath;
  }

  const rawSteps = await readJsonlSteps(activePath);
  const baseSummary = await buildBaseTraceSummary(
    brainDir,
    conversationId,
    knownIds,
  );
  if (!baseSummary) {
    throw new Error(`No transcript found for conversation ${conversationId}`);
  }
  const summary = applyServiceMeta(baseSummary, serviceMeta.get(conversationId));

  // Build parsed steps, pairing PLANNER_RESPONSE tool_calls to subsequent GENERIC steps
  const parsedSteps: TraceStepSummary[] = [];
  const stepIndexToPos = new Map<number, number>();

  interface PendingToolCall {
    plannerStepPos: number;
    plannerStepIndex: number;
    callIndex: number;
    name: string;
    args: unknown;
    argsPreview: string;
    filePath: string | null;
  }

  let pendingCalls: PendingToolCall[] = [];
  let currentTurnIndex = -1;
  const turnMap = new Map<number, TraceTurnSummary>();
  const toolStatsMap = new Map<
    string,
    { count: number; totalMs: number; maxMs: number; errors: number }
  >();
  const modelStatsMap = new Map<
    string,
    { calls: number; input: number; cache: number; output: number }
  >();
  const subagentSpawns = new Map<
    string,
    { role: string | null; typeName: string | null; spawnedAtStep: number }
  >();

  const ensureTurn = (turnIdx: number, startMs: number | null, userStepIndex: number | null, promptPreview: string) => {
    let turn = turnMap.get(turnIdx);
    if (!turn) {
      const prevTurn = turnIdx > 0 ? turnMap.get(turnIdx - 1) : undefined;
      const gap =
        prevTurn && prevTurn.endMs !== null && startMs !== null
          ? Math.max(0, startMs - prevTurn.endMs)
          : null;
      turn = {
        turnIndex: turnIdx,
        userStepIndex,
        promptPreview,
        startMs,
        endMs: startMs,
        durationMs: 0,
        gapFromPreviousMs: gap,
        stepCount: 0,
        llmCalls: 0,
        toolCalls: 0,
        errorCount: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        cacheHitRate: 0,
      };
      turnMap.set(turnIdx, turn);
    }
    return turn;
  };

  for (let i = 0; i < rawSteps.length; i++) {
    const raw = rawSteps[i];
    const stepIndex = typeof raw.step_index === "number" ? raw.step_index : i;
    const rawType = raw.type ?? "UNKNOWN";
    const source = raw.source ?? "UNKNOWN";
    const status = raw.status ?? "DONE";
    const createdAt = raw.created_at ?? null;
    const createdMs = parseTimestampMs(createdAt);
    const errFlag = isStepError(raw);
    const errText = errFlag ? formatErrorValue(raw) : null;
    const isTruncated =
      Array.isArray(raw.truncated_fields) && raw.truncated_fields.length > 0;

    if (rawType === "USER_INPUT") {
      pendingCalls = [];
      currentTurnIndex++;
      const promptText = extractUserRequest(raw.content);
      const turn = ensureTurn(
        currentTurnIndex,
        createdMs,
        stepIndex,
        truncateStr(promptText, 180),
      );
      turn.stepCount++;
      if (errFlag) turn.errorCount++;

      const stepObj: TraceStepSummary = {
        stepIndex,
        turnIndex: currentTurnIndex,
        kind: "user",
        rawType,
        source,
        status,
        createdAt,
        startMs: createdMs,
        endMs: createdMs,
        durationMs: 0,
        turnOffsetMs: 0,
        label: `User Turn ${currentTurnIndex + 1}`,
        subtitle: oneLine(promptText, 110),
        preview: truncateStr(promptText, 260),
        hasThinking: false,
        thinkingPreview: "",
        hasResponse: false,
        model: null,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        toolName: null,
        toolArgsPreview: null,
        plannerStepIndex: null,
        toolCalls: [],
        exitCode: null,
        isError: errFlag,
        errorPreview: errText ? truncateStr(errText, 200) : null,
        isTruncated,
        filePath: null,
        linkedConversationIds: [],
        contentLength: (raw.content ?? "").length,
      };
      stepIndexToPos.set(stepIndex, parsedSteps.length);
      parsedSteps.push(stepObj);
      continue;
    }

    if (currentTurnIndex < 0) {
      currentTurnIndex = 0;
      ensureTurn(0, createdMs, null, "(Session start)");
    }
    const turn = turnMap.get(currentTurnIndex)!;

    if (rawType === "PLANNER_RESPONSE") {
      pendingCalls = [];
      turn.stepCount++;
      turn.llmCalls++;
      const inTok = raw.input_tokens ?? 0;
      const cacheTok = raw.cache_read_tokens ?? 0;
      const outTok = raw.output_tokens ?? 0;
      turn.inputTokens += inTok;
      turn.cacheReadTokens += cacheTok;
      turn.outputTokens += outTok;
      if (errFlag) turn.errorCount++;

      const model = raw.model ?? null;
      if (model) {
        const ms = modelStatsMap.get(model) ?? {
          calls: 0,
          input: 0,
          cache: 0,
          output: 0,
        };
        ms.calls++;
        ms.input += inTok;
        ms.cache += cacheTok;
        ms.output += outTok;
        modelStatsMap.set(model, ms);
      }

      const rawCalls = Array.isArray(raw.tool_calls) ? raw.tool_calls : [];
      const callRefs: ParsedToolCallRef[] = [];
      const plannerPos = parsedSteps.length;

      for (let ci = 0; ci < rawCalls.length; ci++) {
        const tc = rawCalls[ci];
        const normArgs = normalizeArgs(tc.args);
        const argsPreview = summarizeToolArgs(tc.name, normArgs);
        const fp = extractFilePathFromArgs(tc.name, normArgs);
        callRefs.push({
          callIndex: ci,
          name: tc.name,
          argsPreview,
          filePath: fp,
          resultStepIndex: null,
          durationMs: null,
          isError: false,
          exitCode: null,
        });
        pendingCalls.push({
          plannerStepPos: plannerPos,
          plannerStepIndex: stepIndex,
          callIndex: ci,
          name: tc.name,
          args: normArgs,
          argsPreview,
          filePath: fp,
        });
      }

      const hasThinking = Boolean(raw.thinking && raw.thinking.trim());
      const hasResponse = Boolean(raw.content && raw.content.trim());
      const toolNamesList = rawCalls.map((c) => c.name);
      const label =
        rawCalls.length > 0
          ? `Model → ${rawCalls.length} tool${rawCalls.length > 1 ? "s" : ""}`
          : hasResponse
            ? "Model Response"
            : "Model Turn";

      const subtitle =
        rawCalls.length > 0
          ? oneLine(toolNamesList.join(", "), 110)
          : hasResponse
            ? oneLine(raw.content ?? "", 110)
            : hasThinking
              ? oneLine(raw.thinking ?? "", 110)
              : model ?? "";

      // Estimate endMs from next step's timestamp (refined later if tool headers exist)
      const nextRaw = rawSteps[i + 1];
      let endMs = createdMs;
      if (nextRaw) {
        if (nextRaw.type === "GENERIC") {
          const hdr = parseToolContentHeader(nextRaw.content);
          endMs = hdr.startMs ?? parseTimestampMs(nextRaw.created_at) ?? createdMs;
        } else {
          endMs = parseTimestampMs(nextRaw.created_at) ?? createdMs;
        }
      }
      if (endMs !== null && createdMs !== null && endMs < createdMs) {
        endMs = createdMs;
      }
      const durMs =
        createdMs !== null && endMs !== null ? Math.max(0, endMs - createdMs) : null;

      if (turn.startMs === null && createdMs !== null) turn.startMs = createdMs;
      if (endMs !== null && (turn.endMs === null || endMs > turn.endMs)) {
        turn.endMs = endMs;
      }

      const stepObj: TraceStepSummary = {
        stepIndex,
        turnIndex: currentTurnIndex,
        kind: errFlag ? "error" : "llm",
        rawType,
        source,
        status,
        createdAt,
        startMs: createdMs,
        endMs,
        durationMs: durMs,
        turnOffsetMs:
          turn.startMs !== null && createdMs !== null
            ? Math.max(0, createdMs - turn.startMs)
            : 0,
        label,
        subtitle,
        preview: truncateStr(
          hasResponse ? raw.content ?? "" : raw.thinking ?? "",
          280,
        ),
        hasThinking,
        thinkingPreview: truncateStr(raw.thinking ?? "", 240),
        hasResponse,
        model,
        inputTokens: inTok,
        cacheReadTokens: cacheTok,
        outputTokens: outTok,
        toolName: null,
        toolArgsPreview: null,
        plannerStepIndex: null,
        toolCalls: callRefs,
        exitCode: null,
        isError: errFlag,
        errorPreview: errText ? truncateStr(errText, 200) : null,
        isTruncated,
        filePath: null,
        linkedConversationIds: [],
        contentLength: (raw.content ?? "").length + (raw.thinking ?? "").length,
      };
      stepIndexToPos.set(stepIndex, parsedSteps.length);
      parsedSteps.push(stepObj);
      continue;
    }

    if (rawType === "GENERIC") {
      turn.stepCount++;
      const matched = pendingCalls.shift() ?? null;
      const hdr = parseToolContentHeader(raw.content);
      const startMs = hdr.startMs ?? createdMs;
      const endMs = hdr.endMs ?? startMs;
      const durMs =
        startMs !== null && endMs !== null ? Math.max(0, endMs - startMs) : null;

      if (turn.startMs === null && startMs !== null) turn.startMs = startMs;
      if (endMs !== null && (turn.endMs === null || endMs > turn.endMs)) {
        turn.endMs = endMs;
      }

      const toolName = matched?.name ?? "tool_result";
      turn.toolCalls++;
      if (errFlag) turn.errorCount++;

      // Track tool stats
      const ts = toolStatsMap.get(toolName) ?? {
        count: 0,
        totalMs: 0,
        maxMs: 0,
        errors: 0,
      };
      ts.count++;
      if (durMs !== null) {
        ts.totalMs += durMs;
        if (durMs > ts.maxMs) ts.maxMs = durMs;
      }
      if (errFlag) ts.errors++;
      toolStatsMap.set(toolName, ts);

      // Detect linked child conversation IDs (e.g., from invoke_subagent / send_message / swarm)
      const linkedIds = new Set<string>();
      const searchCorpus =
        (matched ? JSON.stringify(matched.args ?? "") : "") +
        "\n" +
        (raw.content ?? "");
      for (const m of searchCorpus.match(UUID_REGEX) ?? []) {
        const id = m.toLowerCase();
        if (id !== conversationId.toLowerCase() && knownIds.has(id)) {
          linkedIds.add(id);
          if (!subagentSpawns.has(id)) {
            const mArgs =
              matched?.args && typeof matched.args === "object"
                ? (matched.args as Record<string, unknown>)
                : {};
            subagentSpawns.set(id, {
              role: typeof mArgs.Role === "string" ? mArgs.Role : null,
              typeName:
                typeof mArgs.TypeName === "string" ? mArgs.TypeName : null,
              spawnedAtStep: stepIndex,
            });
          }
        }
      }

      const isSubagentTool =
        toolName === "invoke_subagent" ||
        toolName === "send_message" ||
        toolName === "swarm" ||
        linkedIds.size > 0;

      // Back-patch the planner step's toolCalls entry
      if (matched) {
        const plannerStep = parsedSteps[matched.plannerStepPos];
        if (plannerStep && plannerStep.toolCalls[matched.callIndex]) {
          plannerStep.toolCalls[matched.callIndex].resultStepIndex = stepIndex;
          plannerStep.toolCalls[matched.callIndex].durationMs = durMs;
          plannerStep.toolCalls[matched.callIndex].isError = errFlag;
          plannerStep.toolCalls[matched.callIndex].exitCode =
            typeof raw.exit_code === "number" ? raw.exit_code : null;
        }
      }

      const cleanPreview = oneLine(hdr.cleanBody, 220);
      const stepObj: TraceStepSummary = {
        stepIndex,
        turnIndex: currentTurnIndex,
        kind: errFlag ? "error" : isSubagentTool ? "subagent" : "tool",
        rawType,
        source,
        status,
        createdAt,
        startMs,
        endMs,
        durationMs: durMs,
        turnOffsetMs:
          turn.startMs !== null && startMs !== null
            ? Math.max(0, startMs - turn.startMs)
            : 0,
        label: toolName,
        subtitle: matched?.argsPreview || cleanPreview,
        preview: truncateStr(hdr.cleanBody, 280),
        hasThinking: false,
        thinkingPreview: "",
        hasResponse: false,
        model: null,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        toolName,
        toolArgsPreview: matched?.argsPreview ?? null,
        plannerStepIndex: matched?.plannerStepIndex ?? null,
        toolCalls: [],
        exitCode: typeof raw.exit_code === "number" ? raw.exit_code : null,
        isError: errFlag,
        errorPreview: errText ? truncateStr(errText, 200) : null,
        isTruncated,
        filePath: matched?.filePath ?? null,
        linkedConversationIds: Array.from(linkedIds),
        contentLength: (raw.content ?? "").length,
      };
      stepIndexToPos.set(stepIndex, parsedSteps.length);
      parsedSteps.push(stepObj);
      continue;
    }

    // CHECKPOINT, ERROR_MESSAGE, SYSTEM_MESSAGE, or other
    turn.stepCount++;
    const inTok = raw.input_tokens ?? 0;
    const cacheTok = raw.cache_read_tokens ?? 0;
    const outTok = raw.output_tokens ?? 0;
    turn.inputTokens += inTok;
    turn.cacheReadTokens += cacheTok;
    turn.outputTokens += outTok;
    if (errFlag) turn.errorCount++;
    if (createdMs !== null && (turn.endMs === null || createdMs > turn.endMs)) {
      turn.endMs = createdMs;
    }

    const kind: TraceStepSummary["kind"] =
      rawType === "ERROR_MESSAGE" || errFlag
        ? "error"
        : rawType === "CHECKPOINT"
          ? "checkpoint"
          : rawType === "SYSTEM_MESSAGE"
            ? "system"
            : "other";

    const linkedIds = new Set<string>();
    if (raw.content) {
      for (const m of raw.content.match(UUID_REGEX) ?? []) {
        const id = m.toLowerCase();
        if (id !== conversationId.toLowerCase() && knownIds.has(id)) {
          linkedIds.add(id);
        }
      }
    }

    const stepObj: TraceStepSummary = {
      stepIndex,
      turnIndex: currentTurnIndex,
      kind,
      rawType,
      source,
      status,
      createdAt,
      startMs: createdMs,
      endMs: createdMs,
      durationMs: 0,
      turnOffsetMs:
        turn.startMs !== null && createdMs !== null
          ? Math.max(0, createdMs - turn.startMs)
          : 0,
      label:
        rawType === "CHECKPOINT"
          ? "Context Checkpoint"
          : rawType === "ERROR_MESSAGE"
            ? "Error"
            : rawType === "SYSTEM_MESSAGE"
              ? "System Message"
              : rawType,
      subtitle: oneLine(errText || raw.content || "", 120),
      preview: truncateStr(errText || raw.content || "", 260),
      hasThinking: false,
      thinkingPreview: "",
      hasResponse: false,
      model: null,
      inputTokens: inTok,
      cacheReadTokens: cacheTok,
      outputTokens: outTok,
      toolName: null,
      toolArgsPreview: null,
      plannerStepIndex: null,
      toolCalls: [],
      exitCode: typeof raw.exit_code === "number" ? raw.exit_code : null,
      isError: errFlag,
      errorPreview: errText ? truncateStr(errText, 200) : null,
      isTruncated,
      filePath: null,
      linkedConversationIds: Array.from(linkedIds),
      contentLength: (raw.content ?? "").length,
    };
    stepIndexToPos.set(stepIndex, parsedSteps.length);
    parsedSteps.push(stepObj);
  }

  // Finalize turn durations & cache hit rates
  const turns = Array.from(turnMap.values()).sort(
    (a, b) => a.turnIndex - b.turnIndex,
  );
  for (const t of turns) {
    t.durationMs =
      t.startMs !== null && t.endMs !== null
        ? Math.max(0, t.endMs - t.startMs)
        : 0;
    const denom = t.inputTokens + t.cacheReadTokens;
    t.cacheHitRate =
      denom > 0 ? Math.round((t.cacheReadTokens / denom) * 1000) / 10 : 0;
  }

  // Also include child conversations known from ConversationService parentConversationId
  for (const [id, meta] of serviceMeta.entries()) {
    if (
      meta.parentConversationId === conversationId &&
      knownIds.has(id) &&
      !subagentSpawns.has(id)
    ) {
      subagentSpawns.set(id, {
        role: null,
        typeName: "subagent",
        spawnedAtStep: 0,
      });
    }
  }

  const subagents: LinkedSubagent[] = [];
  for (const [childId, info] of subagentSpawns.entries()) {
    const childBase = await buildBaseTraceSummary(brainDir, childId, knownIds);
    if (!childBase) continue;
    const childFull = applyServiceMeta(childBase, serviceMeta.get(childId));
    subagents.push({
      conversationId: childId,
      role: info.role,
      typeName: info.typeName,
      spawnedAtStep: info.spawnedAtStep,
      title: childFull.title,
      stepCount: childFull.stepCount,
      totalTokens: childFull.totalTokens,
      errorCount: childFull.errorCount,
      durationMs: childFull.activeDurationMs || childFull.durationMs,
    });
  }

  // Tool & model stats
  const toolStats: ToolStat[] = Array.from(toolStatsMap.entries())
    .map(([name, s]) => ({
      name,
      count: s.count,
      totalDurationMs: s.totalMs,
      avgDurationMs: s.count > 0 ? Math.round(s.totalMs / s.count) : 0,
      maxDurationMs: s.maxMs,
      errorCount: s.errors,
    }))
    .sort((a, b) => b.totalDurationMs - a.totalDurationMs || b.count - a.count);

  const modelStats: ModelStat[] = Array.from(modelStatsMap.entries())
    .map(([model, m]) => {
      const denom = m.input + m.cache;
      return {
        model,
        calls: m.calls,
        inputTokens: m.input,
        cacheReadTokens: m.cache,
        outputTokens: m.output,
        cacheHitRate:
          denom > 0 ? Math.round((m.cache / denom) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.calls - a.calls);

  const slowestSteps = parsedSteps
    .filter((s) => s.durationMs !== null && s.durationMs > 0)
    .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))
    .slice(0, 10)
    .map((s) => ({
      stepIndex: s.stepIndex,
      kind: s.kind,
      label: s.label,
      durationMs: s.durationMs ?? 0,
      turnIndex: s.turnIndex,
    }));

  const errorSteps = parsedSteps
    .filter((s) => s.isError)
    .map((s) => ({
      stepIndex: s.stepIndex,
      kind: s.kind,
      label: s.label,
      exitCode: s.exitCode,
      errorPreview: s.errorPreview ?? s.subtitle,
      turnIndex: s.turnIndex,
    }));

  // Optional step filtering / paging
  let outSteps = parsedSteps;
  if (options?.kinds && options.kinds.length > 0) {
    const allowed = new Set(options.kinds.map((k) => k.toLowerCase()));
    outSteps = outSteps.filter(
      (s) =>
        allowed.has(s.kind.toLowerCase()) ||
        allowed.has(s.rawType.toLowerCase()),
    );
  }
  if (options?.toolName) {
    const targetTool = options.toolName.toLowerCase();
    outSteps = outSteps.filter(
      (s) =>
        s.toolName?.toLowerCase() === targetTool ||
        s.toolCalls.some((tc) => tc.name.toLowerCase() === targetTool),
    );
  }
  if (options?.onlyErrors) {
    outSteps = outSteps.filter((s) => s.isError);
  }

  const totalStepsCount = outSteps.length;
  const offset = Math.max(0, options?.offset ?? 0);
  const maxSteps = options?.maxSteps ?? 1000;
  const sliced = outSteps.slice(offset, offset + maxSteps);
  const stepsTruncated = offset + sliced.length < totalStepsCount;

  return {
    summary: { ...summary, subagentCount: subagents.length },
    turns,
    steps: sliced,
    toolStats,
    modelStats,
    slowestSteps,
    errorSteps,
    subagents,
    stepsTruncated,
    totalStepsCount,
  };
}

export async function getStepDetail(
  conversationId: string,
  stepIndex: number,
  options?: { maxChars?: number; offset?: number },
): Promise<StepDetail> {
  assertValidConversationId(conversationId);
  const brainDir = getBrainDir();
  const knownIds = await listKnownConversationIds(brainDir);
  const { compactPath, fullPath } = getTranscriptPaths(
    brainDir,
    conversationId,
  );

  let sourceFile: "transcript_full.jsonl" | "transcript.jsonl" =
    "transcript_full.jsonl";
  let activePath = fullPath;
  try {
    await fsp.access(fullPath);
  } catch {
    sourceFile = "transcript.jsonl";
    activePath = compactPath;
  }

  const rawSteps = await readJsonlSteps(activePath);

  // Pair planner calls to generic results so we can provide full context
  interface PairedMeta {
    plannerStepIndex: number;
    callIndex: number;
    toolName: string;
    toolArgs: unknown;
    filePath: string | null;
  }

  const genericToCall = new Map<number, PairedMeta>();
  const plannerResults = new Map<
    number,
    Array<{
      callIndex: number;
      resultStepIndex: number;
      preview: string;
      exitCode: number | null;
      isError: boolean;
      durationMs: number | null;
    }>
  >();

  let pending: PairedMeta[] = [];
  for (let i = 0; i < rawSteps.length; i++) {
    const s = rawSteps[i];
    const idx = typeof s.step_index === "number" ? s.step_index : i;
    if (s.type === "USER_INPUT") {
      pending = [];
    } else if (s.type === "PLANNER_RESPONSE") {
      pending = [];
      const tcs = Array.isArray(s.tool_calls) ? s.tool_calls : [];
      for (let ci = 0; ci < tcs.length; ci++) {
        const norm = normalizeArgs(tcs[ci].args);
        pending.push({
          plannerStepIndex: idx,
          callIndex: ci,
          toolName: tcs[ci].name,
          toolArgs: norm,
          filePath: extractFilePathFromArgs(tcs[ci].name, norm),
        });
      }
    } else if (s.type === "GENERIC") {
      const m = pending.shift();
      if (m) {
        genericToCall.set(idx, m);
        const hdr = parseToolContentHeader(s.content);
        const dur =
          hdr.startMs !== null && hdr.endMs !== null
            ? Math.max(0, hdr.endMs - hdr.startMs)
            : null;
        const list = plannerResults.get(m.plannerStepIndex) ?? [];
        list.push({
          callIndex: m.callIndex,
          resultStepIndex: idx,
          preview: oneLine(hdr.cleanBody, 220),
          exitCode: typeof s.exit_code === "number" ? s.exit_code : null,
          isError: isStepError(s),
          durationMs: dur,
        });
        plannerResults.set(m.plannerStepIndex, list);
      }
    }
  }

  const target = rawSteps.find((s, i) => (s.step_index ?? i) === stepIndex);
  if (!target) {
    throw new Error(
      `Step ${stepIndex} not found in conversation ${conversationId}`,
    );
  }

  const paired = genericToCall.get(stepIndex) ?? null;
  const hdr =
    target.type === "GENERIC"
      ? parseToolContentHeader(target.content)
      : {
          startedAt: target.created_at ?? null,
          completedAt: null,
          startMs: parseTimestampMs(target.created_at),
          endMs: null,
          cleanBody: target.content ?? "",
        };

  const fullContent =
    target.type === "GENERIC" ? hdr.cleanBody : target.content ?? "";
  const maxChars = Math.max(1000, Math.min(options?.maxChars ?? 60_000, 250_000));
  const offset = Math.max(0, options?.offset ?? 0);
  const slicedContent = fullContent.slice(offset, offset + maxChars);
  const contentHasMore = offset + slicedContent.length < fullContent.length;

  const toolCalls: StepDetail["toolCalls"] = [];
  if (Array.isArray(target.tool_calls)) {
    const resList = plannerResults.get(stepIndex) ?? [];
    for (let ci = 0; ci < target.tool_calls.length; ci++) {
      const tc = target.tool_calls[ci];
      const norm = normalizeArgs(tc.args);
      const res = resList.find((r) => r.callIndex === ci);
      toolCalls.push({
        callIndex: ci,
        name: tc.name,
        args: norm,
        filePath: extractFilePathFromArgs(tc.name, norm),
        resultStepIndex: res?.resultStepIndex ?? null,
        resultPreview: res?.preview ?? null,
        exitCode: res?.exitCode ?? null,
        isError: res?.isError ?? false,
        durationMs: res?.durationMs ?? null,
      });
    }
  }

  // Check if .system_generated/steps/<stepIndex>/output.txt exists
  let stepOutputFile: { path: string; bytes: number } | null = null;
  const outputPath = path.join(
    brainDir,
    conversationId,
    ".system_generated",
    "steps",
    String(stepIndex),
    "output.txt",
  );
  try {
    const st = await fsp.stat(outputPath);
    if (st.isFile()) {
      stepOutputFile = { path: outputPath, bytes: st.size };
    }
  } catch {
    // no extra output file
  }

  const linkedIds = new Set<string>();
  const scanStr =
    (paired ? JSON.stringify(paired.toolArgs ?? "") : "") +
    "\n" +
    (target.content ?? "") +
    "\n" +
    (target.tool_calls ? JSON.stringify(target.tool_calls) : "");
  for (const m of scanStr.match(UUID_REGEX) ?? []) {
    const id = m.toLowerCase();
    if (id !== conversationId.toLowerCase() && knownIds.has(id)) {
      linkedIds.add(id);
    }
  }

  // Build safe raw JSON (cap giant content inside rawJson so IPC stays snappy)
  const rawCopy: Record<string, unknown> = { ...target };
  if (typeof rawCopy.content === "string" && rawCopy.content.length > maxChars) {
    rawCopy.content =
      rawCopy.content.slice(0, maxChars) +
      `\n... [truncated ${rawCopy.content.length - maxChars} chars; use offset to load more]`;
  }

  return {
    conversationId,
    stepIndex,
    sourceFile,
    rawType: target.type ?? "UNKNOWN",
    source: target.source ?? "UNKNOWN",
    status: target.status ?? "DONE",
    createdAt: target.created_at ?? null,
    startedAt: hdr.startedAt,
    completedAt: hdr.completedAt,
    durationMs:
      hdr.startMs !== null && hdr.endMs !== null
        ? Math.max(0, hdr.endMs - hdr.startMs)
        : null,
    model: target.model ?? null,
    inputTokens: target.input_tokens ?? 0,
    cacheReadTokens: target.cache_read_tokens ?? 0,
    outputTokens: target.output_tokens ?? 0,
    exitCode: typeof target.exit_code === "number" ? target.exit_code : null,
    isError: isStepError(target),
    errorText: formatErrorValue(target),
    thinking: target.thinking ?? null,
    content: fullContent.length > 0 ? slicedContent : null,
    contentTotalLength: fullContent.length,
    contentOffset: offset,
    contentHasMore,
    userRequestText:
      target.type === "USER_INPUT"
        ? extractRawUserRequest(target.content)
        : null,
    toolName: paired?.toolName ?? null,
    toolArgs: paired?.toolArgs ?? null,
    plannerStepIndex: paired?.plannerStepIndex ?? null,
    toolCalls,
    filePath: paired?.filePath ?? null,
    linkedConversationIds: Array.from(linkedIds),
    stepOutputFile,
    rawJson: JSON.stringify(rawCopy, null, 2),
  };
}

export async function searchTraces(options: {
  query: string;
  conversationId?: string;
  regex?: boolean;
  limit?: number;
  useFullTranscript?: boolean;
}): Promise<{ matches: TraceSearchMatch[]; totalScannedTraces: number }> {
  const query = options.query.trim();
  if (!query) return { matches: [], totalScannedTraces: 0 };

  let matcher: (text: string) => number;
  if (options.regex) {
    const re = new RegExp(query, "i");
    matcher = (text: string) => {
      const m = re.exec(text);
      return m ? m.index : -1;
    };
  } else {
    const needle = query.toLowerCase();
    matcher = (text: string) => text.toLowerCase().indexOf(needle);
  }

  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const brainDir = getBrainDir();
  const serviceMeta = await fetchConversationServiceMetadata();

  let targetIds: string[];
  if (options.conversationId) {
    assertValidConversationId(options.conversationId);
    targetIds = [options.conversationId];
  } else {
    const listed = await listTraces({ limit: 80 });
    targetIds = listed.traces.map((t) => t.conversationId);
  }

  const matches: TraceSearchMatch[] = [];
  let scanned = 0;

  for (const convId of targetIds) {
    if (matches.length >= limit) break;
    const { compactPath, fullPath } = getTranscriptPaths(brainDir, convId);
    let filePath = options.useFullTranscript ? fullPath : compactPath;
    try {
      await fsp.access(filePath);
    } catch {
      filePath = filePath === fullPath ? compactPath : fullPath;
      try {
        await fsp.access(filePath);
      } catch {
        continue;
      }
    }

    scanned++;
    const steps = await readJsonlSteps(filePath);
    const meta = serviceMeta.get(convId);
    let title = meta?.title || "";
    if (!title) {
      const firstUser = steps.find((s) => s.type === "USER_INPUT");
      title = firstUser
        ? truncateStr(extractUserRequest(firstUser.content), 80)
        : `Conversation ${convId.slice(0, 8)}`;
    }

    let pendingToolNames: string[] = [];
    for (let i = 0; i < steps.length; i++) {
      if (matches.length >= limit) break;
      const s = steps[i];
      const stepIndex = typeof s.step_index === "number" ? s.step_index : i;
      let label = s.type ?? "STEP";
      if (s.type === "USER_INPUT") {
        pendingToolNames = [];
        label = "User Prompt";
      } else if (s.type === "PLANNER_RESPONSE") {
        pendingToolNames = (s.tool_calls ?? []).map((tc) => tc.name);
        label =
          pendingToolNames.length > 0
            ? `Model → ${pendingToolNames.join(", ")}`
            : "Model Response";
      } else if (s.type === "GENERIC") {
        label = pendingToolNames.shift() ?? "tool_result";
      }

      const fields: Array<[string, string]> = [];
      if (s.thinking) fields.push(["thinking", s.thinking]);
      if (s.tool_calls) {
        fields.push(["tool_calls", JSON.stringify(s.tool_calls)]);
      }
      if (s.content) fields.push(["content", s.content]);
      if (s.error) {
        fields.push([
          "error",
          typeof s.error === "string" ? s.error : JSON.stringify(s.error),
        ]);
      }

      for (const [field, text] of fields) {
        const idx = matcher(text);
        if (idx >= 0) {
          const start = Math.max(0, idx - 60);
          const end = Math.min(text.length, idx + query.length + 120);
          const snippet =
            (start > 0 ? "…" : "") +
            text.slice(start, end).replace(/\s+/g, " ") +
            (end < text.length ? "…" : "");
          matches.push({
            conversationId: convId,
            title,
            stepIndex,
            kind: s.type ?? "UNKNOWN",
            label: truncateStr(label, 64),
            field,
            snippet,
            createdAt: s.created_at ?? null,
            isError: isStepError(s),
          });
          break;
        }
      }
    }
  }

  return { matches, totalScannedTraces: scanned };
}
