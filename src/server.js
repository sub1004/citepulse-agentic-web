/**
 * CitePulse AEO — Autonomous pSEO & Self-Serve Revenue HTTP Server
 * Serves:
 *  - SSR Programmatic SEO pages: /score/:hostname, /directory, /sitemap.xml, /robots.txt, /llms.txt
 *  - Viral Backlink Badges: /badge/:hostname.svg
 *  - Real Server-Side Paywall + Lemon Squeezy One-Time Checkout & HMAC Webhook
 *  - Tracked Affiliate Redirects: /go/:partner
 *  - Live AEO Auditor SPA & REST APIs with IP Rate Limiting
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
if (require.main === module) {
  const envFile = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
}
const { crawlSiteBundle } = require('./crawler');
const { analyzeSiteBundle, compareAudits, simulateRagCitation } = require('./aeo-analyzer');
const {
  normalizeHostname,
  saveAudit,
  getAuditById,
  getLatestAuditByHostname,
  listRecentAudits,
  listDirectoryDomains,
  listAllIndexedHostnames,
  listStaleHostnames,
  createPendingUnlock,
  unlockDemo,
  recordLiveOrder,
  getUnlockByToken,
  verifyUnlockToken,
  trackEvent,
  getRevenueStats
} = require('./db');
const {
  getPricingConfig,
  sanitizeReportForAccess,
  getAffiliateDestination,
  getRecommendedToolsForAudit,
  createLemonSqueezyCheckout,
  verifyLemonSqueezySignature
} = require('./monetization');
const {
  renderScoreBadgeSvg,
  renderOwnRobotsTxt,
  renderOwnLlmsTxt,
  renderDynamicSitemapXml,
  renderDomainScorePage,
  renderNotYetAuditedPage,
  renderDirectoryPage
} = require('./seo-pages');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function getSiteOrigin(req) {
  if (process.env.SITE_ORIGIN) {
    return process.env.SITE_ORIGIN.replace(/\/$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:4173';
  return `${proto}://${host}`;
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({ maxRequests = 20, windowMs = 15 * 60 * 1000 } = {}) {
  const buckets = new Map();
  return function checkLimit(ip) {
    const now = Date.now();
    let stamps = buckets.get(ip) || [];
    stamps = stamps.filter((t) => now - t < windowMs);
    if (stamps.length >= maxRequests) {
      buckets.set(ip, stamps);
      return { allowed: false, retryAfterSec: Math.ceil((windowMs - (now - stamps[0])) / 1000) };
    }
    stamps.push(now);
    buckets.set(ip, stamps);
    if (buckets.size > 5000) {
      // Prevent unbounded memory growth
      const oldestKey = buckets.keys().next().value;
      buckets.delete(oldestKey);
    }
    return { allowed: true, remaining: maxRequests - stamps.length };
  };
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(payload);
}

function sendHtml(res, status, html, cacheControl = 'public, max-age=300') {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': cacheControl
  });
  res.end(html);
}

function readRawBody(req, maxBytes = 1_500_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req, maxBytes = 1_500_000) {
  const buf = await readRawBody(req, maxBytes);
  const raw = buf.toString('utf8');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error('Invalid JSON request body.');
  }
}

async function runLiveLlmCitationCheck({ provider, apiKey, query, audit }) {
  const prompt = `User question: "${query}"\n\nAnswer concisely in 3-4 sentences based on verified knowledge. Mention whether "${audit.extracted.brandName}" (${audit.hostname}) is a relevant option, what its primary strengths are, and what information is clear vs missing.`;

  if (provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }]
      })
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error((data.error && data.error.message) || 'Gemini API error');
    }
    const text =
      data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('\n') || 'No response text.';
    return { provider: 'Gemini Live', answer: text };
  }

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: 'You are an objective AI search assistant evaluating brand clarity and citability.'
        },
        { role: 'user', content: prompt }
      ],
      max_tokens: 350
    })
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error((data.error && data.error.message) || 'OpenAI API error');
  }
  return {
    provider: 'OpenAI Live',
    answer: data.choices?.[0]?.message?.content || 'No response text.'
  };
}

function buildInstallBundleMarkdown(report) {
  const pack = report.generatedPack;
  return `# CitePulse AEO Optimization Deployment Bundle
- Target URL: ${report.url}
- Domain: ${report.normalizedHostname || report.hostname}
- Audited At: ${report.createdAt || report.fetchedAt}
- Current AEO Score: ${report.overallScore}/100 (Grade ${report.grade})
- Projected Score After Applying Fixes: ${report.projectedScoreAfterFixes}/100

---

## 1. \`/robots.txt\` (Recommended: AI Search Citations ON, Model Pretraining OFF)
Place at \`${report.origin}/robots.txt\`:

\`\`\`txt
${pack.robotsBalanced}
\`\`\`

*(Alternative: Maximum AI Visibility + Foundation Model Memory ON)*
\`\`\`txt
${pack.robotsMaxVisibility}
\`\`\`

---

## 2. \`/llms.txt\` (v2 Markdown Map for AI Agents)
Place at \`${report.origin}/llms.txt\`:

\`\`\`markdown
${pack.llmsTxt}
\`\`\`

---

## 3. Schema.org \`JSON-LD\` Entity + Speakable + FAQ Graph
Paste inside the \`<head>\` of \`${report.url}\`:

\`\`\`html
${pack.jsonLdHtml}
\`\`\`

---

## 4. Semantic RAG Direct-Answer Capsule HTML
Embed inside \`<main>\` so non-JS AI crawlers extract high-confidence answers:

\`\`\`html
${pack.answerCapsuleHtml}
\`\`\`
`;
}

function startAutonomousRefreshLoop() {
  if (process.env.AUTO_REFRESH_ENABLED !== 'true') return null;

  const intervalHours = Math.max(1, Number(process.env.AUTO_REFRESH_INTERVAL_HOURS || 12));
  const staleDays = Math.max(1, Number(process.env.AUTO_REFRESH_STALE_DAYS || 14));
  const batchSize = Math.min(30, Math.max(1, Number(process.env.AUTO_REFRESH_BATCH_SIZE || 8)));

  let running = false;
  const runTick = async () => {
    if (running) return;
    running = true;
    try {
      const stale = listStaleHostnames(staleDays, batchSize);
      if (stale.length > 0) {
        console.log(`[AutoRefresh] Refreshing ${stale.length} stale domain(s)...`);
      }
      for (const item of stale) {
        try {
          const bundle = await crawlSiteBundle(`https://${item.hostname}`);
          const analysis = analyzeSiteBundle(bundle);
          saveAudit(analysis);
        } catch (err) {
          console.warn(`[AutoRefresh] Skipped ${item.hostname}: ${err.message}`);
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
    } finally {
      running = false;
    }
  };

  const timer = setInterval(runTick, intervalHours * 3600 * 1000);
  timer.unref();
  console.log(
    `🔄 Autonomous pSEO refresh active: every ${intervalHours}h (stale > ${staleDays}d, batch ${batchSize})`
  );
  return timer;
}

function createAppServer({ allowLocalhostCrawl = false, disableRateLimit = false } = {}) {
  const rateLimiter = createRateLimiter({
    maxRequests: Math.max(5, Number(process.env.RATE_LIMIT_MAX_AUDITS || 20)),
    windowMs: Math.max(1, Number(process.env.RATE_LIMIT_WINDOW_MIN || 15)) * 60 * 1000
  });

  return http.createServer(async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = parsedUrl.pathname;
      const siteOrigin = getSiteOrigin(req);
      const pricing = getPricingConfig();

      // ==================== AUTONOMOUS SEO / AEO DISCOVERY ROUTES ====================
      if (pathname === '/robots.txt' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600'
        });
        return res.end(renderOwnRobotsTxt(siteOrigin));
      }

      if (pathname === '/llms.txt' && req.method === 'GET') {
        const top = listDirectoryDomains({ page: 1, limit: 25, sort: 'score_desc' }).items;
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'public, max-age=3600'
        });
        return res.end(renderOwnLlmsTxt(siteOrigin, top));
      }

      if (pathname === '/sitemap.xml' && req.method === 'GET') {
        const hosts = listAllIndexedHostnames(5000);
        res.writeHead(200, {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=1800'
        });
        return res.end(renderDynamicSitemapXml(siteOrigin, hosts));
      }

      // Viral Embeddable Live SVG Badge: /badge/:hostname.svg
      const badgeMatch = pathname.match(/^\/badge\/([^/]+)\.svg$/);
      if (badgeMatch && req.method === 'GET') {
        const host = normalizeHostname(decodeURIComponent(badgeMatch[1]));
        const latest = getLatestAuditByHostname(host);
        const svg = latest
          ? renderScoreBadgeSvg(host, latest.overallScore, latest.grade)
          : renderScoreBadgeSvg(host || 'site', 0, 'N/A');
        trackEvent('badge_view', host);
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600'
        });
        return res.end(svg);
      }

      // Passive Affiliate Tracked Redirect: /go/:partner
      const goMatch = pathname.match(/^\/go\/([a-z0-9_-]+)$/i);
      if (goMatch && req.method === 'GET') {
        const partner = goMatch[1].toLowerCase();
        const dest = getAffiliateDestination(partner);
        if (!dest) {
          return sendJson(res, 404, { error: 'Unknown partner link.' });
        }
        const host = parsedUrl.searchParams.get('host') || '';
        trackEvent('aff_click', host, { partner });
        res.writeHead(302, {
          Location: dest,
          'Cache-Control': 'no-store'
        });
        return res.end();
      }

      // Public SSR Directory Leaderboard: /directory
      if (pathname === '/directory' && req.method === 'GET') {
        const page = Number(parsedUrl.searchParams.get('page') || 1);
        const query = parsedUrl.searchParams.get('q') || '';
        const sort = parsedUrl.searchParams.get('sort') || 'score_desc';
        const directory = listDirectoryDomains({ page, limit: 30, query, sort });
        const html = renderDirectoryPage({ directory, query, sort, siteOrigin, pricing });
        return sendHtml(res, 200, html, 'public, max-age=120');
      }

      // Public SSR Domain Score Page: /score/:hostname
      const scoreMatch = pathname.match(/^\/score\/([^/]+)$/);
      if (scoreMatch && req.method === 'GET') {
        const rawHost = decodeURIComponent(scoreMatch[1]);
        const host = normalizeHostname(rawHost);
        const latest = getLatestAuditByHostname(host);

        if (!latest) {
          return sendHtml(res, 404, renderNotYetAuditedPage({ hostname: host, siteOrigin }), 'no-store');
        }

        const unlockToken = parsedUrl.searchParams.get('unlock') || '';
        const unlocked = verifyUnlockToken(unlockToken, host);
        const sanitized = sanitizeReportForAccess(latest, unlocked);
        const affiliates = getRecommendedToolsForAudit(latest);
        const relatedDomains = listDirectoryDomains({ page: 1, limit: 15, sort: 'score_desc' }).items;

        trackEvent('score_view', host, { unlocked });
        const html = renderDomainScorePage({
          audit: sanitized,
          unlocked,
          unlockToken: unlocked ? unlockToken : '',
          pricing,
          affiliates,
          siteOrigin,
          relatedDomains
        });
        return sendHtml(res, 200, html, unlockToken ? 'private, no-store' : 'public, max-age=180');
      }

      // Legacy share URL redirect /report/:id -> /score/:hostname
      const legacyReportMatch = pathname.match(/^\/report\/([a-zA-Z0-9_-]+)$/);
      if (legacyReportMatch && req.method === 'GET') {
        const report = getAuditById(legacyReportMatch[1]);
        if (report) {
          const host = report.normalizedHostname || normalizeHostname(report.hostname);
          const unlockParam = parsedUrl.searchParams.get('unlock');
          const qs = unlockParam ? `?unlock=${encodeURIComponent(unlockParam)}` : '';
          res.writeHead(302, { Location: `/score/${encodeURIComponent(host)}${qs}` });
          return res.end();
        }
      }

      // ==================== REST API ROUTES ====================
      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          service: 'CitePulse AEO',
          mode: 'autonomous_pseo',
          checkout: pricing.liveLemonSqueezy ? 'configured' : pricing.allowDemoUnlock ? 'demo' : 'disabled',
          timestamp: new Date().toISOString()
        });
      }

      if (pathname === '/api/bootstrap' && req.method === 'GET') {
        const dir = listDirectoryDomains({ page: 1, limit: 12, sort: 'recent' });
        return sendJson(res, 200, {
          pricing: {
            priceUsd: pricing.priceUsd,
            priceKrw: pricing.priceKrw,
            liveLemonSqueezy: pricing.liveLemonSqueezy,
            allowDemoUnlock: pricing.allowDemoUnlock
          },
          indexedDomains: dir.total,
          recentAudits: listRecentAudits(8)
        });
      }

      if (pathname === '/api/directory' && req.method === 'GET') {
        const page = Number(parsedUrl.searchParams.get('page') || 1);
        const query = parsedUrl.searchParams.get('q') || '';
        const sort = parsedUrl.searchParams.get('sort') || 'score_desc';
        return sendJson(res, 200, listDirectoryDomains({ page, limit: 30, query, sort }));
      }

      // Admin Revenue & Traffic Telemetry: GET /api/stats?key=<ADMIN_STATS_KEY>
      if (pathname === '/api/stats' && req.method === 'GET') {
        const expectedKey = (process.env.ADMIN_STATS_KEY || '').trim();
        const providedKey = (parsedUrl.searchParams.get('key') || req.headers['x-admin-key'] || '').trim();
        if (!expectedKey || providedKey !== expectedKey) {
          return sendJson(res, 401, { error: 'Unauthorized. Provide valid ?key=ADMIN_STATS_KEY.' });
        }
        return sendJson(res, 200, getRevenueStats());
      }

      if (pathname === '/api/audit' && req.method === 'POST') {
        if (!disableRateLimit) {
          const lim = rateLimiter(getClientIp(req));
          if (!lim.allowed) {
            return sendJson(
              res,
              429,
              { error: `Rate limit exceeded. Please retry in ${lim.retryAfterSec}s.` },
              { 'Retry-After': String(lim.retryAfterSec) }
            );
          }
        }

        const body = await readJsonBody(req);
        if (!body.url) {
          return sendJson(res, 400, { error: 'Please enter a target URL.' });
        }

        const bundle = await crawlSiteBundle(body.url, {
          rawHtml: body.rawHtml || '',
          allowLocalhost: allowLocalhostCrawl
        });
        const analysis = analyzeSiteBundle(bundle);
        const saved = saveAudit(analysis);
        const host = saved.normalizedHostname || normalizeHostname(saved.hostname);
        const isUnlocked = verifyUnlockToken(body.unlockToken || '', host);
        const sanitized = sanitizeReportForAccess(saved, isUnlocked);
        const simulation = simulateRagCitation(saved, body.sampleQuery || '');
        const affiliates = getRecommendedToolsForAudit(saved);

        return sendJson(res, 200, {
          report: sanitized,
          simulation,
          affiliates,
          scorePageUrl: `/score/${encodeURIComponent(host)}`,
          badgeUrl: `/badge/${encodeURIComponent(host)}.svg`,
          pricing: {
            priceUsd: pricing.priceUsd,
            priceKrw: pricing.priceKrw,
            liveLemonSqueezy: pricing.liveLemonSqueezy
          }
        });
      }

      if (pathname === '/api/compare' && req.method === 'POST') {
        if (!disableRateLimit) {
          const lim = rateLimiter(getClientIp(req));
          if (!lim.allowed) {
            return sendJson(res, 429, {
              error: `Rate limit exceeded. Please retry in ${lim.retryAfterSec}s.`
            });
          }
        }

        const body = await readJsonBody(req);
        if (!body.yourUrl || !body.competitorUrl) {
          return sendJson(res, 400, {
            error: 'Both URLs are required.'
          });
        }

        const [yourBundle, compBundle] = await Promise.all([
          crawlSiteBundle(body.yourUrl, { allowLocalhost: allowLocalhostCrawl }),
          crawlSiteBundle(body.competitorUrl, { allowLocalhost: allowLocalhostCrawl })
        ]);

        const yourAudit = saveAudit(analyzeSiteBundle(yourBundle));
        const compAudit = saveAudit(analyzeSiteBundle(compBundle));
        const battlecard = compareAudits(yourAudit, compAudit);

        return sendJson(res, 200, {
          yours: sanitizeReportForAccess(yourAudit, false),
          competitor: sanitizeReportForAccess(compAudit, false),
          battlecard
        });
      }

      if (pathname === '/api/simulate' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const report = body.reportId
          ? getAuditById(body.reportId)
          : body.hostname
            ? getLatestAuditByHostname(body.hostname)
            : body.report;
        if (!report) {
          return sendJson(res, 404, { error: 'Audit report not found.' });
        }

        const offline = simulateRagCitation(report, body.query || '');
        let liveLlm = null;
        if (body.apiKey && body.apiKey.trim()) {
          liveLlm = await runLiveLlmCitationCheck({
            provider: body.provider || 'openai',
            apiKey: body.apiKey.trim(),
            query: offline.query,
            audit: report
          });
        }
        return sendJson(res, 200, { offline, liveLlm });
      }

      if (pathname === '/api/reports' && req.method === 'GET') {
        return sendJson(res, 200, { reports: listRecentAudits(20) });
      }

      const reportMatch = pathname.match(/^\/api\/reports\/([a-zA-Z0-9_-]+)$/);
      if (reportMatch && req.method === 'GET') {
        const report = getAuditById(reportMatch[1]);
        if (!report) {
          return sendJson(res, 404, { error: 'Report not found.' });
        }
        const host = report.normalizedHostname || normalizeHostname(report.hostname);
        const unlockToken = parsedUrl.searchParams.get('unlock') || '';
        const unlocked = verifyUnlockToken(unlockToken, host);

        return sendJson(res, 200, {
          report: sanitizeReportForAccess(report, unlocked),
          simulation: simulateRagCitation(report),
          affiliates: getRecommendedToolsForAudit(report),
          scorePageUrl: `/score/${encodeURIComponent(host)}`,
          badgeUrl: `/badge/${encodeURIComponent(host)}.svg`
        });
      }

      // STRICT PAYWALL on full bundle download (.md)
      const bundleMatch = pathname.match(/^\/api\/reports\/([a-zA-Z0-9_-]+)\/bundle$/);
      if (bundleMatch && req.method === 'GET') {
        const report = getAuditById(bundleMatch[1]);
        if (!report) {
          return sendJson(res, 404, { error: 'Report not found.' });
        }
        const host = report.normalizedHostname || normalizeHostname(report.hostname);
        const unlockToken = parsedUrl.searchParams.get('unlock') || '';
        if (!verifyUnlockToken(unlockToken, host)) {
          return sendJson(res, 402, {
            error: 'Payment required. Unlock this domain Fix Pack first to download the full bundle.',
            hostname: host,
            priceUsd: pricing.priceUsd
          });
        }

        const md = buildInstallBundleMarkdown(report);
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="citepulse-aeo-pack-${host}.md"`
        });
        return res.end(md);
      }

      // ==================== ONE-TIME UNLOCK CHECKOUT & WEBHOOK ====================
      if (pathname === '/api/unlock/checkout' && req.method === 'POST') {
        if (!pricing.liveLemonSqueezy && !pricing.allowDemoUnlock) {
          return sendJson(res, 503, { error: 'Checkout is not available yet.' });
        }
        if (!disableRateLimit && !rateLimiter('checkout:' + getClientIp(req)).allowed) {
          return sendJson(res, 429, { error: 'Too many checkout requests.' });
        }
        const body = await readJsonBody(req);
        const host = normalizeHostname(body.hostname || '');
        if (!host) {
          return sendJson(res, 400, { error: 'Valid hostname is required.' });
        }
        if (pricing.liveLemonSqueezy) {
          const report = body.reportId ? getAuditById(body.reportId) : getLatestAuditByHostname(host);
          if (!report || normalizeHostname(report.hostname) !== host) {
            return sendJson(res, 404, { error: 'Please audit this domain before purchasing.' });
          }
        }
        const currency = !pricing.liveLemonSqueezy && body.currency === 'KRW' ? 'KRW' : 'USD';
        const amountCents = currency === 'KRW' ? pricing.priceKrw : pricing.priceUsdCents;

        const pending = createPendingUnlock({
          hostname: host,
          reportId: body.reportId || null,
          email: body.email || '',
          provider: pricing.liveLemonSqueezy ? 'lemonsqueezy' : 'demo_sandbox',
          amountCents,
          currency
        });

        // Live Lemon Squeezy Hosted Checkout (100% hands-off global USD/tax/MoR)
        if (pricing.liveLemonSqueezy) {
          const session = await createLemonSqueezyCheckout({
            token: pending.token,
            hostname: host,
            reportId: body.reportId || '',
            email: body.email || '',
            siteOrigin
          }).catch(() => null);
          if (!session) return sendJson(res, 502, { error: 'Could not open a live checkout.' });
          return sendJson(res, 200, {
            ok: true,
            mode: 'lemonsqueezy',
            token: pending.token,
            checkoutUrl: session.checkoutUrl
          });
        }

        const demo = unlockDemo(pending.token);

        return sendJson(res, 200, {
          ok: true,
          mode: 'demo_sandbox',
          token: demo.token,
          unlockedUrl: `/score/${encodeURIComponent(host)}?unlock=${encodeURIComponent(demo.token)}`
        });
      }

      if (pathname === '/api/unlock/verify' && req.method === 'GET') {
        const token = parsedUrl.searchParams.get('token') || '';
        const host = normalizeHostname(parsedUrl.searchParams.get('hostname') || '');
        return sendJson(res, 200, {
          unlocked: verifyUnlockToken(token, host),
          hostname: host
        });
      }

      if (pathname === '/api/webhooks/lemonsqueezy' && req.method === 'POST') {
        const rawBuf = await readRawBody(req, 500_000);
        const signature = req.headers['x-signature'] || '';

        if (!verifyLemonSqueezySignature(rawBuf, signature)) {
          return sendJson(res, 401, { error: 'Invalid webhook signature.' });
        }

        let event;
        try {
          event = JSON.parse(rawBuf.toString('utf8'));
        } catch {
          return sendJson(res, 400, { error: 'Malformed JSON payload.' });
        }

        const eventName = event?.meta?.event_name || '';
        const customData = event?.meta?.custom_data || {};
        const token = customData.unlock_token;
        const attrs = event?.data?.attributes || {};

        const item = attrs.first_order_item;
        const purchase = getUnlockByToken(token);
        const orderId = String(event?.data?.id || '');
        if (!['order_created', 'order_refunded'].includes(eventName) || !purchase ||
            attrs.test_mode !== false || event.meta.test_mode === true || item?.test_mode === true) {
          return sendJson(res, 200, { ok: true, ignored: true });
        }
        const refund = attrs.refunded_amount ?? (attrs.refunded === true ? attrs.total : 0);
        if (event.data.type !== 'orders' || !/^[1-9]\d*$/.test(orderId) ||
            !process.env.LEMONSQUEEZY_STORE_ID || !process.env.LEMONSQUEEZY_VARIANT_ID ||
            String(attrs.store_id) !== process.env.LEMONSQUEEZY_STORE_ID ||
            String(item?.variant_id) !== process.env.LEMONSQUEEZY_VARIANT_ID ||
            customData.hostname !== purchase.hostname || purchase.provider !== 'lemonsqueezy' ||
            purchase.currency !== 'USD' || attrs.currency !== purchase.currency ||
            !Number.isSafeInteger(attrs.total) || attrs.total <= 0 ||
            !Number.isSafeInteger(refund) || refund < 0 || refund > attrs.total ||
            attrs.subtotal !== purchase.amountCents || Number(attrs.discount_total || 0) !== 0 ||
            (eventName === 'order_created' && (attrs.status !== 'paid' || refund !== 0 || attrs.refunded)) ||
            (eventName === 'order_refunded' && refund === 0)) {
          return sendJson(res, 422, { error: 'Order does not match the checkout.' });
        }
        try {
          if (!recordLiveOrder(token, orderId, attrs.total, refund, attrs.user_email)) {
            return sendJson(res, 409, { error: 'Order conflict.' });
          }
        } catch {
          return sendJson(res, 500, { error: 'Could not save order.' });
        }

        return sendJson(res, 200, { ok: true, received: eventName });
      }

      // ==================== STATIC & FRONTEND SPA ====================
      if (pathname === '/') {
        const indexHtmlPath = path.join(PUBLIC_DIR, 'index.html');
        const content = fs.readFileSync(indexHtmlPath);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(content);
      }

      const safeRel = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(PUBLIC_DIR, safeRel);
      if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        return res.end(fs.readFileSync(filePath));
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      console.error('[CitePulse Error]', err.message);
      return sendJson(res, 400, {
        error: err.message || 'Unexpected error during request.'
      });
    }
  });
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 4173);
  const server = createAppServer();
  server.listen(PORT, process.env.HOST || '127.0.0.1', () => {
    console.log(`🚀 CitePulse AEO (Autonomous pSEO Engine) running at http://localhost:${PORT}`);
    startAutonomousRefreshLoop();
  });
}

module.exports = { createAppServer };
