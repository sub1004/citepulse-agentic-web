/**
 * CitePulse Bulk llms.txt Generator — SSRF-Guarded Site-Wide Sitemap + Internal Link Crawler
 *
 * Crawls a website politely up to `maxPages` (1–200, default 25):
 * 1. Fetches /robots.txt, /llms.txt (checks existing status), and /sitemap.xml (plus child <sitemapindex> XMLs)
 * 2. Seeds priority queue with high-signal pages first (Homepage, Product, Docs, Pricing, Guides, Blog)
 * 3. Discovers internal <a href> navigation links via BFS and deduplicates canonical URLs
 * 4. Invokes optional `onPageCrawled` hook for Apify Pay-Per-Event (`page-crawled`) charging & spending-cap halts
 */

const dns = require('node:dns').promises;
const net = require('node:net');
const { extractPageContent, decodeEntities } = require('./markdown-converter');

const DEFAULT_UA =
  'Mozilla/5.0 (compatible; CitePulse-LlmsTxtGenerator/1.0; +https://citepulse.ai/bot)';

const SKIPPED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.ico',
  '.avif',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.rar',
  '.7z',
  '.mp4',
  '.mp3',
  '.webm',
  '.mov',
  '.wav',
  '.ogg',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.map',
  '.json',
  '.xml',
  '.rss',
  '.atom',
  '.txt',
  '.csv',
  '.tsv',
  '.dmg',
  '.exe',
  '.msi',
  '.apk',
  '.ipa'
]);

const BUILTIN_SKIP_SEGMENTS = [
  '/cdn-cgi/',
  '/wp-json/',
  '/wp-admin/',
  '/wp-content/uploads/',
  '/_next/static/',
  '/_next/image',
  '/logout',
  '/signout',
  '/cart',
  '/checkout'
];

function normalizeInputUrl(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') {
    throw new Error('URL is required.');
  }
  let trimmed = rawInput.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are supported.');
  }
  if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
    throw new Error('Please enter a valid domain name (e.g. linear.app).');
  }
  parsed.hash = '';
  return parsed;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (norm.startsWith('fc') || norm.startsWith('fd')) return true;
    if (norm.startsWith('fe80')) return true;
    if (norm.startsWith('::ffff:')) {
      const v4 = norm.slice(7);
      if (net.isIPv4(v4)) return isPrivateIp(v4);
    }
  }
  return false;
}

async function assertPublicHost(hostname, allowLocalhost = false) {
  const lower = String(hostname || '').toLowerCase();
  if (allowLocalhost && (lower === 'localhost' || lower === '127.0.0.1')) {
    return;
  }
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    throw new Error('Private or local network hosts cannot be crawled.');
  }
  if (net.isIP(lower)) {
    if (isPrivateIp(lower)) {
      throw new Error('Private IP addresses cannot be crawled.');
    }
    return;
  }
  const records = await dns.lookup(lower, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`Could not resolve DNS for ${hostname}.`);
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error('Target domain resolves to a private network IP.');
    }
  }
}

async function safeFetchText(
  urlStr,
  { timeoutMs = 10_000, maxBytes = 1_500_000, allowLocalhost = false } = {}
) {
  const started = Date.now();
  try {
    const u = new URL(urlStr);
    await assertPublicHost(u.hostname, allowLocalhost);

    const res = await fetch(urlStr, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });

    if (res.url) {
      const finalUrl = new URL(res.url);
      await assertPublicHost(finalUrl.hostname, allowLocalhost);
    }

    const reader = res.body ? res.body.getReader() : null;
    const chunks = [];
    let totalBytes = 0;

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          const remaining = Math.max(0, maxBytes - (totalBytes - value.byteLength));
          if (remaining > 0) chunks.push(value.subarray(0, remaining));
          try {
            await reader.cancel();
          } catch {}
          break;
        }
        chunks.push(value);
      }
    }

    const text = Buffer.concat(chunks).toString('utf8');
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || urlStr,
      contentType: (res.headers.get('content-type') || '').toLowerCase(),
      elapsedMs: Date.now() - started,
      byteLength: totalBytes,
      text
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      finalUrl: urlStr,
      contentType: '',
      elapsedMs: Date.now() - started,
      byteLength: 0,
      text: '',
      error: err.message || String(err)
    };
  }
}

function stripWww(hostname = '') {
  return String(hostname).toLowerCase().replace(/^www\./, '');
}

function isAllowedHost(candidateHost, allowedBaseHosts, includeSubdomains = false) {
  const normCandidate = stripWww(candidateHost);
  for (const base of allowedBaseHosts) {
    if (normCandidate === base) return true;
    if (includeSubdomains && normCandidate.endsWith(`.${base}`)) return true;
  }
  return false;
}

function canonicalizeCandidateUrl(
  rawUrl,
  {
    allowedBaseHosts,
    allowedPorts,
    includeSubdomains = false,
    pathIncludePatterns = [],
    pathExcludePatterns = [],
    preserveQuery = false
  }
) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!isAllowedHost(u.hostname, allowedBaseHosts, includeSubdomains)) return null;

  // Match custom ports when crawling non-standard ports (e.g., local test servers)
  if (allowedPorts && allowedPorts.size > 0 && !allowedPorts.has(u.port || '')) {
    return null;
  }

  u.hash = '';
  if (!preserveQuery) {
    u.search = '';
  }

  const pathname = u.pathname || '/';
  const lowerPath = pathname.toLowerCase();

  // Check file extension
  const lastSegment = lowerPath.split('/').pop() || '';
  const dotIdx = lastSegment.lastIndexOf('.');
  if (dotIdx > 0) {
    const ext = lastSegment.slice(dotIdx);
    if (ext !== '.html' && ext !== '.htm' && SKIPPED_EXTENSIONS.has(ext)) {
      return null;
    }
  }

  for (const skip of BUILTIN_SKIP_SEGMENTS) {
    if (lowerPath.includes(skip)) return null;
  }

  if (Array.isArray(pathExcludePatterns) && pathExcludePatterns.length > 0) {
    for (const pat of pathExcludePatterns) {
      if (pat && lowerPath.includes(String(pat).toLowerCase())) return null;
    }
  }

  if (Array.isArray(pathIncludePatterns) && pathIncludePatterns.length > 0) {
    const cleanIncludes = pathIncludePatterns.map((p) => String(p).trim().toLowerCase()).filter(Boolean);
    if (cleanIncludes.length > 0 && lowerPath !== '/') {
      const matched = cleanIncludes.some((inc) => lowerPath.includes(inc));
      if (!matched) return null;
    }
  }

  // Normalize trailing slash (except root '/')
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.replace(/\/+$/, '');
  }

  const dedupeKey = `${stripWww(u.hostname)}${u.port ? `:${u.port}` : ''}${u.pathname}${u.search}`;
  return {
    href: u.href,
    dedupeKey,
    pathname: u.pathname || '/'
  };
}

function scoreCandidatePriority(pathname = '/', { depth = 1, sitemapPriority = null, discoveredVia = 'link' } = {}) {
  const lower = pathname.toLowerCase();
  if (lower === '/' || lower === '') return 1000;

  let score = 500;

  // High-value AEO / llms.txt sections get crawled first within maxPages budget
  if (
    /^\/(docs|documentation|quickstart|getting-started|guides?|api|sdk|mcp|pricing|plans|features|product|platform|solutions|integrations|security|enterprise|faq|about)(\/|$)/i.test(
      lower
    )
  ) {
    score += 260;
  } else if (/^\/(blog|resources|case-studies|customers|changelog)(\/|$)/i.test(lower)) {
    score += 110;
  }

  // Deprioritize boilerplate legal pages so core docs/product pages win tight budgets
  if (/\/(privacy|terms|tos|legal|cookie|gdpr|dpa|imprint|login|signin|signup)(\/|$)/i.test(lower)) {
    score -= 180;
  }

  if (discoveredVia === 'link' && depth <= 1) {
    score += 90;
  }

  const segments = lower.split('/').filter(Boolean).length;
  score -= Math.min(200, segments * 25);

  if (typeof sitemapPriority === 'number' && Number.isFinite(sitemapPriority)) {
    score += Math.round(sitemapPriority * 40);
  }

  return score;
}

function extractSitemapsFromRobots(robotsText = '', origin = '') {
  const urls = [];
  for (const line of String(robotsText).split(/\r?\n/)) {
    const match = line.trim().match(/^sitemap\s*:\s*(\S+)/i);
    if (match && match[1]) {
      try {
        urls.push(new URL(match[1].trim(), origin).href);
      } catch {}
    }
  }
  return urls;
}

function parseSitemapXml(xmlText = '') {
  const childSitemaps = [];
  const pageEntries = [];

  if (!xmlText || typeof xmlText !== 'string') {
    return { childSitemaps, pageEntries };
  }

  // 1. Check <sitemap><loc>...</loc></sitemap> inside <sitemapindex>
  const sitemapRegex = /<sitemap\b[^>]*>([\s\S]*?)<\/sitemap>/gi;
  let smMatch;
  while ((smMatch = sitemapRegex.exec(xmlText)) !== null) {
    const block = smMatch[1];
    const locMatch = block.match(/<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>/i);
    if (locMatch && locMatch[1]) {
      const loc = decodeEntities(locMatch[1].trim());
      if (loc) childSitemaps.push(loc);
    }
  }

  // 2. Check <url><loc>...</loc>...</url> inside <urlset>
  const urlRegex = /<url\b[^>]*>([\s\S]*?)<\/url>/gi;
  let uMatch;
  while ((uMatch = urlRegex.exec(xmlText)) !== null) {
    const block = uMatch[1];
    const locMatch = block.match(/<loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/loc>/i);
    if (!locMatch || !locMatch[1]) continue;
    const loc = decodeEntities(locMatch[1].trim());
    if (!loc) continue;

    const prioMatch = block.match(/<priority>\s*([0-9.]+)\s*<\/priority>/i);
    const lastmodMatch = block.match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i);
    pageEntries.push({
      url: loc,
      priority: prioMatch ? Number.parseFloat(prioMatch[1]) : null,
      lastmod: lastmodMatch ? lastmodMatch[1].trim() : null
    });
  }

  return { childSitemaps, pageEntries };
}

function isValidExistingLlmsTxt(resp) {
  if (!resp || !resp.ok || !resp.text) return false;
  const trimmed = resp.text.trim();
  if (trimmed.length < 15) return false;
  const head = trimmed.slice(0, 250).toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return false;
  return /^#\s+\S+/m.test(trimmed);
}

function isHtmlResponse(resp) {
  if (!resp || !resp.ok || !resp.text) return false;
  const ct = resp.contentType || '';
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) return true;
  if (!ct) {
    const head = resp.text.trim().slice(0, 200).toLowerCase();
    return head.startsWith('<!doctype html') || head.startsWith('<html');
  }
  return false;
}

/**
 * Crawls a single website up to `maxPages` across `/sitemap.xml` + internal links.
 */
async function crawlWebsiteForLlms(
  rawStartUrl,
  {
    maxPages = 25,
    concurrency = 4,
    includeSubdomains = false,
    pathIncludePatterns = [],
    pathExcludePatterns = [],
    allowLocalhost = false,
    onPageCrawled = null,
    shouldStop = null
  } = {}
) {
  const startParsed = normalizeInputUrl(rawStartUrl);
  await assertPublicHost(startParsed.hostname, allowLocalhost);

  const boundedMaxPages = Math.min(200, Math.max(1, Number.parseInt(maxPages, 10) || 25));
  const boundedConcurrency = Math.min(10, Math.max(1, Number.parseInt(concurrency, 10) || 4));

  const allowedBaseHosts = new Set([stripWww(startParsed.hostname)]);
  if (
    allowLocalhost &&
    (allowedBaseHosts.has('localhost') || allowedBaseHosts.has('127.0.0.1'))
  ) {
    allowedBaseHosts.add('localhost');
    allowedBaseHosts.add('127.0.0.1');
  }
  const allowedPorts = new Set([startParsed.port || '']);

  const initialOrigin = startParsed.origin;

  // 1. Fetch seed page + /robots.txt + /llms.txt + /sitemap.xml in parallel
  const [seedResp, robotsResp, existingLlmsResp, rootSitemapResp] = await Promise.all([
    safeFetchText(startParsed.href, { timeoutMs: 12_000, allowLocalhost }),
    safeFetchText(`${initialOrigin}/robots.txt`, {
      timeoutMs: 6_000,
      maxBytes: 250_000,
      allowLocalhost
    }),
    safeFetchText(`${initialOrigin}/llms.txt`, {
      timeoutMs: 6_000,
      maxBytes: 300_000,
      allowLocalhost
    }),
    safeFetchText(`${initialOrigin}/sitemap.xml`, {
      timeoutMs: 8_000,
      maxBytes: 1_200_000,
      allowLocalhost
    })
  ]);

  if (!seedResp.ok || !isHtmlResponse(seedResp)) {
    const reason = seedResp.error
      ? seedResp.error
      : seedResp.status > 0
        ? `HTTP ${seedResp.status} (${seedResp.contentType || 'non-HTML'})`
        : 'Target website unreachable';
    throw new Error(`Failed to fetch starting URL ${startParsed.href}: ${reason}`);
  }

  const resolvedSeedUrl = new URL(seedResp.finalUrl || startParsed.href);
  allowedBaseHosts.add(stripWww(resolvedSeedUrl.hostname));
  allowedPorts.add(resolvedSeedUrl.port || '');

  const existingLlmsTxtFound = isValidExistingLlmsTxt(existingLlmsResp);

  // 2. Discover sitemaps (from /sitemap.xml + robots.txt Sitemap: directives + up to 4 child sitemaps)
  const sitemapXmlBodies = [];
  const fetchedSitemapUrls = new Set([`${initialOrigin}/sitemap.xml`]);
  if (rootSitemapResp.ok && rootSitemapResp.text) {
    sitemapXmlBodies.push(rootSitemapResp.text);
  }

  const robotsSitemaps = robotsResp.ok
    ? extractSitemapsFromRobots(robotsResp.text, resolvedSeedUrl.origin)
    : [];
  const extraSitemapsToFetch = robotsSitemaps
    .filter((u) => !fetchedSitemapUrls.has(u))
    .slice(0, 3);

  if (extraSitemapsToFetch.length > 0) {
    for (const u of extraSitemapsToFetch) fetchedSitemapUrls.add(u);
    const extraResps = await Promise.all(
      extraSitemapsToFetch.map((u) =>
        safeFetchText(u, { timeoutMs: 7_000, maxBytes: 1_200_000, allowLocalhost })
      )
    );
    for (const r of extraResps) {
      if (r.ok && r.text) sitemapXmlBodies.push(r.text);
    }
  }

  let rawSitemapEntries = [];
  const childSitemapQueue = [];
  for (const xml of sitemapXmlBodies) {
    const parsed = parseSitemapXml(xml);
    rawSitemapEntries.push(...parsed.pageEntries);
    childSitemapQueue.push(...parsed.childSitemaps);
  }

  const uniqueChildSitemaps = childSitemapQueue
    .filter((u) => !fetchedSitemapUrls.has(u))
    .slice(0, 4);
  if (uniqueChildSitemaps.length > 0) {
    const childResps = await Promise.all(
      uniqueChildSitemaps.map((u) =>
        safeFetchText(u, { timeoutMs: 7_000, maxBytes: 1_200_000, allowLocalhost })
      )
    );
    for (const r of childResps) {
      if (r.ok && r.text) {
        const parsed = parseSitemapXml(r.text);
        rawSitemapEntries.push(...parsed.pageEntries);
      }
    }
  }

  // 3. Process the already-fetched seed page first
  const visitedKeys = new Set();
  const queuedKeys = new Set();
  const priorityQueue = [];
  const crawledPages = [];
  let haltedByLimit = false;

  const filterOpts = {
    allowedBaseHosts,
    allowedPorts,
    includeSubdomains,
    pathIncludePatterns,
    pathExcludePatterns
  };

  const seedCanon = canonicalizeCandidateUrl(resolvedSeedUrl.href, {
    ...filterOpts,
    preserveQuery: Boolean(resolvedSeedUrl.search)
  }) || {
    href: resolvedSeedUrl.href,
    dedupeKey: `${stripWww(resolvedSeedUrl.hostname)}${resolvedSeedUrl.pathname}`,
    pathname: resolvedSeedUrl.pathname || '/'
  };

  visitedKeys.add(seedCanon.dedupeKey);
  const startCanonInit = canonicalizeCandidateUrl(startParsed.href, {
    ...filterOpts,
    preserveQuery: Boolean(startParsed.search)
  });
  if (startCanonInit) visitedKeys.add(startCanonInit.dedupeKey);

  const seedExtracted = extractPageContent(seedResp.text, resolvedSeedUrl.href, {
    isHomepage: resolvedSeedUrl.pathname === '/' || resolvedSeedUrl.pathname === ''
  });
  const siteBrandName = seedExtracted.brandName;

  const seedPageRecord = {
    ...seedExtracted,
    depth: 0,
    discoveredVia: 'seed',
    httpStatus: seedResp.status,
    responseTimeMs: seedResp.elapsedMs
  };
  delete seedPageRecord.discoveredLinks;
  crawledPages.push(seedPageRecord);

  if (typeof onPageCrawled === 'function') {
    const hookRes = await onPageCrawled(seedPageRecord);
    if (hookRes && hookRes.stop) {
      haltedByLimit = true;
    }
  }

  function enqueueCandidate(rawCandidateUrl, meta = {}) {
    if (priorityQueue.length >= boundedMaxPages * 8) return false;
    const canon = canonicalizeCandidateUrl(rawCandidateUrl, filterOpts);
    if (!canon) return false;
    if (visitedKeys.has(canon.dedupeKey) || queuedKeys.has(canon.dedupeKey)) return false;

    queuedKeys.add(canon.dedupeKey);
    priorityQueue.push({
      href: canon.href,
      dedupeKey: canon.dedupeKey,
      pathname: canon.pathname,
      depth: meta.depth ?? 1,
      discoveredVia: meta.discoveredVia || 'link',
      lastmod: meta.lastmod || null,
      priorityScore: scoreCandidatePriority(canon.pathname, {
        depth: meta.depth ?? 1,
        sitemapPriority: meta.sitemapPriority ?? null,
        discoveredVia: meta.discoveredVia || 'link'
      })
    });
    return true;
  }

  // Enqueue seed page's discovered internal navigation links + sitemap entries
  for (const link of seedExtracted.discoveredLinks) {
    enqueueCandidate(link.url, { depth: 1, discoveredVia: 'link' });
  }

  let validSitemapCount = 0;
  const seenSitemapDedupe = new Set();
  for (const entry of rawSitemapEntries) {
    const canon = canonicalizeCandidateUrl(entry.url, filterOpts);
    if (canon && !seenSitemapDedupe.has(canon.dedupeKey)) {
      seenSitemapDedupe.add(canon.dedupeKey);
      validSitemapCount += 1;
      enqueueCandidate(entry.url, {
        depth: 1,
        discoveredVia: 'sitemap',
        sitemapPriority: entry.priority,
        lastmod: entry.lastmod
      });
    }
  }

  // Sort priority queue descending so highest-signal pages are popped first
  priorityQueue.sort((a, b) => b.priorityScore - a.priorityScore);

  // 4. Polite concurrent BFS worker pool up to boundedMaxPages
  async function crawlWorker() {
    while (true) {
      if (haltedByLimit) break;
      if (typeof shouldStop === 'function' && shouldStop()) {
        haltedByLimit = true;
        break;
      }
      if (crawledPages.length >= boundedMaxPages) break;
      if (priorityQueue.length === 0) break;

      const nextTask = priorityQueue.shift();
      if (!nextTask || visitedKeys.has(nextTask.dedupeKey)) continue;
      visitedKeys.add(nextTask.dedupeKey);

      const resp = await safeFetchText(nextTask.href, {
        timeoutMs: 10_000,
        allowLocalhost
      });

      if (!resp.ok || !isHtmlResponse(resp)) continue;

      // Re-verify redirected URL stays on allowed host & wasn't already crawled
      const finalCanon = canonicalizeCandidateUrl(resp.finalUrl || nextTask.href, filterOpts);
      if (!finalCanon) continue;
      if (finalCanon.dedupeKey !== nextTask.dedupeKey && visitedKeys.has(finalCanon.dedupeKey)) {
        continue;
      }
      visitedKeys.add(finalCanon.dedupeKey);

      if (haltedByLimit || crawledPages.length >= boundedMaxPages) break;

      const extracted = extractPageContent(resp.text, resp.finalUrl || nextTask.href, {
        isHomepage: finalCanon.pathname === '/',
        siteBrandHint: siteBrandName
      });

      if (!extracted.lastModified && nextTask.lastmod) {
        extracted.lastModified = nextTask.lastmod;
      }

      const newLinks = extracted.discoveredLinks || [];
      delete extracted.discoveredLinks;

      const pageRecord = {
        ...extracted,
        depth: nextTask.depth,
        discoveredVia: nextTask.discoveredVia,
        httpStatus: resp.status,
        responseTimeMs: resp.elapsedMs
      };

      if (crawledPages.length >= boundedMaxPages) break;
      crawledPages.push(pageRecord);

      if (typeof onPageCrawled === 'function') {
        const hookRes = await onPageCrawled(pageRecord);
        if (hookRes && hookRes.stop) {
          haltedByLimit = true;
          break;
        }
      }

      // Discover deeper internal navigation links if queue still needs candidates
      if (nextTask.depth < 3 && crawledPages.length < boundedMaxPages) {
        let added = false;
        for (const link of newLinks) {
          if (enqueueCandidate(link.url, { depth: nextTask.depth + 1, discoveredVia: 'link' })) {
            added = true;
          }
        }
        if (added) {
          priorityQueue.sort((a, b) => b.priorityScore - a.priorityScore);
        }
      }
    }
  }

  if (!haltedByLimit && crawledPages.length < boundedMaxPages && priorityQueue.length > 0) {
    const workerCount = Math.min(boundedConcurrency, boundedMaxPages - crawledPages.length, Math.max(1, priorityQueue.length));
    await Promise.all(Array.from({ length: workerCount }, () => crawlWorker()));
  }

  return {
    requestedUrl: startParsed.href,
    rootUrl: resolvedSeedUrl.href,
    origin: resolvedSeedUrl.origin,
    hostname: resolvedSeedUrl.hostname,
    brandName: siteBrandName,
    siteSummary: seedPageRecord.description,
    existingLlmsTxtFound,
    sitemapUrlsDiscovered: validSitemapCount,
    pagesCrawled: crawledPages.length,
    haltedByLimit,
    pages: crawledPages
  };
}

module.exports = {
  normalizeInputUrl,
  isPrivateIp,
  assertPublicHost,
  safeFetchText,
  canonicalizeCandidateUrl,
  scoreCandidatePriority,
  parseSitemapXml,
  crawlWebsiteForLlms
};
