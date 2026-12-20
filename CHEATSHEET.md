# Token-Efficient Agentic UI & QA Cheatsheet

> **Core Principle:** Don't pay an LLM to crawl your repo or check CSS pixel math. Use deterministic scripts for discovery and technical QA (**0 LLM tokens**), and reserve multimodal LLM reasoning strictly for genuinely ambiguous UX/design decisions.

Portable across **Antigravity, Claude Code, Cursor, Codex**, or any agent supporting `SKILL.md` — **no external LLM API key required**.

---

## 1. The 4-Skill Loop

```mermaid
flowchart LR
    A["1. handshake-init<br/>(0 LLM tokens)"] -->|".handshake/manifest.json<br/>.handshake/rules.md"| B["2. handshake-build<br/>(Spec + Tokens Only)"]
    B -->|"Live Build"| C["3. qa-guardian-optimized<br/>Stage A: Deterministic Audit (0 LLM)"]
    C -->|"AUTO_FIX<br/>exact-match patches"| D["Stage B: Safe Auto-Fix<br/>via apply-patch.mjs + Re-Verify"]
    D -->|"PASS"| E["Stage C: Targeted LLM Review<br/>(1 call: element crop + snippet)"]
    E -->|"KEEP / REMOVE / ASK_DESIGNER"| F["Human Design Review Queue<br/>& Visual HTML Report"]
```

---

## 2. Skill Catalog

| Skill | Role | LLM Calls | Key Outputs | Path |
| :--- | :--- | :---: | :--- | :--- |
| **`handshake-init`** | Zero-dep repo scanner. Extracts tokens, components, overrides, screens & CSS hygiene once so agents never re-crawl `src/`. | **0** | `.handshake/manifest.json`, `.handshake/rules.md`, `.handshake/footprint.json` | [skills/handshake-init/](./skills/handshake-init/SKILL.md) |
| **`handshake-build`** | Design-system-compliant UI builder & surgical QA patcher. Reads only `.handshake/` artifacts and applies exact-match patches. | Build only (0 for patch) | Compliant UI code, `.handshake/qa-autofix-history.json` | [skills/handshake-build/](./skills/handshake-build/SKILL.md) |
| **`qa-guardian-optimized`** | 3-stage Smart QA powered by `agent-browser`. Deterministic DOM/token audit → safe auto-fix → 1 minimal-context LLM review. | **0–1** | `audit-result.json`, `qa-autofix-patch.json`, element `crop-*.png`, `human-review-queue.json` | [skills/qa-guardian-optimized/](./skills/qa-guardian-optimized/SKILL.md) |
| **`qa-naive-baseline`** | Unoptimized benchmark: full-page screenshots × multiple viewports + full DOM/CSS dump per check. Use only to measure ROI. | **N checks** | `naive-*.png`, `telemetry.json` baseline | [skills/qa-naive-baseline/](./skills/qa-naive-baseline/SKILL.md) |

---

## 3. Naive QA vs. Smart QA

| Dimension | Naive QA (`qa-naive-baseline`) | Smart QA (`qa-guardian-optimized`) |
| :--- | :--- | :--- |
| **Repo Discovery** | Agent greps & reads `src/` every session | `scan-repo.mjs` emits compact `manifest.json` + `<40`-line `rules.md` (**0 tokens**) |
| **Visual Capture** | Full-page screenshots × multiple viewports × every check | Tight **element-level crops** only for flagged elements |
| **DOM / CSS Context** | Entire `outerHTML` + computed styles + all stylesheets | Deterministic JS assertions via `agent-browser eval` (**0 tokens**) |
| **Defect Remediation** | LLM re-reads files & rewrites whole components | Deterministic `apply-patch.mjs` exact-match patch + auto re-verify |
| **Ambiguous UX Decisions** | Mixed into noisy full-page prompts | Isolated into **1 minimal-context call** (crop + 10-line snippet) → `KEEP` / `REMOVE` / `ASK_DESIGNER` |
| **Hallucination Risk** | High on colors, spacing, and overflow math | **0%** on deterministic checks; human-in-the-loop on design judgment |

---

## 4. 5-Minute Quick Start

```bash
# 1. Copy skills/ into your project
cp -r skills /path/to/your-project/.agent/skills

# 2. Scan your repository once (0 LLM tokens)
cd /path/to/your-project
node .agent/skills/handshake-init/scripts/scan-repo.mjs

# 3. Run deterministic Guardrail Gate (0 LLM tokens, zero config)
node .agent/skills/qa-guardian-optimized/scripts/audit-starter.mjs
# Or include live browser checks:
# node .agent/skills/qa-guardian-optimized/scripts/audit-starter.mjs --url http://localhost:5173

# 4. Apply any unambiguous auto-fix patches safely
node .agent/skills/handshake-build/scripts/apply-patch.mjs .handshake/qa-autofix-patch.json
```

---

## 5. Five Golden Rules

1. **Scan once, read compact:** Replace repeated `src/` crawling with a deterministic manifest + `<40`-line rules file.
2. **Enforce overrides in rules, not memory:** Explicitly list local override components so agents never bypass them for raw primitives.
3. **Code checks facts; LLMs judge taste:** Colors, spacing scales, overflow, and required test-IDs belong in deterministic scripts; UX trade-offs belong in a targeted LLM call.
4. **Patch surgically:** Exact-match single-occurrence patches (`apply-patch.mjs`) prevent accidental regressions and leave an audit trail.
5. **Measure honestly:** Log real wall-clock latency, LLM call counts, and clearly labeled token estimates (`chars / 4` + image tiles) to prove ROI.
