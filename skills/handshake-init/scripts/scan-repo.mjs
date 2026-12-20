#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const argValue = (flag) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
};

const ROOT = argValue('--root') ? path.resolve(argValue('--root')) : process.cwd();
const SRC = argValue('--src') ? path.resolve(ROOT, argValue('--src')) : path.join(ROOT, 'src');
const OUT = argValue('--out') ? path.resolve(ROOT, argValue('--out')) : path.join(ROOT, '.handshake');
const TOKENS_ARG = argValue('--tokens');
const PREFIX = argValue('--prefix') ?? '--';
const LABEL = argValue('--label') ?? 'scan';
const CHARS_PER_TOKEN = 4;

const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.nuxt', '.svelte-kit', '.handshake', '.agent', 'coverage']);

const walk = async (dir) => {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(
    entries.map((entry) => {
      if (IGNORE_DIRS.has(entry.name)) return [];
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    })
  );
  return files.flat().sort();
};

const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/');
const unique = (list) => [...new Set(list)].sort();
const read = (file) => fs.readFile(file, 'utf8').then((text) => text.replace(/\r\n/g, '\n'));
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const detectTokensFile = async (files) => {
  if (TOKENS_ARG) return path.resolve(ROOT, TOKENS_ARG);
  const styleFiles = files.filter((f) => /\.(css|scss)$/.test(f));
  const preferred = styleFiles.find((f) => /(?:tokens|theme|variables|design-tokens)\.(css|scss)$/i.test(f));
  if (preferred) return preferred;
  for (const file of styleFiles) {
    const text = await read(file);
    if (/(?::root|@theme)\s*\{[\s\S]*--[\w-]+\s*:/.test(text)) return file;
  }
  return null;
};

const parseTokens = (css, prefix) => {
  const groups = { color: {}, spacing: {}, radius: {}, shadow: {}, font: {}, layout: {}, transition: {}, other: {} };
  const pattern = new RegExp(`(${escapeRegex(prefix)}[\\w-]*)\\s*:\\s*([^;]+);`, 'g');
  for (const match of css.matchAll(pattern)) {
    const [, name, raw] = match;
    const value = raw.trim();
    const lower = name.toLowerCase();
    let group = 'other';
    if (/space|spacing|gap|pad/.test(lower)) group = 'spacing';
    else if (/radius|rounded/.test(lower)) group = 'radius';
    else if (/shadow|glow|elevation/.test(lower)) group = 'shadow';
    else if (/font|text|type|line-height/.test(lower)) group = 'font';
    else if (/width|height|header|nav|sidebar|z-index|breakpoint/.test(lower)) group = 'layout';
    else if (/transition|duration|ease|motion/.test(lower)) group = 'transition';
    else if (/color|bg|fg|surface|border|accent|brand|primary|secondary|danger|success|warning|muted/.test(lower) || /^(#|rgba?\(|hsla?\(|oklch\()/i.test(value)) {
      group = 'color';
    }
    groups[group][name] = value;
  }
  return groups;
};

const exportedComponents = (source, file) => {
  const names = new Set();
  for (const m of source.matchAll(/export\s+(?:default\s+)?function\s+([A-Z]\w*)/g)) names.add(m[1]);
  for (const m of source.matchAll(/export\s+const\s+([A-Z]\w*)\s*(?::\s*React\.FC|=\s*(?:\(|React\.memo|forwardRef))/g)) names.add(m[1]);
  if (/\.(vue|svelte)$/.test(file)) {
    names.add(path.basename(file).replace(/\.(vue|svelte)$/, ''));
  }
  return [...names].sort();
};

const propsOf = (source) => {
  const match = source.match(/(?:interface|type)\s+(\w*Props)\s*(?:=\s*)?\{([\s\S]*?)\n\}/);
  if (!match) return [];
  return [...match[2].matchAll(/^\s*(\w+)\??:/gm)].map((item) => item[1]);
};

const classify = (relativePath, name) => {
  if (/\/overrides?\//i.test(relativePath)) return 'override';
  if (/design-system|primitives|\/ui\/|\/core\//i.test(relativePath)) return 'core';
  if (/\/(screens?|pages?|views?|routes?)\//i.test(relativePath)) return 'screen';
  if (/Header|Footer|Sidebar|Navbar|Layout|^App$/.test(name)) return 'layout';
  return 'component';
};

const cssFindings = (css, tokenNames, spacingPx, prefix) => {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutVars = withoutComments.replace(/var\([^)]*\)/g, '');
  const hex = unique([...withoutVars.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()));
  const funcColors = unique([...withoutVars.matchAll(/(?:rgba?|hsla?)\([^)]+\)/gi)].map((m) => m[0].toLowerCase()));
  const offScale = [];
  if (spacingPx.length > 1) {
    for (const match of withoutComments.matchAll(/(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z]+)?\s*:\s*([^;]+);/g)) {
      if (match[1].includes('var(')) continue;
      for (const px of match[1].matchAll(/(-?\d+(?:\.\d+)?)px/g)) {
        if (!spacingPx.includes(parseFloat(px[1]))) offScale.push(match[0].trim());
      }
    }
  }
  const varPattern = new RegExp(`var\\((${escapeRegex(prefix)}[\\w-]*)`, 'g');
  const varsUsed = unique([...withoutComments.matchAll(varPattern)].map((m) => m[1]));
  return {
    tokensUsed: varsUsed,
    unknownTokens: tokenNames.length ? varsUsed.filter((name) => !tokenNames.includes(name)) : [],
    hexLiterals: hex,
    colorLiterals: unique([...hex, ...funcColors]),
    offScaleSpacing: unique(offScale),
  };
};

const detectStack = async () => {
  const pkg = await fs.readFile(path.join(ROOT, 'package.json'), 'utf8').then(JSON.parse).catch(() => null);
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  const framework = deps.next ? 'next' : deps.react ? 'react' : deps.vue ? 'vue' : deps.svelte ? 'svelte' : 'web';
  const bundler = deps.vite ? 'vite' : deps.next ? 'next' : deps.webpack ? 'webpack' : 'unknown';
  const styling = deps.tailwindcss ? 'tailwind + css variables' : 'css / scss / css modules + css custom properties';
  return { app: pkg?.name ?? path.basename(ROOT), framework, bundler, styling };
};

const main = async () => {
  const files = await walk(SRC);
  if (!files.length) {
    throw new Error(`No source files found under ${SRC}. Pass --src <dir> to point at your source folder.`);
  }

  const stack = await detectStack();
  const tokensFile = await detectTokensFile(files);
  const tokensCss = tokensFile ? await read(tokensFile) : '';
  const tokens = parseTokens(tokensCss, PREFIX);
  const tokenNames = Object.values(tokens).flatMap((group) => Object.keys(group));
  const spacingPx = unique([
    0,
    ...Object.values(tokens.spacing)
      .map((v) => parseFloat(v))
      .filter((n) => Number.isFinite(n)),
  ]).sort((a, b) => a - b);

  const components = [];
  const coreComponents = [];
  const screens = [];
  const overrides = [];
  const layout = [];
  const cssFiles = {};
  let rawChars = 0;

  for (const file of files) {
    const text = await read(file);
    rawChars += text.length;
    const relative = rel(file);

    if (/\.(css|scss)$/.test(file) && file !== tokensFile) {
      cssFiles[relative] = cssFindings(text, tokenNames, spacingPx, PREFIX);
    }

    if (!/\.(tsx|jsx|vue|svelte)$/.test(file) || /(?:main|index)\.(tsx|jsx)$/.test(file)) continue;

    for (const name of exportedComponents(text, file)) {
      const cssCandidates = [
        file.replace(/\.(tsx|jsx)$/, '.module.css'),
        file.replace(/\.(tsx|jsx)$/, '.module.scss'),
        file.replace(/\.(tsx|jsx)$/, '.css'),
        file.replace(/\.(tsx|jsx)$/, '.scss'),
      ];
      const cssMatch = cssCandidates.find((c) => files.includes(c));
      const record = {
        name,
        file: relative,
        css: cssMatch ? rel(cssMatch) : null,
        props: propsOf(text),
        imports: unique([...text.matchAll(/from\s+['"](\.[^'"]*)['"]/g)].map((m) => m[1])),
        testIds: unique([...text.matchAll(/data-(?:testid|qa)=["']([^"']+)["']/g)].map((m) => m[1])),
      };
      const kind = classify(relative, name);
      if (kind === 'screen') screens.push(record);
      else if (kind === 'override') overrides.push(record);
      else if (kind === 'core') coreComponents.push(record);
      else if (kind === 'layout') layout.push(record);
      else components.push(record);
    }
  }

  const manifest = {
    schema: 'handshake-manifest/1',
    app: stack.app,
    stack: { framework: stack.framework, bundler: stack.bundler, styling: stack.styling, tokenPrefix: PREFIX },
    conventions: {
      src: rel(SRC),
      tokensFile: tokensFile ? rel(tokensFile) : null,
      hasOverrideLayer: overrides.length > 0,
    },
    tokens,
    spacingScalePx: spacingPx,
    layoutComponents: layout,
    coreComponents,
    projectOverrides: overrides,
    featureComponents: components,
    screens,
    cssAudit: cssFiles,
  };

  const tokenPrefixLabel = PREFIX === '--' ? 'var(--*)' : `var(${PREFIX}*)`;
  const rules = [
    `# ${stack.app} Build Rules (generated by handshake-init)`,
    '',
    '## Hard Rules',
    `- Colors & Tokens: use only \`${tokenPrefixLabel}\` from \`${tokensFile ? rel(tokensFile) : 'your tokens CSS'}\`. Zero hardcoded hex/rgb/hsl literals in component CSS.`,
    spacingPx.length > 1
      ? `- Spacing: padding, margin, and gap must sit on the token scale (${spacingPx.filter(Boolean).join(', ')}px).`
      : '- Spacing: use consistent 4px-grid spacing tokens; avoid arbitrary pixel values.',
    overrides.length
      ? `- Overrides first: always import local overrides (${overrides.map((o) => o.name).join(', ')}) instead of raw core primitives.`
      : `- Reuse existing components before creating new ones (${[...layout, ...coreComponents, ...components].map((c) => c.name).slice(0, 15).join(', ') || 'see manifest.json'}).`,
    '- Spec fidelity: never add UI absent from `.handshake/figma-spec.json`; flag extra ideas for human design review.',
    '- Responsive: zero horizontal overflow (`scrollWidth <= clientWidth`) on desktop and mobile viewports.',
    '- QA hooks: add `data-testid` (or `data-qa`) attributes to interactive controls and key containers.',
    '',
    '## Token Summary',
    ...Object.entries(tokens)
      .filter(([, group]) => Object.keys(group).length)
      .map(([group, entries]) => `- ${group}: ${Object.keys(entries).length} tokens`),
    '',
  ].join('\n');

  const manifestJson = JSON.stringify(manifest, null, 2);
  await fs.mkdir(OUT, { recursive: true });
  await fs.writeFile(path.join(OUT, 'manifest.json'), manifestJson);
  await fs.writeFile(path.join(OUT, 'rules.md'), rules);

  const footprintPath = path.join(OUT, 'footprint.json');
  const previous = await fs.readFile(footprintPath, 'utf8').then(JSON.parse).catch(() => ({ runs: [] }));
  const handshakeChars = manifestJson.length + rules.length;
  const run = {
    label: LABEL,
    scannedAt: new Date().toISOString(),
    srcFiles: files.length,
    rawSrcChars: rawChars,
    manifestChars: manifestJson.length,
    rulesChars: rules.length,
    handshakeChars,
    estimatedRawSrcTokens: Math.ceil(rawChars / CHARS_PER_TOKEN),
    estimatedHandshakeTokens: Math.ceil(handshakeChars / CHARS_PER_TOKEN),
    reductionPercent: rawChars ? Number((100 * (1 - handshakeChars / rawChars)).toFixed(1)) : 0,
    tokenBasis: `estimate: chars/${CHARS_PER_TOKEN}, not a model tokenizer`,
  };
  previous.runs = [...previous.runs.filter((item) => item.label !== LABEL), run];
  previous.latest = run;
  await fs.writeFile(footprintPath, JSON.stringify(previous, null, 2));

  console.log(JSON.stringify(run, null, 2));
};

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
