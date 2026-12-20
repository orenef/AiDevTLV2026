---
name: qa-naive-baseline
description: Unoptimized baseline QA skill using Vercel agent-browser to capture full-page screenshots across multiple viewports and dump the full DOM/CSS/accessibility tree into LLM context for every validation check. Use as a benchmark to measure token, latency, and cost savings against qa-guardian-optimized.
---

# qa-naive-baseline (Benchmark / Anti-Pattern)

Establishes the naive "send everything to the LLM" QA baseline so teams can honestly measure token consumption, latency, and cost improvements against `qa-guardian-optimized`.

## How It Works
Using **Vercel `agent-browser`** (`set viewport`, `open`, `click`, `screenshot --full`, `snapshot`, `eval`), the baseline agent runs one LLM check per validation category (e.g., `colors`, `spacing`, `overflow`, `component-usage`, `design-alignment`).

For **each** check, it packs into LLM context:
- Full-page screenshots across desktop (`1280px` / `1440px`), tablet (`1024px`), and mobile (`375px` / `390px`)
- The entire raw HTML DOM (`document.documentElement.outerHTML`) and/or full accessibility snapshot
- Computed styles for every element + full stylesheet rules
- The reference design image (`.handshake/figma-reference.png`) and `.handshake/figma-spec.json`

## Host-Orchestrated Execution (No External API Key)
1. Capture full-page screenshots (`.handshake/naive-*.png`) and write per-check prompt payloads to `.handshake/llm-queue/naive-requests.json`.
2. Launch one subagent per check to inspect the screenshots + full DOM/CSS payload and write structured findings to `.handshake/llm-queue/naive-responses.json`:
   ```json
   {
     "executor": "Host orchestrator (subagents)",
     "responses": [
       { "check": "colors", "latencyMs": 4200, "findingsCount": 1, "response": "[...]" }
     ]
   }
   ```
3. Merge real wall-clock latencies, call counts, and payload-derived token estimates (`chars / 4` + ~258 tokens per 768px image tile) into `.handshake/telemetry.json` under `"naive"`.

## Why It's an Anti-Pattern (and Useful Benchmark)
- Sends 10x–50x more tokens than necessary on checks that deterministic code can verify in milliseconds with 0% hallucination rate.
- Re-sends full-page screenshots and full DOM trees across every check and every retry loop.
- Use this skill **only** to establish a baseline benchmark; use `qa-guardian-optimized` in daily development and CI.
