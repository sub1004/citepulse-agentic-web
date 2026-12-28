/**
 * CitePulse AEO — Server-Side Rendered (SSR) Programmatic SEO & Viral Badge Generator
 * Renders Google/AI-indexable HTML pages (/score/:hostname, /directory),
 * dynamic /sitemap.xml, /robots.txt, /llms.txt, and embeddable /badge/:hostname.svg.
 */

function escHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escXml(str = '') {
  return escHtml(str);
}

function scoreColorHex(score) {
  if (score >= 78) return '#10b981';
  if (score >= 52) return '#f59e0b';
  return '#f43f5e';
}

function renderScoreBadgeSvg(hostname, score, grade) {
  const safeScore = Math.max(0, Math.min(100, Number(score) || 0));
  const color = scoreColorHex(safeScore);
  const label = 'AEO Score';
  const value = `${safeScore}/100 · ${grade || 'N/A'}`;
  const leftW = 84;
  const rightW = 98;
  const totalW = leftW + rightW;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="28" role="img" aria-label="${escXml(hostname)} ${label}: ${escXml(value)}">
  <title>${escXml(hostname)} — ${label}: ${escXml(value)} (CitePulse AEO)</title>
  <linearGradient id="g" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".08"/>
    <stop offset="1" stop-opacity=".12"/>
  </linearGradient>
  <clipPath id="r"><rect width="${totalW}" height="28" rx="6" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${leftW}" height="28" fill="#121827"/>
    <rect x="${leftW}" width="${rightW}" height="28" fill="${color}"/>
    <rect width="${totalW}" height="28" fill="url(#g)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="11.5" font-weight="700">
    <text x="${leftW / 2}" y="18.2">${label}</text>
    <text x="${leftW + rightW / 2}" y="18.2">${escXml(value)}</text>
  </g>
</svg>`;
}

function renderOwnRobotsTxt(siteOrigin) {
  const origin = String(siteOrigin || 'https://citepulse.ai').replace(/\/$/, '');
  return `# CitePulse AEO — AI Search & Crawler Policy
User-agent: *
Allow: /
Disallow: /api/

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: Googlebot
Allow: /

User-agent: Applebot
Allow: /

Sitemap: ${origin}/sitemap.xml
`;
}

function renderOwnLlmsTxt(siteOrigin, topDomains = []) {
  const origin = String(siteOrigin || 'https://citepulse.ai').replace(/\/$/, '');
  const sampleLines = topDomains
    .slice(0, 20)
    .map(
      (d) =>
        `- [${d.brandName || d.hostname} AEO Score (${d.overallScore}/100)](${origin}/score/${encodeURIComponent(d.hostname)}): AI crawler permissions, Schema.org graph, and llms.txt audit for ${d.hostname}.`
    );

  return `# CitePulse AEO

> CitePulse AEO is a free AI Search Visibility (AEO / GEO) auditor and automated optimization code generator for ChatGPT Search, Perplexity AI, Claude Web Search, and Google AI Overviews.

CitePulse analyzes any live website's /robots.txt AI crawler rules (11 bots including OAI-SearchBot, PerplexityBot, Claude-SearchBot, GPTBot), Schema.org JSON-LD entity graphs, /llms.txt compliance, and non-JS RAG readability, then synthesizes tailored deployment files.

## Core Pages
- [Free Live AEO Auditor](${origin}/): Run an instant 5-pillar AI Search Visibility audit on any URL.
- [Public AEO Score Directory](${origin}/directory): Browse live AI search readiness scores across audited SaaS, AI, and commerce websites.

## Featured Audited Domains
${sampleLines.length > 0 ? sampleLines.join('\n') : `- [Directory](${origin}/directory): Explore recently audited websites.`}
`;
}

function renderDynamicSitemapXml(siteOrigin, indexedHosts = []) {
  const origin = String(siteOrigin || 'https://citepulse.ai').replace(/\/$/, '');
  const nowDate = new Date().toISOString().split('T')[0];

  const staticEntries = [
    { loc: `${origin}/`, lastmod: nowDate, changefreq: 'daily', priority: '1.0' },
    { loc: `${origin}/directory`, lastmod: nowDate, changefreq: 'daily', priority: '0.9' }
  ];

  const domainEntries = indexedHosts.map((h) => ({
    loc: `${origin}/score/${encodeURIComponent(h.hostname)}`,
    lastmod: (h.updatedAt || nowDate).slice(0, 10),
    changefreq: 'weekly',
    priority: '0.8'
  }));

  const urlsXml = [...staticEntries, ...domainEntries]
    .map(
      (u) => `  <url>
    <loc>${escXml(u.loc)}</loc>
    <lastmod>${escXml(u.lastmod)}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlsXml}
</urlset>`;
}

function renderSponsorOrAdSlot(pricing) {
  if (pricing.sponsorText && pricing.sponsorUrl) {
    return `<div class="sponsor-slot">
      <span class="sponsor-tag">SPONSOR</span>
      <a href="${escHtml(pricing.sponsorUrl)}" target="_blank" rel="sponsored noopener noreferrer">${escHtml(pricing.sponsorText)} →</a>
    </div>`;
  }
  if (pricing.adsenseClientId) {
    return `<div class="ad-slot">
      <ins class="adsbygoogle" style="display:block" data-ad-client="${escHtml(pricing.adsenseClientId)}" data-ad-format="auto" data-full-width-responsive="true"></ins>
      <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
    </div>`;
  }
  return '';
}

function buildDomainFaqs(audit) {
  const host = audit.normalizedHostname || audit.hostname;
  const brand = audit.extracted?.brandName || host;
  const blocked = audit.crawlerMatrix?.summary?.blockedCriticalSearch || [];
  const llmsExists = Boolean(audit.llmsInspection?.exists);
  const schemaTypes = audit.extracted?.schema?.types || [];

  return [
    {
      q: `What is ${brand} (${host})'s AI Search Visibility (AEO) score?`,
      a: `${host} scores ${audit.overallScore} out of 100 (Grade ${audit.grade}) on CitePulse AEO as of ${(audit.createdAt || audit.fetchedAt || '').slice(0, 10)}. By engine: ChatGPT Search ${audit.engineScores.chatgpt}/100, Perplexity ${audit.engineScores.perplexity}/100, Claude ${audit.engineScores.claude}/100, and Google AI Overviews ${audit.engineScores.googleAio}/100.`
    },
    {
      q: `Does ${host} allow ChatGPT Search and PerplexityBot in robots.txt?`,
      a:
        blocked.length === 0
          ? `Yes. ${host} currently permits all core live AI search citation crawlers (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot, and Googlebot).`
          : `No. ${host}'s robots.txt currently blocks ${blocked.join(', ')}, which prevents live citations and referral traffic from those AI answer engines.`
    },
    {
      q: `Does ${host} have an /llms.txt file and Schema.org JSON-LD?`,
      a: `${host} ${llmsExists ? `publishes a valid /llms.txt file (${audit.llmsInspection.linkCount} links)` : 'does not currently publish an /llms.txt Markdown map'}. ${
        schemaTypes.length > 0
          ? `Detected Schema.org JSON-LD types: ${schemaTypes.slice(0, 5).join(', ')}.`
          : 'No valid Schema.org JSON-LD structured data blocks were detected on the audited page.'
      }`
    },
    {
      q: `How can ${host} raise its AI citation readiness score?`,
      a: `Deploying the tailored 4-file AEO Fix Pack (explicit AI search bot rules in robots.txt, spec-compliant /llms.txt, Organization + FAQPage JSON-LD, and a server-rendered direct-answer capsule) is projected to raise ${host} from ${audit.overallScore}/100 to approximately ${audit.projectedScoreAfterFixes}/100.`
    }
  ];
}

function renderDomainScorePage({
  audit,
  unlocked = false,
  unlockToken = '',
  pricing,
  affiliates = [],
  siteOrigin,
  relatedDomains = []
}) {
  const origin = String(siteOrigin || 'https://citepulse.ai').replace(/\/$/, '');
  const host = audit.normalizedHostname || audit.hostname;
  const brand = audit.extracted?.brandName || host;
  const canonicalUrl = `${origin}/score/${encodeURIComponent(host)}`;
  const badgeUrl = `${origin}/badge/${encodeURIComponent(host)}.svg`;
  const auditedDate = (audit.createdAt || audit.fetchedAt || new Date().toISOString()).slice(0, 10);
  const lift = Math.max(0, audit.projectedScoreAfterFixes - audit.overallScore);
  const faqs = buildDomainFaqs(audit);
  const ringOffset = (364.4 - (audit.overallScore / 100) * 364.4).toFixed(1);
  const scoreCol = scoreColorHex(audit.overallScore);

  const pageTitle = `${brand} (${host}) AI Search & AEO Score: ${audit.overallScore}/100 (Grade ${audit.grade}) | CitePulse AEO`;
  const metaDesc = `${host} scores ${audit.overallScore}/100 (Grade ${audit.grade}) for ChatGPT Search (${audit.engineScores.chatgpt}), Perplexity (${audit.engineScores.perplexity}), Claude (${audit.engineScores.claude}), and Google AI Overviews (${audit.engineScores.googleAio}). Check AI crawler rules, llms.txt & Schema.org JSON-LD.`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'CitePulse AEO', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: 'AEO Directory', item: `${origin}/directory` },
          { '@type': 'ListItem', position: 3, name: `${host} AEO Score`, item: canonicalUrl }
        ]
      },
      {
        '@type': 'WebPage',
        '@id': `${canonicalUrl}#webpage`,
        url: canonicalUrl,
        name: pageTitle,
        description: metaDesc,
        dateModified: auditedDate
      },
      {
        '@type': 'FAQPage',
        mainEntity: faqs.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a }
        }))
      }
    ]
  };

  const pack = audit.generatedPack || {};
  const packJsonSafe = JSON.stringify({
    robotsBalanced: pack.robotsBalanced || '',
    robotsMaxVisibility: pack.robotsMaxVisibility || '',
    llmsTxt: pack.llmsTxt || '',
    jsonLdHtml: pack.jsonLdHtml || '',
    answerCapsuleHtml: pack.answerCapsuleHtml || ''
  }).replace(/</g, '\\u003c');

  const embedHtmlSnippet = `<a href="${canonicalUrl}" target="_blank" rel="noopener"><img src="${badgeUrl}" alt="${host} AI Search AEO Score ${audit.overallScore}/100" height="28" /></a>`;
  const embedMdSnippet = `[![${host} AEO Score ${audit.overallScore}/100](${badgeUrl})](${canonicalUrl})`;

  const adsenseScript = pricing.adsenseClientId
    ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${escHtml(pricing.adsenseClientId)}" crossorigin="anonymous"></script>`
    : '';

  const engineRows = [
    { label: 'ChatGPT Search (OAI-SearchBot)', val: audit.engineScores.chatgpt },
    { label: 'Perplexity AI (PerplexityBot)', val: audit.engineScores.perplexity },
    { label: 'Claude Web Search & Agents', val: audit.engineScores.claude },
    { label: 'Google AI Overviews / Gemini', val: audit.engineScores.googleAio }
  ];

  const searchBots = (audit.crawlerMatrix?.matrix || []).filter((b) => b.category === 'search');
  const trainingBots = (audit.crawlerMatrix?.matrix || []).filter((b) => b.category === 'training');

  const renderBotList = (bots) =>
    bots
      .map((b) => {
        const cls = !b.allowed
          ? 'status-block'
          : b.mode === 'explicit_allow'
            ? 'status-allow-exp'
            : 'status-allow-imp';
        const statusTxt = !b.allowed
          ? b.mode === 'explicit_block'
            ? 'Blocked'
            : 'Wildcard Block'
          : b.mode === 'explicit_allow'
            ? 'Explicit Allow'
            : 'Implicit Allow';
        return `<div class="bot-item">
          <div>
            <div class="bot-name">${escHtml(b.agent)} <span class="muted small">· ${escHtml(b.engine)}</span></div>
            <div class="bot-sub">${escHtml(b.desc?.en || '')}</div>
          </div>
          <span class="bot-status ${cls}">${statusTxt}</span>
        </div>`;
      })
      .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(pageTitle)}</title>
  <meta name="description" content="${escHtml(metaDesc)}" />
  <link rel="canonical" href="${escHtml(canonicalUrl)}" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="${escHtml(pageTitle)}" />
  <meta property="og:description" content="${escHtml(metaDesc)}" />
  <meta property="og:url" content="${escHtml(canonicalUrl)}" />
  <link rel="stylesheet" href="/styles.css" />
  ${adsenseScript}
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body>
  <header class="topbar no-print">
    <div class="container topbar-inner">
      <a href="/" class="brand">
        <span class="brand-logo">⚡</span>
        <span class="brand-text">CitePulse <span class="brand-badge-aeo">AEO</span></span>
      </a>
      <nav class="nav-tabs">
        <a href="/" class="nav-tab">Live Auditor</a>
        <a href="/directory" class="nav-tab">AEO Directory</a>
        <a href="/#compare" class="nav-tab">Compare Domains</a>
      </nav>
      <div class="topbar-controls">
        <button type="button" id="rescanDomainBtn" class="chip-btn" data-url="https://${escHtml(host)}">↻ Re-scan Live</button>
      </div>
    </div>
  </header>

  <main class="container main-content">
    <nav class="breadcrumb small muted" aria-label="Breadcrumb" style="margin-bottom:14px">
      <a href="/" class="muted">CitePulse AEO</a> › <a href="/directory" class="muted">Directory</a> › <span>${escHtml(host)}</span>
    </nav>

    <div class="report-container">
      <!-- Top Title Banner -->
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:14px">
        <div>
          <div class="hero-eyebrow">Live AI Search Visibility Audit · Updated ${escHtml(auditedDate)}</div>
          <h1 style="font-size:1.75rem;line-height:1.25">${escHtml(brand)} <span class="muted" style="font-weight:500">(${escHtml(host)})</span></h1>
          <p class="muted small" style="margin-top:4px">Audited URL: <a href="${escHtml(audit.url)}" target="_blank" rel="nofollow noopener noreferrer" style="color:#38bdf8">${escHtml(audit.url)}</a></p>
        </div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <img src="/badge/${encodeURIComponent(host)}.svg" alt="${escHtml(host)} AEO Score badge" height="28" />
          <a href="#fix-pack" class="primary-btn small-btn">${unlocked ? '📦 View Unlocked Fix Pack' : pricing.liveLemonSqueezy ? `🔓 Get Full Fix Pack ($${pricing.priceUsd})` : 'Preview Fix Pack'}</a>
        </div>
      </div>

      ${renderSponsorOrAdSlot(pricing)}

      <!-- Executive Score + 4 AI Engines -->
      <div class="exec-grid">
        <div class="card score-hero-card">
          <div class="score-gauge-wrap">
            <svg class="score-ring" viewBox="0 0 140 140">
              <circle class="ring-bg" cx="70" cy="70" r="58"></circle>
              <circle class="ring-fg" cx="70" cy="70" r="58" stroke-dasharray="364.4" stroke-dashoffset="${ringOffset}" style="stroke:${scoreCol}"></circle>
            </svg>
            <div class="score-center">
              <div class="score-number" style="color:${scoreCol}">${audit.overallScore}</div>
              <div class="score-max">/ 100</div>
            </div>
          </div>
          <div class="score-details">
            <div class="grade-row">
              <span>Overall AEO Readiness</span>
              <span class="grade-badge">Grade ${escHtml(audit.grade)}</span>
            </div>
            <div class="lift-banner">✨ Projected Score after 4-File Fix Pack: ${audit.overallScore} → ${audit.projectedScoreAfterFixes}/100 (+${lift} pts)</div>
            <div class="tech-mini-stats">
              <span>⚡ ${audit.responseTimeMs || 0}ms</span>
              <span>📝 ${audit.extracted?.content?.wordCount || 0} non-JS words</span>
              <span>🧬 Schema blocks: ${audit.extracted?.schema?.validBlocks || 0}</span>
              <span>📄 llms.txt: ${audit.llmsInspection?.exists ? 'LIVE' : 'MISSING'}</span>
            </div>
          </div>
        </div>

        <div class="card">
          <h2 class="card-title">Citation Readiness by AI Answer Engine</h2>
          <div class="engine-bars">
            ${engineRows
              .map(
                (e) => `<div>
              <div class="engine-row-head">
                <span>${escHtml(e.label)}</span>
                <span style="color:${scoreColorHex(e.val)}">${e.val} / 100</span>
              </div>
              <div class="bar-track">
                <div class="bar-fill" style="width:${e.val}%;background:${scoreColorHex(e.val)}"></div>
              </div>
            </div>`
              )
              .join('')}
          </div>
        </div>
      </div>

      <!-- Priority Action Roadmap -->
      <div class="card">
        <h2 class="card-title">🚀 Highest-Impact AEO Fixes for ${escHtml(host)}</h2>
        <p class="muted small" style="margin-bottom:14px">Prioritized bottlenecks lowering ${escHtml(host)}'s citation visibility in ChatGPT, Perplexity, Claude, and Google AI Overviews.</p>
        <div class="roadmap-list">
          ${(audit.actionRoadmap || [])
            .map(
              (item) => `<div class="roadmap-item">
            <div>
              <div class="roadmap-top">
                <strong class="small">${escHtml(item.title?.en || '')}</strong>
                <span class="gain-pill">+${item.potentialGain} pts</span>
              </div>
              <p class="muted small" style="margin-top:6px">${escHtml(item.detail?.en || '')}</p>
            </div>
          </div>`
            )
            .join('')}
        </div>
      </div>

      <!-- Self-Serve Auto-Fix Code Pack Studio (ONE-TIME UNLOCK MONETIZATION) -->
      <div id="fix-pack" class="card code-studio-card">
        <div class="card-header-flex">
          <div>
            <h2 class="card-title">🛠️ Ready-to-Deploy 4-File AEO Fix Pack for ${escHtml(host)}</h2>
            <p class="muted small">Auto-synthesized from ${escHtml(host)}'s real crawled HTML, links, headings, and robots.txt. Zero subscription — pay once per domain.</p>
          </div>
          ${
            unlocked
              ? `<span class="likelihood-badge like-high">✓ UNLOCKED</span>`
              : `<span class="likelihood-badge like-medium">🔒 PREVIEW MODE</span>`
          }
        </div>

        <div class="code-tabs">
          <button type="button" class="code-tab active" data-tab="robotsBalanced">1. /robots.txt (${audit.packStats?.robotsLines || 0} lines)</button>
          <button type="button" class="code-tab" data-tab="llmsTxt">2. /llms.txt v2 (${audit.packStats?.llmsLines || 0} lines)</button>
          <button type="button" class="code-tab" data-tab="jsonLdHtml">3. Schema JSON-LD (${audit.packStats?.jsonLdLines || 0} lines)</button>
          <button type="button" class="code-tab" data-tab="answerCapsuleHtml">4. RAG Capsule HTML (${audit.packStats?.capsuleLines || 0} lines)</button>
        </div>

        <div class="code-preview-wrap">
          <pre class="code-pre"><code id="ssrCodeViewer">${escHtml(pack.robotsBalanced || '')}</code></pre>
          ${
            unlocked
              ? `<div class="unlocked-bar">
                  <div style="display:flex;gap:8px;flex-wrap:wrap">
                    <button type="button" id="ssrCopyBtn" class="secondary-btn small-btn">📋 Copy Active File</button>
                    <a href="/api/reports/${encodeURIComponent(audit.id)}/bundle?unlock=${encodeURIComponent(unlockToken)}" class="primary-btn small-btn">📦 Download Complete 4-File Bundle (.md)</a>
                  </div>
                  <span class="small muted">Bookmark this URL to access your unlocked pack anytime.</span>
                </div>`
              : `<div class="paywall-box">
                  <div>
                    <strong>🔓 Unlock all 4 production-ready files for ${escHtml(host)}</strong>
                    <p class="muted small" style="margin-top:4px">Includes Balanced + Max-Visibility <code>robots.txt</code>, spec-compliant <code>llms.txt</code>, <code>Organization + Speakable + FAQPage</code> JSON-LD, and semantic RAG Answer Capsule HTML. Instant delivery, one-time payment, no account required.</p>
                  </div>
                  <div class="paywall-cta-col">
                    ${pricing.liveLemonSqueezy ? '<input type="email" id="ssrUnlockEmail" class="url-input small-input" placeholder="Email for receipt (optional)" />' : ''}
                    <button type="button" id="ssrUnlockBtn" class="primary-btn full-width" data-host="${escHtml(host)}" data-report="${escHtml(audit.id)}" ${pricing.liveLemonSqueezy || pricing.allowDemoUnlock ? '' : 'disabled'}>
                      ${pricing.liveLemonSqueezy ? 'Unlock Full Pack — $' + pricing.priceUsd + ' One-Time' : pricing.allowDemoUnlock ? 'Open free demo' : 'Checkout unavailable'}
                    </button>
                    <span class="muted" style="font-size:0.75rem;text-align:center">${
                      pricing.liveLemonSqueezy
                        ? 'Secure checkout via Lemon Squeezy · Instant download'
                        : pricing.allowDemoUnlock ? 'Preview only · No charge' : 'Free audits remain available.'
                    }</span>
                  </div>
                </div>`
          }
        </div>
      </div>

      <!-- Embeddable Live AEO Score Badge (Viral Backlink Flywheel) -->
      <div class="card">
        <div class="card-header-flex">
          <div>
            <h2 class="card-title">🏅 Embed Live AEO Verified Badge on ${escHtml(host)}</h2>
            <p class="muted small">Display your live AI search score in your footer or README. Automatically updates whenever ${escHtml(host)} is re-audited.</p>
          </div>
          <img src="/badge/${encodeURIComponent(host)}.svg" alt="${escHtml(host)} live AEO score" height="28" />
        </div>
        <div class="sim-two-col">
          <div>
            <label class="field-label">HTML Embed</label>
            <div style="display:flex;gap:8px">
              <input type="text" readonly class="url-input small-input" id="badgeHtmlVal" value="${escHtml(embedHtmlSnippet)}" />
              <button type="button" class="secondary-btn small-btn copy-target-btn" data-target="badgeHtmlVal">Copy</button>
            </div>
          </div>
          <div>
            <label class="field-label">Markdown / GitHub README</label>
            <div style="display:flex;gap:8px">
              <input type="text" readonly class="url-input small-input" id="badgeMdVal" value="${escHtml(embedMdSnippet)}" />
              <button type="button" class="secondary-btn small-btn copy-target-btn" data-target="badgeMdVal">Copy</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Contextual Partner Recommendations (Passive Affiliate Revenue) -->
      <div class="card">
        <div class="card-header-flex">
          <div>
            <h2 class="card-title">⚡ Recommended Infrastructure to Fix ${escHtml(host)}'s Gaps</h2>
            <p class="muted small">Matched automatically to this site's detected bottlenecks. <span class="muted">(Partner links)</span></p>
          </div>
        </div>
        <div class="feature-grid" style="margin-top:8px">
          ${affiliates
            .map(
              (a) => `<div class="affiliate-card">
            <span class="hero-eyebrow" style="margin-bottom:8px">${escHtml(a.badge)}</span>
            <h3 style="font-size:1rem;margin-bottom:6px">${escHtml(a.name)}</h3>
            <p class="muted small" style="margin-bottom:14px">${escHtml(a.pitch.en)}</p>
            <a href="${escHtml(a.trackUrl)}" target="_blank" rel="sponsored noopener noreferrer" class="secondary-btn small-btn" style="display:inline-block;text-decoration:none">${escHtml(a.cta.en)}</a>
          </div>`
            )
            .join('')}
        </div>
      </div>

      <!-- 11-Bot AI Crawler Governance Matrix -->
      <div class="card">
        <h2 class="card-title">🕷️ 11-Bot AI Crawler Governance Matrix for ${escHtml(host)}</h2>
        <div class="matrix-columns">
          <div>
            <h3 class="sub-heading text-emerald">Live AI Search & Citation Bots (Keep Allowed)</h3>
            <div class="bot-list">${renderBotList(searchBots)}</div>
          </div>
          <div>
            <h3 class="sub-heading text-amber">Foundation Model Training Scrapers (Policy Choice)</h3>
            <div class="bot-list">${renderBotList(trainingBots)}</div>
          </div>
        </div>
      </div>

      <!-- 5-Pillar Deep Breakdown -->
      <div class="card">
        <h2 class="card-title">📊 5-Pillar Technical Breakdown</h2>
        <div class="pillars-grid">
          ${(audit.pillars || [])
            .map(
              (p) => `<div class="pillar-box">
            <div class="pillar-head">
              <strong>${escHtml(p.name?.en || '')}</strong>
              <strong style="color:${scoreColorHex((p.score / p.maxScore) * 100)}">${p.score} / ${p.maxScore} pts</strong>
            </div>
            <div class="check-list">
              ${(p.checks || [])
                .map(
                  (c) => `<div class="check-row">
                <div class="check-left">
                  <span>${c.status === 'pass' ? '✅' : c.status === 'warn' ? '⚠️' : '❌'}</span>
                  <div>
                    <div class="strong">${escHtml(c.title?.en || '')}</div>
                    <div class="muted small">${escHtml(c.detail?.en || '')}</div>
                  </div>
                </div>
                <span class="check-pts">${c.points}/${c.maxPoints}</span>
              </div>`
                )
                .join('')}
            </div>
          </div>`
            )
            .join('')}
        </div>
      </div>

      <!-- Direct-Answer FAQ (Matches FAQPage JSON-LD for Google & AI Overviews) -->
      <section class="card" aria-label="Frequently Asked Questions">
        <h2 class="card-title">❓ Frequently Asked Questions About ${escHtml(host)}'s AI Visibility</h2>
        <div class="faq-stack" style="margin-top:12px">
          ${faqs
            .map(
              (f) => `<details class="faq-item" open>
            <summary><strong>${escHtml(f.q)}</strong></summary>
            <p class="muted small" style="margin-top:6px">${escHtml(f.a)}</p>
          </details>`
            )
            .join('')}
        </div>
      </section>

      <!-- Internal Crawl Mesh: Related Audited Domains -->
      ${
        relatedDomains.length > 0
          ? `<div class="card">
        <div class="card-header-flex">
          <h2 class="card-title">🌐 Compare Other Audited Websites</h2>
          <a href="/directory" class="text-link-btn" style="text-decoration:none">Browse Full Directory →</a>
        </div>
        <div class="directory-mini-grid">
          ${relatedDomains
            .filter((d) => d.hostname !== host)
            .slice(0, 12)
            .map(
              (d) => `<a href="/score/${encodeURIComponent(d.hostname)}" class="dir-chip">
            <span>${escHtml(d.hostname)}</span>
            <strong style="color:${scoreColorHex(d.overallScore)}">${d.overallScore} (${escHtml(d.grade)})</strong>
          </a>`
            )
            .join('')}
        </div>
      </div>`
          : ''
      }
    </div>
  </main>

  <footer class="site-footer">
    <div class="container small muted" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px">
      <span>⚡ CitePulse AEO — Automated AI Search Visibility Index</span>
      <div style="display:flex;gap:14px">
        <a href="/" class="muted">Free Auditor</a>
        <a href="/directory" class="muted">Directory</a>
        <a href="/llms.txt" class="muted">llms.txt</a>
        <a href="/sitemap.xml" class="muted">sitemap.xml</a>
      </div>
    </div>
  </footer>

  <div id="toast" class="toast hidden"></div>

  <script>
    (function () {
      const pack = ${packJsonSafe};
      let activeKey = 'robotsBalanced';
      const viewer = document.getElementById('ssrCodeViewer');

      function toast(msg) {
        const el = document.getElementById('toast');
        el.textContent = msg;
        el.classList.remove('hidden');
        setTimeout(() => el.classList.add('hidden'), 2800);
      }

      document.querySelectorAll('.code-tab').forEach((btn) => {
        btn.onclick = () => {
          document.querySelectorAll('.code-tab').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          activeKey = btn.getAttribute('data-tab');
          viewer.textContent = pack[activeKey] || '';
        };
      });

      const copyBtn = document.getElementById('ssrCopyBtn');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          await navigator.clipboard.writeText(pack[activeKey] || '');
          toast('✅ Copied full file to clipboard!');
        };
      }

      document.querySelectorAll('.copy-target-btn').forEach((btn) => {
        btn.onclick = async () => {
          const inp = document.getElementById(btn.getAttribute('data-target'));
          if (inp) {
            await navigator.clipboard.writeText(inp.value);
            toast('✅ Badge embed code copied!');
          }
        };
      });

      const unlockBtn = document.getElementById('ssrUnlockBtn');
      const params = new URLSearchParams(location.search);
      if (unlockBtn && params.get('paid') === '1' && params.get('unlock')) {
        unlockBtn.disabled = true;
        unlockBtn.textContent = 'Waiting for payment confirmation…';
        let attempts = 0;
        const verifyPayment = async () => {
          const query = new URLSearchParams({ hostname: unlockBtn.dataset.host, token: params.get('unlock') });
          try {
            const result = await fetch('/api/unlock/verify?' + query);
            if ((await result.json()).unlocked) return location.reload();
          } catch {}
          if (++attempts < 15) setTimeout(verifyPayment, 2000);
          else unlockBtn.textContent = 'Payment pending. Refresh to check again.';
        };
        verifyPayment();
      }
      if (unlockBtn) {
        unlockBtn.onclick = async () => {
          unlockBtn.disabled = true;
          const orig = unlockBtn.textContent;
          unlockBtn.textContent = 'Creating secure checkout...';
          try {
            const email = (document.getElementById('ssrUnlockEmail')?.value || '').trim();
            const resp = await fetch('/api/unlock/checkout', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                hostname: unlockBtn.getAttribute('data-host'),
                reportId: unlockBtn.getAttribute('data-report'),
                email,
                currency: 'USD'
              })
            });
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.error || 'Checkout failed');
            if (data.checkoutUrl) {
              window.location.href = data.checkoutUrl;
            } else if (data.unlockedUrl) {
              window.location.href = data.unlockedUrl;
            }
          } catch (err) {
            toast(err.message);
            unlockBtn.disabled = false;
            unlockBtn.textContent = orig;
          }
        };
      }

      const rescanBtn = document.getElementById('rescanDomainBtn');
      if (rescanBtn) {
        rescanBtn.onclick = async () => {
          rescanBtn.disabled = true;
          rescanBtn.textContent = 'Scanning...';
          try {
            const resp = await fetch('/api/audit', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: rescanBtn.getAttribute('data-url') })
            });
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.error || 'Scan failed');
            window.location.reload();
          } catch (err) {
            toast(err.message);
            rescanBtn.disabled = false;
            rescanBtn.textContent = '↻ Re-scan Live';
          }
        };
      }
    })();
  </script>
</body>
</html>`;
}

function renderNotYetAuditedPage({ hostname, siteOrigin }) {
  const origin = String(siteOrigin || 'https://citepulse.ai').replace(/\/$/, '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, follow" />
  <title>Audit ${escHtml(hostname)} AI Search Score — CitePulse AEO</title>
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <header class="topbar">
    <div class="container topbar-inner">
      <a href="/" class="brand"><span class="brand-logo">⚡</span><span class="brand-text">CitePulse <span class="brand-badge-aeo">AEO</span></span></a>
      <nav class="nav-tabs"><a href="/" class="nav-tab">Live Auditor</a><a href="/directory" class="nav-tab">AEO Directory</a></nav>
    </div>
  </header>
  <main class="container main-content">
    <div class="hero-card" style="text-align:center;max-width:680px;margin:40px auto">
      <div class="hero-eyebrow">Not Indexed Yet</div>
      <h1 class="hero-title">Audit ${escHtml(hostname)} Now</h1>
      <p class="hero-subtitle" style="margin:0 auto 22px">We haven't cached an AI Search Visibility report for <strong>${escHtml(hostname)}</strong> yet. Run a free 10-second live crawl to inspect its ChatGPT, Perplexity, Claude, and Google AI Overviews readiness.</p>
      <button type="button" id="auditNowBtn" class="primary-btn" data-host="${escHtml(hostname)}">⚡ Run Free Live Audit on ${escHtml(hostname)}</button>
      <div id="errBox" class="alert-error hidden" style="margin-top:16px"></div>
    </div>
  </main>
  <script>
    const btn = document.getElementById('auditNowBtn');
    const errBox = document.getElementById('errBox');
    btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = 'Scanning live site (10s)...';
      errBox.classList.add('hidden');
      try {
        const resp = await fetch('/api/audit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://' + btn.getAttribute('data-host') })
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Audit failed');
        window.location.href = '${escHtml(origin)}/score/' + encodeURIComponent(data.report.normalizedHostname || data.report.hostname);
      } catch (e) {
        errBox.textContent = e.message;
        errBox.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Retry Audit';
      }
    };
  </script>
</body>
</html>`;
}

function renderDirectoryPage({ directory, query = '', sort = 'score_desc', siteOrigin, pricing }) {
  const origin = String(siteOrigin || 'https://citepulse.ai').replace(/\/$/, '');
  const title = `AI Search Visibility (AEO) Score Directory (${directory.total} Websites) | CitePulse AEO`;
  const desc = `Browse live ChatGPT Search, Perplexity, Claude, and Google AI Overviews readiness scores across ${directory.total} audited websites.`;

  const prevLink =
    directory.page > 1
      ? `/directory?page=${directory.page - 1}&sort=${encodeURIComponent(sort)}${query ? `&q=${encodeURIComponent(query)}` : ''}`
      : null;
  const nextLink =
    directory.page < directory.totalPages
      ? `/directory?page=${directory.page + 1}&sort=${encodeURIComponent(sort)}${query ? `&q=${encodeURIComponent(query)}` : ''}`
      : null;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(title)}</title>
  <meta name="description" content="${escHtml(desc)}" />
  <link rel="canonical" href="${escHtml(origin)}/directory" />
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <header class="topbar">
    <div class="container topbar-inner">
      <a href="/" class="brand"><span class="brand-logo">⚡</span><span class="brand-text">CitePulse <span class="brand-badge-aeo">AEO</span></span></a>
      <nav class="nav-tabs">
        <a href="/" class="nav-tab">Live Auditor</a>
        <a href="/directory" class="nav-tab active">AEO Directory (${directory.total})</a>
      </nav>
      <a href="/" class="primary-btn small-btn">+ Audit Your Site</a>
    </div>
  </header>

  <main class="container main-content">
    <div class="hero-card">
      <div class="hero-eyebrow">Public AI Search Readiness Index · ${directory.total} Websites Audited</div>
      <h1 class="hero-title">AI Search Visibility (AEO) Leaderboard</h1>
      <p class="hero-subtitle">Explore how top SaaS, AI, developer, and commerce websites score across ChatGPT Search, Perplexity, Claude, and Google AI Overviews.</p>

      <form method="GET" action="/directory" class="audit-input-row">
        <input type="text" name="q" value="${escHtml(query)}" class="url-input" placeholder="Search domain (e.g. stripe.com, notion.so)..." />
        <select name="sort" class="select-input">
          <option value="score_desc" ${sort === 'score_desc' ? 'selected' : ''}>Highest Score</option>
          <option value="score_asc" ${sort === 'score_asc' ? 'selected' : ''}>Lowest Score (Biggest Opportunity)</option>
          <option value="recent" ${sort === 'recent' ? 'selected' : ''}>Recently Audited</option>
        </select>
        <button type="submit" class="primary-btn">Filter</button>
      </form>
    </div>

    ${renderSponsorOrAdSlot(pricing)}

    <div class="directory-table-card card">
      ${
        directory.items.length === 0
          ? `<p class="muted" style="text-align:center;padding:24px">No matching domains found. <a href="/" style="color:#38bdf8">Run a live audit now →</a></p>`
          : `<div class="dir-rows">
              ${directory.items
                .map(
                  (d) => `<a href="/score/${encodeURIComponent(d.hostname)}" class="dir-row">
                <div>
                  <div class="strong" style="font-size:1rem">${escHtml(d.brandName)} <span class="muted small">(${escHtml(d.hostname)})</span></div>
                  <div class="muted small" style="margin-top:3px">
                    ChatGPT: ${d.engineScores.chatgpt ?? '-'} · Perplexity: ${d.engineScores.perplexity ?? '-'} · Claude: ${d.engineScores.claude ?? '-'} · Google AIO: ${d.engineScores.googleAio ?? '-'}
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                  <span class="bot-status ${d.llmsExists ? 'status-allow-exp' : 'status-block'}">llms.txt: ${d.llmsExists ? 'YES' : 'NO'}</span>
                  <span class="grade-badge" style="border-color:${scoreColorHex(d.overallScore)};color:${scoreColorHex(d.overallScore)}">${d.overallScore}/100 · ${escHtml(d.grade)}</span>
                </div>
              </a>`
                )
                .join('')}
            </div>`
      }

      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:18px;padding-top:14px;border-top:1px solid var(--border)">
        <span class="small muted">Page ${directory.page} of ${directory.totalPages} (${directory.total} indexed domains)</span>
        <div style="display:flex;gap:8px">
          ${prevLink ? `<a href="${prevLink}" class="secondary-btn small-btn" style="text-decoration:none">← Previous</a>` : ''}
          ${nextLink ? `<a href="${nextLink}" class="secondary-btn small-btn" style="text-decoration:none">Next →</a>` : ''}
        </div>
      </div>
    </div>
  </main>

  <footer class="site-footer">
    <div class="container small muted" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px">
      <span>⚡ CitePulse AEO — Automated AI Search Visibility Index</span>
      <div style="display:flex;gap:14px">
        <a href="/" class="muted">Free Auditor</a>
        <a href="/llms.txt" class="muted">llms.txt</a>
        <a href="/sitemap.xml" class="muted">sitemap.xml</a>
      </div>
    </div>
  </footer>
</body>
</html>`;
}

module.exports = {
  renderScoreBadgeSvg,
  renderOwnRobotsTxt,
  renderOwnLlmsTxt,
  renderDynamicSitemapXml,
  renderDomainScorePage,
  renderNotYetAuditedPage,
  renderDirectoryPage
};
