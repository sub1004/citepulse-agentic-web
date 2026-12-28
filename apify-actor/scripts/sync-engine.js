/**
 * Syncs the 4 zero-LLM CitePulse AEO core engine modules from ../src/ into ./lib/
 * so `apify push` packages a 100% self-contained Actor with no parent symlinks
 * and zero `db.js` / `node:sqlite` dependencies.
 *
 * Safe in both environments:
 * - Local monorepo (`../src/` present): copies fresh engine files into `./lib/` and verifies imports.
 * - Isolated Apify Cloud Docker build (`../src/` absent): verifies pre-synced `./lib/` files exist and are clean.
 */

const fs = require('node:fs');
const path = require('node:path');

const CORE_FILES = [
  'crawler.js',
  'robots-parser.js',
  'aeo-analyzer.js',
  'code-generator.js'
];

const FORBIDDEN_PATTERNS = [
  { regex: /require\(['"`]\.\/db['"`]\)/, label: './db import' },
  { regex: /node:sqlite/, label: 'node:sqlite import' }
];

function syncEngine({ verifyOnly = false } = {}) {
  const actorRoot = path.resolve(__dirname, '..');
  const parentSrcDir = path.resolve(actorRoot, '..', 'src');
  const targetLibDir = path.resolve(actorRoot, 'lib');

  fs.mkdirSync(targetLibDir, { recursive: true });

  const hasParentSrc =
    !verifyOnly &&
    fs.existsSync(parentSrcDir) &&
    CORE_FILES.every((f) => fs.existsSync(path.join(parentSrcDir, f)));

  if (hasParentSrc) {
    for (const file of CORE_FILES) {
      const srcPath = path.join(parentSrcDir, file);
      const destPath = path.join(targetLibDir, file);
      fs.copyFileSync(srcPath, destPath);
    }
  }

  for (const file of CORE_FILES) {
    const destPath = path.join(targetLibDir, file);
    if (!fs.existsSync(destPath)) {
      throw new Error(
        `Missing required engine module in apify-actor/lib/${file}. Run "npm run sync" before building.`
      );
    }
    const content = fs.readFileSync(destPath, 'utf8');
    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.regex.test(content)) {
        throw new Error(`Forbidden dependency (${rule.label}) detected in apify-actor/lib/${file}`);
      }
    }
  }

  return {
    mode: hasParentSrc ? 'synced_from_parent' : 'verified_existing_lib',
    files: CORE_FILES
  };
}

if (require.main === module) {
  const verifyOnly = process.argv.includes('--verify-only');
  const result = syncEngine({ verifyOnly });
  console.log(`[CitePulse Actor Sync] ${result.mode}: ${result.files.join(', ')}`);
} else {
  syncEngine();
}

module.exports = { syncEngine, CORE_FILES };
