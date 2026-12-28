/**
 * CitePulse AEO — Autonomous pSEO Batch Seeder CLI
 * Crawls curated high-search-volume domains politely and populates SQLite
 * so /score/:hostname, /directory, /llms.txt, and /sitemap.xml grow hands-off.
 *
 * Usage:
 *   npm run seed
 *   node --no-warnings src/batch-seeder.js --limit=50 --concurrency=4 --skip-fresh=7
 */

const fs = require('node:fs');
const path = require('node:path');
const { crawlSiteBundle } = require('./crawler');
const { analyzeSiteBundle } = require('./aeo-analyzer');
const {
  normalizeHostname,
  getLatestAuditByHostname,
  saveAudit,
  listAllIndexedHostnames
} = require('./db');

function parseArgs(argv) {
  const opts = {
    limit: 0,
    concurrency: 3,
    skipFreshDays: 7,
    file: path.join(__dirname, 'seed-domains.json')
  };
  for (const arg of argv) {
    if (arg.startsWith('--limit=')) opts.limit = Number(arg.split('=')[1]) || 0;
    else if (arg.startsWith('--concurrency=')) opts.concurrency = Math.min(8, Math.max(1, Number(arg.split('=')[1]) || 3));
    else if (arg.startsWith('--skip-fresh=')) opts.skipFreshDays = Math.max(0, Number(arg.split('=')[1]) || 0);
    else if (arg.startsWith('--file=')) opts.file = path.resolve(arg.split('=')[1]);
  }
  return opts;
}

function loadDomainList(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  if (filePath.endsWith('.json')) {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : parsed.domains || [];
  }
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

async function runBatchSeed(options = {}) {
  const opts = { ...parseArgs([]), ...options };
  let domains = loadDomainList(opts.file)
    .map((d) => normalizeHostname(d))
    .filter(Boolean);
  domains = [...new Set(domains)];

  if (opts.limit > 0) {
    domains = domains.slice(0, opts.limit);
  }

  const cutoffMs = opts.skipFreshDays * 86400 * 1000;
  const stats = {
    totalTargets: domains.length,
    audited: 0,
    skippedFresh: 0,
    failed: 0,
    scores: [],
    blockedSearchBotsCount: 0,
    llmsTxtCount: 0
  };

  console.log(
    `🌱 CitePulse Autonomous pSEO Seeder — ${domains.length} targets (concurrency=${opts.concurrency}, skipFresh=${opts.skipFreshDays}d)`
  );

  let cursor = 0;
  async function worker() {
    while (cursor < domains.length) {
      const idx = cursor++;
      const host = domains[idx];
      const prefix = `[${idx + 1}/${domains.length}]`;

      try {
        if (cutoffMs > 0) {
          const existing = getLatestAuditByHostname(host);
          if (existing && existing.createdAt) {
            const age = Date.now() - new Date(existing.createdAt).getTime();
            if (age < cutoffMs) {
              stats.skippedFresh++;
              console.log(`${prefix} ⏭️  ${host} (fresh: ${existing.overallScore}/100)`);
              continue;
            }
          }
        }

        const bundle = await crawlSiteBundle(`https://${host}`);
        const analysis = analyzeSiteBundle(bundle);
        const saved = saveAudit(analysis);

        stats.audited++;
        stats.scores.push(saved.overallScore);
        if (saved.crawlerMatrix?.summary?.blockedCriticalSearch?.length > 0) {
          stats.blockedSearchBotsCount++;
        }
        if (saved.llmsInspection?.exists) {
          stats.llmsTxtCount++;
        }

        console.log(
          `${prefix} ✅ ${host} → ${saved.overallScore}/100 (Grade ${saved.grade}) | llms.txt:${saved.llmsInspection?.exists ? 'Y' : 'N'} | blocked:${saved.crawlerMatrix?.summary?.blockedCriticalSearch?.length || 0}`
        );
      } catch (err) {
        stats.failed++;
        console.log(`${prefix} ⚠️  ${host} skipped (${err.message.slice(0, 90)})`);
      }

      // Polite pause between domain crawls
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  await Promise.all(Array.from({ length: opts.concurrency }, () => worker()));

  const avgScore =
    stats.scores.length > 0
      ? Math.round(stats.scores.reduce((a, b) => a + b, 0) / stats.scores.length)
      : 0;
  const totalIndexed = listAllIndexedHostnames(5000).length;

  console.log('\n📊 Batch Seed Summary:');
  console.log(`   • Newly Audited: ${stats.audited} (avg score ${avgScore}/100)`);
  console.log(`   • Skipped Fresh: ${stats.skippedFresh}`);
  console.log(`   • Failed / WAF:  ${stats.failed}`);
  console.log(`   • Sites with /llms.txt: ${stats.llmsTxtCount}/${stats.audited}`);
  console.log(`   • Sites blocking AI Search Bots: ${stats.blockedSearchBotsCount}/${stats.audited}`);
  console.log(`   • Total Indexed pSEO Pages in /sitemap.xml: ${totalIndexed}`);

  return stats;
}

if (require.main === module) {
  runBatchSeed(parseArgs(process.argv.slice(2))).catch((err) => {
    console.error('[Batch Seeder Fatal]', err);
    process.exit(1);
  });
}

module.exports = { runBatchSeed };
