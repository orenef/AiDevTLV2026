#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const applyPatches = async (patches, options = {}) => {
  const root = options.root ? path.resolve(options.root) : process.cwd();
  const historyPath = options.historyPath
    ? path.resolve(root, options.historyPath)
    : path.join(root, '.handshake', 'qa-autofix-history.json');

  const applied = [];
  for (const patch of patches) {
    const file = path.resolve(root, patch.file);
    const raw = await fs.readFile(file, 'utf8');
    const variants = ['\r\n', '\n'].map((eol) => ({
      find: patch.find.replace(/\r?\n/g, eol),
      replace: patch.replace.replace(/\r?\n/g, eol),
    }));
    const matches = variants.filter((variant) => raw.split(variant.find).length - 1 === 1);
    if (matches.length !== 1) {
      throw new Error(`Patch for ${patch.file} matched ${matches.length} variants: ${patch.find.slice(0, 60)}`);
    }
    await fs.writeFile(file, raw.replace(matches[0].find, () => matches[0].replace));
    applied.push({
      file: patch.file,
      find: patch.find,
      replace: patch.replace,
      findingId: patch.findingId ?? null,
    });
  }

  await fs.mkdir(path.dirname(historyPath), { recursive: true });
  const history = await fs.readFile(historyPath, 'utf8').then(JSON.parse).catch(() => ({ runs: [] }));
  history.runs.push({
    appliedAt: new Date().toISOString(),
    source: options.source ?? 'cli',
    patches: applied,
  });
  await fs.writeFile(historyPath, JSON.stringify(history, null, 2));
  return applied;
};

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const input = process.argv[2];
  if (!input) {
    console.error('Usage: node apply-patch.mjs <patches.json>');
    process.exit(1);
  }
  const payload = JSON.parse(await fs.readFile(path.resolve(input), 'utf8'));
  const patches = Array.isArray(payload) ? payload : payload.patches;
  const applied = await applyPatches(patches, { source: input });
  console.log(`Applied ${applied.length} patch(es)`);
}
