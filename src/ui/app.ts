import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps/app-with-deps";
import { z } from "zod";
if (typeof z.config === "function") {
  z.config({ jitless: true });
}
import type {
  ParsedTrace,
  StepDetail,
  TraceSearchMatch,
  TraceStepSummary,
  TraceSummary,
} from "../trace-parser.js";

type ActiveTab = "waterfall" | "steps" | "analytics";
type StepFilter =
  | "all"
  | "user"
  | "llm"
  | "tool"
  | "error"
  | "subagent"
  | "checkpoint";
type InspectorSubTab = "formatted" | "raw";
type SortBy = "recent" | "tokens" | "errors" | "duration" | "steps";

interface OpenPayload {
  traces?: TraceSummary[];
  totalFound?: number;
  brainDir?: string;
  activeTrace?: ParsedTrace | null;
  initialStepIndex?: number | null;
  initialFilter?: StepFilter | null;
  initialSearch?: string | null;
}

interface State {
  traces: TraceSummary[];
  totalFound: number;
  brainDir: string;
  railQuery: string;
  railSort: SortBy;
  railOnlyErrors: boolean;
  railOpen: boolean;

  activeTrace: ParsedTrace | null;
  breadcrumbs: Array<{ id: string; title: string }>;
  loadingTrace: boolean;
  loadingRail: boolean;
  errorBanner: string | null;

  activeTab: ActiveTab;
  stepFilter: StepFilter;
  toolFilter: string | null;
  inTraceSearch: string;
  deepSearchMatches: TraceSearchMatch[] | null;
  deepSearching: boolean;
  collapsedTurns: Set<number>;

  selectedStepIndex: number | null;
  stepDetail: StepDetail | null;
  loadingDetail: boolean;
  inspectorTab: InspectorSubTab;
  spilledOutput: { content: string; totalLength: number; hasMore: boolean } | null;

  livePolling: boolean;
  canSendMessage: boolean;
  canUpdateContext: boolean;
  hasReceivedInitialResult: boolean;
  lastUpdatedLabel: string;
}

const state: State = {
  traces: [],
  totalFound: 0,
  brainDir: "",
  railQuery: "",
  railSort: "recent",
  railOnlyErrors: false,
  railOpen: window.innerWidth > 820,

  activeTrace: null,
  breadcrumbs: [],
  loadingTrace: false,
  loadingRail: false,
  errorBanner: null,

  activeTab: "waterfall",
  stepFilter: "all",
  toolFilter: null,
  inTraceSearch: "",
  deepSearchMatches: null,
  deepSearching: false,
  collapsedTurns: new Set<number>(),

  selectedStepIndex: null,
  stepDetail: null,
  loadingDetail: false,
  inspectorTab: "formatted",
  spilledOutput: null,

  livePolling: false,
  canSendMessage: false,
  canUpdateContext: false,
  hasReceivedInitialResult: false,
  lastUpdatedLabel: "",
};

const app = new App({ name: "Trace Inspector", version: "1.0.0" }, {});
let liveTimer: number | null = null;
let railSearchDebounce: number | null = null;
let toastTimer: number | null = null;

// ============================================================================
// Formatting & Utilities
// ============================================================================

function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtDur(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1) return "<1ms";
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

function fmtTok(n: number | null | undefined): string {
  const v = n ?? 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return String(v);
}

function fmtBytes(b: number): string {
  if (b >= 1_048_576) return `${(b / 1_048_576).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

function fmtRelTime(mtimeMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(mtimeMs).toLocaleDateString();
}

function fmtClock(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function kindShort(kind: TraceStepSummary["kind"]): string {
  switch (kind) {
    case "user":
      return "USER";
    case "llm":
      return "LLM";
    case "tool":
      return "TOOL";
    case "subagent":
      return "SUB";
    case "checkpoint":
      return "CHK";
    case "system":
      return "SYS";
    case "error":
      return "ERR";
    default:
      return "STEP";
  }
}

function kindColorVar(kind: TraceStepSummary["kind"]): string {
  switch (kind) {
    case "user":
      return "var(--kind-user)";
    case "llm":
      return "var(--kind-llm)";
    case "tool":
      return "var(--kind-tool)";
    case "subagent":
      return "var(--kind-subagent)";
    case "checkpoint":
      return "var(--kind-checkpoint)";
    case "error":
      return "var(--kind-error)";
    default:
      return "var(--kind-system)";
  }
}

function showToast(msg: string): void {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("visible");
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.classList.remove("visible");
  }, 2200);
}

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`Copied ${label}`);
  } catch {
    showToast("Clipboard unavailable in frame");
  }
}

function applyThemeFromContext(): void {
  const ctx = app.getHostContext();
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
}

// ============================================================================
// Server Tool Calls (via MCP Apps SDK)
// ============================================================================

async function callAppTool<T>(
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const errMsg =
      res.content?.[0] && "text" in res.content[0]
        ? res.content[0].text
        : `Tool ${name} failed`;
    throw new Error(errMsg);
  }
  return res.structuredContent as T;
}

async function refreshTraceList(): Promise<void> {
  state.loadingRail = true;
  render();
  try {
    const res = await callAppTool<{
      traces: TraceSummary[];
      totalFound: number;
      brainDir: string;
    }>("app_list_traces", {
      query: state.railQuery || undefined,
      onlyErrors: state.railOnlyErrors || undefined,
      sortBy: state.railSort,
      limit: 100,
    });
    state.traces = res.traces ?? [];
    state.totalFound = res.totalFound ?? state.traces.length;
    state.brainDir = res.brainDir ?? state.brainDir;
    state.lastUpdatedLabel = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch (err) {
    state.errorBanner = err instanceof Error ? err.message : String(err);
  } finally {
    state.loadingRail = false;
    render();
  }
}

async function loadTrace(
  conversationId: string,
  opts?: { pushBreadcrumb?: boolean; preserveSelection?: boolean; selectStep?: number | null },
): Promise<void> {
  if (opts?.pushBreadcrumb && state.activeTrace) {
    const curr = state.activeTrace.summary;
    if (curr.conversationId !== conversationId) {
      state.breadcrumbs.push({ id: curr.conversationId, title: curr.title });
    }
  } else if (!opts?.preserveSelection) {
    state.breadcrumbs = [];
  }

  state.loadingTrace = true;
  state.errorBanner = null;
  if (!opts?.preserveSelection) {
    state.selectedStepIndex = opts?.selectStep ?? null;
    state.stepDetail = null;
    state.spilledOutput = null;
    state.deepSearchMatches = null;
    state.toolFilter = null;
    state.collapsedTurns.clear();
  }
  if (window.innerWidth <= 820) {
    state.railOpen = false;
  }
  render();

  try {
    const trace = await callAppTool<ParsedTrace>("app_get_trace", {
      conversationId,
      maxSteps: 3000,
    });
    state.activeTrace = trace;
    state.lastUpdatedLabel = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const targetStep =
      opts?.selectStep !== undefined ? opts.selectStep : state.selectedStepIndex;
    if (targetStep !== null) {
      await loadStepDetail(conversationId, targetStep);
    }
  } catch (err) {
    state.errorBanner = err instanceof Error ? err.message : String(err);
  } finally {
    state.loadingTrace = false;
    render();
  }
}

async function loadStepDetail(
  conversationId: string,
  stepIndex: number,
  offset = 0,
  append = false,
): Promise<void> {
  state.selectedStepIndex = stepIndex;
  state.loadingDetail = true;
  if (!append) {
    state.spilledOutput = null;
  }
  render();

  try {
    const detail = await callAppTool<StepDetail>("app_get_step_detail", {
      conversationId,
      stepIndex,
      offset,
      maxChars: 80_000,
    });
    if (append && state.stepDetail && state.stepDetail.stepIndex === stepIndex) {
      state.stepDetail = {
        ...detail,
        content: (state.stepDetail.content ?? "") + (detail.content ?? ""),
        contentOffset: 0,
      };
    } else {
      state.stepDetail = detail;
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Failed to load step");
  } finally {
    state.loadingDetail = false;
    render();
  }
}

async function loadSpilledOutputFile(
  conversationId: string,
  stepIndex: number,
  offset = 0,
): Promise<void> {
  try {
    const res = await callAppTool<{
      path: string;
      content: string;
      offset: number;
      totalLength: number;
      hasMore: boolean;
    }>("app_read_step_output_file", {
      conversationId,
      stepIndex,
      offset,
      maxChars: 80_000,
    });
    if (offset > 0 && state.spilledOutput) {
      state.spilledOutput = {
        content: state.spilledOutput.content + res.content,
        totalLength: res.totalLength,
        hasMore: res.hasMore,
      };
    } else {
      state.spilledOutput = {
        content: res.content,
        totalLength: res.totalLength,
        hasMore: res.hasMore,
      };
    }
    render();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Failed to read output file");
  }
}

async function runDeepSearch(): Promise<void> {
  if (!state.activeTrace || !state.inTraceSearch.trim()) {
    state.deepSearchMatches = null;
    render();
    return;
  }
  state.deepSearching = true;
  render();
  try {
    const res = await callAppTool<{ matches: TraceSearchMatch[] }>(
      "app_search_in_trace",
      {
        conversationId: state.activeTrace.summary.conversationId,
        query: state.inTraceSearch.trim(),
        limit: 100,
      },
    );
    state.deepSearchMatches = res.matches ?? [];
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Search failed");
  } finally {
    state.deepSearching = false;
    render();
  }
}

// ============================================================================
// Antigravity Host Integrations
// ============================================================================

async function openFileInAuxPane(filePath: string): Promise<void> {
  const uri = filePath.startsWith("file://") ? filePath : `file://${filePath}`;
  try {
    const res = await app.request(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType: "fileView", uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough(),
    );
    if (res?.isError) {
      showToast("File preview unavailable on this view");
    } else {
      showToast(`Opened ${filePath.split("/").pop()}`);
    }
  } catch {
    showToast("Open in side pane unavailable here");
  }
}

async function attachStepToChat(detail: StepDetail): Promise<void> {
  if (!state.canUpdateContext) return;
  const label = `Trace #${detail.stepIndex} (${detail.toolName ?? detail.rawType})`;
  const lines = [
    `Conversation: ${detail.conversationId}`,
    `Step #${detail.stepIndex} [${detail.rawType}${detail.toolName ? ` / ${detail.toolName}` : ""}]`,
    `Status: ${detail.status}${detail.exitCode !== null ? ` (exit ${detail.exitCode})` : ""}${detail.durationMs !== null ? ` | Duration: ${fmtDur(detail.durationMs)}` : ""}`,
  ];
  if (detail.errorText) lines.push(`Error: ${detail.errorText}`);
  if (detail.toolArgs) {
    lines.push(`Tool Args:\n${JSON.stringify(detail.toolArgs, null, 2)}`);
  }
  if (detail.thinking) {
    lines.push(`Thinking:\n${detail.thinking.slice(0, 3000)}`);
  }
  if (detail.content) {
    lines.push(`Output:\n${detail.content.slice(0, 8000)}`);
  }

  try {
    await app.updateModelContext({
      content: [
        {
          type: "text",
          text: lines.join("\n\n"),
          _meta: {
            "com.google.antigravity/ui": {
              label,
              description: `Attached from Trace Inspector (${detail.conversationId.slice(0, 8)})`,
            },
          },
        } as unknown as { type: "text"; text: string },
      ],
    });
    showToast(`Attached ${label} to next message`);
  } catch {
    showToast("Could not attach context");
  }
}

async function attachTraceSummaryToChat(trace: ParsedTrace): Promise<void> {
  if (!state.canUpdateContext) return;
  const s = trace.summary;
  const text = [
    `Trace Summary: ${s.title} (${s.conversationId})`,
    `Steps: ${s.stepCount} | Turns: ${s.turnCount} | Tool calls: ${s.toolCallCount} | Errors: ${s.errorCount}`,
    `Tokens: ${s.totalTokens} total (${s.totalInputTokens} in, ${s.totalCacheReadTokens} cache [${s.cacheHitRate}%], ${s.totalOutputTokens} out)`,
    `Active duration: ${fmtDur(s.activeDurationMs)} | Models: ${s.models.join(", ")}`,
    trace.errorSteps.length > 0
      ? `Errors:\n${trace.errorSteps.slice(0, 8).map((e) => `- #${e.stepIndex} ${e.label}: ${e.errorPreview}`).join("\n")}`
      : "No errors.",
  ].join("\n");

  try {
    await app.updateModelContext({
      content: [
        {
          type: "text",
          text,
          _meta: {
            "com.google.antigravity/ui": {
              label: `Trace: ${s.title.slice(0, 36)}`,
              description: `${s.stepCount} steps, ${fmtTok(s.totalTokens)} tokens, ${s.errorCount} errors`,
            },
          },
        } as unknown as { type: "text"; text: string },
      ],
    });
    showToast("Attached trace summary to next message");
  } catch {
    showToast("Could not attach trace summary");
  }
}

async function askAgentToAnalyze(prompt: string): Promise<void> {
  if (!state.canSendMessage) return;
  try {
    await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: prompt }],
    });
    showToast("Sent analysis request to chat");
  } catch {
    showToast("Could not send message to chat");
  }
}

function toggleLivePolling(): void {
  state.livePolling = !state.livePolling;
  if (liveTimer !== null) {
    window.clearInterval(liveTimer);
    liveTimer = null;
  }
  if (state.livePolling) {
    liveTimer = window.setInterval(() => {
      if (state.activeTrace && !state.loadingTrace) {
        void loadTrace(state.activeTrace.summary.conversationId, {
          preserveSelection: true,
        });
      }
      void refreshTraceList();
    }, 3000);
    showToast("Live auto-refresh enabled (3s)");
  } else {
    showToast("Live auto-refresh paused");
  }
  render();
}

// ============================================================================
// Filtered Steps Helper
// ============================================================================

function getFilteredSteps(): TraceStepSummary[] {
  const trace = state.activeTrace;
  if (!trace) return [];
  let steps = trace.steps;

  if (state.stepFilter !== "all") {
    steps = steps.filter((s) => {
      if (state.stepFilter === "error") return s.isError;
      return s.kind === state.stepFilter;
    });
  }
  if (state.toolFilter) {
    const tf = state.toolFilter.toLowerCase();
    steps = steps.filter(
      (s) =>
        s.toolName?.toLowerCase() === tf ||
        s.toolCalls.some((c) => c.name.toLowerCase() === tf),
    );
  }
  if (state.inTraceSearch.trim()) {
    const q = state.inTraceSearch.trim().toLowerCase();
    steps = steps.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.subtitle.toLowerCase().includes(q) ||
        s.preview.toLowerCase().includes(q) ||
        s.thinkingPreview.toLowerCase().includes(q) ||
        (s.toolName?.toLowerCase().includes(q) ?? false) ||
        (s.errorPreview?.toLowerCase().includes(q) ?? false) ||
        String(s.stepIndex) === q,
    );
  }
  return steps;
}

// ============================================================================
// Rendering
// ============================================================================

function renderTopbar(): string {
  const trace = state.activeTrace;
  const s = trace?.summary;

  const crumbsHtml =
    state.breadcrumbs.length > 0
      ? `<div class="topbar-breadcrumbs">
          ${state.breadcrumbs
            .map(
              (c, idx) =>
                `<button class="crumb-btn" data-action="crumb" data-index="${idx}" title="${esc(c.title)}">${esc(c.title)}</button><span>›</span>`,
            )
            .join("")}
          <span>Subagent</span>
        </div>`
      : "";

  return `
    <div class="topbar">
      <div class="topbar-left">
        <button class="btn btn-icon ${state.railOpen ? "btn-active" : ""}" data-action="toggle-rail" title="Toggle trace list">
          ☰
        </button>
        <div class="topbar-title-wrap">
          ${crumbsHtml}
          <div class="topbar-title-row">
            <span class="topbar-title" title="${esc(s?.title ?? "Trace Inspector")}">
              ${esc(s?.title ?? "Trace Inspector")}
            </span>
            ${
              s
                ? `<button class="id-pill" data-action="copy-conv-id" title="Copy full conversation ID">${esc(s.conversationId.slice(0, 8))}</button>`
                : ""
            }
            ${
              s?.isLive
                ? `<span class="live-badge"><span class="live-dot"></span>LIVE</span>`
                : ""
            }
          </div>
        </div>
      </div>
      <div class="topbar-actions">
        ${
          s && state.canUpdateContext
            ? `<button class="btn" data-action="attach-trace" title="Attach trace summary to next chat message">+ Attach</button>`
            : ""
        }
        ${
          s && s.errorCount > 0 && state.canSendMessage
            ? `<button class="btn btn-danger" data-action="ask-debug-errors" title="Ask agent to diagnose errors in this trace">Debug ${s.errorCount} Err</button>`
            : ""
        }
        <button class="btn ${state.livePolling ? "btn-active" : ""}" data-action="toggle-live" title="Auto-refresh every 3s">
          ${state.livePolling ? "● Live" : "○ Live"}
        </button>
        <button class="btn btn-icon" data-action="refresh-all" title="Refresh traces" ${state.loadingTrace ? "disabled" : ""}>
          ↻
        </button>
      </div>
    </div>
  `;
}

function renderRail(): string {
  const activeId = state.activeTrace?.summary.conversationId ?? null;
  const itemsHtml =
    state.traces.length === 0
      ? `<div class="empty-state">
          <div>${state.loadingRail ? "Loading traces…" : "No matching traces found."}</div>
        </div>`
      : state.traces
          .map((t) => {
            const selected = t.conversationId === activeId ? "selected" : "";
            return `
              <button class="trace-item ${selected}" data-action="select-trace" data-id="${esc(t.conversationId)}">
                <div class="trace-item-top">
                  <div class="trace-item-title">${esc(t.title)}</div>
                  <div class="trace-item-time">${esc(fmtRelTime(t.mtimeMs))}</div>
                </div>
                <div class="trace-item-meta">
                  ${t.isLive ? `<span class="meta-chip live">● live</span>` : ""}
                  <span class="meta-chip">${t.stepCount} st</span>
                  <span class="meta-chip">${fmtTok(t.totalTokens)} tok</span>
                  <span class="meta-chip">${fmtDur(t.activeDurationMs || t.durationMs)}</span>
                  ${t.errorCount > 0 ? `<span class="meta-chip err">${t.errorCount} err</span>` : ""}
                  ${t.subagentCount > 0 ? `<span class="meta-chip sub">${t.subagentCount} sub</span>` : ""}
                </div>
              </button>
            `;
          })
          .join("");

  return `
    <div class="drawer-backdrop ${state.railOpen ? "open" : ""}" data-action="close-rail"></div>
    <aside class="trace-rail ${state.railOpen ? "" : "collapsed"}">
      <div class="rail-controls">
        <input
          id="rail-search"
          class="input-box"
          type="search"
          placeholder="Filter ${state.totalFound} traces…"
          value="${esc(state.railQuery)}"
        />
        <div class="rail-row">
          <select id="rail-sort" class="select-box" title="Sort traces">
            <option value="recent" ${state.railSort === "recent" ? "selected" : ""}>Sort: Recent</option>
            <option value="tokens" ${state.railSort === "tokens" ? "selected" : ""}>Sort: Most Tokens</option>
            <option value="errors" ${state.railSort === "errors" ? "selected" : ""}>Sort: Most Errors</option>
            <option value="duration" ${state.railSort === "duration" ? "selected" : ""}>Sort: Longest</option>
            <option value="steps" ${state.railSort === "steps" ? "selected" : ""}>Sort: Most Steps</option>
          </select>
          <button class="chip err-chip ${state.railOnlyErrors ? "active" : ""}" data-action="toggle-rail-errors">
            Errors
          </button>
        </div>
      </div>
      <div class="rail-list">${itemsHtml}</div>
    </aside>
  `;
}

function renderKpis(trace: ParsedTrace): string {
  const s = trace.summary;
  return `
    <div class="kpi-strip">
      <div class="kpi-card">
        <div class="kpi-label">Steps / Turns</div>
        <div class="kpi-value">${s.stepCount}</div>
        <div class="kpi-sub">${s.turnCount} turns · ${s.llmCallCount} LLM · ${s.toolCallCount} tools</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Tokens</div>
        <div class="kpi-value">${fmtTok(s.totalTokens)}</div>
        <div class="kpi-sub">${fmtTok(s.totalInputTokens)} in · ${fmtTok(s.totalCacheReadTokens)} cache · ${fmtTok(s.totalOutputTokens)} out</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Cache Hit Rate</div>
        <div class="kpi-value">${s.cacheHitRate.toFixed(1)}%</div>
        <div class="mini-bar"><div class="mini-bar-fill" style="width:${Math.min(100, s.cacheHitRate)}%"></div></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Active Time</div>
        <div class="kpi-value">${fmtDur(s.activeDurationMs)}</div>
        <div class="kpi-sub">Wall: ${fmtDur(s.durationMs)} · ${esc(s.models[0] ?? "—")}</div>
      </div>
      <div class="kpi-card clickable ${s.errorCount > 0 ? "has-errors" : ""}" data-action="jump-errors" title="Filter error steps">
        <div class="kpi-label">Errors</div>
        <div class="kpi-value">${s.errorCount}</div>
        <div class="kpi-sub">${s.errorCount > 0 ? "Click to filter errors" : "Clean run"} ${s.subagentCount > 0 ? `· ${s.subagentCount} sub` : ""}</div>
      </div>
    </div>
  `;
}

function renderTabsBar(trace: ParsedTrace): string {
  const filterChips: Array<[StepFilter, string]> = [
    ["all", `All (${trace.steps.length})`],
    ["user", "User"],
    ["llm", "LLM"],
    ["tool", "Tools"],
    ["error", `Errors (${trace.errorSteps.length})`],
    ["subagent", "Subagents"],
    ["checkpoint", "Checkpoints"],
  ];

  return `
    <div class="tabs-bar">
      <div class="tab-group">
        <button class="tab-btn ${state.activeTab === "waterfall" ? "active" : ""}" data-action="set-tab" data-tab="waterfall">Waterfall</button>
        <button class="tab-btn ${state.activeTab === "steps" ? "active" : ""}" data-action="set-tab" data-tab="steps">Steps</button>
        <button class="tab-btn ${state.activeTab === "analytics" ? "active" : ""}" data-action="set-tab" data-tab="analytics">Analytics</button>
      </div>
      ${
        state.activeTab !== "analytics"
          ? `<div class="filter-group">
              ${filterChips
                .map(
                  ([key, label]) =>
                    `<button class="chip ${key === "error" ? "err-chip" : ""} ${state.stepFilter === key ? "active" : ""}" data-action="set-filter" data-filter="${key}">${esc(label)}</button>`,
                )
                .join("")}
              ${
                state.toolFilter
                  ? `<button class="chip active" data-action="clear-tool-filter">Tool: ${esc(state.toolFilter)} ×</button>`
                  : ""
              }
              <div class="search-inline">
                <input
                  id="in-trace-search"
                  class="input-box"
                  type="search"
                  placeholder="Search steps (Enter=deep)…"
                  value="${esc(state.inTraceSearch)}"
                />
                ${
                  state.inTraceSearch.trim()
                    ? `<button class="btn" data-action="deep-search" ${state.deepSearching ? "disabled" : ""} title="Search full untruncated transcript_full.jsonl">${state.deepSearching ? "…" : "Deep"}</button>`
                    : ""
                }
              </div>
            </div>`
          : ""
      }
    </div>
  `;
}

function renderDeepSearchResults(): string {
  if (!state.deepSearchMatches) return "";
  const matches = state.deepSearchMatches;
  return `
    <div class="search-results-box">
      <div class="search-results-header">
        <span>Full Transcript Search: ${matches.length} match${matches.length === 1 ? "" : "es"} for "${esc(state.inTraceSearch)}"</span>
        <button class="link-btn" data-action="clear-deep-search">Clear</button>
      </div>
      ${
        matches.length === 0
          ? `<div style="font-size:11.5px;color:var(--text-secondary)">No matches found in transcript_full.jsonl.</div>`
          : matches
              .slice(0, 30)
              .map(
                (m) => `
                  <div class="search-match-item" data-action="select-step" data-step="${m.stepIndex}">
                    <div style="display:flex;align-items:center;gap:6px;font-size:11px">
                      <span class="step-num">#${m.stepIndex}</span>
                      <strong>${esc(m.label)}</strong>
                      <span class="meta-chip">${esc(m.field)}</span>
                      ${m.isError ? `<span class="meta-chip err">ERR</span>` : ""}
                    </div>
                    <div class="stream-card-preview">${esc(m.snippet)}</div>
                  </div>
                `,
              )
              .join("")
      }
    </div>
  `;
}

function renderWaterfall(trace: ParsedTrace): string {
  const filteredSteps = getFilteredSteps();
  if (filteredSteps.length === 0) {
    return `
      ${renderDeepSearchResults()}
      <div class="empty-state">
        <div class="empty-title">No matching steps</div>
        <div>Try clearing the active filter or running a Deep search across the full transcript.</div>
      </div>
    `;
  }

  const byTurn = new Map<number, TraceStepSummary[]>();
  for (const st of filteredSteps) {
    const arr = byTurn.get(st.turnIndex) ?? [];
    arr.push(st);
    byTurn.set(st.turnIndex, arr);
  }

  const turnByIndex = new Map(trace.turns.map((t) => [t.turnIndex, t]));
  const sections: string[] = [renderDeepSearchResults()];

  for (const [turnIdx, steps] of byTurn.entries()) {
    const turn = turnByIndex.get(turnIdx);
    const turnDur = Math.max(100, turn?.durationMs ?? 1000);
    const collapsed = state.collapsedTurns.has(turnIdx);

    if (turn?.gapFromPreviousMs && turn.gapFromPreviousMs > 5000) {
      sections.push(
        `<div class="turn-gap">Idle ${esc(fmtDur(turn.gapFromPreviousMs))}</div>`,
      );
    }

    const rowsHtml = collapsed
      ? ""
      : `<div class="span-list">
          ${steps
            .map((st) => {
              const selected =
                state.selectedStepIndex === st.stepIndex ? "selected" : "";
              const errCls = st.isError ? "is-error" : "";
              const leftPct = Math.min(
                98,
                Math.max(0, (st.turnOffsetMs / turnDur) * 100),
              );
              const rawWidthPct =
                st.durationMs !== null && st.durationMs > 0
                  ? (st.durationMs / turnDur) * 100
                  : 1.2;
              const widthPct = Math.min(100 - leftPct, Math.max(1.2, rawWidthPct));
              const totalStepTok =
                st.inputTokens + st.cacheReadTokens + st.outputTokens;
              const isIndented = st.kind === "tool" || st.kind === "subagent";

              return `
                <div class="span-row ${selected} ${errCls}" data-action="select-step" data-step="${st.stepIndex}" title="#${st.stepIndex} ${esc(st.label)} — ${esc(st.subtitle)}">
                  <div class="span-info">
                    ${isIndented ? `<span class="span-indent"></span>` : ""}
                    <span class="step-num">#${st.stepIndex}</span>
                    <span class="kind-pill kind-${st.kind}">${kindShort(st.kind)}</span>
                    <div class="span-text">
                      <div class="span-label-line">
                        <span class="span-label">${esc(st.label)}</span>
                        ${totalStepTok > 0 ? `<span class="tok-tag">${fmtTok(totalStepTok)}</span>` : ""}
                        ${st.exitCode !== null && st.exitCode !== 0 ? `<span class="exit-tag">exit ${st.exitCode}</span>` : ""}
                        ${st.linkedConversationIds.length > 0 ? `<span class="meta-chip sub">sub</span>` : ""}
                      </div>
                      <div class="span-sub">${esc(st.subtitle || st.preview)}</div>
                    </div>
                  </div>
                  <div class="span-track">
                    <div class="span-bar" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%;background:${kindColorVar(st.kind)}"></div>
                  </div>
                  <div class="span-dur">${esc(fmtDur(st.durationMs))}</div>
                </div>
              `;
            })
            .join("")}
        </div>`;

    sections.push(`
      <section class="turn-section">
        <div class="turn-header" data-action="toggle-turn" data-turn="${turnIdx}">
          <div class="turn-header-left">
            <span>${collapsed ? "▸" : "▾"}</span>
            <span class="turn-badge">Turn ${turnIdx + 1}</span>
            <span class="turn-prompt">${esc(turn?.promptPreview || "(Session start)")}</span>
          </div>
          <div class="turn-header-right">
            <span>${steps.length} steps</span>
            <span>·</span>
            <span>${fmtTok((turn?.inputTokens ?? 0) + (turn?.cacheReadTokens ?? 0) + (turn?.outputTokens ?? 0))} tok</span>
            <span>·</span>
            <span>${fmtDur(turn?.durationMs ?? 0)}</span>
            ${(turn?.errorCount ?? 0) > 0 ? `<span class="meta-chip err">${turn!.errorCount} err</span>` : ""}
          </div>
        </div>
        ${rowsHtml}
      </section>
    `);
  }

  return sections.join("");
}

function renderStepsStream(): string {
  const steps = getFilteredSteps();
  if (steps.length === 0) {
    return `
      ${renderDeepSearchResults()}
      <div class="empty-state">
        <div class="empty-title">No matching steps</div>
        <div>Adjust filters or press Deep to search full untruncated outputs.</div>
      </div>
    `;
  }

  return `
    ${renderDeepSearchResults()}
    <div class="stream-list">
      ${steps
        .map((st) => {
          const selected =
            state.selectedStepIndex === st.stepIndex ? "selected" : "";
          const errCls = st.isError ? "is-error" : "";
          const tok = st.inputTokens + st.cacheReadTokens + st.outputTokens;
          return `
            <div class="stream-card ${selected} ${errCls}" data-action="select-step" data-step="${st.stepIndex}">
              <div class="stream-card-top">
                <div class="span-info">
                  <span class="step-num">#${st.stepIndex}</span>
                  <span class="kind-pill kind-${st.kind}">${kindShort(st.kind)}</span>
                  <span class="span-label">${esc(st.label)}</span>
                  ${st.model ? `<span class="meta-chip">${esc(st.model)}</span>` : ""}
                  ${tok > 0 ? `<span class="tok-tag">${fmtTok(st.inputTokens)} in / ${fmtTok(st.cacheReadTokens)} cache / ${fmtTok(st.outputTokens)} out</span>` : ""}
                  ${st.exitCode !== null && st.exitCode !== 0 ? `<span class="exit-tag">exit ${st.exitCode}</span>` : ""}
                </div>
                <div style="display:flex;align-items:center;gap:8px;font-family:var(--font-mono);font-size:10.5px;color:var(--text-tertiary)">
                  <span>${esc(fmtDur(st.durationMs))}</span>
                  <span>${esc(fmtClock(st.createdAt))}</span>
                </div>
              </div>
              <div class="stream-card-preview">${esc(st.subtitle || st.preview || st.thinkingPreview)}</div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderAnalytics(trace: ParsedTrace): string {
  const maxTurnTok = Math.max(
    1,
    ...trace.turns.map((t) => t.inputTokens + t.cacheReadTokens + t.outputTokens),
  );
  const maxToolMs = Math.max(
    1,
    ...trace.toolStats.map((t) => t.totalDurationMs),
  );

  const turnBarsHtml =
    trace.turns.length === 0
      ? `<div style="color:var(--text-secondary)">No token data recorded.</div>`
      : `<div class="turn-chart">
          ${trace.turns
            .map((t) => {
              const total = t.inputTokens + t.cacheReadTokens + t.outputTokens;
              const inW = (t.inputTokens / maxTurnTok) * 100;
              const cacheW = (t.cacheReadTokens / maxTurnTok) * 100;
              const outW = (t.outputTokens / maxTurnTok) * 100;
              return `
                <div class="turn-bar-row">
                  <span style="font-family:var(--font-mono);font-weight:600">T${t.turnIndex + 1}</span>
                  <div class="stacked-bar" title="Input: ${t.inputTokens} | Cache: ${t.cacheReadTokens} | Output: ${t.outputTokens}">
                    <div class="seg-input" style="width:${inW.toFixed(2)}%"></div>
                    <div class="seg-cache" style="width:${cacheW.toFixed(2)}%"></div>
                    <div class="seg-output" style="width:${outW.toFixed(2)}%"></div>
                  </div>
                  <span style="font-family:var(--font-mono);text-align:right;color:var(--text-secondary)">
                    ${fmtTok(total)} (${t.cacheHitRate}%)
                  </span>
                </div>
              `;
            })
            .join("")}
        </div>`;

  const toolRowsHtml =
    trace.toolStats.length === 0
      ? `<div style="color:var(--text-secondary)">No tool calls in this trace.</div>`
      : `<table class="data-table">
          <thead>
            <tr>
              <th>Tool</th>
              <th>Calls</th>
              <th>Total</th>
              <th>Avg</th>
              <th>Max</th>
              <th>Err</th>
            </tr>
          </thead>
          <tbody>
            ${trace.toolStats
              .map(
                (t) => `
                  <tr class="clickable-row" data-action="filter-tool" data-tool="${esc(t.name)}" title="Filter steps by ${esc(t.name)}">
                    <td class="name-cell">
                      <div>${esc(t.name)}</div>
                      <div class="mini-bar" style="margin-top:3px">
                        <div class="mini-bar-fill" style="width:${Math.max(3, (t.totalDurationMs / maxToolMs) * 100).toFixed(1)}%;background:var(--kind-tool)"></div>
                      </div>
                    </td>
                    <td>${t.count}</td>
                    <td>${fmtDur(t.totalDurationMs)}</td>
                    <td>${fmtDur(t.avgDurationMs)}</td>
                    <td>${fmtDur(t.maxDurationMs)}</td>
                    <td style="${t.errorCount > 0 ? "color:var(--danger-fg);font-weight:700" : ""}">${t.errorCount}</td>
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>`;

  const modelRowsHtml =
    trace.modelStats.length === 0
      ? `<div style="color:var(--text-secondary)">No model metadata found.</div>`
      : `<table class="data-table">
          <thead>
            <tr>
              <th>Model</th>
              <th>Calls</th>
              <th>Input</th>
              <th>Cache</th>
              <th>Output</th>
              <th>Hit %</th>
            </tr>
          </thead>
          <tbody>
            ${trace.modelStats
              .map(
                (m) => `
                  <tr>
                    <td class="name-cell">${esc(m.model)}</td>
                    <td>${m.calls}</td>
                    <td>${fmtTok(m.inputTokens)}</td>
                    <td>${fmtTok(m.cacheReadTokens)}</td>
                    <td>${fmtTok(m.outputTokens)}</td>
                    <td>${m.cacheHitRate}%</td>
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>`;

  const slowestHtml =
    trace.slowestSteps.length === 0
      ? `<div style="color:var(--text-secondary)">No step timings available.</div>`
      : `<table class="data-table">
          <thead>
            <tr>
              <th>Step</th>
              <th>Label</th>
              <th>Turn</th>
              <th>Duration</th>
            </tr>
          </thead>
          <tbody>
            ${trace.slowestSteps
              .map(
                (s) => `
                  <tr class="clickable-row" data-action="select-step" data-step="${s.stepIndex}">
                    <td>#${s.stepIndex}</td>
                    <td class="name-cell">${esc(s.label)}</td>
                    <td>T${s.turnIndex + 1}</td>
                    <td>${fmtDur(s.durationMs)}</td>
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>`;

  const subagentsHtml =
    trace.subagents.length === 0
      ? `<div style="color:var(--text-secondary)">No linked subagent traces detected in this conversation.</div>`
      : trace.subagents
          .map(
            (sub) => `
              <div class="subagent-card" data-action="open-subagent" data-id="${esc(sub.conversationId)}">
                <div style="min-width:0">
                  <div style="font-weight:600;font-size:12px">${esc(sub.role || sub.typeName || "Subagent")} — ${esc(sub.title)}</div>
                  <div style="font-size:11px;color:var(--text-secondary);font-family:var(--font-mono)">
                    ${esc(sub.conversationId.slice(0, 8))} · spawned @ #${sub.spawnedAtStep} · ${sub.stepCount} steps · ${fmtTok(sub.totalTokens)} tok · ${fmtDur(sub.durationMs)}
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                  ${sub.errorCount > 0 ? `<span class="meta-chip err">${sub.errorCount} err</span>` : ""}
                  <span class="link-btn">Inspect →</span>
                </div>
              </div>
            `,
          )
          .join("");

  return `
    <div class="analytics-grid">
      <div class="panel-card full-width">
        <div class="panel-card-header">
          <span>Token Usage per Turn</span>
          <div class="legend-row">
            <span class="legend-item"><span class="legend-swatch" style="background:var(--tok-input)"></span>Input</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--tok-cache)"></span>Cache Read</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--tok-output)"></span>Output</span>
          </div>
        </div>
        <div class="panel-card-body">${turnBarsHtml}</div>
      </div>
      <div class="panel-card">
        <div class="panel-card-header"><span>Tool Latency &amp; Calls</span></div>
        <div class="panel-card-body">${toolRowsHtml}</div>
      </div>
      <div class="panel-card">
        <div class="panel-card-header"><span>Slowest Steps</span></div>
        <div class="panel-card-body">${slowestHtml}</div>
      </div>
      <div class="panel-card">
        <div class="panel-card-header"><span>Model Breakdown</span></div>
        <div class="panel-card-body">${modelRowsHtml}</div>
      </div>
      <div class="panel-card">
        <div class="panel-card-header"><span>Linked Subagents (${trace.subagents.length})</span></div>
        <div class="panel-card-body">${subagentsHtml}</div>
      </div>
    </div>
  `;
}

function renderInspector(): string {
  if (state.selectedStepIndex === null) {
    return `<aside class="inspector hidden"></aside>`;
  }

  const d = state.stepDetail;
  const steps = getFilteredSteps();
  const pos = steps.findIndex((s) => s.stepIndex === state.selectedStepIndex);
  const prevStep = pos > 0 ? steps[pos - 1].stepIndex : null;
  const nextStep =
    pos >= 0 && pos < steps.length - 1 ? steps[pos + 1].stepIndex : null;

  let bodyHtml = "";
  if (state.loadingDetail && (!d || d.stepIndex !== state.selectedStepIndex)) {
    bodyHtml = `<div class="empty-state"><div>Loading full step #${state.selectedStepIndex} from transcript_full.jsonl…</div></div>`;
  } else if (d) {
    if (state.inspectorTab === "raw") {
      bodyHtml = `
        <div class="detail-section">
          <div class="detail-section-header">
            <span>Raw JSONL Entry (${esc(d.sourceFile)})</span>
            <button class="link-btn" data-action="copy-raw-json">Copy JSON</button>
          </div>
          <pre class="detail-pre">${esc(d.rawJson)}</pre>
        </div>
      `;
    } else {
      const blocks: string[] = [];

      if (d.isError && d.errorText) {
        blocks.push(`<div class="error-callout">${esc(d.errorText)}</div>`);
      }

      if (d.linkedConversationIds.length > 0) {
        blocks.push(`
          <div class="detail-section">
            <div class="detail-section-header"><span>Linked Subagent Conversations</span></div>
            <div style="padding:8px;display:flex;flex-wrap:wrap;gap:6px">
              ${d.linkedConversationIds
                .map(
                  (id) =>
                    `<button class="btn btn-primary" data-action="open-subagent" data-id="${esc(id)}">Inspect Subagent ${esc(id.slice(0, 8))} →</button>`,
                )
                .join("")}
            </div>
          </div>
        `);
      }

      if (d.userRequestText) {
        blocks.push(`
          <div class="detail-section">
            <div class="detail-section-header">
              <span>User Request</span>
              <button class="link-btn" data-action="copy-content">Copy</button>
            </div>
            <div class="detail-prose">${esc(d.userRequestText)}</div>
          </div>
        `);
      }

      if (d.thinking) {
        blocks.push(`
          <div class="detail-section">
            <div class="detail-section-header">
              <span>Thinking (${d.thinking.length.toLocaleString()} chars)</span>
              <button class="link-btn" data-action="copy-thinking">Copy</button>
            </div>
            <div class="detail-prose">${esc(d.thinking)}</div>
          </div>
        `);
      }

      if (d.toolName && d.toolArgs !== null && d.toolArgs !== undefined) {
        blocks.push(`
          <div class="detail-section">
            <div class="detail-section-header">
              <span>Tool Call Arguments — ${esc(d.toolName)}</span>
              <div style="display:flex;gap:6px">
                ${d.plannerStepIndex !== null ? `<button class="link-btn" data-action="select-step" data-step="${d.plannerStepIndex}">Planner #${d.plannerStepIndex}</button>` : ""}
                <button class="link-btn" data-action="copy-tool-args">Copy JSON</button>
              </div>
            </div>
            <pre class="detail-pre">${esc(JSON.stringify(d.toolArgs, null, 2))}</pre>
          </div>
        `);
      }

      if (d.toolCalls.length > 0) {
        blocks.push(`
          <div class="detail-section">
            <div class="detail-section-header"><span>Tool Calls (${d.toolCalls.length})</span></div>
            <div>
              ${d.toolCalls
                .map(
                  (tc) => `
                    <div class="tool-call-card">
                      <div class="tool-call-top">
                        <div style="display:flex;align-items:center;gap:6px">
                          <span class="kind-pill ${tc.isError ? "kind-error" : "kind-tool"}">${tc.isError ? "ERR" : "CALL"}</span>
                          <strong>${esc(tc.name)}</strong>
                          ${tc.durationMs !== null ? `<span class="meta-chip">${fmtDur(tc.durationMs)}</span>` : ""}
                          ${tc.exitCode !== null && tc.exitCode !== 0 ? `<span class="exit-tag">exit ${tc.exitCode}</span>` : ""}
                        </div>
                        <div style="display:flex;gap:4px">
                          ${tc.filePath ? `<button class="link-btn" data-action="open-file" data-path="${esc(tc.filePath)}">Open File</button>` : ""}
                          ${tc.resultStepIndex !== null ? `<button class="link-btn" data-action="select-step" data-step="${tc.resultStepIndex}">Result #${tc.resultStepIndex} →</button>` : ""}
                        </div>
                      </div>
                      <pre class="detail-pre" style="max-height:180px">${esc(JSON.stringify(tc.args, null, 2))}</pre>
                    </div>
                  `,
                )
                .join("")}
            </div>
          </div>
        `);
      }

      if (d.content !== null) {
        const showingLabel =
          d.contentTotalLength > d.content.length
            ? `Showing ${d.content.length.toLocaleString()} / ${d.contentTotalLength.toLocaleString()} chars`
            : `${d.contentTotalLength.toLocaleString()} chars`;
        blocks.push(`
          <div class="detail-section">
            <div class="detail-section-header">
              <span>${d.rawType === "GENERIC" ? "Tool Output" : d.rawType === "PLANNER_RESPONSE" ? "Model Response" : "Content"} (${showingLabel})</span>
              <button class="link-btn" data-action="copy-content">Copy</button>
            </div>
            <pre class="detail-pre">${esc(d.content)}</pre>
            ${
              d.contentHasMore
                ? `<div style="padding:7px 10px;border-top:1px solid var(--border-secondary);background:var(--bg-secondary)">
                    <button class="btn" data-action="load-more-content">Load more output (+80 KB)</button>
                  </div>`
                : ""
            }
          </div>
        `);
      }

      if (d.stepOutputFile) {
        blocks.push(`
          <div class="detail-section">
            <div class="detail-section-header">
              <span>Spilled Step Output File (${fmtBytes(d.stepOutputFile.bytes)})</span>
              <div style="display:flex;gap:6px">
                <button class="link-btn" data-action="open-file" data-path="${esc(d.stepOutputFile.path)}">Open File</button>
                <button class="link-btn" data-action="load-spilled-output">Load Inline</button>
              </div>
            </div>
            ${
              state.spilledOutput
                ? `<pre class="detail-pre">${esc(state.spilledOutput.content)}</pre>
                   ${state.spilledOutput.hasMore ? `<div style="padding:7px 10px;border-top:1px solid var(--border-secondary)"><button class="btn" data-action="load-more-spilled">Load more (+80 KB)</button></div>` : ""}`
                : `<div style="padding:8px 10px;font-size:11.5px;color:var(--text-secondary)">Full command output saved to disk. Click "Load Inline" or "Open File" to view.</div>`
            }
          </div>
        `);
      }

      if (blocks.length === 0) {
        blocks.push(
          `<div class="empty-state"><div>No textual body for this step. Switch to Raw JSON to view all fields.</div></div>`,
        );
      }

      bodyHtml = blocks.join("");
    }
  }

  return `
    <aside class="inspector">
      <div class="inspector-header">
        <div class="inspector-header-top">
          <div class="inspector-title">
            <span class="step-num">#${state.selectedStepIndex}</span>
            <span>${esc(d?.toolName ?? d?.rawType ?? "Step")}</span>
            ${d?.exitCode !== null && d?.exitCode !== undefined ? `<span class="meta-chip ${d.exitCode !== 0 ? "err" : ""}">exit ${d.exitCode}</span>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:4px">
            <button class="btn btn-icon" data-action="select-step" data-step="${prevStep ?? ""}" ${prevStep === null ? "disabled" : ""} title="Previous step (↑)">↑</button>
            <button class="btn btn-icon" data-action="select-step" data-step="${nextStep ?? ""}" ${nextStep === null ? "disabled" : ""} title="Next step (↓)">↓</button>
            <button class="btn btn-icon" data-action="close-inspector" title="Close (Esc)">✕</button>
          </div>
        </div>
        ${
          d
            ? `<div class="inspector-meta-bar">
                <span>${esc(d.status)}</span>
                ${d.durationMs !== null ? `<span>· ${fmtDur(d.durationMs)}</span>` : ""}
                ${d.createdAt ? `<span>· ${esc(fmtClock(d.createdAt))}</span>` : ""}
                ${d.model ? `<span>· ${esc(d.model)}</span>` : ""}
                ${d.inputTokens + d.cacheReadTokens + d.outputTokens > 0 ? `<span>· ${fmtTok(d.inputTokens)} in / ${fmtTok(d.cacheReadTokens)} cache / ${fmtTok(d.outputTokens)} out</span>` : ""}
                <span>· ${esc(d.sourceFile)}</span>
              </div>`
            : ""
        }
        <div class="inspector-actions">
          <button class="tab-btn ${state.inspectorTab === "formatted" ? "active" : ""}" data-action="set-inspector-tab" data-tab="formatted">Formatted</button>
          <button class="tab-btn ${state.inspectorTab === "raw" ? "active" : ""}" data-action="set-inspector-tab" data-tab="raw">Raw JSON</button>
          <span style="flex:1"></span>
          ${d?.filePath ? `<button class="btn" data-action="open-file" data-path="${esc(d.filePath)}">Open File</button>` : ""}
          ${d && state.canUpdateContext ? `<button class="btn" data-action="attach-step">+ Attach</button>` : ""}
          ${d && state.canSendMessage ? `<button class="btn btn-primary" data-action="ask-analyze-step">Ask Agent</button>` : ""}
        </div>
      </div>
      <div class="inspector-body">${bodyHtml}</div>
    </aside>
  `;
}

function render(): void {
  const root = document.getElementById("root");
  if (!root) return;

  // Preserve active input focus and cursor across renders
  const activeEl = document.activeElement as HTMLInputElement | null;
  const activeId = activeEl?.id ?? null;
  const selStart = activeEl?.selectionStart ?? null;
  const selEnd = activeEl?.selectionEnd ?? null;

  const trace = state.activeTrace;
  let mainContent = "";

  if (state.errorBanner) {
    mainContent = `
      <div style="padding:12px">
        <div class="error-callout">${esc(state.errorBanner)}</div>
      </div>
    `;
  } else if (!trace && state.loadingTrace) {
    mainContent = `<div class="empty-state"><div class="empty-title">Loading trace…</div></div>`;
  } else if (!trace) {
    mainContent = `
      <div class="empty-state">
        <div class="empty-title">Select a trace to inspect</div>
        <div>Found ${state.totalFound} local Antigravity conversation traces.</div>
      </div>
    `;
  } else {
    const viewHtml =
      state.activeTab === "waterfall"
        ? renderWaterfall(trace)
        : state.activeTab === "steps"
          ? renderStepsStream()
          : renderAnalytics(trace);

    mainContent = `
      ${renderKpis(trace)}
      ${renderTabsBar(trace)}
      <div class="content-split">
        <div class="main-pane">${viewHtml}</div>
        ${renderInspector()}
      </div>
    `;
  }

  root.innerHTML = `
    ${renderTopbar()}
    <div class="body-split">
      ${renderRail()}
      <main class="workspace">
        ${mainContent}
      </main>
    </div>
    <div class="statusbar">
      <span>${state.totalFound} local traces ${state.brainDir ? `· ${esc(state.brainDir)}` : ""}</span>
      <span>${state.lastUpdatedLabel ? `Updated ${esc(state.lastUpdatedLabel)}` : ""} · ↑/↓ navigate · Esc close</span>
    </div>
  `;

  if (activeId) {
    const restored = document.getElementById(activeId) as HTMLInputElement | null;
    if (restored) {
      restored.focus();
      if (selStart !== null && selEnd !== null && restored.setSelectionRange) {
        try {
          restored.setSelectionRange(selStart, selEnd);
        } catch {
          // ignore non-text inputs
        }
      }
    }
  }
}

// ============================================================================
// Event Delegation & Keyboard Navigation
// ============================================================================

document.addEventListener("click", (ev) => {
  const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
    "[data-action]",
  );
  if (!target) return;
  const action = target.dataset.action;

  switch (action) {
    case "toggle-rail":
      state.railOpen = !state.railOpen;
      render();
      break;
    case "close-rail":
      state.railOpen = false;
      render();
      break;
    case "toggle-live":
      toggleLivePolling();
      break;
    case "refresh-all":
      void refreshTraceList();
      if (state.activeTrace) {
        void loadTrace(state.activeTrace.summary.conversationId, {
          preserveSelection: true,
        });
      }
      break;
    case "select-trace": {
      const id = target.dataset.id;
      if (id) void loadTrace(id);
      break;
    }
    case "open-subagent": {
      const id = target.dataset.id;
      if (id) void loadTrace(id, { pushBreadcrumb: true });
      break;
    }
    case "crumb": {
      const idx = Number(target.dataset.index);
      const item = state.breadcrumbs[idx];
      if (item) {
        state.breadcrumbs = state.breadcrumbs.slice(0, idx);
        void loadTrace(item.id, { preserveSelection: false });
      }
      break;
    }
    case "copy-conv-id":
      if (state.activeTrace) {
        void copyText(
          state.activeTrace.summary.conversationId,
          "conversation ID",
        );
      }
      break;
    case "toggle-rail-errors":
      state.railOnlyErrors = !state.railOnlyErrors;
      void refreshTraceList();
      break;
    case "set-tab": {
      const tab = target.dataset.tab as ActiveTab;
      if (tab) {
        state.activeTab = tab;
        render();
      }
      break;
    }
    case "set-filter": {
      const filter = target.dataset.filter as StepFilter;
      if (filter) {
        state.stepFilter = filter;
        render();
      }
      break;
    }
    case "jump-errors":
      if (state.activeTrace && state.activeTrace.summary.errorCount > 0) {
        state.stepFilter = state.stepFilter === "error" ? "all" : "error";
        if (state.activeTab === "analytics") state.activeTab = "waterfall";
        render();
      }
      break;
    case "filter-tool": {
      const tool = target.dataset.tool;
      if (tool) {
        state.toolFilter = tool;
        state.stepFilter = "all";
        state.activeTab = "steps";
        render();
      }
      break;
    }
    case "clear-tool-filter":
      state.toolFilter = null;
      render();
      break;
    case "toggle-turn": {
      const turnIdx = Number(target.dataset.turn);
      if (state.collapsedTurns.has(turnIdx)) {
        state.collapsedTurns.delete(turnIdx);
      } else {
        state.collapsedTurns.add(turnIdx);
      }
      render();
      break;
    }
    case "select-step": {
      const stepStr = target.dataset.step;
      if (!stepStr || !state.activeTrace) return;
      const stepIdx = Number(stepStr);
      if (Number.isFinite(stepIdx)) {
        void loadStepDetail(state.activeTrace.summary.conversationId, stepIdx);
      }
      break;
    }
    case "close-inspector":
      state.selectedStepIndex = null;
      state.stepDetail = null;
      state.spilledOutput = null;
      render();
      break;
    case "set-inspector-tab": {
      const tab = target.dataset.tab as InspectorSubTab;
      if (tab) {
        state.inspectorTab = tab;
        render();
      }
      break;
    }
    case "deep-search":
      void runDeepSearch();
      break;
    case "clear-deep-search":
      state.deepSearchMatches = null;
      render();
      break;
    case "open-file": {
      const p = target.dataset.path;
      if (p) void openFileInAuxPane(p);
      break;
    }
    case "copy-raw-json":
      if (state.stepDetail) void copyText(state.stepDetail.rawJson, "raw JSON");
      break;
    case "copy-thinking":
      if (state.stepDetail?.thinking) {
        void copyText(state.stepDetail.thinking, "thinking");
      }
      break;
    case "copy-tool-args":
      if (state.stepDetail?.toolArgs) {
        void copyText(
          JSON.stringify(state.stepDetail.toolArgs, null, 2),
          "tool args",
        );
      }
      break;
    case "copy-content":
      if (state.stepDetail) {
        void copyText(
          state.stepDetail.userRequestText ?? state.stepDetail.content ?? "",
          "content",
        );
      }
      break;
    case "load-more-content":
      if (state.stepDetail && state.activeTrace) {
        const nextOffset = (state.stepDetail.content ?? "").length;
        void loadStepDetail(
          state.activeTrace.summary.conversationId,
          state.stepDetail.stepIndex,
          nextOffset,
          true,
        );
      }
      break;
    case "load-spilled-output":
      if (state.stepDetail && state.activeTrace) {
        void loadSpilledOutputFile(
          state.activeTrace.summary.conversationId,
          state.stepDetail.stepIndex,
          0,
        );
      }
      break;
    case "load-more-spilled":
      if (state.stepDetail && state.activeTrace && state.spilledOutput) {
        void loadSpilledOutputFile(
          state.activeTrace.summary.conversationId,
          state.stepDetail.stepIndex,
          state.spilledOutput.content.length,
        );
      }
      break;
    case "attach-step":
      if (state.stepDetail) void attachStepToChat(state.stepDetail);
      break;
    case "attach-trace":
      if (state.activeTrace) void attachTraceSummaryToChat(state.activeTrace);
      break;
    case "ask-analyze-step":
      if (state.stepDetail) {
        const d = state.stepDetail;
        void askAgentToAnalyze(
          `Analyze step #${d.stepIndex} (${d.toolName ?? d.rawType}) in trace ${d.conversationId}${d.isError ? ` which failed (${d.errorText ?? "error"})` : ""}. Explain what happened and any issues or optimizations.`,
        );
      }
      break;
    case "ask-debug-errors":
      if (state.activeTrace) {
        const s = state.activeTrace.summary;
        void askAgentToAnalyze(
          `Inspect trace ${s.conversationId} ("${s.title}") and diagnose all ${s.errorCount} error(s) found in its steps.`,
        );
      }
      break;
  }
});

document.addEventListener("input", (ev) => {
  const target = ev.target as HTMLInputElement | null;
  if (!target) return;
  if (target.id === "rail-search") {
    state.railQuery = target.value;
    if (railSearchDebounce !== null) window.clearTimeout(railSearchDebounce);
    railSearchDebounce = window.setTimeout(() => {
      void refreshTraceList();
    }, 220);
  } else if (target.id === "in-trace-search") {
    state.inTraceSearch = target.value;
    if (!state.inTraceSearch.trim()) state.deepSearchMatches = null;
    render();
  }
});

document.addEventListener("change", (ev) => {
  const target = ev.target as HTMLSelectElement | null;
  if (!target) return;
  if (target.id === "rail-sort") {
    state.railSort = target.value as SortBy;
    void refreshTraceList();
  }
});

document.addEventListener("keydown", (ev) => {
  const activeTag = (document.activeElement?.tagName ?? "").toLowerCase();
  const inInput = activeTag === "input" || activeTag === "textarea" || activeTag === "select";

  if (ev.key === "Enter" && document.activeElement?.id === "in-trace-search") {
    ev.preventDefault();
    void runDeepSearch();
    return;
  }

  if (inInput) return;

  if (ev.key === "Escape" && state.selectedStepIndex !== null) {
    state.selectedStepIndex = null;
    state.stepDetail = null;
    render();
    return;
  }

  if (ev.key === "/") {
    const searchEl = document.getElementById("in-trace-search") as HTMLInputElement | null;
    if (searchEl) {
      ev.preventDefault();
      searchEl.focus();
    }
    return;
  }

  if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && state.activeTrace) {
    const steps = getFilteredSteps();
    if (steps.length === 0) return;
    ev.preventDefault();
    const curPos = steps.findIndex((s) => s.stepIndex === state.selectedStepIndex);
    let nextPos = 0;
    if (curPos < 0) {
      nextPos = ev.key === "ArrowDown" ? 0 : steps.length - 1;
    } else {
      nextPos =
        ev.key === "ArrowDown"
          ? Math.min(steps.length - 1, curPos + 1)
          : Math.max(0, curPos - 1);
    }
    const targetStep = steps[nextPos];
    if (targetStep && targetStep.stepIndex !== state.selectedStepIndex) {
      void loadStepDetail(
        state.activeTrace.summary.conversationId,
        targetStep.stepIndex,
      );
    }
  }
});

// ============================================================================
// MCP App Handshake (register handlers BEFORE connect!)
// ============================================================================

app.ontoolinput = () => {
  state.loadingTrace = true;
  render();
};

app.ontoolcancelled = () => {
  state.loadingTrace = false;
  render();
};

app.ontoolresult = (result) => {
  state.hasReceivedInitialResult = true;
  state.loadingTrace = false;
  state.errorBanner = null;
  const payload = result.structuredContent as OpenPayload | undefined;
  if (!payload) {
    void bootstrapFallback();
    return;
  }
  if (Array.isArray(payload.traces)) state.traces = payload.traces;
  if (typeof payload.totalFound === "number") {
    state.totalFound = payload.totalFound;
  }
  if (typeof payload.brainDir === "string") state.brainDir = payload.brainDir;
  if (payload.initialFilter) state.stepFilter = payload.initialFilter;
  if (payload.initialSearch) state.inTraceSearch = payload.initialSearch;
  state.lastUpdatedLabel = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  if (payload.activeTrace) {
    state.activeTrace = payload.activeTrace;
    // If initial payload trimmed steps to stay under 1 MiB trajectory cap, fetch full trace immediately
    if (payload.activeTrace.stepsTruncated) {
      void loadTrace(payload.activeTrace.summary.conversationId, {
        preserveSelection: false,
        selectStep: payload.initialStepIndex ?? null,
      });
      return;
    }
    if (
      payload.initialStepIndex !== null &&
      payload.initialStepIndex !== undefined
    ) {
      void loadStepDetail(
        payload.activeTrace.summary.conversationId,
        payload.initialStepIndex,
      );
      return;
    }
  }
  render();
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
};

async function bootstrapFallback(): Promise<void> {
  await refreshTraceList();
  if (!state.activeTrace && state.traces.length > 0) {
    await loadTrace(state.traces[0].conversationId);
  }
}

async function boot(): Promise<void> {
  await app.connect();
  applyThemeFromContext();
  const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
  state.canSendMessage = Boolean(caps?.message);
  state.canUpdateContext = Boolean(caps?.updateModelContext);

  // Fallback if opened without an immediate toolresult delivery
  window.setTimeout(() => {
    if (!state.hasReceivedInitialResult && state.traces.length === 0) {
      void bootstrapFallback();
    }
  }, 900);
}

boot().catch((err) => {
  state.errorBanner = `Failed to connect MCP App: ${err instanceof Error ? err.message : String(err)}`;
  render();
});
