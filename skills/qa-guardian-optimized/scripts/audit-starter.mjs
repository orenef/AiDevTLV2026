#!/usr/bin/env node
/**
 * Universal Stage A Deterministic QA Auditor (0 LLM calls).
 *
 * Works on ANY web project (React, Vue, Svelte, Next.js, Vite, Tailwind, CSS Modules, plain CSS):
 * 1. Static Guardrail Gate (0 LLM calls, no browser required):
 *    - Hardcoded colors (#hex, rgb/rgba, hsl/hsla) outside var(...) -> AUTO_FIX if token matches
 *    - Off-scale spacing (padding, margin, gap) vs. manifest spacingScalePx (or 4px base grid) -> AUTO_FIX if token matches
 *    - Unknown / undefined CSS custom properties var(--*)
 *    - Override-layer bypasses (importing raw core primitives when local overrides exist)
 * 2. Live Browser Audit via Vercel `agent-browser` (skip with --static-only):
 *    - Horizontal document & container overflow (scrollWidth > clientWidth)
 *    - Clipped text labels without intentional scroll/ellipsis
 *    - Broken images (complete && naturalWidth === 0)
 *    - Unlabeled icon-only interactive buttons/links (a11y)
 *    - Unspecified UI / edge cases not declared in .handshake/figma-spec.json -> HUMAN_DESIGN_REVIEW + element crop
 * 3. Outputs:
 *    - .handshake/audit-result.json
 *    - .handshake/qa-autofix-patch.json (ready for handshake-build/scripts/apply-patch.mjs)
 *    - .handshake/qa-visual-report.html (light-mode interactive Design Review report)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const hasFlag = (flag) => args.includes(flag);
const argValue = (flag) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
};

const ROOT = argValue('--root') ? path.resolve(argValue('--root')) : process.cwd();
const HANDSHAKE = path.join(ROOT, '.handshake');
const URL_ARG = argValue('--url');
const STATIC_ONLY = hasFlag('--static-only') || !URL_ARG;

const SPACING_PROPS = /^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left))?$/;

const readJson = (file) => fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);

const parseRules = (text) => {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    snippet: match[0].trim(),
    selector: match[1].trim(),
    declarations: match[2]
      .split(';')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const idx = line.indexOf(':');
        if (idx < 0) return null;
        return { prop: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() };
      })
      .filter(Boolean),
  }));
};

const nearestSpacingToken = (px, spacingTokens) => {
  const entries = Object.entries(spacingTokens)
    .map(([name, val]) => ({ name, px: parseFloat(val) }))
    .filter((e) => Number.isFinite(e.px) && e.px > 0);
  if (!entries.length) return null;
  const best = entries.reduce((a, b) => (Math.abs(b.px - px) <= Math.abs(a.px - px) ? b : a));
  return `var(${best.name})`;
};

const runStaticAudit = async (manifest, config, spec) => {
  const findings = [];
  const colorTokens = manifest.tokens?.color ?? {};
  const spacingTokens = manifest.tokens?.spacing ?? {};
  const allTokenNames = new Set(Object.values(manifest.tokens ?? {}).flatMap((g) => Object.keys(g)));
  const spacingScale = manifest.spacingScalePx ?? [];
  const baseGridPx = spec?.designRules?.spacingBasePx ?? config?.spacingBasePx ?? 4;

  const hexToToken = Object.fromEntries(
    Object.entries(colorTokens)
      .filter(([, val]) => /^#[0-9a-fA-F]{3,8}$/.test(val.trim()))
      .map(([name, val]) => [val.trim().toLowerCase(), name])
  );

  const cssFiles = config?.cssFiles?.length
    ? config.cssFiles
    : Object.keys(manifest.cssAudit ?? {});

  let counter = 1;
  for (const relFile of cssFiles) {
    const absFile = path.resolve(ROOT, relFile);
    const raw = await fs.readFile(absFile, 'utf8').catch(() => null);
    if (!raw) continue;
    const text = raw.replace(/\r\n/g, '\n');

    for (const rule of parseRules(text)) {
      if (!text.includes(rule.snippet)) continue;

      for (const decl of rule.declarations) {
        // 1. Hardcoded colors (#hex, rgb/rgba, hsl/hsla)
        const withoutVars = decl.value.replace(/var\([^)]*\)/g, '');
        const hexes = withoutVars.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
        const funcColors = withoutVars.match(/(?:rgba?|hsla?)\([^)]+\)/gi) ?? [];
        if (hexes.length || funcColors.length) {
          let replacedValue = decl.value;
          const matchedTokens = [];
          for (const hex of hexes) {
            const token = hexToToken[hex.toLowerCase()];
            if (token) {
              matchedTokens.push(token);
              replacedValue = replacedValue.replace(hex, `var(${token})`);
            }
          }
          const canPatch = funcColors.length === 0 && matchedTokens.length === hexes.length && hexes.length > 0;
          findings.push({
            id: `QA-COLOR-${String(counter++).padStart(3, '0')}`,
            category: 'color',
            bucket: canPatch ? 'AUTO_FIX' : 'MANUAL_FIX',
            severity: 'high',
            autoFixable: canPatch,
            requiresHumanReview: false,
            file: relFile,
            selector: rule.selector,
            actual: `${decl.prop}: ${decl.value}`,
            expected: canPatch ? `${decl.prop}: ${replacedValue}` : 'Declared color CSS custom property',
            suggestedFix: canPatch
              ? {
                  patch: {
                    file: relFile,
                    find: rule.snippet,
                    replace: rule.snippet.replace(`${decl.prop}: ${decl.value}`, `${decl.prop}: ${replacedValue}`),
                  },
                }
              : null,
          });
        }

        // 2. Off-scale spacing (manifest token scale, or fallback base grid e.g. 4px)
        if (SPACING_PROPS.test(decl.prop) && !decl.value.includes('var(')) {
          const pxVals = [...decl.value.matchAll(/(-?\d+(?:\.\d+)?)px/g)].map((m) => parseFloat(m[1]));
          const isOffScale = (v) =>
            spacingScale.length > 1 ? !spacingScale.includes(v) : v !== 0 && Math.abs(v) % baseGridPx !== 0;
          const offScale = pxVals.filter(isOffScale);
          if (offScale.length) {
            let replacedValue = decl.value;
            let allMapped = spacingScale.length > 1;
            if (allMapped) {
              for (const num of offScale) {
                const tok = num === 0 ? '0' : nearestSpacingToken(num, spacingTokens);
                if (!tok) {
                  allMapped = false;
                  break;
                }
                replacedValue = replacedValue.replace(`${num}px`, tok);
              }
            }
            findings.push({
              id: `QA-SPACING-${String(counter++).padStart(3, '0')}`,
              category: 'spacing',
              bucket: allMapped ? 'AUTO_FIX' : 'MANUAL_FIX',
              severity: 'medium',
              autoFixable: allMapped,
              requiresHumanReview: false,
              file: relFile,
              selector: rule.selector,
              actual: `${decl.prop}: ${decl.value}`,
              expected: allMapped
                ? `${decl.prop}: ${replacedValue}`
                : spacingScale.length > 1
                  ? `Spacing scale (${spacingScale.join(', ')}px)`
                  : `Multiple of ${baseGridPx}px base grid`,
              suggestedFix: allMapped
                ? {
                    patch: {
                      file: relFile,
                      find: rule.snippet,
                      replace: rule.snippet.replace(`${decl.prop}: ${decl.value}`, `${decl.prop}: ${replacedValue}`),
                    },
                  }
                : null,
            });
          }
        }

        // 3. Unknown CSS custom property references
        if (allTokenNames.size > 0) {
          for (const m of decl.value.matchAll(/var\((--[\w-]+)/g)) {
            const varName = m[1];
            if (!allTokenNames.has(varName)) {
              findings.push({
                id: `QA-TOKEN-${String(counter++).padStart(3, '0')}`,
                category: 'unknown-token',
                bucket: 'MANUAL_FIX',
                severity: 'high',
                autoFixable: false,
                requiresHumanReview: false,
                file: relFile,
                selector: rule.selector,
                actual: `var(${varName})`,
                expected: `Token declared in ${manifest.conventions?.tokensFile ?? 'tokens CSS'}`,
              });
            }
          }
        }
      }
    }
  }

  // 4. Override-layer bypass check (if project has local overrides)
  if (manifest.conventions?.hasOverrideLayer) {
    const featureAndScreens = [...(manifest.featureComponents ?? []), ...(manifest.screens ?? [])];
    for (const comp of featureAndScreens) {
      const badImports = (comp.imports ?? []).filter((imp) => /design-system-core|\/primitives\//i.test(imp));
      for (const imp of badImports) {
        findings.push({
          id: `QA-OVERRIDE-${String(counter++).padStart(3, '0')}`,
          category: 'component-override',
          bucket: 'MANUAL_FIX',
          severity: 'high',
          autoFixable: false,
          requiresHumanReview: false,
          file: comp.file,
          selector: comp.name,
          actual: `Imports raw core primitive directly: "${imp}"`,
          expected: `Import from local project overrides (${manifest.projectOverrides.map((o) => o.name).join(', ')})`,
        });
      }
    }
  }

  return findings;
};

const runAgentBrowser = (cmdArgs) => {
  const bin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return spawnSync(bin, ['agent-browser', ...cmdArgs], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
};

const runLiveAudit = (url, spec) => {
  const findings = [];
  if (!url) {
    return { skipped: true, reason: 'No --url passed (running static checks only)', findings };
  }

  const probe = runAgentBrowser(['--version']);
  if (probe.status !== 0) {
    return {
      skipped: true,
      reason: 'agent-browser CLI not installed (run `npm i -D agent-browser` for live browser checks)',
      findings,
    };
  }

  const viewports = spec?.viewports ?? {
    desktop: { width: 1280, height: 800 },
    mobile: { width: 375, height: 812 },
  };
  const allowedIds = new Set((spec?.allowedElements ?? []).map((e) => e.testId).filter(Boolean));
  const checkUnspecified = Boolean(spec?.designRules?.disallowUnspecifiedUi && allowedIds.size > 0);

  let counter = 1;
  for (const [vpName, vp] of Object.entries(viewports)) {
    runAgentBrowser(['set', 'viewport', String(vp.width), String(vp.height)]);
    const openRes = runAgentBrowser(['open', url]);
    if (openRes.status !== 0) {
      return { skipped: true, reason: `Could not open ${url}: ${openRes.stderr || openRes.stdout}`, findings };
    }

    const evalExpr = `JSON.stringify((() => {
      const overflow = [];
      for (const el of document.querySelectorAll('*')) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (el.scrollWidth > el.clientWidth + 1 && (cs.overflowX === 'visible' || (cs.overflowX === 'hidden' && cs.textOverflow !== 'ellipsis'))) {
          overflow.push({
            tag: el.tagName.toLowerCase(),
            id: el.getAttribute('data-testid') || el.getAttribute('data-qa') || (typeof el.className === 'string' ? el.className.split(' ')[0] : null),
            text: (el.textContent || '').trim().slice(0, 40),
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth
          });
        }
      }
      const brokenImages = [...document.querySelectorAll('img')]
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.getAttribute('src') || '(no src)');
      const unlabeledControls = [...document.querySelectorAll('button, a[href]')]
        .filter((el) => {
          const text = (el.textContent || '').trim();
          return !text && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !el.getAttribute('title');
        })
        .map((el) => el.outerHTML.slice(0, 80));
      const testIds = [...document.querySelectorAll('[data-testid],[data-qa]')]
        .map((el) => el.getAttribute('data-testid') || el.getAttribute('data-qa'));
      return {
        docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        overflow: overflow.slice(0, 10),
        brokenImages: brokenImages.slice(0, 10),
        unlabeledControls: unlabeledControls.slice(0, 10),
        testIds: [...new Set(testIds)]
      };
    })())`;

    const evalRes = runAgentBrowser(['eval', evalExpr]);
    if (evalRes.status === 0 && evalRes.stdout) {
      try {
        const parsed = JSON.parse(JSON.parse(evalRes.stdout.trim()));
        if (parsed.docOverflow || parsed.overflow.length) {
          findings.push({
            id: `QA-OVERFLOW-${String(counter++).padStart(3, '0')}`,
            category: 'overflow',
            bucket: 'MANUAL_FIX',
            severity: 'high',
            autoFixable: false,
            requiresHumanReview: false,
            viewport: vpName,
            actual: parsed.docOverflow
              ? 'Page horizontal overflow (scrollWidth > clientWidth)'
              : `${parsed.overflow.length} clipped/overflowing element(s)`,
            expected: 'Zero unintentional horizontal overflow or text clipping',
            evidence: parsed.overflow,
          });
        }
        if (parsed.brokenImages.length) {
          findings.push({
            id: `QA-IMG-${String(counter++).padStart(3, '0')}`,
            category: 'broken-image',
            bucket: 'MANUAL_FIX',
            severity: 'high',
            autoFixable: false,
            requiresHumanReview: false,
            viewport: vpName,
            actual: `Broken images: ${parsed.brokenImages.join(', ')}`,
            expected: 'All images load with naturalWidth > 0',
          });
        }
        if (parsed.unlabeledControls.length) {
          findings.push({
            id: `QA-A11Y-${String(counter++).padStart(3, '0')}`,
            category: 'accessibility',
            bucket: 'MANUAL_FIX',
            severity: 'medium',
            autoFixable: false,
            requiresHumanReview: false,
            viewport: vpName,
            actual: `${parsed.unlabeledControls.length} interactive control(s) missing accessible label`,
            expected: 'Every button/link has visible text, aria-label, or title',
            evidence: parsed.unlabeledControls,
          });
        }
        if (checkUnspecified) {
          for (const tid of parsed.testIds ?? []) {
            if (!allowedIds.has(tid)) {
              const id = `QA-REVIEW-${String(counter++).padStart(3, '0')}`;
              const cropFile = `crop-${id}.png`;
              const cropPath = path.join(HANDSHAKE, cropFile).replace(/\\/g, '/');
              const selector = `[data-testid="${tid}"], [data-qa="${tid}"]`;
              runAgentBrowser(['screenshot', selector, cropPath]);
              findings.push({
                id,
                category: 'unspecified-ui',
                bucket: 'HUMAN_DESIGN_REVIEW',
                severity: 'medium',
                autoFixable: false,
                requiresHumanReview: true,
                viewport: vpName,
                selector,
                crop: cropFile,
                actual: `Rendered element "${tid}" is not declared in .handshake/figma-spec.json`,
                expected: 'Only elements declared in figma-spec.json or approved by designer review',
              });
            }
          }
        }
      } catch {
        // Non-JSON eval output; skip cleanly
      }
    }
    runAgentBrowser(['close']);
  }

  return { skipped: false, findings };
};

const escapeHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const renderHtmlReport = (report, manifest) => {
  const rows = report.findings
    .map(
      (f) => `
      <div class="card ${f.requiresHumanReview ? 'review' : f.autoFixable ? 'autofix' : 'manual'}">
        <div class="card-head">
          <span class="badge">${escapeHtml(f.bucket)}</span>
          <strong>${escapeHtml(f.id)}</strong>
          <span class="meta">${escapeHtml(f.category)} · ${escapeHtml(f.file || f.viewport || 'live')}</span>
        </div>
        <p><strong>Actual:</strong> <code>${escapeHtml(f.actual)}</code></p>
        <p><strong>Expected:</strong> <code>${escapeHtml(f.expected)}</code></p>
        ${f.crop ? `<img src="./${escapeHtml(f.crop)}" alt="${escapeHtml(f.id)} element crop" class="crop" />` : ''}
        ${
          f.requiresHumanReview
            ? `<div class="actions"><button onclick="this.parentElement.innerHTML='Approved by designer'">Approve</button><button class="secondary" onclick="this.parentElement.innerHTML='Change requested'">Request change</button></div>`
            : ''
        }
      </div>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>GuardianAngel QA Report — ${escapeHtml(manifest.app)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f6f5f2; color: #1f2937; margin: 0; padding: 32px; }
    main { max-width: 920px; margin: 0 auto; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #e5e7eb; padding-bottom: 16px; margin-bottom: 24px; }
    .status { padding: 4px 12px; border-radius: 999px; font-weight: 700; font-size: 13px; background: #e5e7eb; }
    .status.PASS { background: #dcfce7; color: #166534; }
    .status.FAIL { background: #fee2e2; color: #991b1b; }
    .status.REVIEW { background: #fef3c7; color: #92400e; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
    .stat { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 14px; }
    .stat span { display: block; font-size: 12px; color: #6b7280; }
    .stat strong { font-size: 22px; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-left: 4px solid #6b7280; border-radius: 10px; padding: 16px; margin-bottom: 12px; }
    .card.autofix { border-left-color: #2563eb; }
    .card.manual { border-left-color: #dc2626; }
    .card.review { border-left-color: #d97706; }
    .card-head { display: flex; gap: 10px; align-items: center; margin-bottom: 8px; }
    .badge { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 6px; background: #f3f4f6; }
    .meta { color: #6b7280; font-size: 12px; margin-left: auto; }
    code { background: #f3f4f6; padding: 2px 6px; border-radius: 4px; font-size: 13px; }
    .crop { max-width: 100%; border-radius: 8px; border: 1px solid #d1d5db; margin-top: 10px; }
    .actions { display: flex; gap: 8px; margin-top: 12px; }
    button { background: #111827; color: #fff; border: 0; border-radius: 6px; padding: 8px 14px; cursor: pointer; font-weight: 600; }
    button.secondary { background: #e5e7eb; color: #111827; }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <h1>GuardianAngel Design &amp; QA Review</h1>
        <p>${escapeHtml(manifest.app)} · ${escapeHtml(report.auditedAt)}</p>
      </div>
      <span class="status ${escapeHtml(report.status)}">${escapeHtml(report.status)}</span>
    </header>
    <section class="stats">
      <div class="stat"><span>Total Findings</span><strong>${report.summary.total}</strong></div>
      <div class="stat"><span>Auto-Fix Patches</span><strong>${report.summary.autoFixable}</strong></div>
      <div class="stat"><span>Designer Review</span><strong>${report.summary.humanDesignReview}</strong></div>
      <div class="stat"><span>LLM Calls Used</span><strong>${report.llmCalls}</strong></div>
    </section>
    ${rows || '<div class="card"><p>All deterministic checks passed with zero findings.</p></div>'}
  </main>
</body>
</html>`;
};

const main = async () => {
  const manifest = await readJson(path.join(HANDSHAKE, 'manifest.json'));
  if (!manifest) {
    throw new Error('Missing .handshake/manifest.json. Run handshake-init/scripts/scan-repo.mjs first.');
  }
  const spec = await readJson(path.join(HANDSHAKE, 'figma-spec.json'));

  const staticFindings = await runStaticAudit(manifest, null, spec);
  const live = STATIC_ONLY ? { skipped: true, reason: URL_ARG ? '--static-only flag set' : 'No --url provided (static gate only)', findings: [] } : runLiveAudit(URL_ARG, spec);
  const allFindings = [...staticFindings, ...live.findings];

  const patchesByRule = new Map();
  for (const f of allFindings) {
    if (!f.autoFixable || !f.suggestedFix?.patch) continue;
    const { file, find, replace } = f.suggestedFix.patch;
    const key = `${file}::${find}`;
    const existing = patchesByRule.get(key);
    if (!existing) {
      patchesByRule.set(key, { file, find, replace, findingId: f.id });
    } else {
      existing.replace = existing.replace.replace(f.actual, f.expected);
      existing.findingId = `${existing.findingId},${f.id}`;
    }
  }
  const patches = [...patchesByRule.values()];

  const hasBlocking = allFindings.some((f) => !f.requiresHumanReview);
  const report = {
    schema: 'handshake-audit/1',
    auditedAt: new Date().toISOString(),
    status: hasBlocking ? 'FAIL' : allFindings.length ? 'REVIEW' : 'PASS',
    llmCalls: 0,
    liveAuditSkipped: live.skipped,
    liveAuditSkipReason: live.reason ?? null,
    summary: {
      total: allFindings.length,
      autoFixable: patches.length,
      humanDesignReview: allFindings.filter((f) => f.requiresHumanReview).length,
    },
    findings: allFindings,
  };

  await fs.mkdir(HANDSHAKE, { recursive: true });
  await fs.writeFile(path.join(HANDSHAKE, 'audit-result.json'), JSON.stringify(report, null, 2));
  await fs.writeFile(path.join(HANDSHAKE, 'qa-autofix-patch.json'), JSON.stringify(patches, null, 2));
  await fs.writeFile(path.join(HANDSHAKE, 'qa-visual-report.html'), renderHtmlReport(report, manifest));

  console.log(JSON.stringify({ status: report.status, summary: report.summary, liveAuditSkipped: report.liveAuditSkipped }, null, 2));
};

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
