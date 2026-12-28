/**
 * CitePulse AEO — Safe SSRF-Guarded Live Site Fetcher
 * Fetches Target HTML + /robots.txt + /llms.txt + /llms-full.txt + /sitemap.xml in parallel.
 */

const dns = require('node:dns').promises;
const net = require('node:net');

const DEFAULT_UA =
  'Mozilla/5.0 (compatible; CitePulseAEO-Auditor/1.0; +https://citepulse.ai/bot)';

function normalizeInputUrl(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') {
    throw new Error('URL is required.');
  }
  let trimmed = rawInput.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = 'https://' + trimmed;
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
  if (!parsed.hostname || !parsed.hostname.includes('.') && parsed.hostname !== 'localhost') {
    throw new Error('Please enter a valid domain name (e.g. stripe.com).');
  }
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
  const lower = hostname.toLowerCase();
  if (allowLocalhost && (lower === 'localhost' || lower === '127.0.0.1')) {
    return;
  }
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    throw new Error('Private or local network hosts cannot be audited.');
  }
  if (net.isIP(lower)) {
    if (isPrivateIp(lower)) {
      throw new Error('Private IP addresses cannot be audited.');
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

async function safeFetchText(urlStr, { timeoutMs = 9500, maxBytes = 1_600_000, allowLocalhost = false } = {}) {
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
        Accept: 'text/html,text/plain,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7'
      }
    });

    // Re-check final redirected host for SSRF protection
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
          chunks.push(value.subarray(0, Math.max(0, maxBytes - (totalBytes - value.byteLength))));
          try {
            await reader.cancel();
          } catch {}
          break;
        }
        chunks.push(value);
      }
    }

    const buffer = Buffer.concat(chunks);
    const text = buffer.toString('utf8');

    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || urlStr,
      contentType: res.headers.get('content-type') || '',
      xRobotsTag: res.headers.get('x-robots-tag') || '',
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
      xRobotsTag: '',
      elapsedMs: Date.now() - started,
      byteLength: 0,
      text: '',
      error: err.message || String(err)
    };
  }
}

/**
 * Crawls a target URL and its AEO companion endpoints (/robots.txt, /llms.txt, /llms-full.txt, /sitemap.xml).
 * Also supports optional rawHtml override (for pre-publish staging HTML or WAF-protected pages).
 */
async function crawlSiteBundle(rawUrl, { rawHtml = '', allowLocalhost = false } = {}) {
  const parsed = normalizeInputUrl(rawUrl);

  if (!rawHtml) {
    await assertPublicHost(parsed.hostname, allowLocalhost);
  }

  const origin = parsed.origin;
  const robotsUrl = `${origin}/robots.txt`;
  const llmsUrl = `${origin}/llms.txt`;
  const llmsFullUrl = `${origin}/llms-full.txt`;
  const defaultSitemapUrl = `${origin}/sitemap.xml`;

  const pagePromise = rawHtml
    ? Promise.resolve({
        ok: true,
        status: 200,
        finalUrl: parsed.href,
        contentType: 'text/html; charset=utf-8',
        xRobotsTag: '',
        elapsedMs: 5,
        byteLength: Buffer.byteLength(rawHtml, 'utf8'),
        text: rawHtml,
        sourceMode: 'pasted_html'
      })
    : safeFetchText(parsed.href, { timeoutMs: 11000, allowLocalhost });

  const canFetchOriginCompanions = !rawHtml || allowLocalhost;

  const [page, robots, llms, llmsFull, sitemap] = await Promise.all([
    pagePromise,
    canFetchOriginCompanions
      ? safeFetchText(robotsUrl, { timeoutMs: 6500, maxBytes: 300_000, allowLocalhost })
      : Promise.resolve({ ok: false, status: 0, text: '' }),
    canFetchOriginCompanions
      ? safeFetchText(llmsUrl, { timeoutMs: 6500, maxBytes: 400_000, allowLocalhost })
      : Promise.resolve({ ok: false, status: 0, text: '' }),
    canFetchOriginCompanions
      ? safeFetchText(llmsFullUrl, { timeoutMs: 5500, maxBytes: 150_000, allowLocalhost })
      : Promise.resolve({ ok: false, status: 0, text: '' }),
    canFetchOriginCompanions
      ? safeFetchText(defaultSitemapUrl, { timeoutMs: 6500, maxBytes: 300_000, allowLocalhost })
      : Promise.resolve({ ok: false, status: 0, text: '' })
  ]);

  // Verify /llms.txt isn't a soft-404 HTML page returned with status 200
  const isRealTextOrMd = (resp) => {
    if (!resp || !resp.ok || !resp.text) return false;
    const trimmed = resp.text.trim().slice(0, 300).toLowerCase();
    if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html')) return false;
    return trimmed.length > 10;
  };

  const isRealRobots = (resp) => {
    if (!resp || !resp.ok || !resp.text) return false;
    const trimmed = resp.text.trim().slice(0, 300).toLowerCase();
    if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html')) return false;
    return /user-agent|disallow|allow|sitemap/i.test(resp.text);
  };

  const isRealSitemap = (resp) => {
    if (!resp || !resp.ok || !resp.text) return false;
    return /<urlset|<sitemapindex/i.test(resp.text.slice(0, 1500));
  };

  return {
    requestedUrl: parsed.href,
    finalUrl: page.finalUrl || parsed.href,
    origin,
    hostname: parsed.hostname,
    pathname: new URL(page.finalUrl || parsed.href).pathname || '/',
    page,
    robots: {
      ...robots,
      valid: isRealRobots(robots)
    },
    llms: {
      ...llms,
      valid: isRealTextOrMd(llms)
    },
    llmsFull: {
      ...llmsFull,
      valid: isRealTextOrMd(llmsFull)
    },
    sitemap: {
      ...sitemap,
      valid: isRealSitemap(sitemap)
    }
  };
}

module.exports = {
  normalizeInputUrl,
  isPrivateIp,
  assertPublicHost,
  safeFetchText,
  crawlSiteBundle
};
