/**
 * CitePulse Bulk `llms.txt` & `llms-full.txt` Site-Wide Crawler & Generator
 * Production Apify Store Actor (Pay-Per-Event Ready)
 *
 * - Crawls 1–100 websites via `/sitemap.xml` + internal navigation links (up to `maxPages`, default 25, max 200)
 * - Deterministic HTML-to-Clean-Markdown conversion (zero external LLM API cost, 256 MB RAM footprint)
 * - Generates spec-compliant `/llms.txt` (H1, > summary, Product / Docs & Guides / Pricing / Blog & Resources / Optional)
 *   AND `/llms-full.txt` (complete RAG / Claude Projects / Cursor `@Docs` Markdown knowledge base)
 * - Graceful Apify Pay-Per-Event monetization (`page-crawled` $0.0008/page + `llms-pack-generated` $0.005/successful run)
 */

const { resolveActorRuntime } = require('./local-actor-shim');
const { normalizeInputUrl, crawlWebsiteForLlms } = require('./site-crawler');
const { buildDomainPackArtifacts, buildLlmsBundleZip } = require('./llms-builder');

const MAX_DOMAINS_PER_RUN = 100;
const DEFAULT_MAX_PAGES = 25;
const DEFAULT_CONCURRENCY = 4;

/**
 * Gracefully triggers an Apify Pay-Per-Event charge without failing in Free,
 * Monthly Rental, or offline local CLI environments.
 */
async function safeCharge(actorRef, eventName, count = 1) {
  if (!actorRef || typeof actorRef.charge !== 'function') {
    return { charged: false, limitReached: false };
  }
  try {
    const res = await actorRef.charge({ eventName, count });
    const limitReached = Boolean(res && res.eventChargeLimitReached);
    return { charged: res?.chargedCount === count && count > 0, limitReached, raw: res };
  } catch {
    return { charged: false, limitReached: false };
  }
}

/**
 * Extracts and deduplicates raw input URLs (accepts `urls` string[], `url` string, or `startUrls` objects).
 */
function extractRawInputUrls(rawInput = {}) {
  const candidates = [];
  if (Array.isArray(rawInput.urls)) {
    candidates.push(...rawInput.urls);
  } else if (typeof rawInput.urls === 'string') {
    candidates.push(...rawInput.urls.split(/[\r\n,]+/));
  }
  if (typeof rawInput.url === 'string' && rawInput.url.trim()) {
    candidates.push(rawInput.url.trim());
  }
  if (Array.isArray(rawInput.startUrls)) {
    candidates.push(...rawInput.startUrls);
  }
  return candidates;
}

function normalizeDomainTasks(rawEntries = []) {
  if (!Array.isArray(rawEntries)) return [];
  const seen = new Set();
  const tasks = [];

  for (const item of rawEntries) {
    if (tasks.length >= MAX_DOMAINS_PER_RUN) break;
    const rawStr =
      typeof item === 'string'
        ? item.trim()
        : item && typeof item === 'object' && typeof item.url === 'string'
          ? item.url.trim()
          : '';
    if (!rawStr) continue;

    try {
      const parsed = normalizeInputUrl(rawStr);
      const key = parsed.href;
      if (seen.has(key)) continue;
      seen.add(key);

      tasks.push({
        valid: true,
        rawInput: rawStr,
        normalizedUrl: parsed.href,
        hostname: parsed.hostname
      });
    } catch (err) {
      const errKey = `invalid:${rawStr.toLowerCase()}`;
      if (seen.has(errKey)) continue;
      seen.add(errKey);

      tasks.push({
        valid: false,
        rawInput: rawStr,
        normalizedUrl: rawStr,
        hostname: rawStr.slice(0, 80),
        validationError: err.message || 'Invalid URL format.'
      });
    }
  }

  return tasks;
}

function formatContextFit(tokens = 0) {
  if (tokens <= 32_000) return 'Fits GPT-4o, Claude 3.7/4, Cursor @Docs & Small Local Models (<32K)';
  if (tokens <= 120_000) return 'Fits GPT-4o (128K), Claude Projects (200K) & Gemini (1M+)';
  if (tokens <= 195_000) return 'Fits Claude Projects (200K) & Gemini (1M+)';
  return 'Large Corpus (>200K) — Use Gemini 1M+ or chunked pages/*.md in ZIP for RAG Vector DB';
}

function buildErrorRow(task, errorMessage) {
  return {
    hostname: task.hostname || task.rawInput,
    rootUrl: task.normalizedUrl || task.rawInput,
    requestedUrl: task.rawInput,
    status: 'error',
    brandName: null,
    siteSummary: null,
    pagesCrawled: 0,
    sitemapUrlsDiscovered: 0,
    existingLlmsTxtFound: false,
    totalWords: 0,
    estimatedTokens: 0,
    contextWindowFit: null,
    sectionCounts: null,
    llmsTxt: null,
    llmsFullTxt: null,
    pages: [],
    crawledAt: new Date().toISOString(),
    error: errorMessage
  };
}

function buildSummaryMarkdown({ rows, maxPages, includeFullTxt, billingTelemetry, startedAtIso }) {
  const succeeded = rows.filter((r) => r.status === 'succeeded');
  const failed = rows.filter((r) => r.status === 'error');
  const totalPages = succeeded.reduce((acc, r) => acc + r.pagesCrawled, 0);
  const totalTokens = succeeded.reduce((acc, r) => acc + r.estimatedTokens, 0);

  const lines = [
    '# CitePulse — Bulk `llms.txt` & `llms-full.txt` Generation Summary',
    '',
    `- **Generated At:** ${startedAtIso}`,
    `- **Domains Processed:** ${rows.length} (${succeeded.length} succeeded, ${failed.length} failed)`,
    `- **Total Pages Crawled & Converted to Markdown:** **${totalPages}** (up to \`maxPages=${maxPages}\` per domain)`,
    `- **Total Corpus Size:** **~${totalTokens.toLocaleString('en-US')} tokens**`,
    `- **Key-Value Store Artifacts:** \`LLMS.txt\`${includeFullTxt ? ', `LLMS_FULL.txt`' : ''}, \`LLMS_TXT_BUNDLE.zip\`, \`RUN_METRICS.json\``
  ];

  if (billingTelemetry.chargeLimitReached) {
    lines.push(
      '- **Spending Cap Notice:** Crawl stopped cleanly upon reaching the user-configured Apify Pay-Per-Event maximum charge limit.'
    );
  }

  lines.push(
    '',
    '## Domain Crawl & Token Budget Overview',
    '',
    '| Domain | Status | Brand | Pages Crawled | Sitemap URLs | Total Words | Est. Tokens | Had llms.txt | Section Breakdown (P/D/Pr/B/Opt) |',
    '| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :--- |'
  );

  for (const row of rows) {
    if (row.status !== 'succeeded') {
      lines.push(
        `| \`${row.hostname}\` | ERR | - | 0 | 0 | 0 | 0 | - | ${String(row.error || 'Failed').replace(/\|/g, '/')} |`
      );
      continue;
    }
    const sc = row.sectionCounts || {};
    const breakdown = `${sc.product || 0} / ${sc.docs || 0} / ${sc.pricing || 0} / ${sc.blog || 0} / ${sc.optional || 0}`;
    lines.push(
      `| \`${row.hostname}\` | OK | **${row.brandName}** | ${row.pagesCrawled} | ${row.sitemapUrlsDiscovered} | ${row.totalWords.toLocaleString('en-US')} | ~${row.estimatedTokens.toLocaleString('en-US')} | ${row.existingLlmsTxtFound ? 'Yes' : 'No'} | ${breakdown} |`
    );
  }

  if (succeeded.length > 0) {
    lines.push(
      '',
      '## Next Steps: Publish & Connect to AI Tools',
      '',
      '1. **Deploy to Your Website Root:** Upload `LLMS.txt` to `https://<your-domain>/llms.txt` and `LLMS_FULL.txt` to `https://<your-domain>/llms-full.txt`.',
      '2. **Cursor / Windsurf (`@Docs`):** Add your `/llms-full.txt` URL as a custom documentation source for zero-hallucination code & API answers.',
      '3. **Claude Projects & ChatGPT Custom GPTs:** Drop `LLMS_FULL.txt` directly into Project Knowledge.',
      '4. **Vector RAG Pipelines:** Unzip `LLMS_TXT_BUNDLE.zip` and ingest `<domain>/pages/*.md` (pre-tagged with YAML frontmatter).'
    );
  }

  return lines.join('\n') + '\n';
}

/**
 * Executes the bulk site-wide `llms.txt` + `llms-full.txt` crawl & generation run.
 * Accepts optional `actorOverride` for deterministic unit tests.
 */
async function executeLlmsGeneratorRun(actorOverride = null) {
  const Actor = actorOverride || resolveActorRuntime();
  const startedAtIso = new Date().toISOString();
  const allowLocalhost = process.env.CITEPULSE_ALLOW_LOCALHOST === '1';

  await Actor.init();

  try {
    const rawInput = (await Actor.getInput()) || {};
    const rawUrls = extractRawInputUrls(rawInput);

    const maxPages = Math.min(
      200,
      Math.max(1, Number.parseInt(rawInput.maxPages, 10) || DEFAULT_MAX_PAGES)
    );
    const concurrency = Math.min(
      10,
      Math.max(1, Number.parseInt(rawInput.concurrency, 10) || DEFAULT_CONCURRENCY)
    );
    const includeFullTxt = rawInput.includeFullTxt !== false;
    const includeSubdomains = Boolean(rawInput.includeSubdomains);
    const excludeOptionalFromFullTxt = rawInput.excludeOptionalFromFullTxt !== false;
    const pathIncludePatterns = Array.isArray(rawInput.pathIncludePatterns)
      ? rawInput.pathIncludePatterns
      : [];
    const pathExcludePatterns = Array.isArray(rawInput.pathExcludePatterns)
      ? rawInput.pathExcludePatterns
      : [];

    const tasks = normalizeDomainTasks(rawUrls);
    if (tasks.length === 0) {
      const emptyMd =
        '# CitePulse llms.txt Generator — No Input URLs Provided\n\nPlease provide at least 1 domain or URL in `urls` (e.g. `["https://linear.app"]`).\n';
      await Actor.setValue('OUTPUT_SUMMARY.md', emptyMd, {
        contentType: 'text/markdown; charset=utf-8'
      });
      return { totalDomains: 0, succeededCount: 0, failedCount: 0, totalPagesCrawled: 0, rows: [] };
    }

    const billingTelemetry = {
      pagesCharged: 0,
      packsCharged: 0,
      chargeLimitReached: false
    };

    const rows = [];

    for (const task of tasks) {
      if (billingTelemetry.chargeLimitReached) break;

      if (!task.valid) {
        const errRow = buildErrorRow(task, task.validationError);
        rows.push(errRow);
        await Actor.pushData(errRow);
        continue;
      }

      try {
        const crawlResult = await crawlWebsiteForLlms(task.normalizedUrl, {
          maxPages,
          concurrency,
          includeSubdomains,
          pathIncludePatterns,
          pathExcludePatterns,
          allowLocalhost,
          shouldStop: () => billingTelemetry.chargeLimitReached,
          onPageCrawled: async () => {
            const chargeRes = await safeCharge(Actor, 'page-crawled', 1);
            if (chargeRes.charged) billingTelemetry.pagesCharged += 1;
            if (chargeRes.limitReached) {
              billingTelemetry.chargeLimitReached = true;
              return { stop: true };
            }
            return { stop: false };
          }
        });

        const generatedAtIso = new Date().toISOString();
        const pack = buildDomainPackArtifacts(crawlResult, {
          includeFullTxt,
          excludeOptionalFromFullTxt,
          generatedAtIso
        });

        const row = {
          hostname: crawlResult.hostname,
          rootUrl: crawlResult.rootUrl,
          requestedUrl: task.rawInput,
          status: 'succeeded',
          brandName: crawlResult.brandName,
          siteSummary: crawlResult.siteSummary,
          pagesCrawled: crawlResult.pagesCrawled,
          sitemapUrlsDiscovered: crawlResult.sitemapUrlsDiscovered,
          existingLlmsTxtFound: crawlResult.existingLlmsTxtFound,
          totalWords: pack.totalWords,
          estimatedTokens: pack.estimatedTokens,
          contextWindowFit: formatContextFit(pack.estimatedTokens),
          sectionCounts: pack.sectionCounts,
          llmsTxt: pack.llmsTxt,
          llmsFullTxt: pack.llmsFullTxt,
          pages: crawlResult.pages.map((p) => ({
            url: p.url,
            title: p.title,
            description: p.description,
            category: p.category,
            categoryHeading: p.categoryHeading,
            wordCount: p.wordCount,
            estimatedTokens: p.estimatedTokens,
            depth: p.depth,
            discoveredVia: p.discoveredVia,
            markdown: p.markdown
          })),
          crawledAt: generatedAtIso
        };

        rows.push(row);
        await Actor.pushData(row);

        if (!billingTelemetry.chargeLimitReached && billingTelemetry.packsCharged === 0) {
          const packCharge = await safeCharge(Actor, 'llms-pack-generated', 1);
          if (packCharge.charged) billingTelemetry.packsCharged += 1;
          if (packCharge.limitReached) billingTelemetry.chargeLimitReached = true;
        }
      } catch (err) {
        const errMsg = err.message || String(err);
        console.warn(`[CitePulse llms.txt Actor] Failed crawling ${task.normalizedUrl}: ${errMsg}`);
        const errRow = buildErrorRow(task, errMsg);
        rows.push(errRow);
        await Actor.pushData(errRow);
      }
    }

    const succeededRows = rows.filter((r) => r.status === 'succeeded');
    const failedRows = rows.filter((r) => r.status === 'error');
    const totalPagesCrawled = succeededRows.reduce((s, r) => s + r.pagesCrawled, 0);

    // Save top-level Key-Value Store artifacts for instant 1-click download in Apify Console
    if (succeededRows.length > 0) {
      const combinedLlmsTxt =
        succeededRows.length === 1
          ? succeededRows[0].llmsTxt
          : succeededRows.map((r) => r.llmsTxt.trimEnd()).join('\n\n---\n\n') + '\n';

      await Actor.setValue('LLMS.txt', combinedLlmsTxt, {
        contentType: 'text/markdown; charset=utf-8'
      });

      if (includeFullTxt) {
        const combinedFullTxt =
          succeededRows.length === 1
            ? succeededRows[0].llmsFullTxt
            : succeededRows
                .filter((r) => r.llmsFullTxt)
                .map((r) => r.llmsFullTxt.trimEnd())
                .join('\n\n================================================================================\n\n') +
              '\n';

        await Actor.setValue('LLMS_FULL.txt', combinedFullTxt, {
          contentType: 'text/markdown; charset=utf-8'
        });
      }

      const zipBuf = buildLlmsBundleZip(succeededRows);
      await Actor.setValue('LLMS_TXT_BUNDLE.zip', zipBuf, {
        contentType: 'application/zip'
      });
    }

    const summaryMd = buildSummaryMarkdown({
      rows,
      maxPages,
      includeFullTxt,
      billingTelemetry,
      startedAtIso
    });
    await Actor.setValue('OUTPUT_SUMMARY.md', summaryMd, {
      contentType: 'text/markdown; charset=utf-8'
    });

    const runMetrics = {
      startedAt: startedAtIso,
      finishedAt: new Date().toISOString(),
      requestedDomains: rawUrls.length,
      deduplicatedDomains: tasks.length,
      processedDomains: rows.length,
      succeededCount: succeededRows.length,
      failedCount: failedRows.length,
      totalPagesCrawled,
      maxPagesPerDomain: maxPages,
      includeFullTxt,
      billingTelemetry
    };
    await Actor.setValue('RUN_METRICS.json', JSON.stringify(runMetrics), {
      contentType: 'application/json; charset=utf-8'
    });

    console.log(
      `[CitePulse llms.txt Actor] Completed ${rows.length} domain(s): ${succeededRows.length} succeeded (${totalPagesCrawled} pages converted to Markdown), ${failedRows.length} failed.`
    );

    return {
      totalDomains: rows.length,
      succeededCount: succeededRows.length,
      failedCount: failedRows.length,
      totalPagesCrawled,
      billingTelemetry,
      rows
    };
  } finally {
    // Let Node drain pending I/O and propagate failures to the CLI.
    await Actor.exit({ exit: false });
  }
}

if (require.main === module) {
  executeLlmsGeneratorRun().catch((err) => {
    console.error('[CitePulse llms.txt Actor] Fatal error:', err);
    process.exitCode = 1;
  });
}

module.exports = {
  executeLlmsGeneratorRun,
  normalizeDomainTasks,
  extractRawInputUrls,
  safeCharge,
  buildSummaryMarkdown
};
