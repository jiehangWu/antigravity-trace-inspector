---
name: inspect-traces
description: >-
  Inspect, visualize, search, and debug Antigravity agent conversation traces
  (steps, thinking, tool calls, timings, token usage, cache hit rates, errors,
  and linked subagents). Use whenever the user asks to inspect traces, open the
  Trace Inspector UI, analyze agent performance or token consumption, or debug
  failed tool calls in a current or past conversation.
---

# Inspecting Antigravity Traces

This plugin exposes the `trace-inspector_trace-inspector` MCP server with both
an interactive Trace Inspector UI (side pane + full-page sidebar) and
programmatic analysis tools backed by local Antigravity conversation transcripts
(`~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/`).

## When to Open the Interactive UI

When the user wants to browse, explore, or visually inspect traces:

- Call **`open_trace_inspector`** on `trace-inspector_trace-inspector`.
  - Pass `{}` to open the most recently updated trace (or pass a specific
    `conversation_id`, `step_index`, `filter`, or `search`).
  - Calling `open_trace_inspector` opens or updates the interactive **Trace
    Inspector** side pane with a turn-grouped waterfall timeline, step stream,
    token/tool analytics, subagent links, and full untruncated step viewer.
- Users can also open **Trace Inspector** directly at any time from:
  - The side pane **`+`** menu (**Trace Inspector**), or
  - The left sidebar (**Trace Inspector**, full-page view).

## Programmatic Trace Analysis Workflow

When the user asks you to diagnose an issue, audit token/cache usage, find
bottlenecks, or search past runs:

1. **Discover traces**: Call `list_traces` (supports `query`, `only_errors`,
   `sort_by`: `recent` | `tokens` | `errors` | `duration` | `steps`, and
   `limit`).
2. **Summarize a trace**: Call `inspect_trace` with `conversation_id` to get
   aggregate token and cache hit rate metrics, per-tool latency stats, slowest
   steps, error steps, linked subagents, and a compact timeline.
3. **Inspect full step details**: Call `get_trace_step` with `conversation_id`
   and `step_index` to read untruncated `thinking`, tool call arguments,
   command exit codes, error details, and full output from
   `transcript_full.jsonl` (use `offset` and `max_chars` to paginate very large
   outputs).
4. **Search across traces**: Call `search_traces` with `query` (and optional
   `conversation_id`, `regex`, `use_full_transcript`) to locate specific errors,
   tool invocations, prompts, or strings.
5. **Pair visual + narrative analysis**: If you pinpoint a failing step or slow
   bottleneck, call `open_trace_inspector` with `conversation_id` and
   `step_index` so the user can view the exact span in the side pane alongside
   your summary.
