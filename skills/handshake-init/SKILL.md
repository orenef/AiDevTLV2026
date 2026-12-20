---
name: handshake-init
description: Deterministic, zero-dependency repository discovery skill that extracts design tokens, core components, local project overrides, screens, and CSS hygiene audits into .handshake/manifest.json and .handshake/rules.md so builder and QA agents never re-crawl src/. Use before any feature build or QA run.
---

# handshake-init

Learn any frontend repository once and emit a compact, deterministic contract (`.handshake/manifest.json` + `.handshake/rules.md`) so downstream builder and QA agents skip manual `src/` crawling.

## Rule 1: Zero Manual Crawling
Never run broad `grep`, `glob`, or file-read loops across `src/` before running the deterministic repository scanner:

```bash
node .agent/skills/handshake-init/scripts/scan-repo.mjs
```

### Optional CLI Flags (Adapt to Any Project)
```bash
node .agent/skills/handshake-init/scripts/scan-repo.mjs \
  --src src \
  --out .handshake \
  --tokens src/styles/tokens.css \
  --prefix --ds- \
  --label baseline
```

- `--src <dir>`: Source directory to scan (default: `src`).
- `--out <dir>`: Output directory for handshake artifacts (default: `.handshake`).
- `--tokens <file>`: Path to CSS custom properties file. If omitted, the scanner auto-detects `*tokens*.css` or `*theme*.css` under `--src`.
- `--prefix <str>`: Optional CSS variable prefix filter (e.g. `--color-`, `--ds-`). If omitted, all `--*` custom properties in the tokens file are captured.
- `--label <name>`: Label recorded in `.handshake/footprint.json` for before/after comparisons.

## Rule 2: Generated Outputs

1. **`.handshake/manifest.json`** (deterministic — no timestamps, so identical source yields an identical manifest):
   - Project metadata & detected stack (framework, styling, token file)
   - CSS design tokens grouped by category (`color`, `spacing`, `radius`, `shadow`, `font`, `layout`, `transition`, `other`)
   - Detected spacing scale in `px`
   - Inventory of `layoutComponents`, `coreComponents`, `projectOverrides`, and `screens` (file path, props, imports, test selectors)
   - Per-file CSS audit (`hexLiterals`, `offScaleSpacing`, `unknownTokens`)
2. **`.handshake/rules.md`** (concise, <40 lines):
   - Hard design-system guardrails derived directly from the scan (token usage, override preference, responsive constraints, test-id discipline).
3. **`.handshake/footprint.json`**:
   - Character and estimated-token (`chars / 4`) footprint of `.handshake/` artifacts vs. raw `src/`, plus percentage token reduction.

## Rule 3: How Downstream Agents Use It
- Read `.handshake/rules.md` and only the relevant section of `.handshake/manifest.json` before editing.
- Do **not** crawl `src/` or `design-system-core/` unless the manifest lacks the specific detail you need.
- Re-run `scan-repo.mjs` whenever tokens, core components, or overrides change.
