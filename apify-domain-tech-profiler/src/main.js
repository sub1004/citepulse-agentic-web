/**
 * B2B Domain Tech Stack, DNS/SPF/DMARC, SSL & Sales Lead Profiler MCP
 * Production Apify Store Actor (Pay-Per-Event Ready)
 *
 * - Enriches 1–1,000 B2B prospect domains per run with configurable concurrency (1–15)
 * - 100% deterministic Node.js 22 (zero paid LLM APIs, zero headless browser bloat, 256 MB RAM)
 * - Outputs structured Apify Dataset + Key-Value Store `ENRICHED_LEADS.csv`, `OUTPUT_SUMMARY.md`, `RUN_METRICS.json`
 * - Graceful Pay-Per-Event monetization:
 *     - `actor-start`:     $0.005 once per batch run
 *     - `domain-profiled`: $0.02 per succeeded domain ($20 / 1,000 domains; $0 on failed domains)
 */

const { resolveActorRuntime } = require('./local-actor-shim');
const { normalizeDomainInput, profileDomain } = require('./profiler');

const MAX_DOMAINS_PER_RUN = 1000;
const DEFAULT_CONCURRENCY = 6;
const MAX_CONCURRENCY = 15;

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
    return {
      charged: Boolean(res && res.chargedCount === count && count > 0),
      limitReached,
      raw: res
    };
  } catch {
    return { charged: false, limitReached: false };
  }
}

/**
 * Extracts raw domain entries from `domains`, `urls`, `domain`, or `startUrls`.
 */
function extractRawDomains(rawInput = {}) {
  const candidates = [];
  if (Array.isArray(rawInput.domains)) {
    candidates.push(...rawInput.domains);
  } else if (typeof rawInput.domains === 'string') {
    candidates.push(...rawInput.domains.split(/[\r\n,]+/));
  }
  if (Array.isArray(rawInput.urls)) {
    candidates.push(...rawInput.urls);
  }
  if (typeof rawInput.domain === 'string' && rawInput.domain.trim()) {
    candidates.push(rawInput.domain.trim());
  }
  if (Array.isArray(rawInput.startUrls)) {
    candidates.push(...rawInput.startUrls);
  }
  return candidates;
}

/**
 * Normalizes and deduplicates up to 1,000 domain entries.
 * Invalid entries are preserved as transparent error records ($0 charge).
 */
function normalizeDomainBatch(rawEntries = [], { allowLocalhost = false } = {}) {
  if (!Array.isArray(rawEntries)) return [];
  const seen = new Set();
  const tasks = [];

  for (const item of rawEntries) {
    if (tasks.length >= MAX_DOMAINS_PER_RUN) break;
    const rawStr =
      typeof item === 'string'
        ? item.trim()
        : item && typeof item === 'object' && typeof (item.domain || item.url) === 'string'
          ? String(item.domain || item.url).trim()
          : '';
    if (!rawStr) continue;

    try {
      const normalized = normalizeDomainInput(rawStr, { allowLocalhost });
      if (seen.has(normalized.dedupeKey)) continue;
      seen.add(normalized.dedupeKey);

      tasks.push({
        valid: true,
        rawInput: rawStr,
        domain: normalized.domain,
        startUrl: normalized.startUrl
      });
    } catch (err) {
      const errKey = `invalid:${rawStr.toLowerCase()}`;
      if (seen.has(errKey)) continue;
      seen.add(errKey);

      tasks.push({
        valid: false,
        rawInput: rawStr,
        domain: rawStr.slice(0, 100),
        startUrl: rawStr,
        validationError: err.message || 'Invalid domain format.'
      });
    }
  }

  return tasks;
}

function buildErrorRow(task, errorMessage) {
  return {
    domain: task.domain || task.rawInput,
    url: task.startUrl || task.rawInput,
    status: 'error',
    companyName: null,
    description: null,
    detectedTechnologies: [],
    technologiesByCategory: null,
    technologyCount: 0,
    emailProvider: null,
    emailSendingServices: [],
    hasMx: false,
    hasSpf: false,
    hasDmarc: false,
    dmarcPolicy: null,
    mxRecords: [],
    sslValid: false,
    sslIssuer: null,
    sslDaysRemaining: null,
    sslProtocol: null,
    securityHeadersScore: 0,
    securityHeaders: null,
    hasPricingPage: false,
    pricingUrl: null,
    isHiring: false,
    careersUrl: null,
    atsPlatform: null,
    publicEmails: [],
    socialLinks: { linkedin: null, x: null, github: null, youtube: null },
    salesReadinessSignals: [],
    httpStatus: null,
    responseTimeMs: null,
    profiledAt: new Date().toISOString(),
    error: errorMessage
  };
}

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  // Mitigate spreadsheet formula injection while preserving clean CSV
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function buildEnrichedLeadsCsv(rows = []) {
  const headers = [
    'domain',
    'status',
    'companyName',
    'detectedTechnologies',
    'emailProvider',
    'emailSendingServices',
    'hasMx',
    'hasSpf',
    'hasDmarc',
    'dmarcPolicy',
    'sslValid',
    'sslIssuer',
    'sslDaysRemaining',
    'securityHeadersScore',
    'hasPricingPage',
    'isHiring',
    'atsPlatform',
    'publicEmails',
    'linkedin',
    'x',
    'github',
    'youtube',
    'salesReadinessSignals',
    'url',
    'error'
  ];

  const lines = [headers.join(',')];
  for (const r of rows) {
    const sl = r.socialLinks || {};
    const cols = [
      r.domain,
      r.status,
      r.companyName || '',
      (r.detectedTechnologies || []).join('; '),
      r.emailProvider || '',
      (r.emailSendingServices || []).join('; '),
      r.hasMx,
      r.hasSpf,
      r.hasDmarc,
      r.dmarcPolicy || '',
      r.sslValid,
      r.sslIssuer || '',
      r.sslDaysRemaining ?? '',
      r.securityHeadersScore ?? 0,
      r.hasPricingPage,
      r.isHiring,
      r.atsPlatform || '',
      (r.publicEmails || []).join('; '),
      sl.linkedin || '',
      sl.x || '',
      sl.github || '',
      sl.youtube || '',
      (r.salesReadinessSignals || []).join(' | '),
      r.url || '',
      r.error || ''
    ];
    lines.push(cols.map(csvEscape).join(','));
  }

  return lines.join('\r\n') + '\r\n';
}

function buildSummaryMarkdown({ rows, checkSubpages, billingTelemetry, startedAtIso }) {
  const succeeded = rows.filter((r) => r.status === 'succeeded');
  const failed = rows.filter((r) => r.status === 'error');
  const hiringCount = succeeded.filter((r) => r.isHiring).length;
  const pricingCount = succeeded.filter((r) => r.hasPricingPage).length;
  const missingDmarcCount = succeeded.filter((r) => r.hasMx && !r.hasDmarc).length;
  const avgSecScore =
    succeeded.length > 0
      ? Math.round(succeeded.reduce((sum, r) => sum + (r.securityHeadersScore || 0), 0) / succeeded.length)
      : 0;

  const lines = [
    '# B2B Domain Tech Stack, DNS & Lead Profiler — Enrichment Summary',
    '',
    `- **Generated At:** ${startedAtIso}`,
    `- **Domains Processed:** ${rows.length} (**${succeeded.length} succeeded**, ${failed.length} failed — failed domains are billed $0)`,
    `- **Subpage Inspection (\`/pricing\`, \`/contact\`, \`/about\`, \`/careers\`):** ${checkSubpages ? 'Enabled' : 'Disabled'}`,
    `- **Key Buying Signals Found:** **${hiringCount}** actively hiring · **${pricingCount}** with public pricing · **${missingDmarcCount}** missing DMARC · **${avgSecScore}/100** avg security headers score`,
    '- **Key-Value Store Exports:** `ENRICHED_LEADS.csv` (CRM-ready), `OUTPUT_SUMMARY.md`, `RUN_METRICS.json`'
  ];

  if (billingTelemetry.chargeLimitReached) {
    lines.push(
      '- **Spending Cap Notice:** Run stopped cleanly upon reaching the user-configured Apify Pay-Per-Event maximum charge limit.'
    );
  }

  lines.push(
    '',
    '## Enriched Prospect Table',
    '',
    '| Domain | Status | Company | Top Technologies | Email Provider | SPF / DMARC | SSL (Days) | Sec Score | Pricing / Hiring | Public Emails |',
    '| :--- | :---: | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- |'
  );

  for (const r of rows) {
    if (r.status !== 'succeeded') {
      lines.push(
        `| \`${r.domain}\` | ERR | - | - | - | - | - | - | - | ${String(r.error || 'Failed').replace(/\|/g, '/')} |`
      );
      continue;
    }

    const topTech = (r.detectedTechnologies || []).slice(0, 5).join(', ') || 'None detected';
    const spfDmarc = `${r.hasSpf ? 'SPF' : 'No SPF'} / ${r.hasDmarc ? `DMARC(${r.dmarcPolicy || 'yes'})` : 'No DMARC'}`;
    const sslStr = r.sslValid ? `OK (${r.sslDaysRemaining ?? '?'}d)` : 'Invalid';
    const signalsStr = `${r.hasPricingPage ? 'Pricing' : '-'} / ${r.isHiring ? 'Hiring' : '-'}`;
    const emailsStr = (r.publicEmails || []).slice(0, 2).join(', ') || '-';
    const safeName = String(r.companyName || r.domain).replace(/\|/g, '/');

    lines.push(
      `| \`${r.domain}\` | OK | **${safeName}** | ${topTech} | ${r.emailProvider || '-'} | ${spfDmarc} | ${sslStr} | ${r.securityHeadersScore}/100 | ${signalsStr} | ${emailsStr} |`
    );
  }

  if (succeeded.length > 0) {
    lines.push(
      '',
      '## Next Steps for AI SDR & CRM Pipelines',
      '',
      '1. **Import to HubSpot / Salesforce / Clay:** Download `ENRICHED_LEADS.csv` from Key-Value Store.',
      '2. **Personalize Cold Outreach:** Feed `salesReadinessSignals`, `detectedTechnologies`, and `publicEmails` directly into your AI SDR prompt or sequence variables.',
      '3. **MCP Automation:** Connect `melodious_surfline/domain-tech-profiler` via Apify MCP Server so Claude, Cursor, or LangGraph agents can enrich prospects on demand.'
    );
  }

  return lines.join('\n') + '\n';
}

/**
 * Executes the B2B Domain Tech Stack & Lead Profiler batch run.
 * Accepts optional `actorOverride` and `profilerOptions` for deterministic unit tests.
 */
async function executeDomainProfilerRun(actorOverride = null, profilerOptions = {}) {
  const Actor = actorOverride || resolveActorRuntime();
  const startedAtIso = new Date().toISOString();
  const allowLocalhost =
    typeof profilerOptions.allowLocalhost === 'boolean'
      ? profilerOptions.allowLocalhost
      : process.env.PROFILER_ALLOW_LOCALHOST === '1';

  await Actor.init();

  try {
    const rawInput = (await Actor.getInput()) || {};
    const rawDomains = extractRawDomains(rawInput);
    const checkSubpages = rawInput.checkSubpages !== false;
    const concurrency = Math.min(
      MAX_CONCURRENCY,
      Math.max(1, Number.parseInt(rawInput.concurrency, 10) || DEFAULT_CONCURRENCY)
    );

    const tasks = normalizeDomainBatch(rawDomains, { allowLocalhost });
    if (tasks.length === 0) {
      const emptyMd =
        '# B2B Domain Tech Stack & Lead Profiler — No Domains Provided\n\nPlease provide 1 to 1,000 domains in `domains` (e.g. `["stripe.com", "linear.app"]`).\n';
      await Actor.setValue('OUTPUT_SUMMARY.md', emptyMd, {
        contentType: 'text/markdown; charset=utf-8'
      });
      await Actor.setValue('ENRICHED_LEADS.csv', buildEnrichedLeadsCsv([]), {
        contentType: 'text/csv; charset=utf-8'
      });
      return {
        totalDomains: 0,
        succeededCount: 0,
        failedCount: 0,
        billingTelemetry: { startCharged: false, domainsCharged: 0, chargeLimitReached: false },
        rows: []
      };
    }

    const billingTelemetry = {
      startCharged: false,
      domainsCharged: 0,
      chargeLimitReached: false
    };

    // Charge flat actor-start fee once per non-empty batch run
    const startCharge = await safeCharge(Actor, 'actor-start', 1);
    if (startCharge.charged) billingTelemetry.startCharged = true;
    if (startCharge.limitReached) billingTelemetry.chargeLimitReached = true;

    const resultsByIndex = new Array(tasks.length);
    let nextIndex = 0;

    // Serialize PPE charges so spending limits stop cleanly without over-charging
    let chargeQueue = Promise.resolve();
    const recordSucceededRow = (index, row) => {
      chargeQueue = chargeQueue.then(async () => {
        if (billingTelemetry.chargeLimitReached) {
          return;
        }
        const chargeRes = await safeCharge(Actor, 'domain-profiled', 1);
        if (chargeRes.charged) billingTelemetry.domainsCharged += 1;
        if (chargeRes.limitReached) billingTelemetry.chargeLimitReached = true;

        // If platform refused the charge due to spending cap (charged=false, limitReached=true),
        // do not emit unpaid rows past the user's spending cap.
        if (chargeRes.limitReached && !chargeRes.charged && chargeRes.raw && chargeRes.raw.chargedCount === 0) {
          return;
        }

        resultsByIndex[index] = row;
        await Actor.pushData(row);
      });
      return chargeQueue;
    };

    const worker = async () => {
      while (!billingTelemetry.chargeLimitReached) {
        const currentIdx = nextIndex;
        if (currentIdx >= tasks.length) break;
        nextIndex += 1;

        const task = tasks[currentIdx];
        if (!task.valid) {
          const errRow = buildErrorRow(task, task.validationError);
          resultsByIndex[currentIdx] = errRow;
          await Actor.pushData(errRow);
          continue;
        }

        try {
          const profile = await profileDomain(task.rawInput, {
            ...profilerOptions,
            checkSubpages,
            allowLocalhost
          });
          await recordSucceededRow(currentIdx, profile);
        } catch (err) {
          const errMsg = err.message || String(err);
          console.warn(`[DomainTechProfiler] Failed profiling ${task.domain}: ${errMsg}`);
          const errRow = buildErrorRow(task, errMsg);
          resultsByIndex[currentIdx] = errRow;
          await Actor.pushData(errRow);
        }
      }
    };

    const workerCount = Math.min(concurrency, tasks.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    await chargeQueue;

    const rows = resultsByIndex.filter(Boolean);
    const succeededRows = rows.filter((r) => r.status === 'succeeded');
    const failedRows = rows.filter((r) => r.status === 'error');

    const csvContent = buildEnrichedLeadsCsv(rows);
    await Actor.setValue('ENRICHED_LEADS.csv', csvContent, {
      contentType: 'text/csv; charset=utf-8'
    });

    const summaryMd = buildSummaryMarkdown({
      rows,
      checkSubpages,
      billingTelemetry,
      startedAtIso
    });
    await Actor.setValue('OUTPUT_SUMMARY.md', summaryMd, {
      contentType: 'text/markdown; charset=utf-8'
    });

    const runMetrics = {
      startedAt: startedAtIso,
      finishedAt: new Date().toISOString(),
      requestedDomains: rawDomains.length,
      deduplicatedDomains: tasks.length,
      processedDomains: rows.length,
      succeededCount: succeededRows.length,
      failedCount: failedRows.length,
      checkSubpages,
      concurrency: workerCount,
      billingTelemetry
    };
    await Actor.setValue('RUN_METRICS.json', JSON.stringify(runMetrics, null, 2), {
      contentType: 'application/json; charset=utf-8'
    });

    console.log(
      `[DomainTechProfiler] Completed ${rows.length} domain(s): ${succeededRows.length} succeeded, ${failedRows.length} failed.`
    );

    return {
      totalDomains: rows.length,
      succeededCount: succeededRows.length,
      failedCount: failedRows.length,
      billingTelemetry,
      rows
    };
  } finally {
    await Actor.exit({ exit: false });
  }
}

if (require.main === module) {
  executeDomainProfilerRun().catch((err) => {
    console.error('[DomainTechProfiler] Fatal error:', err);
    process.exitCode = 1;
  });
}

module.exports = {
  executeDomainProfilerRun,
  extractRawDomains,
  normalizeDomainBatch,
  safeCharge,
  buildEnrichedLeadsCsv,
  buildSummaryMarkdown
};
