# 6 Steps to Heaven — Agentic UI & QA Skill Kit

> **How AI agents automate the Designer–Developer handshake — without replacing designers or developers.**
>
> Portable across **Antigravity, Claude Code, Cursor, Codex**, and any agent that supports `SKILL.md`. **Zero external LLM API keys required.**

Looking for the one-page printable summary? Jump straight to **[CHEATSHEET.md](./CHEATSHEET.md)**.

---

## The Problem: *Development Got Faster. Design Review Didn't.*

AI coding tools let developers ship screens and components faster than ever — yet design review is still manual, creating a painful ping-pong bottleneck:

- **Fast code without design context** leads to hardcoded hex colors, off-scale spacing, mobile text clipping, bypassed components, and unrequested UI.
- **Industry data** (CodeRabbit analysis of 470 PRs) shows AI-assisted pull requests introduce **~1.7× more issues per PR**.
- **Naive "Vision QA"** (sending full-page screenshots + full DOM dumps to an LLM on every check) is slow, noisy, and wildly expensive — burning **~999k tokens, 12.9 MB of screenshots, and 9+ minutes** in our benchmark.

**The solution:** Put deterministic scripts at the base of the pyramid (**0 LLM tokens**) and reserve multimodal AI strictly for ambiguous UX/design edge cases where a human designer should decide.

---

## The 6 Steps (Workflow & Cheatsheet)

```mermaid
flowchart LR
    S1["1. Design Intent<br/>Tokens & Rules"] --> S2["2. Interactive Behavior<br/>HTML Mockup"]
    S2 --> S3["3. Dev Kickoff<br/>handshake-init<br/>(0 LLM tokens)"]
    S3 --> S4["4. Guardrail Gate<br/>Static CSS & AST<br/>(0 LLM tokens)"]
    S4 --> S5["5. GuardianAngel QA<br/>DOM -> Auto-Fix -> 1 Crop"]
    S5 --> S6["6. Designer Review<br/>& Release / Iterate"]
```

| Step | Goal | Skill / Artifact in This Repo | LLM Cost |
| :--- | :--- | :--- | :---: |
| **1. Design Intent** | Turn visual intent into explicit rules: design tokens, spacing scale, approved components, and Do/Don't constraints. | Your design tokens CSS + optional spec | 0 |
| **2. Interactive Behavior** | Replace scattered static screens & comments with an interactive HTML mockup so humans and agents share *Visual Design + Interactive Logic + Explicit Rules*. | Interactive HTML mockup / prototype | — |
| **3. Dev Kickoff** | Scan the repository once so the agent never re-crawls `src/` or reinvents existing components (~73%–82% smaller context). | [`handshake-init`](./.agent/skills/handshake-init/SKILL.md) (`scan-repo.mjs`) | **0** |
| **4. Guardrail Gate** | Catch hardcoded colors, off-scale spacing, unknown tokens, and core-primitive bypasses statically before opening a browser. | [`qa-guardian-optimized`](./.agent/skills/qa-guardian-optimized/SKILL.md) (`audit-starter.mjs`) | **0** |
| **5. Meet GuardianAngel** | Run live DOM/overflow/a11y checks via `agent-browser`, safely auto-fix unambiguous defects via `handshake-build`, and make **1 targeted vision call** only on an element crop of real-world edge cases. | [`handshake-build`](./.agent/skills/handshake-build/SKILL.md) (`apply-patch.mjs`) + [`qa-guardian-optimized`](./.agent/skills/qa-guardian-optimized/SKILL.md) | **0–1** |
| **6. Release to Production** | Review the interactive HTML Design Review Report (`.handshake/qa-visual-report.html`). **AI identifies the edge case; the designer defines the experience.** Approve & ship — or iterate. | `.handshake/qa-visual-report.html` | 0 |

---

## The Testing Pyramid for AI Agents

```mermaid
flowchart BT
    L1["Layer 1: Static CSS / AST Gate — 0 LLM calls, 0 tokens, instant feedback"]
    L2["Layer 2: Programmatic DOM & Computed Styles (agent-browser) — 0 LLM calls"]
    L3["Layer 3: Targeted Vision Crop — 1 LLM call, only for ambiguous UX edge cases"]
    L1 --> L2 --> L3
```

### Benchmark: Naive Vision QA vs. GuardianAngel

| Metric | Naive Vision QA (`qa-naive-baseline`) | GuardianAngel (`qa-guardian-optimized`) |
| :--- | :---: | :---: |
| **LLM Calls** | 5+ (every check) | **0–1** (only ambiguous UX edge cases) |
| **Est. Input Tokens** | ~999,423 | **~484** (~99.9% reduction) |
| **Screenshot Payload** | 12.9 MB (full-page × viewports) | **~9.7 KB** (single element crop) |
| **Auto-Fixed Defects** | 0 (report only, with duplicates/false positives) | **Closed-loop `AUTO_FIX` + re-verify** |

---

## Quick Start: Drop Into Any Project in 2 Minutes

Works with **React, Vue, Svelte, Next.js, Vite**, plain CSS, SCSS, CSS Modules, and Tailwind CSS variables. Requires **Node.js 18+** (zero npm dependencies for discovery & static checks).

### 1. Copy `.agent/skills/` into your project
```bash
# Antigravity / generic workspace skills:
cp -r .agent/skills /path/to/your-project/.agent/skills

# Using Claude Code or Cursor?
# cp -r .agent/skills /path/to/your-project/.claude/skills
```

### 2. Step 3 — Run deterministic repo discovery (0 LLM tokens)
```bash
cd /path/to/your-project
node .agent/skills/handshake-init/scripts/scan-repo.mjs
```
Optional flags for custom folder layouts or token namespaces:
```bash
node .agent/skills/handshake-init/scripts/scan-repo.mjs \
  --src src \
  --tokens src/styles/tokens.css \
  --prefix --ds-
```
Generates `.handshake/manifest.json`, `.handshake/rules.md` (<40 lines), and `.handshake/footprint.json`.

### 3. Build features with `handshake-build`
Prompt your coding agent:
> *"Use `handshake-build`. Read only `.handshake/rules.md` and `.handshake/manifest.json`. Reuse existing components/overrides and CSS tokens."*

### 4. Steps 4 & 5 — Run the Guardrail Gate & GuardianAngel QA
```bash
# Static Guardrail Gate (zero config, no browser required — great for pre-commit / CI):
node .agent/skills/qa-guardian-optimized/scripts/audit-starter.mjs

# Full Stage A: Static Gate + Live Browser DOM/Overflow/A11y Audit:
# (Install Vercel's portable CLI once: npm i -D agent-browser)
node .agent/skills/qa-guardian-optimized/scripts/audit-starter.mjs --url http://localhost:5173

# Stage B: Safely apply exact-match AUTO_FIX patches & re-verify:
node .agent/skills/handshake-build/scripts/apply-patch.mjs .handshake/qa-autofix-patch.json
node .agent/skills/qa-guardian-optimized/scripts/audit-starter.mjs
```
Open `.handshake/qa-visual-report.html` to inspect all findings, auto-fixes, and any `HUMAN_DESIGN_REVIEW` element crops.

---

## Universal Checks Included (Works on Any Project)

`audit-starter.mjs` is not tied to any specific app, CSS prefix, or component library. Out of the box it detects:

| Category | Mode | What It Catches | Auto-Fixable? |
| :--- | :--- | :--- | :---: |
| **Hardcoded Colors** | Static | `#hex`, `rgb()`, `rgba()`, `hsl()`, `hsla()` outside `var(...)` | Yes (when matching a declared token) |
| **Off-Scale Spacing** | Static | `padding`, `margin`, `gap` off your token scale (or 4px fallback grid) | Yes (when spacing tokens exist) |
| **Unknown Tokens** | Static | `var(--*)` references missing from your tokens file | Flagged |
| **Override Bypasses** | Static | Importing raw core primitives when a local `overrides/` layer exists | Flagged |
| **Overflow & Clipping** | Live | `scrollWidth > clientWidth` on page or text labels without ellipsis | Flagged |
| **Broken Images** | Live | `<img>` elements where `complete && naturalWidth === 0` | Flagged |
| **Missing A11y Labels** | Live | Icon-only `<button>` / `<a>` controls missing text, `aria-label`, or `title` | Flagged |
| **Unspecified UI** | Live | `data-testid` / `data-qa` elements absent from `figma-spec.json` + element crop | Human Design Review |

---

## Three Takeaways

1. **Speed without consistency creates more work.**
2. **Automate repetitive work — not decision making.**
3. **Quality comes from the workflow, not the model.**

> *AI doesn't replace designers. AI doesn't replace developers. AI reduces repetitive work, missing context, and unnecessary iterations.*

---

## Repository Structure

```text
agentic-ui-qa-kit/
├── README.md                                 # You are here (6 Steps entry point)
├── CHEATSHEET.md                             # One-page quick reference
├── LICENSE                                   # MIT License
└── .agent/skills/
    ├── handshake-init/                       # Step 3: deterministic repo scanner
    ├── handshake-build/                      # Context-disciplined builder + exact-match patcher
    ├── qa-guardian-optimized/                # Steps 4–5: Guardrail Gate + GuardianAngel QA
    └── qa-naive-baseline/                    # Naive benchmark baseline for ROI measurement
```

## License

MIT — see [LICENSE](./LICENSE).
