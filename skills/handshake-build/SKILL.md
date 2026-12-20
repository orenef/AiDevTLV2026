---
name: handshake-build
description: Design-system-compliant UI Builder and surgical QA patcher. Builds features strictly from existing components, local overrides, and design tokens in .handshake/manifest.json, .handshake/rules.md, and .handshake/figma-spec.json, and applies exact-match patches from QA agents.
---

# handshake-build

## Rule 1: Context Discipline
Before writing or editing any UI code, read **only**:
1. `.handshake/rules.md`
2. Relevant sections of `.handshake/manifest.json`
3. Your feature spec or prompt (e.g. `.handshake/figma-spec.json`, Figma reference, or interactive HTML mockup, if present)

Do **not** crawl `src/` or inspect raw design-system core internals directly unless a component prop is missing from the manifest.

## Rule 2: Design System Compliance
1. **Reuse before creating**: Always prefer existing `projectOverrides` and `coreComponents` listed in `.handshake/manifest.json` over inventing new primitives. Never bypass a local override layer to import raw core primitives directly.
2. **Tokens only**: Use CSS custom properties (`var(--*)`) declared in `.handshake/manifest.json` for colors, spacing, border radius, typography, and shadows. Zero hardcoded hex/RGB colors or off-scale pixel values.
3. **Spec fidelity**: Do not invent UI elements absent from `.handshake/figma-spec.json`. If an extra element seems useful, flag it for human designer review rather than silently shipping it.
4. **Deterministic QA hooks**: Add stable `data-testid` (or `data-qa`) attributes on interactive controls and key layout containers as specified in `.handshake/figma-spec.json`.
5. **Responsive safety**: Verify desktop (e.g. `1280px` / `1440px`) and mobile (e.g. `375px` / `390px`) viewports have zero horizontal overflow (`scrollWidth <= clientWidth`).

## Rule 3: Surgical QA Remediation Mode
When invoked with a patch list or JSON defect report from a QA agent:
- Apply **only** exact-match patches targeting the flagged files and CSS/DOM properties.
- Do not refactor unrelated components or alter unaffected layout/behavior.
- Use the deterministic patcher script so stale or ambiguous edits fail safely instead of corrupting files:

```bash
node .agent/skills/handshake-build/scripts/apply-patch.mjs .handshake/qa-autofix-patch.json
```

`qa-autofix-patch.json` format (array or `{ "patches": [...] }`):
```json
[
  {
    "findingId": "QA-SPACING-001",
    "file": "src/components/ExampleCard.css",
    "find": "padding: 10px;",
    "replace": "padding: var(--space-4);"
  }
]
```

Each `find` string must match **exactly once** (line endings are preserved automatically). Every applied patch is logged to `.handshake/qa-autofix-history.json`.

## Rule 4: Verification & Telemetry
After completing a build or remediation pass:
1. Run your project's typecheck and build command (e.g. `npm run typecheck && npm run build`).
2. Append an entry to `.handshake/telemetry.json` with `timestamp`, `phase` (`"build"` or `"remediation"`), `featureName`, `filesModified`, and `estimatedContextTokensRead` (`Math.ceil(chars / 4)`).
