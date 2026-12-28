/**
 * CitePulse AEO — Production Apify Store Actor (Pay-Per-Event Ready)
 *
 * Technical readiness checks with optional customer-funded live web search:
 * - Audits 1–500 URLs/domains per run with configurable concurrency (1–10)
 * - Evaluates 5 AEO/GEO Pillars (0–100), 11 AI crawler policies (RFC 9309),
 *   and per-engine readiness across ChatGPT Search, Perplexity, Claude & Google AI Overviews
 * - Runs zero-cost RAG Citation Simulation & optional Competitor Battlecard Diff
 * - Generates deployable Auto-Fix Code Packs (robots.txt, llms.txt v2, Schema.org JSON-LD, HTML Answer Capsule)
 * - Supports graceful Apify Pay-Per-Event (`Actor.charge`) monetization + spending limit safeguards
 */

const { resolveActorRuntime } = require('./local-actor-shim');
const { buildZipBuffer } = require('./zip-builder');
const { options, search, monitor } = require('./monitor');
const { makeReport, logoBytes } = require('./report');

function checkPage(bundle) {
  const p = bundle.page;
  if (!p.ok || !p.text.trim() || (p.contentType && !/html/i.test(p.contentType))) {
    throw Error('No usable HTML (HTTP ' + p.status + '). No URL fee.');
  }
}
const { normalizeInputUrl, crawlSiteBundle } = require('../lib/crawler');
const { analyzeSiteBundle, compareAudits, simulateRagCitation } = require('../lib/aeo-analyzer');

const MAX_URLS_PER_RUN = 500;
const DEFAULT_CONCURRENCY = 4;

/**
 * Gracefully triggers an Apify Pay-Per-Event charge without crashing in Free,
 * Monthly Rental, or offline local dry-run environments.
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
 * Normalizes and deduplicates raw input URLs (accepts strings or { url } objects),
 * capping at MAX_URLS_PER_RUN (500). Invalid entries are preserved as error records
 * so users get transparent feedback in Dataset rows without failing the whole batch.
 */
function normalizeUrlsBatch(rawUrls) {
  if (!Array.isArray(rawUrls)) return [];

  const seenNormalized = new Set();
  const tasks = [];

  for (const rawEntry of rawUrls) {
    if (tasks.length >= MAX_URLS_PER_RUN) break;

    const candidate =
      typeof rawEntry === 'string'
        ? rawEntry.trim()
        : rawEntry && typeof rawEntry === 'object' && typeof rawEntry.url === 'string'
          ? rawEntry.url.trim()
          : '';

    if (!candidate) continue;

    try {
      const parsed = normalizeInputUrl(candidate);
      const key = parsed.href;
      if (seenNormalized.has(key)) continue;
      seenNormalized.add(key);

      tasks.push({
        valid: true,
        rawInput: candidate,
        normalizedUrl: parsed.href,
        hostname: parsed.hostname
      });
    } catch (err) {
      const rawKey = `invalid:${candidate.toLowerCase()}`;
      if (seenNormalized.has(rawKey)) continue;
      seenNormalized.add(rawKey);

      tasks.push({
        valid: false,
        rawInput: candidate,
        normalizedUrl: candidate,
        hostname: candidate.slice(0, 80),
        validationError: err.message || 'Invalid URL format.'
      });
    }
  }

  return tasks;
}

function formatTopFix(actionRoadmap = []) {
  if (!Array.isArray(actionRoadmap) || actionRoadmap.length === 0) {
    return 'Maintain Grade-S AEO configuration (no high-gap blockers)';
  }
  const top = actionRoadmap[0];
  const titleEn = (top.title && top.title.en) || String(top.title || 'Apply AEO Fix Pack');
  return `+${top.potentialGain} pts: ${titleEn}`;
}

function buildDatasetRow(audit, { includeFixPack, ragSimulation, competitorInfo }) {
  const pillarMap = {};
  for (const p of audit.pillars || []) {
    pillarMap[p.id] = {
      score: p.score,
      maxScore: p.maxScore,
      title: p.name.en
    };
  }

  const blockedSearchBots = audit.crawlerMatrix?.summary?.blockedCriticalSearch || [];
  const topFix = formatTopFix(audit.actionRoadmap);

  return {
    hostname: audit.hostname,
    url: audit.url,
    requestedUrl: audit.requestedUrl,
    status: 'succeeded',
    overallScore: audit.overallScore,
    grade: audit.grade,
    projectedScoreAfterFixes: audit.projectedScoreAfterFixes,
    potentialLift: Math.max(0, audit.projectedScoreAfterFixes - audit.overallScore),
    chatgptScore: audit.engineScores.chatgpt,
    perplexityScore: audit.engineScores.perplexity,
    claudeScore: audit.engineScores.claude,
    googleAioScore: audit.engineScores.googleAio,
    llmsTxtExists: Boolean(audit.llmsInspection?.exists),
    robotsTxtExists: Boolean(audit.crawlerMatrix?.robotsExists),
    sitemapExists: Boolean(audit.extracted?.sitemapUrl),
    jsonLdTypes: audit.extracted?.schema?.types || [],
    blockedSearchBots,
    topFix,
    competitorDelta: competitorInfo ? competitorInfo.comparison.scoreDelta : null,
    ragCitationLikelihood: ragSimulation ? ragSimulation.citationLikelihood : null,
    httpStatus: audit.httpStatus,
    responseTimeMs: audit.responseTimeMs,
    auditedAt: audit.fetchedAt,
    pillarScores: pillarMap,
    actionRoadmap: (audit.actionRoadmap || []).map((item) => ({
      pillarId: item.pillarId,
      potentialGain: item.potentialGain,
      status: item.status,
      fixTarget: item.fixTab,
      title: item.title?.en || '',
      detail: item.detail?.en || ''
    })),
    crawlerSummary: audit.crawlerMatrix?.summary || null,
    ragSimulation: ragSimulation
      ? {
          query: ragSimulation.query,
          citationLikelihood: ragSimulation.citationLikelihood,
          simulatedAnswer: ragSimulation.simulatedAnswer,
          extractedFacts: ragSimulation.extractedFacts,
          blindSpots: (ragSimulation.blindSpots || []).map((b) => b.en || String(b))
        }
      : null,
    competitorComparison: competitorInfo
      ? {
          competitorHostname: competitorInfo.hostname,
          competitorUrl: competitorInfo.url,
          competitorScore: competitorInfo.overallScore,
          scoreDelta: competitorInfo.comparison.scoreDelta,
          winner: competitorInfo.comparison.winner,
          engineGaps: competitorInfo.comparison.engineGaps,
          overtakeActions: competitorInfo.comparison.overtakeActions.map((a) => ({
            pillarId: a.pillarId,
            deficit: a.deficit,
            pillarName: a.name?.en || a.pillarId
          }))
        }
      : null,
    generatedPack: includeFixPack ? audit.generatedPack : null
  };
}

function buildErrorDatasetRow(task, errorMessage) {
  return {
    hostname: task.hostname || task.rawInput,
    url: task.normalizedUrl || task.rawInput,
    requestedUrl: task.rawInput,
    status: 'error',
    overallScore: null,
    grade: null,
    projectedScoreAfterFixes: null,
    potentialLift: null,
    chatgptScore: null,
    perplexityScore: null,
    claudeScore: null,
    googleAioScore: null,
    llmsTxtExists: false,
    robotsTxtExists: false,
    sitemapExists: false,
    jsonLdTypes: [],
    blockedSearchBots: [],
    topFix: `Audit failed: ${errorMessage}`,
    competitorDelta: null,
    ragCitationLikelihood: null,
    httpStatus: 0,
    responseTimeMs: 0,
    auditedAt: new Date().toISOString(),
    error: errorMessage,
    generatedPack: null
  };
}

function buildExecutiveSummaryMarkdown({
  rows,
  competitorAudit,
  competitorError,
  includeFixPack,
  billingTelemetry,
  startedAtIso
}) {
  const succeeded = rows.filter((r) => r.status === 'succeeded');
  const failed = rows.filter((r) => r.status === 'error');
  const avgScore =
    succeeded.length > 0
      ? Math.round(succeeded.reduce((s, r) => s + r.overallScore, 0) / succeeded.length)
      : 0;
  const avgProjected =
    succeeded.length > 0
      ? Math.round(
          succeeded.reduce((s, r) => s + r.projectedScoreAfterFixes, 0) / succeeded.length
        )
      : 0;

  const lines = [
    '# Technical readiness report',
    '',
    'Engine scores and projected lifts are estimates. Only the separate search evidence records live citations.',
    '',
    `- **Generated At:** ${startedAtIso}`,
    `- **URLs Audited:** ${rows.length} total (${succeeded.length} succeeded, ${failed.length} failed)`,
    `- **Average AEO Readiness Score:** **${avgScore}/100** -> **${avgProjected}/100** projected after applying Fix Pack`,
    `- **Auto-Fix Code Pack Included:** ${includeFixPack ? 'Yes (`AEO_FIX_PACK_BUNDLE.zip` saved in Key-Value Store)' : 'No (`includeFixPack=false`)'}`
  ];

  if (competitorAudit) {
    lines.push(
      `- **Reference Competitor:** \`${competitorAudit.hostname}\` (${competitorAudit.url}) — Baseline Score **${competitorAudit.overallScore}/100 (Grade ${competitorAudit.grade})**`
    );
  } else if (competitorError) {
    lines.push(`- **Reference Competitor Warning:** Could not audit competitor URL (${competitorError})`);
  }

  if (billingTelemetry.chargeLimitReached) {
    lines.push(
      '- **Spending Cap Notice:** Run stopped early after reaching the user-configured Apify Pay-Per-Event maximum charge limit.'
    );
  }

  lines.push('', '## Portfolio AEO Scorecard', '');
  lines.push(
    '| Domain | AEO Score | Grade | Projected | ChatGPT | Perplexity | Claude | Google AIO | llms.txt | Blocked Bots | #1 Priority Fix |'
  );
  lines.push(
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- |'
  );

  for (const row of rows) {
    if (row.status !== 'succeeded') {
      lines.push(
        `| \`${row.hostname}\` | ERR | - | - | - | - | - | - | - | - | ${String(row.error || 'Unreachable').replace(/\|/g, '/')} |`
      );
      continue;
    }
    const blocked =
      row.blockedSearchBots.length > 0 ? row.blockedSearchBots.join(', ') : 'None';
    lines.push(
      `| \`${row.hostname}\` | **${row.overallScore}** | **${row.grade}** | **${row.projectedScoreAfterFixes}** | ${row.chatgptScore} | ${row.perplexityScore} | ${row.claudeScore} | ${row.googleAioScore} | ${row.llmsTxtExists ? 'Yes' : 'No'} | ${blocked} | ${row.topFix.replace(/\|/g, '/')} |`
    );
  }

  if (succeeded.length > 0) {
    lines.push('', '## Top Domain Findings & Quick Wins', '');
    for (const row of succeeded.slice(0, 25)) {
      lines.push(`### ${row.hostname} — ${row.overallScore}/100 (Grade ${row.grade} -> ${row.projectedScoreAfterFixes}/100)`);
      lines.push(`- **Audited URL:** ${row.url}`);
      if (row.competitorComparison) {
        const sign = row.competitorDelta >= 0 ? '+' : '';
        lines.push(
          `- **vs ${row.competitorComparison.competitorHostname}:** ${sign}${row.competitorDelta} pts (${row.competitorComparison.winner.toUpperCase()})`
        );
      }
      if (row.ragSimulation) {
        lines.push(
          `- **Local simulation (${row.ragSimulation.citationLikelihood.toUpperCase()}):** ${row.ragSimulation.simulatedAnswer}`
        );
      }
      if (row.actionRoadmap && row.actionRoadmap.length > 0) {
        lines.push('- **Prioritized Remediation Roadmap:**');
        for (const step of row.actionRoadmap.slice(0, 3)) {
          lines.push(`  - **[+${step.potentialGain} pts]** ${step.title} — ${step.detail}`);
        }
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

function buildFixPackZipArchive(succeededRows) {
  const entries = [];
  const usedSlugs = new Map();

  entries.push({
    name: 'DEPLOY_GUIDE.md',
    content: [
      '# CitePulse AEO — Auto-Fix Code Pack Deployment Guide',
      '',
      'Each folder in this archive corresponds to an audited URL and includes 5 production-ready files:',
      '',
      '1. `robots.txt` — Recommended balanced policy: ALLOWS live AI search citation bots (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`, `Googlebot`) while BLOCKING foundation model pretraining scrapers (`GPTBot`, `CCBot`, `ClaudeBot`, `Google-Extended`).',
      '2. `robots-max-visibility.txt` — Alternative policy allowing both live AI search and LLM foundation model training weights.',
      '3. `llms.txt` — Clean Markdown map (llms.txt v2 standard) to publish at `https://<your-domain>/llms.txt`.',
      '4. `aeo-schema.jsonld.html` — `Organization` + `WebSite` + `WebPage` (`SpeakableSpecification`) + `FAQPage` JSON-LD `<script>` block to paste inside `<head>`.',
      '5. `aeo-answer-capsule.html` — Semantic Non-JS TL;DR + `<details>` FAQ HTML block to embed inside `<main>` for high-confidence RAG chunk extraction.',
      ''
    ].join('\n')
  });

  for (const row of succeededRows) {
    if (!row.generatedPack) continue;
    let baseSlug = String(row.hostname || 'domain').replace(/[^a-zA-Z0-9.-]/g, '_');
    try {
      const u = new URL(row.url);
      if (u.pathname && u.pathname !== '/') {
        const pathSlug = u.pathname
          .replace(/^\/+|\/+$/g, '')
          .replace(/[^a-zA-Z0-9._-]/g, '_')
          .slice(0, 40);
        if (pathSlug) baseSlug = `${baseSlug}__${pathSlug}`;
      }
    } catch {}

    const count = (usedSlugs.get(baseSlug) || 0) + 1;
    usedSlugs.set(baseSlug, count);
    const folder = count === 1 ? baseSlug : `${baseSlug}_${count}`;

    entries.push(
      { name: `${folder}/robots.txt`, content: row.generatedPack.robotsBalanced },
      { name: `${folder}/robots-max-visibility.txt`, content: row.generatedPack.robotsMaxVisibility },
      { name: `${folder}/llms.txt`, content: row.generatedPack.llmsTxt },
      { name: `${folder}/aeo-schema.jsonld.html`, content: row.generatedPack.jsonLdHtml },
      { name: `${folder}/aeo-answer-capsule.html`, content: row.generatedPack.answerCapsuleHtml },
      {
        name: `${folder}/scorecard.json`,
        content: JSON.stringify(
          {
            url: row.url,
            hostname: row.hostname,
            overallScore: row.overallScore,
            grade: row.grade,
            projectedScoreAfterFixes: row.projectedScoreAfterFixes,
            engineScores: {
              chatgpt: row.chatgptScore,
              perplexity: row.perplexityScore,
              claude: row.claudeScore,
              googleAio: row.googleAioScore
            },
            blockedSearchBots: row.blockedSearchBots,
            actionRoadmap: row.actionRoadmap
          },
          null,
          2
        )
      }
    );
  }

  return buildZipBuffer(entries);
}

/**
 * Core batch runner (accepts optional injected `actorOverride` for deterministic unit tests).
 */
async function executeBatchRun(actorOverride = null, request = fetch) {
  const Actor = actorOverride || resolveActorRuntime();
  const startedAtIso = new Date().toISOString();
  const allowLocalhost = process.env.CITEPULSE_ALLOW_LOCALHOST === '1';

  await Actor.init();

  try {
    const rawInput = (await Actor.getInput()) || {};
    const rawUrls = Array.isArray(rawInput.urls)
      ? rawInput.urls
      : typeof rawInput.urls === 'string'
        ? rawInput.urls.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean)
        : [];

    const includeFixPack = rawInput.includeFixPack !== false;
    const competitorUrl =
      typeof rawInput.competitorUrl === 'string' ? rawInput.competitorUrl.trim() : '';
    const sampleQuery =
      typeof rawInput.sampleQuery === 'string' ? rawInput.sampleQuery.trim() : '';
    const concurrency = Math.min(
      10,
      Math.max(1, Number.parseInt(rawInput.concurrency, 10) || DEFAULT_CONCURRENCY)
    );

    const tasks = normalizeUrlsBatch(rawUrls);
    if (tasks.length === 0) {
      const emptyMd =
        '# CitePulse AEO — No Input URLs Provided\n\nPlease supply at least 1 domain or URL in the `urls` input field (e.g. `["https://stripe.com"]`).\n';
      await Actor.setValue('OUTPUT_SUMMARY.md', emptyMd, {
        contentType: 'text/markdown; charset=utf-8'
      });
      await Actor.setValue('SUMMARY_REPORT_MD', emptyMd, {
        contentType: 'text/markdown; charset=utf-8'
      });
      return { totalProcessed: 0, succeededCount: 0, failedCount: 0, rows: [] };
    }

    const config = options(rawInput);
    const logo = logoBytes(rawInput.logoBase64);
    const tracker = await monitor(Actor, config, startedAtIso);
    let evidence;
    const billingTelemetry = {
      actorStartCharged: false,
      domainsCharged: 0,
      fixPacksCharged: 0,
      chargeLimitReached: false
    };

    // 1. Optional Pay-Per-Event run initialization charge
    const startCharge = await safeCharge(Actor, 'actor-start', 1);
    if (startCharge.charged) billingTelemetry.actorStartCharged = true;
    if (startCharge.limitReached) billingTelemetry.chargeLimitReached = true;

    // 2. Crawl optional reference competitor once for side-by-side battlecards
    let competitorAudit = null;
    let competitorError = null;
    if (competitorUrl && !billingTelemetry.chargeLimitReached) {
      try {
        const compBundle = await crawlSiteBundle(competitorUrl, { allowLocalhost });
        checkPage(compBundle);
        competitorAudit = analyzeSiteBundle(compBundle);
      } catch (err) {
        competitorError = err.message || String(err);
        console.warn(`[CitePulse Actor] Competitor crawl warning (${competitorUrl}): ${competitorError}`);
      }
    }

    // 3. Process target URLs with bounded worker pool & graceful PPE charging
    const resultsByIndex = new Array(tasks.length).fill(null);
    let cursor = 0;

    async function workerLoop() {
      while (true) {
        if (billingTelemetry.chargeLimitReached) break;
        const idx = cursor++;
        if (idx >= tasks.length) break;

        const task = tasks[idx];
        if (!task.valid) {
          const errRow = buildErrorDatasetRow(task, task.validationError);
          resultsByIndex[idx] = errRow;
          await Actor.pushData(errRow);
          continue;
        }

        try {
          const bundle = await crawlSiteBundle(task.normalizedUrl, { allowLocalhost });
          checkPage(bundle);
          const audit = analyzeSiteBundle(bundle);
          const ragSimulation = simulateRagCitation(audit, sampleQuery);
          const competitorInfo = competitorAudit
            ? {
                hostname: competitorAudit.hostname,
                url: competitorAudit.url,
                overallScore: competitorAudit.overallScore,
                comparison: compareAudits(audit, competitorAudit)
              }
            : null;

          const row = buildDatasetRow(audit, {
            includeFixPack,
            ragSimulation,
            competitorInfo
          });

          evidence ??= search(rawInput,config,request);
          tracker.enrich(row,await evidence);
          resultsByIndex[idx] = row;
          await Actor.pushData(row);

          // Charge PPE ONLY after a URL is successfully audited & pushed
          const domainCharge = await safeCharge(Actor, 'domain-audited', 1);
          if (domainCharge.charged) billingTelemetry.domainsCharged += 1;
          if (domainCharge.limitReached) billingTelemetry.chargeLimitReached = true;

          // Fix packs are included in the audit price.
        } catch (err) {
          const errMsg = err.message || String(err);
          console.warn(`[CitePulse Actor] Failed auditing ${task.normalizedUrl}: ${errMsg}`);
          const errRow = buildErrorDatasetRow(task, errMsg);
          resultsByIndex[idx] = errRow;
          await Actor.pushData(errRow);
        }
      }
    }

    const workerCount = Math.min(concurrency, tasks.length);
    await Promise.all(Array.from({ length: workerCount }, () => workerLoop()));

    const completedRows = resultsByIndex.filter(Boolean);
    const succeededRows = completedRows.filter((r) => r.status === 'succeeded');
    const failedRows = completedRows.filter((r) => r.status === 'error');

    // 4. Write Executive Summary Markdown + ZIP Fix Pack Bundle + Run Metrics to Key-Value Store
    const searches = evidence ? await evidence : [];
    const history = await tracker.save();
    const completed = searches.filter(q=>q.status==='checked').length;
    const changes = completedRows.map(({requestedUrl,status,previousAudit,previousScore,overallScore,scoreChange,
      regressions,newBlocks,clearedBlocks,citedAnswers,citationChange,competitorCitedAnswers,clientMentions,competitorMentions}) =>
      ({requestedUrl,status,previousAudit,previousScore,overallScore,scoreChange,regressions,newBlocks,clearedBlocks,
        citedAnswers,citationChange,competitorCitedAnswers,clientMentions,competitorMentions}));
    const jsonFile = (key,data) => Actor.setValue(key,JSON.stringify(data,null,2),{contentType:'application/json; charset=utf-8'});
    await jsonFile('SEARCH_EVIDENCE.json',{enabled:!!rawInput.liveSearch,completed,searches});
    await jsonFile('CHANGES.json',{history,storage:tracker.name,startedAtIso,changes});
    const pdf = await makeReport({rows:completedRows,config,searches,date:startedAtIso,logo,
      reference:competitorAudit,history,limited:billingTelemetry.chargeLimitReached});
    if(pdf) await Actor.setValue('CLIENT_REPORT.pdf',pdf,{contentType:'application/pdf'});
    const summaryMd = buildExecutiveSummaryMarkdown({
      rows: completedRows,
      competitorAudit,
      competitorError,
      includeFixPack,
      billingTelemetry,
      startedAtIso
    });

    const summaryWithHistory = summaryMd + '\n## Monitoring\n\nHistory: '+history+
      '\n\nLive queries completed: '+completed+' / '+searches.length+
      (rawInput.liveSearch ? '. See SEARCH_EVIDENCE.json for statuses and citations.' : ' (disabled).')+
      '\n\nChanges and alerts: CHANGES.json\n\n'+succeededRows.filter(r=>r.regressions.length||r.clearedBlocks.length)
        .map(r=>'- '+r.url+' — '+[...r.regressions,...r.clearedBlocks.map(b=>'Unblocked '+b)].join(' | ')).join('\n');
    await Actor.setValue('OUTPUT_SUMMARY.md', summaryWithHistory, {
      contentType: 'text/markdown; charset=utf-8'
    });
    await Actor.setValue('SUMMARY_REPORT_MD', summaryWithHistory, {
      contentType: 'text/markdown; charset=utf-8'
    });

    if (includeFixPack && succeededRows.length > 0) {
      const zipBuffer = buildFixPackZipArchive(succeededRows);
      await Actor.setValue('AEO_FIX_PACK_BUNDLE.zip', zipBuffer, {
        contentType: 'application/zip'
      });
    }

    const runMetrics = {
      startedAt: startedAtIso,
      finishedAt: new Date().toISOString(),
      requestedCount: rawUrls.length,
      deduplicatedCount: tasks.length,
      processedCount: completedRows.length,
      history, completedSearches: completed, failedSearches: searches.length-completed,
      succeededCount: succeededRows.length,
      failedCount: failedRows.length,
      includeFixPack,
      competitorHostname: competitorAudit ? competitorAudit.hostname : null,
      billingTelemetry
    };

    await Actor.setValue('RUN_METRICS.json', JSON.stringify(runMetrics), {
      contentType: 'application/json; charset=utf-8'
    });

    console.log(
      `[CitePulse Actor] Completed ${completedRows.length} URL(s): ${succeededRows.length} succeeded, ${failedRows.length} failed.`
    );

    return {
      totalProcessed: completedRows.length,
      succeededCount: succeededRows.length,
      failedCount: failedRows.length,
      billingTelemetry,
      rows: completedRows
    };
  } finally {
    // Let Node drain pending I/O and propagate failures to the CLI.
    await Actor.exit({ exit: false });
  }
}

if (require.main === module) {
  executeBatchRun().catch((err) => {
    console.error('[CitePulse Actor] Fatal error:', err);
    process.exitCode = 1;
  });
}

module.exports = {
  executeBatchRun,
  normalizeUrlsBatch,
  formatTopFix,
  buildExecutiveSummaryMarkdown,
  buildFixPackZipArchive,
  safeCharge
};
