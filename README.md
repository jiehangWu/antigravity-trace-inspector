# Antigravity Trace Inspector

An [Antigravity](https://antigravity.google) MCP App plugin for inspecting local agent conversation traces — directly in the **auxiliary side pane**, **full-page left sidebar**, or via **chat tools and skills**.

## Features

- **Interactive Waterfall Timeline**: Turn-grouped Gantt spans for user prompts, LLM thinking/planning steps, paired parallel tool calls, checkpoints, system messages, subagent spawns, and errors, with idle-gap separators between turns.
- **Full Step Detail Inspector**: Click any span to load the complete untruncated step from `transcript_full.jsonl` (and spilled `.system_generated/steps/<n>/output.txt` files), toggle between formatted sections and raw JSON, jump between planner calls and tool results, and open referenced workspace files in Antigravity's side pane.
- **Token & Latency Analytics**: Per-turn stacked token charts (fresh input, cache read, output + cache hit rate), per-tool latency and error tables, model breakdown, slowest steps, and clickable linked subagent traces with breadcrumb navigation.
- **Deep Full-Transcript Search & Live Mode**: Filter steps instantaneously, run full-text search across `transcript_full.jsonl`, and enable 3-second live auto-refresh while an agent is running.
- **Native Antigravity Integration**: Adapts live to Antigravity light/dark theme tokens, supports attaching a trace summary or individual step to your next chat message (`+ Attach`), and sends focused debugging prompts (`Ask Agent` / `Debug Err`).

## Installation

Pre-built standalone bundles (`dist/server.mjs` and `dist/app.html`) are committed so the plugin runs with Node.js (>= 20) and zero `npm install` step required:

```bash
git clone https://github.com/jiehangWu/antigravity-trace-inspector.git \
  ~/.gemini/config/plugins/trace-inspector
```

Antigravity automatically discovers plugins in `~/.gemini/config/plugins/`. *(If the new sidebar or side-pane menu entry hasn't appeared yet in the desktop UI cache, refresh or restart the Antigravity app once.)*

## Opening Trace Inspector

1. **Side Pane (`aux_pane`)**: Click **`+`** in the auxiliary side pane and select **Trace Inspector**.
2. **Full-Page Sidebar (`global`)**: Click **Trace Inspector** in the left sidebar.
3. **Chat**: Ask Antigravity to open the Trace Inspector or analyze any conversation trace (for example, *"Open the Trace Inspector"* or *"Inspect my latest trace and show the slowest tools"*).

## MCP Tools Included

| Tool | Visibility | Description |
| --- | --- | --- |
| `open_trace_inspector` | Model + App | Opens or updates the interactive Trace Inspector UI (side pane & sidebar entrypoints) |
| `list_traces` | Model + App | Lists local conversation traces with token, cache hit, timing, tool, and error summaries |
| `inspect_trace` | Model + App | Returns turn metrics, tool latency stats, errors, subagents, and compact step timeline |
| `get_trace_step` | Model + App | Reads untruncated step details from `transcript_full.jsonl` with offset paging |
| `search_traces` | Model + App | Searches across one or all local traces (substring or regex) |
| `app_*` | App only | Fast UI helpers for refreshing traces, loading full step timelines, full step details, and spilled output files |

## Development & Rebuilding

```bash
npm install
npm run build
```

This bundles `src/server.ts` → `dist/server.mjs` and `src/ui/*` → `dist/app.html` (single self-contained HTML document via `esbuild`). After rebuilding, restart `trace-inspector_trace-inspector` from **MCP Servers** settings (or via `RefreshMcpServers`).

You can also point `TRACE_INSPECTOR_APP_HTML` at a local HTML file path for live UI iteration without restarting the server, or `TRACE_INSPECTOR_BRAIN_DIR` to inspect transcripts from an alternate directory.

## License

MIT
