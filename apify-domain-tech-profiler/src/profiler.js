/**
 * B2B Domain Tech Stack, DNS/SPF/DMARC, SSL & Sales Lead Profiler Engine
 *
 * Pure deterministic Node.js 22 (`node:dns/promises`, `node:tls`, `fetch`, `node-html-parser`):
 * - Strict SSRF protection on initial fetch, every HTTP redirect hop, and TLS inspection
 * - 65+ high-precision technology fingerprints across CMS, Frontend, Cloud/CDN, Analytics,
 *   CRM/Chat, Payments, Marketing, Email Infrastructure & Recruiting ATS
 * - Live DNS inspection (MX, SPF, DMARC policy, outbound email services)
 * - Live TLS/SSL certificate inspection (validity, CA issuer, days remaining, TLS protocol)
 * - HTTP Security Headers score (0–100)
 * - Subpage inspection (/pricing, /contact, /about, /careers) for buying/hiring/email signals
 * - Actionable B2B pitch hooks (`salesReadinessSignals`) formatted for AI SDR agents & MCP
 */

const dns = require('node:dns').promises;
const net = require('node:net');
const tls = require('node:tls');
const { parse: parseHtml } = require('node-html-parser');

const DEFAULT_UA =
  'Mozilla/5.0 (compatible; DomainTechProfilerBot/1.0; +https://apify.com/melodious_surfline/domain-tech-profiler)';

const MAX_REDIRECT_HOPS = 5;
const DEFAULT_FETCH_TIMEOUT_MS = 10_000;
const SUBPAGE_FETCH_TIMEOUT_MS = 6_000;
const DNS_TIMEOUT_MS = 5_000;
const TLS_TIMEOUT_MS = 5_000;
const MAX_HOMEPAGE_BYTES = 1_200_000;
const MAX_SUBPAGE_BYTES = 450_000;

// ---------------------------------------------------------------------------
// 1. SSRF Guard & URL Normalization
// ---------------------------------------------------------------------------

function isPrivateIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const trimmed = ip.trim().replace(/^\[|\]$/g, '');

  if (net.isIPv4(trimmed)) {
    const parts = trimmed.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
    if (a === 127) return true; // 127.0.0.0/8 (loopback)
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIPv6(trimmed)) {
    const norm = trimmed.toLowerCase();
    if (norm === '::1' || norm === '::' || /^0{1,4}(:0{1,4}){6}:0{0,3}[01]$/.test(norm)) {
      return true;
    }
    // IPv4-mapped IPv6 in dotted form (e.g. ::ffff:127.0.0.1 or ::ffff:169.254.169.254)
    if (norm.startsWith('::ffff:')) {
      const rest = norm.slice(7);
      if (net.isIPv4(rest)) return isPrivateIp(rest);
      // IPv4-mapped IPv6 in hex form (e.g. ::ffff:7f00:1 or ::ffff:a9fe:a9fe)
      const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
      if (hexMatch) {
        const hi = Number.parseInt(hexMatch[1], 16);
        const lo = Number.parseInt(hexMatch[2], 16);
        const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateIp(v4);
      }
      return true;
    }
    // Unique local (fc00::/7), Link-local (fe80::/10), Multicast (ff00::/8)
    if (norm.startsWith('fc') || norm.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(norm)) return true;
    if (norm.startsWith('ff')) return true;
    return false;
  }

  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'instance-data.ec2.internal'
]);

async function assertPublicHost(hostname, allowLocalhost = false, lookupFn = dns.lookup) {
  const lower = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');

  if (!lower) {
    throw new Error('Hostname is required.');
  }

  if (allowLocalhost && (lower === 'localhost' || lower === '127.0.0.1' || lower === '::1')) {
    return [{ address: lower === 'localhost' ? '127.0.0.1' : lower, family: lower === '::1' ? 6 : 4 }];
  }

  if (
    BLOCKED_HOSTNAMES.has(lower) ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.home.arpa')
  ) {
    throw new Error(`SSRF guard blocked private or local host: ${hostname}`);
  }

  if (net.isIP(lower)) {
    if (isPrivateIp(lower)) {
      throw new Error(`SSRF guard blocked private IP address: ${hostname}`);
    }
    return [{ address: lower, family: net.isIPv6(lower) ? 6 : 4 }];
  }

  let records;
  try {
    records = await withTimeout(lookupFn(lower, { all: true }), DNS_TIMEOUT_MS, 'DNS lookup timeout');
  } catch (err) {
    throw new Error(`Could not resolve DNS for ${hostname}: ${err.message || err}`);
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`Could not resolve DNS for ${hostname}.`);
  }

  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error(`SSRF guard blocked domain resolving to private IP (${rec.address}): ${hostname}`);
    }
  }

  return records;
}

function normalizeDomainInput(rawInput, { allowLocalhost = false } = {}) {
  if (!rawInput || typeof rawInput !== 'string') {
    throw new Error('Domain or URL is required.');
  }
  let trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Domain or URL is required.');
  }

  // Strip surrounding angle brackets or quotes common in CSV copy-pastes
  trimmed = trimmed.replace(/^["'<]+|["'>]+$/g, '').trim();

  // Reject explicit non-HTTP(S) schemes before prepending https://
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    throw new Error('Only HTTP and HTTPS domains/URLs are supported.');
  }

  const hadExplicitScheme = /^https?:\/\//i.test(trimmed);
  if (!hadExplicitScheme) {
    trimmed = `https://${trimmed}`;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid domain or URL format: ${rawInput}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS domains/URLs are supported.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  if (!hostname || (!hostname.includes('.') && !(allowLocalhost && isLocal))) {
    throw new Error(`Please provide a valid domain name (e.g. stripe.com): ${rawInput}`);
  }

  // Disallow whitespace or control chars inside hostname
  if (/[\s\u0000-\u001f]/.test(hostname)) {
    throw new Error(`Invalid hostname characters: ${rawInput}`);
  }

  const port = parsed.port || '';
  const dnsDomain = hostname.replace(/^www\./i, '');
  const protocol = hadExplicitScheme ? parsed.protocol : 'https:';
  const startUrl = `${protocol}//${parsed.host}/`;
  const dedupeKey = port ? `${dnsDomain}:${port}` : dnsDomain;

  return {
    rawInput,
    domain: dnsDomain,
    hostname,
    dnsDomain,
    port,
    protocol,
    hadExplicitScheme,
    startUrl,
    dedupeKey
  };
}

function withTimeout(promise, ms, label = 'Operation timed out') {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms);
      if (timer.unref) timer.unref();
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

// ---------------------------------------------------------------------------
// 2. SSRF-Safe HTTP Fetcher (Manual Redirect Validation)
// ---------------------------------------------------------------------------

function normalizeHeadersMap(headersObj) {
  const map = {};
  const setCookies = [];
  if (!headersObj) return { headers: map, setCookies };

  if (typeof headersObj.getSetCookie === 'function') {
    try {
      setCookies.push(...headersObj.getSetCookie());
    } catch {
      // Ignore
    }
  }

  if (typeof headersObj.forEach === 'function') {
    headersObj.forEach((value, key) => {
      const k = String(key).toLowerCase();
      if (k === 'set-cookie' && setCookies.length === 0) {
        setCookies.push(String(value));
      }
      map[k] = map[k] ? `${map[k]}, ${value}` : String(value);
    });
  } else if (typeof headersObj === 'object') {
    for (const [key, value] of Object.entries(headersObj)) {
      const k = String(key).toLowerCase();
      map[k] = Array.isArray(value) ? value.join(', ') : String(value);
      if (k === 'set-cookie') {
        setCookies.push(...(Array.isArray(value) ? value : [String(value)]));
      }
    }
  }

  return { headers: map, setCookies };
}

async function readStreamWithLimit(body, maxBytes) {
  if (!body || typeof body.getReader !== 'function') {
    return '';
  }
  const reader = body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      const remaining = maxBytes - totalBytes;
      if (remaining <= 0) {
        await reader.cancel().catch(() => {});
        break;
      }

      if (value.byteLength > remaining) {
        chunks.push(Buffer.from(value.subarray(0, remaining)));
        totalBytes += remaining;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(Buffer.from(value));
      totalBytes += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore
    }
  }

  return Buffer.concat(chunks).toString('utf8');
}

async function safeFetchHtml(
  urlStr,
  {
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    maxBytes = MAX_HOMEPAGE_BYTES,
    allowLocalhost = false,
    fetchImpl = fetch,
    lookupFn = dns.lookup
  } = {}
) {
  const started = Date.now();
  let currentUrl = urlStr;
  let hops = 0;

  while (hops <= MAX_REDIRECT_HOPS) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported redirect protocol: ${parsed.protocol}`);
    }
    await assertPublicHost(parsed.hostname, allowLocalhost, lookupFn);

    const res = await fetchImpl(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });

    const status = res.status;
    const isRedirect = status >= 300 && status < 400;
    const location = res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null;

    if (isRedirect && location) {
      if (res.body && typeof res.body.cancel === 'function') {
        await res.body.cancel().catch(() => {});
      }
      hops += 1;
      if (hops > MAX_REDIRECT_HOPS) {
        throw new Error(`Exceeded maximum redirect hops (${MAX_REDIRECT_HOPS}).`);
      }
      currentUrl = new URL(location, currentUrl).href;
      continue;
    }

    const { headers, setCookies } = normalizeHeadersMap(res.headers);
    const contentType = headers['content-type'] || '';
    const html = res.body ? await readStreamWithLimit(res.body, maxBytes) : await res.text();

    return {
      ok: status >= 200 && status < 400,
      status,
      finalUrl: currentUrl,
      contentType,
      headers,
      setCookies,
      html,
      responseTimeMs: Date.now() - started
    };
  }

  throw new Error('Redirect resolution failed.');
}

// ---------------------------------------------------------------------------
// 3. DNS Inspection (MX, SPF, DMARC, Email Provider & Outbound Senders)
// ---------------------------------------------------------------------------

const MX_PROVIDER_RULES = [
  { name: 'Google Workspace', pattern: /(^|\.)(google\.com|googlemail\.com|smtp\.google\.com)$/i },
  { name: 'Microsoft 365', pattern: /(^|\.)(mail\.protection\.outlook\.com|outlook\.com|eo\.outlook\.com)$/i },
  { name: 'Proofpoint', pattern: /(^|\.)(pphosted\.com|ppe-hosted\.com|proofpoint\.com)$/i },
  { name: 'Mimecast', pattern: /(^|\.)mimecast\.com$/i },
  { name: 'Zoho Mail', pattern: /(^|\.)(zoho\.com|zoho\.eu|zoho\.in|zohomail\.com)$/i },
  { name: 'Fastmail', pattern: /(^|\.)messagingengine\.com$/i },
  { name: 'Proton Mail', pattern: /(^|\.)protonmail\.ch$/i },
  { name: 'Cloudflare Email Routing', pattern: /(^|\.)mx\.cloudflare\.net$/i },
  { name: 'Amazon WorkMail / SES', pattern: /(^|\.)(awsapps\.com|amazonaws\.com)$/i },
  { name: 'Barracuda', pattern: /(^|\.)(barracudanetworks\.com|ess\.barracudanetworks\.com)$/i },
  { name: 'Rackspace Email', pattern: /(^|\.)emailsrvr\.com$/i },
  { name: 'GoDaddy Email', pattern: /(^|\.)secureserver\.net$/i },
  { name: 'Namecheap Private Email', pattern: /(^|\.)privateemail\.com$/i },
  { name: 'Improvmx', pattern: /(^|\.)improvmx\.com$/i },
  { name: 'Mailgun', pattern: /(^|\.)mailgun\.org$/i },
  { name: 'Yahoo / AOL Mail', pattern: /(^|\.)yahoodns\.net$/i }
];

const SPF_SENDER_RULES = [
  { name: 'Google Workspace', pattern: /_spf\.google\.com/i },
  { name: 'Microsoft 365', pattern: /spf\.protection\.outlook\.com/i },
  { name: 'SendGrid', pattern: /sendgrid\.net/i },
  { name: 'Resend', pattern: /resend\.(com|dev)/i },
  { name: 'Mailgun', pattern: /mailgun\.org/i },
  { name: 'Postmark', pattern: /spf\.mtasv\.net/i },
  { name: 'Amazon SES', pattern: /amazonses\.com/i },
  { name: 'HubSpot', pattern: /(hubspotemail\.net|spf\.hubspot\.com)/i },
  { name: 'Klaviyo', pattern: /klaviyo/i },
  { name: 'Mailchimp', pattern: /(servers\.mcsv\.net|mailchimp\.com)/i },
  { name: 'Brevo', pattern: /(spf\.sendinblue\.com|spf\.brevo\.com)/i },
  { name: 'Customer.io', pattern: /customeriomail\.com/i },
  { name: 'Salesforce', pattern: /_spf\.salesforce\.com/i },
  { name: 'Zendesk', pattern: /mail\.zendesk\.com/i },
  { name: 'Marketo', pattern: /mktomail\.com/i },
  { name: 'Intercom', pattern: /intercom\.(io|com)/i },
  { name: 'Freshdesk', pattern: /email\.freshdesk\.com/i },
  { name: 'SparkPost', pattern: /sparkpostmail\.com/i },
  { name: 'ActiveCampaign', pattern: /emsd1\.com/i },
  { name: 'Constant Contact', pattern: /spf\.constantcontact\.com/i },
  { name: 'Mandrill', pattern: /spf\.mandrillapp\.com/i }
];

function detectEmailProviderFromMx(mxHosts = []) {
  if (!Array.isArray(mxHosts) || mxHosts.length === 0) return null;
  for (const host of mxHosts) {
    const clean = String(host).toLowerCase().replace(/\.+$/, '');
    for (const rule of MX_PROVIDER_RULES) {
      if (rule.pattern.test(clean)) return rule.name;
    }
  }
  return 'Custom / Self-Hosted';
}

function parseSpfAndTxtSignals(txtRecords = []) {
  const flatTxt = txtRecords.map((chunks) => (Array.isArray(chunks) ? chunks.join('') : String(chunks)));
  const spfRecord = flatTxt.find((t) => /^\s*v=spf1(\s|$)/i.test(t)) || null;
  const senders = new Set();

  if (spfRecord) {
    for (const rule of SPF_SENDER_RULES) {
      if (rule.pattern.test(spfRecord)) {
        senders.add(rule.name);
      }
    }
  }

  // Additional TXT verification tokens (high-precision B2B stack signals)
  const txtTech = new Set();
  const joinedAll = flatTxt.join('\n');
  if (/hubspot-developer-verification|hubspot-domain-verification/i.test(joinedAll)) txtTech.add('HubSpot');
  if (/stripe-verification=/i.test(joinedAll)) txtTech.add('Stripe');
  if (/MS=ms\d+/i.test(joinedAll)) txtTech.add('Microsoft 365');
  if (/google-site-verification=/i.test(joinedAll)) txtTech.add('Google Search Console');
  if (/atlassian-domain-verification=/i.test(joinedAll)) txtTech.add('Atlassian');
  if (/slack-domain-verification=/i.test(joinedAll)) txtTech.add('Slack');
  if (/notion-domain-verification=/i.test(joinedAll)) txtTech.add('Notion');
  if (/miro-verification=/i.test(joinedAll)) txtTech.add('Miro');
  if (/figma-domain-verification=/i.test(joinedAll)) txtTech.add('Figma');
  if (/facebook-domain-verification=/i.test(joinedAll)) txtTech.add('Meta Business');
  if (/resend/i.test(joinedAll) && /resend-verification|resend\._domainkey/i.test(joinedAll)) {
    senders.add('Resend');
  }

  return {
    hasSpf: Boolean(spfRecord),
    spfRecord,
    emailSendingServices: [...senders],
    txtDetectedTech: [...txtTech]
  };
}

function parseDmarcRecords(dmarcTxtRecords = []) {
  const flat = dmarcTxtRecords.map((chunks) => (Array.isArray(chunks) ? chunks.join('') : String(chunks)));
  const dmarcRecord = flat.find((t) => /^\s*v=DMARC1\s*;/i.test(t)) || null;
  if (!dmarcRecord) {
    return { hasDmarc: false, dmarcPolicy: null, dmarcRecord: null };
  }
  const policyMatch = /(?:^|;)\s*p\s*=\s*(reject|quarantine|none)\b/i.exec(dmarcRecord);
  return {
    hasDmarc: true,
    dmarcPolicy: policyMatch ? policyMatch[1].toLowerCase() : null,
    dmarcRecord
  };
}

async function inspectDns(dnsDomain, { allowLocalhost = false, dnsResolver = dns } = {}) {
  if (allowLocalhost && (dnsDomain === 'localhost' || net.isIP(dnsDomain))) {
    return {
      hasMx: false,
      mxRecords: [],
      emailProvider: null,
      hasSpf: false,
      spfRecord: null,
      emailSendingServices: [],
      txtDetectedTech: [],
      hasDmarc: false,
      dmarcPolicy: null,
      dmarcRecord: null
    };
  }

  const [mxRes, txtRes, dmarcRes] = await Promise.allSettled([
    withTimeout(dnsResolver.resolveMx(dnsDomain), DNS_TIMEOUT_MS, 'MX lookup timeout'),
    withTimeout(dnsResolver.resolveTxt(dnsDomain), DNS_TIMEOUT_MS, 'TXT lookup timeout'),
    withTimeout(dnsResolver.resolveTxt(`_dmarc.${dnsDomain}`), DNS_TIMEOUT_MS, 'DMARC lookup timeout')
  ]);

  const mxRecords =
    mxRes.status === 'fulfilled' && Array.isArray(mxRes.value)
      ? mxRes.value
          .filter((r) => r && r.exchange)
          .sort((a, b) => (a.priority || 0) - (b.priority || 0))
          .map((r) => String(r.exchange).toLowerCase().replace(/\.+$/, ''))
      : [];

  const txtRaw = txtRes.status === 'fulfilled' && Array.isArray(txtRes.value) ? txtRes.value : [];
  const dmarcRaw = dmarcRes.status === 'fulfilled' && Array.isArray(dmarcRes.value) ? dmarcRes.value : [];

  const emailProvider = detectEmailProviderFromMx(mxRecords);
  const { hasSpf, spfRecord, emailSendingServices, txtDetectedTech } = parseSpfAndTxtSignals(txtRaw);
  const { hasDmarc, dmarcPolicy, dmarcRecord } = parseDmarcRecords(dmarcRaw);

  return {
    hasMx: mxRecords.length > 0,
    mxRecords: mxRecords.slice(0, 10),
    emailProvider,
    hasSpf,
    spfRecord,
    emailSendingServices,
    txtDetectedTech,
    hasDmarc,
    dmarcPolicy,
    dmarcRecord
  };
}

// ---------------------------------------------------------------------------
// 4. TLS / SSL Certificate Inspection (`node:tls`)
// ---------------------------------------------------------------------------

function parseCertificateInfo(cert, authorized, protocol = null, nowMs = Date.now()) {
  if (!cert || !cert.valid_to) {
    return {
      sslValid: false,
      sslIssuer: null,
      sslDaysRemaining: null,
      sslValidTo: null,
      sslProtocol: protocol
    };
  }

  const validToMs = Date.parse(cert.valid_to);
  const validFromMs = cert.valid_from ? Date.parse(cert.valid_from) : 0;
  const daysRemaining = Number.isFinite(validToMs)
    ? Math.floor((validToMs - nowMs) / 86_400_000)
    : null;

  const issuerObj = cert.issuer || {};
  const issuerRaw = issuerObj.O || issuerObj.CN || null;
  const sslIssuer = Array.isArray(issuerRaw) ? issuerRaw[0] : issuerRaw;
  const inValidityWindow =
    Number.isFinite(validToMs) && nowMs < validToMs && (!Number.isFinite(validFromMs) || nowMs >= validFromMs);

  return {
    sslValid: Boolean(authorized) && inValidityWindow,
    sslIssuer: sslIssuer ? String(sslIssuer).trim() : null,
    sslDaysRemaining: daysRemaining,
    sslValidTo: Number.isFinite(validToMs) ? new Date(validToMs).toISOString() : null,
    sslProtocol: protocol || null
  };
}

async function inspectTls(hostname, { port = 443, allowLocalhost = false, lookupFn = dns.lookup } = {}) {
  try {
    await assertPublicHost(hostname, allowLocalhost, lookupFn);
  } catch {
    return {
      sslValid: false,
      sslIssuer: null,
      sslDaysRemaining: null,
      sslValidTo: null,
      sslProtocol: null
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result, socket) => {
      if (settled) return;
      settled = true;
      if (socket && !socket.destroyed) {
        try {
          socket.destroy();
        } catch {
          // Ignore
        }
      }
      resolve(result);
    };

    const empty = {
      sslValid: false,
      sslIssuer: null,
      sslDaysRemaining: null,
      sslValidTo: null,
      sslProtocol: null
    };

    let socket;
    try {
      socket = tls.connect({
        host: hostname,
        port,
        servername: net.isIP(hostname) ? undefined : hostname,
        rejectUnauthorized: false,
        timeout: TLS_TIMEOUT_MS
      });
    } catch {
      finish(empty, null);
      return;
    }

    const hardTimer = setTimeout(() => finish(empty, socket), TLS_TIMEOUT_MS + 500);
    if (hardTimer.unref) hardTimer.unref();

    socket.once('secureConnect', () => {
      clearTimeout(hardTimer);
      try {
        const cert = socket.getPeerCertificate(false);
        const protocol = typeof socket.getProtocol === 'function' ? socket.getProtocol() : null;
        finish(parseCertificateInfo(cert, socket.authorized, protocol), socket);
      } catch {
        finish(empty, socket);
      }
    });

    socket.once('timeout', () => {
      clearTimeout(hardTimer);
      finish(empty, socket);
    });

    socket.once('error', () => {
      clearTimeout(hardTimer);
      finish(empty, socket);
    });
  });
}

// ---------------------------------------------------------------------------
// 5. HTTP Security Headers Scoring (0–100)
// ---------------------------------------------------------------------------

function scoreSecurityHeaders(headers = {}) {
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) {
    h[k.toLowerCase()] = String(v || '');
  }

  const hasHsts = Boolean(h['strict-transport-security'] && /max-age=\d+/i.test(h['strict-transport-security']));
  const hasCsp = Boolean(h['content-security-policy'] && h['content-security-policy'].trim().length > 0);
  const hasFrameProtection = Boolean(
    (h['x-frame-options'] && /(deny|sameorigin)/i.test(h['x-frame-options'])) ||
      (hasCsp && /frame-ancestors/i.test(h['content-security-policy']))
  );
  const hasNoSniff = Boolean(h['x-content-type-options'] && /nosniff/i.test(h['x-content-type-options']));
  const hasReferrerPolicy = Boolean(h['referrer-policy'] && h['referrer-policy'].trim().length > 0);
  const hasPermissionsPolicy = Boolean(
    (h['permissions-policy'] && h['permissions-policy'].trim().length > 0) ||
      (h['feature-policy'] && h['feature-policy'].trim().length > 0)
  );

  let score = 0;
  const missing = [];
  if (hasHsts) score += 25;
  else missing.push('HSTS');
  if (hasCsp) score += 25;
  else missing.push('CSP');
  if (hasFrameProtection) score += 15;
  else missing.push('X-Frame-Options');
  if (hasNoSniff) score += 15;
  else missing.push('X-Content-Type-Options');
  if (hasReferrerPolicy) score += 10;
  else missing.push('Referrer-Policy');
  if (hasPermissionsPolicy) score += 10;
  else missing.push('Permissions-Policy');

  return {
    score,
    missing,
    headers: {
      hsts: hasHsts,
      csp: hasCsp,
      xFrameOptions: hasFrameProtection,
      xContentTypeOptions: hasNoSniff,
      referrerPolicy: hasReferrerPolicy,
      permissionsPolicy: hasPermissionsPolicy
    }
  };
}

// ---------------------------------------------------------------------------
// 6. High-Precision Technology Fingerprinting (65+ Technologies)
// ---------------------------------------------------------------------------

const TECH_RULES = [
  // --- CMS & Site Builders ---
  {
    name: 'WordPress',
    category: 'cms',
    html: [/\/wp-content\//i, /\/wp-includes\//i, /<meta[^>]+name=["']generator["'][^>]+wordpress/i],
    headers: [{ name: 'x-pingback', pattern: /xmlrpc\.php/i }]
  },
  {
    name: 'Shopify',
    category: 'cms',
    html: [/cdn\.shopify\.com/i, /Shopify\.theme\b/i, /shopify-section/i],
    headers: [{ name: 'x-shopify-stage' }, { name: 'x-shopid' }]
  },
  {
    name: 'Webflow',
    category: 'cms',
    html: [
      /assets(?:-global)?\.website-files\.com/i,
      /cdn\.prod\.website-files\.com/i,
      /\bdata-wf-site=/i,
      /<meta[^>]+name=["']generator["'][^>]+webflow/i
    ]
  },
  {
    name: 'Squarespace',
    category: 'cms',
    html: [/static1?\.squarespace\.com/i, /squarespace-cdn\.com/i],
    headers: [{ name: 'server', pattern: /squarespace/i }]
  },
  {
    name: 'Wix',
    category: 'cms',
    html: [/static\.wixstatic\.com/i, /<meta[^>]+name=["']generator["'][^>]+wix\.com/i],
    headers: [{ name: 'x-wix-request-id' }]
  },
  {
    name: 'Framer',
    category: 'cms',
    html: [/framerusercontent\.com/i, /<meta[^>]+name=["']generator["'][^>]+framer/i, /\bdata-framer-appear-id/i]
  },
  {
    name: 'Ghost',
    category: 'cms',
    html: [/<meta[^>]+name=["']generator["'][^>]+ghost/i, /ghost-portal/i, /\/ghost\/api\//i],
    headers: [{ name: 'x-ghost-cache-status' }]
  },
  {
    name: 'Contentful',
    category: 'cms',
    html: [/images\.ctfassets\.net/i, /cdn\.contentful\.com/i]
  },
  {
    name: 'Sanity',
    category: 'cms',
    html: [/cdn\.sanity\.io/i]
  },
  {
    name: 'Drupal',
    category: 'cms',
    html: [/Drupal\.settings/i, /\/sites\/default\/files\//i, /<meta[^>]+name=["']generator["'][^>]+drupal/i],
    headers: [{ name: 'x-drupal-cache' }, { name: 'x-generator', pattern: /drupal/i }]
  },
  {
    name: 'HubSpot CMS',
    category: 'cms',
    html: [/hubspotusercontent\d*\.net/i, /hs-sites\.com/i, /<meta[^>]+name=["']generator["'][^>]+hubspot/i],
    headers: [{ name: 'x-hs-content-group-id' }, { name: 'x-hubspot-correlation-id' }]
  },
  {
    name: 'Super / Notion',
    category: 'cms',
    html: [/super\.so\/assets/i, /notion\.site/i]
  },

  // --- Frontend Frameworks & UI ---
  {
    name: 'Next.js',
    category: 'frontend',
    html: [/\/_next\/static\//i, /id=["']__NEXT_DATA__["']/i, /__next_f\.push/i],
    headers: [{ name: 'x-powered-by', pattern: /next\.js/i }, { name: 'x-nextjs-cache' }]
  },
  {
    name: 'React',
    category: 'frontend',
    html: [/\bdata-reactroot\b/i, /\bdata-reactid\b/i, /react-dom(\.production)?\.min\.js/i, /\/_next\/static\//i, /id=["']___gatsby["']/i]
  },
  {
    name: 'Nuxt.js',
    category: 'frontend',
    html: [/\/_nuxt\//i, /window\.__NUXT__/i, /id=["']__nuxt["']/i],
    headers: [{ name: 'x-powered-by', pattern: /nuxt/i }]
  },
  {
    name: 'Vue.js',
    category: 'frontend',
    html: [/\bdata-v-[0-9a-f]{6,}/i, /vue(\.runtime)?(\.global)?(\.prod)?\.js/i, /\/_nuxt\//i]
  },
  {
    name: 'Angular',
    category: 'frontend',
    html: [/\bng-version=["']\d+/i, /\bng-app\b/i, /angular(\.min)?\.js/i]
  },
  {
    name: 'SvelteKit',
    category: 'frontend',
    html: [/__sveltekit_/i, /\bdata-sveltekit-/i]
  },
  {
    name: 'Astro',
    category: 'frontend',
    html: [/<astro-island\b/i, /\/_astro\//i, /<meta[^>]+name=["']generator["'][^>]+astro/i]
  },
  {
    name: 'Gatsby',
    category: 'frontend',
    html: [/id=["']___gatsby["']/i, /<meta[^>]+name=["']generator["'][^>]+gatsby/i]
  },
  {
    name: 'Remix',
    category: 'frontend',
    html: [/window\.__remixContext/i, /__remixManifest/i]
  },
  {
    name: 'Tailwind CSS',
    category: 'frontend',
    html: [/tailwindcss/i, /--tw-ring-inset|--tw-translate-x|--tw-gradient-from/i]
  },
  {
    name: 'jQuery',
    category: 'frontend',
    html: [/jquery(?:-\d+\.\d+(?:\.\d+)?)?(?:\.slim)?(?:\.min)?\.js/i]
  },
  {
    name: 'Alpine.js',
    category: 'frontend',
    html: [/alpinejs/i, /\bx-data=["']\{/i]
  },

  // --- Cloud, CDN & Hosting ---
  {
    name: 'Cloudflare',
    category: 'cloudCdn',
    headers: [{ name: 'server', pattern: /cloudflare/i }, { name: 'cf-ray' }, { name: 'cf-cache-status' }],
    html: [/challenges\.cloudflare\.com/i, /static\.cloudflareinsights\.com/i]
  },
  {
    name: 'Vercel',
    category: 'cloudCdn',
    headers: [{ name: 'server', pattern: /^vercel$/i }, { name: 'x-vercel-id' }, { name: 'x-vercel-cache' }]
  },
  {
    name: 'Netlify',
    category: 'cloudCdn',
    headers: [{ name: 'server', pattern: /netlify/i }, { name: 'x-nf-request-id' }]
  },
  {
    name: 'AWS CloudFront',
    category: 'cloudCdn',
    headers: [{ name: 'x-amz-cf-id' }, { name: 'x-amz-cf-pop' }, { name: 'via', pattern: /cloudfront/i }]
  },
  {
    name: 'Amazon Web Services',
    category: 'cloudCdn',
    headers: [
      { name: 'x-amzn-requestid' },
      { name: 'x-amz-request-id' },
      { name: 'server', pattern: /amazons3|awselb/i }
    ],
    html: [/\.s3(?:\.[a-z0-9-]+)?\.amazonaws\.com/i]
  },
  {
    name: 'Fastly',
    category: 'cloudCdn',
    headers: [
      { name: 'x-fastly-request-id' },
      { name: 'x-served-by', pattern: /cache-/i },
      { name: 'via', pattern: /varnish/i }
    ]
  },
  {
    name: 'Akamai',
    category: 'cloudCdn',
    headers: [
      { name: 'x-akamai-transformed' },
      { name: 'akamai-grn' },
      { name: 'server', pattern: /akamaighost/i }
    ]
  },
  {
    name: 'Google Cloud',
    category: 'cloudCdn',
    headers: [
      { name: 'server', pattern: /^(gws|google frontend|esf)$/i },
      { name: 'via', pattern: /1\.1 google/i },
      { name: 'x-goog-generation' }
    ],
    html: [/storage\.googleapis\.com/i]
  },
  {
    name: 'Microsoft Azure',
    category: 'cloudCdn',
    headers: [{ name: 'x-azure-ref' }, { name: 'x-ms-request-id' }],
    html: [/\.azureedge\.net/i, /\.blob\.core\.windows\.net/i]
  },
  {
    name: 'Fly.io',
    category: 'cloudCdn',
    headers: [{ name: 'fly-request-id' }, { name: 'server', pattern: /^fly\//i }]
  },
  {
    name: 'Render',
    category: 'cloudCdn',
    headers: [{ name: 'x-render-origin-server' }]
  },
  {
    name: 'Heroku',
    category: 'cloudCdn',
    headers: [{ name: 'via', pattern: /vegur/i }]
  },
  {
    name: 'GitHub Pages',
    category: 'cloudCdn',
    headers: [{ name: 'server', pattern: /^github\.com$/i }, { name: 'x-github-request-id' }]
  },

  // --- Analytics & Product Telemetry ---
  {
    name: 'Google Analytics 4',
    category: 'analytics',
    html: [/googletagmanager\.com\/gtag\/js\?id=G-/i, /gtag\(\s*['"]config['"]\s*,\s*['"]G-[A-Z0-9]+['"]/i]
  },
  {
    name: 'Google Tag Manager',
    category: 'analytics',
    html: [/googletagmanager\.com\/gtm\.js/i, /googletagmanager\.com\/ns\.html\?id=GTM-/i]
  },
  {
    name: 'Segment',
    category: 'analytics',
    html: [/cdn\.segment\.com\/analytics\.js/i, /analytics\.load\(\s*['"][A-Za-z0-9]{16,}['"]/i]
  },
  {
    name: 'PostHog',
    category: 'analytics',
    html: [/(?:us|eu|app)\.i?\.?posthog\.com/i, /posthog\.init\(/i]
  },
  {
    name: 'Mixpanel',
    category: 'analytics',
    html: [/cdn\.mxpnl\.com/i, /api-js\.mixpanel\.com/i, /mixpanel\.init\(/i]
  },
  {
    name: 'Amplitude',
    category: 'analytics',
    html: [/cdn\.amplitude\.com/i, /amplitude\.(?:getInstance|init)\(/i]
  },
  {
    name: 'Plausible',
    category: 'analytics',
    html: [/plausible\.io\/js\//i]
  },
  {
    name: 'Fathom Analytics',
    category: 'analytics',
    html: [/cdn\.usefathom\.com/i]
  },
  {
    name: 'Hotjar',
    category: 'analytics',
    html: [/static\.hotjar\.com/i, /hotjar\.com\/c\/hotjar-/i]
  },
  {
    name: 'Microsoft Clarity',
    category: 'analytics',
    html: [/clarity\.ms\/tag\//i]
  },
  {
    name: 'FullStory',
    category: 'analytics',
    html: [/fullstory\.com\/s\/fs\.js/i, /window\._fs_host/i]
  },
  {
    name: 'Heap',
    category: 'analytics',
    html: [/cdn\.heapanalytics\.com/i, /heap\.load\(/i]
  },
  {
    name: 'Datadog RUM',
    category: 'analytics',
    html: [/browser-intake-datadoghq\.com/i, /datadoghq\.com\/datadog-rum/i, /window\.DD_RUM/i]
  },
  {
    name: 'Sentry',
    category: 'analytics',
    html: [/browser\.sentry-cdn\.com/i, /Sentry\.init\(/i, /js\.sentry-cdn\.com/i]
  },

  // --- CRM, Live Chat & Sales Engagement ---
  {
    name: 'HubSpot',
    category: 'crmChat',
    html: [/js\.hs-scripts\.com/i, /js\.hsforms\.net/i, /js\.hs-analytics\.net/i, /id=["']hs-script-loader["']/i]
  },
  {
    name: 'Intercom',
    category: 'crmChat',
    html: [/widget\.intercom\.io/i, /js\.intercomcdn\.com/i, /Intercom\(\s*['"]boot['"]/i]
  },
  {
    name: 'Drift',
    category: 'crmChat',
    html: [/js\.driftt\.com/i, /drift\.load\(/i]
  },
  {
    name: 'Zendesk',
    category: 'crmChat',
    html: [/static\.zdassets\.com/i, /v2\.zopim\.com/i, /zendesk\.com\/embeddable/i]
  },
  {
    name: 'Crisp',
    category: 'crmChat',
    html: [/client\.crisp\.chat/i, /window\.\$crisp/i]
  },
  {
    name: 'Freshchat / Freshdesk',
    category: 'crmChat',
    html: [/wchat\.freshchat\.com/i, /widget\.freshworks\.com/i]
  },
  {
    name: 'Salesforce / Pardot',
    category: 'crmChat',
    html: [/pi\.pardot\.com/i, /salesforceliveagent\.com/i, /c\.la\d-[a-z0-9-]+\.salesforceliveagent/i]
  },
  {
    name: 'Marketo',
    category: 'crmChat',
    html: [/munchkin\.marketo\.net/i, /MktoForms2/i]
  },
  {
    name: 'Calendly',
    category: 'crmChat',
    html: [/assets\.calendly\.com/i, /calendly\.com\/[a-z0-9_-]+/i]
  },
  {
    name: 'Clearbit',
    category: 'crmChat',
    html: [/tag\.clearbitscripts\.com/i, /reveal\.clearbit\.com/i]
  },
  {
    name: '6sense',
    category: 'crmChat',
    html: [/j\.6sc\.co/i]
  },
  {
    name: 'Qualified',
    category: 'crmChat',
    html: [/js\.qualified\.com/i]
  },
  {
    name: 'Chili Piper',
    category: 'crmChat',
    html: [/js\.chilipiper\.com/i]
  },

  // --- Payments & Billing ---
  {
    name: 'Stripe',
    category: 'payments',
    html: [/js\.stripe\.com/i, /checkout\.stripe\.com/i, /m\.stripe\.network/i, /billing\.stripe\.com/i, /\bpk_live_[A-Za-z0-9]{16,}/]
  },
  {
    name: 'Paddle',
    category: 'payments',
    html: [/cdn\.paddle\.com/i, /Paddle\.(?:Setup|Initialize)\(/i]
  },
  {
    name: 'PayPal',
    category: 'payments',
    html: [/paypal\.com\/sdk\/js/i, /paypalobjects\.com/i]
  },
  {
    name: 'Braintree',
    category: 'payments',
    html: [/js\.braintreegateway\.com/i]
  },
  {
    name: 'Adyen',
    category: 'payments',
    html: [/checkoutshopper-live\.adyen\.com/i]
  },
  {
    name: 'Chargebee',
    category: 'payments',
    html: [/js\.chargebee\.com/i]
  },
  {
    name: 'Lemon Squeezy',
    category: 'payments',
    html: [/assets\.lemonsqueezy\.com/i, /app\.lemonsqueezy\.com\/js/i]
  },

  // --- Marketing Automation, Ad Pixels & Consent ---
  {
    name: 'Klaviyo',
    category: 'marketing',
    html: [/static\.klaviyo\.com/i, /klaviyo\.com\/onsite\/js/i]
  },
  {
    name: 'Mailchimp',
    category: 'marketing',
    html: [/chimpstatic\.com\/mcjs-connected/i, /\.list-manage\.com\/subscribe/i]
  },
  {
    name: 'Meta Pixel',
    category: 'marketing',
    html: [/connect\.facebook\.net\/[a-z_]+\/fbevents\.js/i, /fbq\(\s*['"]init['"]/i]
  },
  {
    name: 'LinkedIn Insight Tag',
    category: 'marketing',
    html: [/snap\.licdn\.com\/li\.lms-analytics\/insight\.min\.js/i, /_linkedin_partner_id/i]
  },
  {
    name: 'Google Ads',
    category: 'marketing',
    html: [/googleadservices\.com\/pagead/i, /gtag\(\s*['"]config['"]\s*,\s*['"]AW-\d+['"]/i]
  },
  {
    name: 'X Pixel',
    category: 'marketing',
    html: [/static\.ads-twitter\.com\/uwt\.js/i]
  },
  {
    name: 'TikTok Pixel',
    category: 'marketing',
    html: [/analytics\.tiktok\.com\/i18n\/pixel/i]
  },
  {
    name: 'Customer.io',
    category: 'marketing',
    html: [/assets\.customer\.io\/assets\/track\.js/i]
  },
  {
    name: 'Braze',
    category: 'marketing',
    html: [/js\.appboycdn\.com/i, /sdk\.[a-z0-9-]+\.braze\.com/i]
  },
  {
    name: 'OneTrust',
    category: 'marketing',
    html: [/cdn\.cookielaw\.org/i, /optanon/i]
  },
  {
    name: 'Cookiebot',
    category: 'marketing',
    html: [/consent\.cookiebot\.com/i]
  }
];

const ATS_RULES = [
  { name: 'Greenhouse', pattern: /(?:job-)?boards\.greenhouse\.io/i },
  { name: 'Lever', pattern: /jobs\.lever\.co/i },
  { name: 'Ashby', pattern: /jobs\.ashbyhq\.com/i },
  { name: 'Workable', pattern: /apply\.workable\.com/i },
  { name: 'BambooHR', pattern: /[a-z0-9-]+\.bamboohr\.com\/(?:careers|jobs)/i },
  { name: 'SmartRecruiters', pattern: /jobs\.smartrecruiters\.com/i },
  { name: 'Recruitee', pattern: /[a-z0-9-]+\.recruitee\.com/i },
  { name: 'Rippling ATS', pattern: /ats\.rippling\.com/i },
  { name: 'Workday', pattern: /\.myworkdayjobs\.com/i }
];

function detectTechnologies({ htmlSources = [], headers = {}, dnsInfo = null, atsPlatform = null } = {}) {
  const byCategory = {
    cms: new Set(),
    frontend: new Set(),
    cloudCdn: new Set(),
    analytics: new Set(),
    crmChat: new Set(),
    payments: new Set(),
    marketing: new Set(),
    emailInfrastructure: new Set(),
    recruitingAts: new Set()
  };

  const combinedHtml = htmlSources.filter(Boolean).join('\n');
  const lowerHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    lowerHeaders[k.toLowerCase()] = String(v || '');
  }

  for (const rule of TECH_RULES) {
    let matched = false;

    if (rule.headers) {
      for (const hRule of rule.headers) {
        const val = lowerHeaders[hRule.name.toLowerCase()];
        if (val !== undefined && val !== '') {
          if (!hRule.pattern || hRule.pattern.test(val)) {
            matched = true;
            break;
          }
        }
      }
    }

    if (!matched && rule.html && combinedHtml) {
      for (const pattern of rule.html) {
        if (pattern.test(combinedHtml)) {
          matched = true;
          break;
        }
      }
    }

    if (matched && byCategory[rule.category]) {
      byCategory[rule.category].add(rule.name);
    }
  }

  // Merge DNS email & TXT signals into technology footprint
  if (dnsInfo) {
    if (dnsInfo.emailProvider && dnsInfo.emailProvider !== 'Custom / Self-Hosted') {
      byCategory.emailInfrastructure.add(dnsInfo.emailProvider);
    }
    for (const sender of dnsInfo.emailSendingServices || []) {
      byCategory.emailInfrastructure.add(sender);
      // Cross-populate CRM/marketing tools verified via SPF
      if (sender === 'HubSpot') byCategory.crmChat.add('HubSpot');
      if (sender === 'Zendesk') byCategory.crmChat.add('Zendesk');
      if (sender === 'Salesforce') byCategory.crmChat.add('Salesforce / Pardot');
      if (sender === 'Klaviyo') byCategory.marketing.add('Klaviyo');
      if (sender === 'Mailchimp') byCategory.marketing.add('Mailchimp');
      if (sender === 'Customer.io') byCategory.marketing.add('Customer.io');
    }
    for (const txtTech of dnsInfo.txtDetectedTech || []) {
      if (txtTech === 'HubSpot') byCategory.crmChat.add('HubSpot');
      if (txtTech === 'Stripe') byCategory.payments.add('Stripe');
      if (txtTech === 'Microsoft 365') byCategory.emailInfrastructure.add('Microsoft 365');
    }
  }

  if (atsPlatform) {
    byCategory.recruitingAts.add(atsPlatform);
  }
  for (const ats of ATS_RULES) {
    if (combinedHtml && ats.pattern.test(combinedHtml)) {
      byCategory.recruitingAts.add(ats.name);
    }
  }

  const normalizedByCategory = {};
  const allTech = new Set();
  for (const [cat, set] of Object.entries(byCategory)) {
    const arr = [...set].sort();
    normalizedByCategory[cat] = arr;
    for (const t of arr) allTech.add(t);
  }

  return {
    detectedTechnologies: [...allTech].sort(),
    technologiesByCategory: normalizedByCategory
  };
}

// ---------------------------------------------------------------------------
// 7. Company Metadata, Public Emails, Social Links & Subpage Signals
// ---------------------------------------------------------------------------

function extractJsonLdObjects(root) {
  const results = [];
  if (!root) return results;
  const scripts = root.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    const raw = (script.text || '').trim();
    if (!raw || raw.length > 200_000) continue;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        results.push(...parsed);
      } else if (parsed && Array.isArray(parsed['@graph'])) {
        results.push(...parsed['@graph']);
      } else if (parsed && typeof parsed === 'object') {
        results.push(parsed);
      }
    } catch {
      // Malformed JSON-LD on third-party sites is common; skip safely
    }
  }
  return results;
}

function cleanText(str, maxLen = 200) {
  if (!str || typeof str !== 'string') return null;
  const cleaned = str.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

function extractCompanyName(root, domain) {
  if (root) {
    const jsonLd = extractJsonLdObjects(root);
    for (const obj of jsonLd) {
      const types = Array.isArray(obj['@type']) ? obj['@type'] : [obj['@type']];
      if (
        types.some((t) => /^(Organization|Corporation|SoftwareApplication|LocalBusiness|WebSite)$/i.test(String(t || ''))) &&
        typeof obj.name === 'string' &&
        obj.name.trim().length >= 2 &&
        obj.name.trim().length <= 80
      ) {
        return cleanText(obj.name, 80);
      }
    }

    const ogSite = root.querySelector('meta[property="og:site_name"]')?.getAttribute('content');
    if (ogSite && ogSite.trim().length >= 2 && ogSite.trim().length <= 80) {
      return cleanText(ogSite, 80);
    }

    const appName = root.querySelector('meta[name="application-name"]')?.getAttribute('content');
    if (appName && appName.trim().length >= 2 && appName.trim().length <= 80) {
      return cleanText(appName, 80);
    }

    const titleRaw = root.querySelector('title')?.text;
    if (titleRaw && titleRaw.trim()) {
      const cleaned = titleRaw.replace(/\s+/g, ' ').trim();
      const parts = cleaned.split(/\s*(?:\||—|–| - |:)\s*/).filter(Boolean);
      const best = parts[0] && parts[0].length <= 60 ? parts[0] : cleaned;
      return cleanText(best, 80);
    }
  }

  const stem = String(domain || '')
    .replace(/^www\./i, '')
    .split('.')[0];
  return stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : domain;
}

function extractDescription(root) {
  if (!root) return null;
  const metaDesc =
    root.querySelector('meta[name="description"]')?.getAttribute('content') ||
    root.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
    root.querySelector('meta[name="twitter:description"]')?.getAttribute('content');
  return cleanText(metaDesc, 260);
}

const IMAGE_OR_ASSET_TLDS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'ico',
  'avif',
  'bmp',
  'tif',
  'tiff',
  'css',
  'js',
  'mjs',
  'map',
  'json',
  'xml',
  'woff',
  'woff2',
  'ttf',
  'eot',
  'otf',
  'mp4',
  'mp3',
  'webm',
  'pdf',
  'zip'
]);

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'domain.com',
  'yourdomain.com',
  'company.com',
  'yourcompany.com',
  'email.com',
  'test.com',
  'localhost',
  'sentry.io',
  'sentry-next.wixpress.com',
  'wixpress.com',
  'w3.org',
  'schema.org',
  'apple.com',
  'google.com',
  'cloudflare.com'
]);

const PREFERRED_EMAIL_PREFIXES = [
  'sales',
  'hello',
  'contact',
  'info',
  'business',
  'partnerships',
  'partner',
  'enterprise',
  'demo',
  'founders',
  'team',
  'press',
  'media',
  'support',
  'help',
  'security',
  'privacy'
];

function isValidPublicEmail(rawEmail, targetDomain = '') {
  if (!rawEmail || typeof rawEmail !== 'string') return false;
  const email = rawEmail.trim().toLowerCase();
  if (email.length < 6 || email.length > 100) return false;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/.test(email)) return false;

  const [local, domainPart] = email.split('@');
  if (!local || !domainPart) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (domainPart.startsWith('-') || domainPart.endsWith('-') || domainPart.includes('..')) return false;

  // Reject retina image filenames like icon@2x.png or hero@3x.webp
  if (/^[0-9]+x\./.test(domainPart)) return false;
  const tld = domainPart.split('.').pop();
  if (!tld || IMAGE_OR_ASSET_TLDS.has(tld)) return false;

  // Reject hex/UUID machine tokens (e.g. Sentry DSNs or bundle hashes)
  if (/^[0-9a-f]{24,}$/.test(local)) return false;
  if (/^(noreply|no-reply|donotreply|do-not-reply|mailer-daemon|postmaster|bounce)$/i.test(local)) {
    return false;
  }

  // Reject dummy/placeholder domains unless the user is literally profiling that domain
  const normalizedTarget = String(targetDomain || '').toLowerCase().replace(/^www\./, '');
  if (IGNORED_EMAIL_DOMAINS.has(domainPart) && domainPart !== normalizedTarget) {
    return false;
  }
  if (/sentry\.io$|wixpress\.com$|ingest\.sentry\.io$/i.test(domainPart)) return false;
  if (/^(yourname|name|user|john\.doe|jane\.doe|placeholder)$/i.test(local)) return false;

  return true;
}

function extractPublicEmails(root, targetDomain = '') {
  const found = new Set();
  if (!root) return [];

  // 1. Explicit mailto: links (highest confidence)
  const links = root.querySelectorAll('a[href]');
  for (const a of links) {
    const href = a.getAttribute('href') || '';
    if (!/^mailto:/i.test(href)) continue;
    const raw = decodeURIComponent(href.replace(/^mailto:/i, '').split('?')[0] || '');
    for (const part of raw.split(/[,;]+/)) {
      const candidate = part.trim().toLowerCase();
      if (isValidPublicEmail(candidate, targetDomain)) {
        found.add(candidate);
      }
    }
  }

  // 2. Visible page text (exclude script/style/noscript/svg to avoid JS bundle false positives)
  const cloned = parseHtml(root.toString());
  for (const noisy of cloned.querySelectorAll('script, style, noscript, svg, template')) {
    noisy.remove();
  }
  const visibleText = cloned.text || '';
  const regex = /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24})\b/g;
  let match;
  while ((match = regex.exec(visibleText)) !== null) {
    const candidate = match[1].toLowerCase();
    if (isValidPublicEmail(candidate, targetDomain)) {
      found.add(candidate);
    }
  }

  return sortPublicEmails([...found], targetDomain);
}

function sortPublicEmails(emails = [], targetDomain = '') {
  const normalizedTarget = String(targetDomain || '').toLowerCase().replace(/^www\./, '');
  const scoreEmail = (email) => {
    const [local, dom] = email.split('@');
    let score = 0;
    if (normalizedTarget && (dom === normalizedTarget || dom.endsWith(`.${normalizedTarget}`))) {
      score += 50;
    }
    const idx = PREFERRED_EMAIL_PREFIXES.indexOf(local);
    if (idx !== -1) {
      score += 40 - idx;
    }
    return score;
  };

  return [...new Set(emails)].sort((a, b) => scoreEmail(b) - scoreEmail(a) || a.localeCompare(b)).slice(0, 12);
}

function extractSocialLinks(root) {
  const socials = {
    linkedin: null,
    x: null,
    github: null,
    youtube: null
  };
  if (!root) return socials;

  const candidateUrls = [];
  for (const a of root.querySelectorAll('a[href]')) {
    const href = (a.getAttribute('href') || '').trim();
    if (/^https?:\/\//i.test(href)) candidateUrls.push(href);
  }
  for (const obj of extractJsonLdObjects(root)) {
    const sameAs = obj.sameAs;
    if (typeof sameAs === 'string') candidateUrls.push(sameAs);
    else if (Array.isArray(sameAs)) {
      for (const s of sameAs) {
        if (typeof s === 'string') candidateUrls.push(s);
      }
    }
  }

  for (const rawUrl of candidateUrls) {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '');
    if (!pathname || pathname === '/') continue;

    if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
      if (/^\/(company|school|showcase)\/[^/]+/i.test(pathname)) {
        if (!socials.linkedin || !/\/company\//i.test(socials.linkedin)) {
          socials.linkedin = `https://www.linkedin.com${pathname}`;
        }
      } else if (/^\/in\/[^/]+/i.test(pathname) && !socials.linkedin) {
        socials.linkedin = `https://www.linkedin.com${pathname}`;
      }
    } else if (host === 'x.com' || host === 'twitter.com') {
      if (!/^\/(intent|share|home|search|hashtag|i\/)/i.test(pathname) && !socials.x) {
        const handle = pathname.split('/')[1];
        if (handle && /^[a-z0-9_]{1,30}$/i.test(handle)) {
          socials.x = `https://x.com/${handle}`;
        }
      }
    } else if (host === 'github.com') {
      const seg = pathname.split('/')[1];
      if (seg && !/^(features|pricing|enterprise|login|signup|about|orgs)$/i.test(seg) && !socials.github) {
        socials.github = `https://github.com/${seg}`;
      }
    } else if (host === 'youtube.com' || host === 'youtu.be') {
      if (/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/i.test(pathname) && !socials.youtube) {
        socials.youtube = `https://www.youtube.com${pathname}`;
      }
    }
  }

  return socials;
}

function mergeSocialLinks(base, extra) {
  return {
    linkedin: base.linkedin || extra.linkedin || null,
    x: base.x || extra.x || null,
    github: base.github || extra.github || null,
    youtube: base.youtube || extra.youtube || null
  };
}

function detectAtsFromUrlOrHtml(str) {
  if (!str) return null;
  for (const rule of ATS_RULES) {
    if (rule.pattern.test(str)) return rule.name;
  }
  return null;
}

function discoverSubpageLinks(root, baseUrl) {
  const result = {
    pricing: null,
    contact: null,
    about: null,
    careers: null,
    externalCareersUrl: null,
    externalAtsPlatform: null
  };
  if (!root || !baseUrl) return result;

  let baseOrigin;
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    return result;
  }

  const anchors = root.querySelectorAll('a[href]');
  for (const a of anchors) {
    const href = (a.getAttribute('href') || '').trim();
    if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) continue;

    let resolved;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }

    const ats = detectAtsFromUrlOrHtml(resolved.href);
    if (ats) {
      result.externalCareersUrl = result.externalCareersUrl || resolved.href;
      result.externalAtsPlatform = result.externalAtsPlatform || ats;
      continue;
    }

    const linkText = (a.text || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const pathLower = resolved.pathname.toLowerCase().replace(/\/+$/, '');
    const sameOrigin = resolved.origin === baseOrigin;

    if (!sameOrigin) {
      // Allow careers.<domain> subdomain links
      const baseHost = new URL(baseUrl).hostname.replace(/^www\./, '');
      if (resolved.hostname.endsWith(`.${baseHost}`) && /^(careers|jobs)\./i.test(resolved.hostname)) {
        result.externalCareersUrl = result.externalCareersUrl || resolved.href;
      }
      continue;
    }

    if (!result.pricing && (/^\/(pricing|plans|billing)(\/|$)/i.test(pathLower) || /^pricing$/i.test(linkText))) {
      result.pricing = resolved.href;
    } else if (
      !result.careers &&
      (/^\/(careers|jobs|work-with-us|join-us|hiring|open-roles)(\/|$)/i.test(pathLower) ||
        /^(careers|jobs|we['’]?re hiring)$/i.test(linkText))
    ) {
      result.careers = resolved.href;
    } else if (
      !result.contact &&
      (/^\/(contact|contact-us|contact-sales|get-in-touch)(\/|$)/i.test(pathLower) ||
        /^contact( us| sales)?$/i.test(linkText))
    ) {
      result.contact = resolved.href;
    } else if (
      !result.about &&
      (/^\/(about|about-us|company|team)(\/|$)/i.test(pathLower) || /^(about|about us|company)$/i.test(linkText))
    ) {
      result.about = resolved.href;
    }
  }

  return result;
}

function isLikelySoft404(fetchRes, root, homepageUrl) {
  if (!fetchRes || !fetchRes.ok || fetchRes.status >= 400) return true;
  if (fetchRes.contentType && !/html|xhtml/i.test(fetchRes.contentType)) return true;
  if (!fetchRes.html || fetchRes.html.trim().length < 120) return true;

  // If subpage redirected straight back to homepage root, it's not a real subpage
  try {
    const finalParsed = new URL(fetchRes.finalUrl);
    const homeParsed = new URL(homepageUrl);
    if (
      finalParsed.origin === homeParsed.origin &&
      (finalParsed.pathname === '/' || finalParsed.pathname === homeParsed.pathname)
    ) {
      return true;
    }
  } catch {
    // Ignore
  }

  const title = (root?.querySelector('title')?.text || '').toLowerCase();
  if (/\b(404|page not found|not found)\b/.test(title)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// 8. Actionable B2B Sales Readiness Signals (AI SDR Pitch Hooks)
// ---------------------------------------------------------------------------

function buildSalesReadinessSignals(profile) {
  const signals = [];

  // 1. Hiring / Growth intent
  if (profile.isHiring) {
    signals.push(
      profile.atsPlatform
        ? `High growth signal: actively hiring via ${profile.atsPlatform}`
        : `Growth signal: active careers page (${profile.careersUrl || '/careers'})`
    );
  }

  // 2. Monetization / GTM motion
  const payments = profile.technologiesByCategory?.payments || [];
  if (profile.hasPricingPage && payments.length > 0) {
    signals.push(`PLG / self-serve motion: public pricing page + ${payments.join(', ')}`);
  } else if (profile.hasPricingPage) {
    signals.push('Self-serve / transparent pricing page detected (PLG motion)');
  } else {
    signals.push('No public /pricing page — likely enterprise / sales-led GTM motion');
  }

  // 3. Deliverability & Email Security hooks
  if (profile.hasMx && !profile.hasDmarc) {
    signals.push('Security/deliverability pitch hook: active MX but missing DMARC record (spoofing risk)');
  } else if (profile.hasDmarc && profile.dmarcPolicy === 'none') {
    signals.push('Email security upgrade hook: DMARC set to monitor-only (p=none)');
  }
  if (profile.hasMx && !profile.hasSpf) {
    signals.push('Outbound deliverability gap: missing SPF record on active email domain');
  }

  // 4. SSL / Web Security hooks
  if (!profile.sslValid) {
    signals.push('Urgent DevOps hook: invalid or missing trusted TLS/SSL certificate');
  } else if (typeof profile.sslDaysRemaining === 'number' && profile.sslDaysRemaining <= 30) {
    signals.push(`SSL renewal hook: TLS certificate expires in ${profile.sslDaysRemaining} days`);
  }

  if (typeof profile.securityHeadersScore === 'number' && profile.securityHeadersScore < 50) {
    const missing = (profile.missingSecurityHeaders || []).slice(0, 3).join(', ');
    signals.push(
      `Web security hardening angle: headers score ${profile.securityHeadersScore}/100${missing ? ` (missing ${missing})` : ''}`
    );
  }

  // 5. CRM / Stack maturity hooks
  const crmChat = profile.technologiesByCategory?.crmChat || [];
  if (crmChat.length > 0) {
    signals.push(`Active revenue stack: ${crmChat.slice(0, 4).join(', ')}`);
  }

  const cms = profile.technologiesByCategory?.cms || [];
  const frontend = profile.technologiesByCategory?.frontend || [];
  if (cms.includes('Shopify')) {
    signals.push('E-commerce storefront on Shopify (DTC / retail stack)');
  } else if (frontend.includes('Next.js') || frontend.includes('React') || frontend.includes('Astro')) {
    signals.push(`Modern JS engineering stack (${frontend.slice(0, 3).join(', ')})`);
  } else if (cms.includes('WordPress') || cms.includes('Webflow')) {
    signals.push(`Marketing-led web stack (${cms.slice(0, 2).join(', ')})`);
  }

  // 6. Email stack summary
  if (profile.emailProvider) {
    const senders = (profile.emailSendingServices || [])
      .filter((s) => s !== profile.emailProvider)
      .slice(0, 3);
    signals.push(
      senders.length > 0
        ? `Email stack: ${profile.emailProvider} + ${senders.join(', ')}`
        : `Corporate email hosted on ${profile.emailProvider}`
    );
  }

  // 7. Direct outreach availability
  if (profile.publicEmails && profile.publicEmails.length > 0) {
    signals.push(`Direct public outreach email(s): ${profile.publicEmails.slice(0, 2).join(', ')}`);
  }

  return signals.slice(0, 8);
}

// ---------------------------------------------------------------------------
// 9. End-to-End Single Domain Profiler
// ---------------------------------------------------------------------------

async function profileDomain(rawDomain, options = {}) {
  const {
    checkSubpages = true,
    allowLocalhost = false,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    fetchImpl = fetch,
    lookupFn = dns.lookup,
    dnsInspector = inspectDns,
    tlsInspector = inspectTls
  } = options;

  const target = normalizeDomainInput(rawDomain, { allowLocalhost });

  // Run DNS, TLS, and Homepage Fetch concurrently!
  const fetchHomepage = async () => {
    try {
      return await safeFetchHtml(target.startUrl, {
        timeoutMs,
        maxBytes: MAX_HOMEPAGE_BYTES,
        allowLocalhost,
        fetchImpl,
        lookupFn
      });
    } catch (httpsErr) {
      // Only fall back to HTTP if user did not explicitly specify https:// and HTTPS connection failed
      // Never fallback on SSRF guard blocks!
      if (!target.hadExplicitScheme && !/SSRF guard/i.test(String(httpsErr.message || ''))) {
        const httpUrl = target.startUrl.replace(/^https:\/\//i, 'http://');
        return safeFetchHtml(httpUrl, {
          timeoutMs,
          maxBytes: MAX_HOMEPAGE_BYTES,
          allowLocalhost,
          fetchImpl,
          lookupFn
        });
      }
      throw httpsErr;
    }
  };

  // Validate host via SSRF guard before launching parallel inspections
  await assertPublicHost(target.hostname, allowLocalhost, lookupFn);

  const useCustomTls = typeof options.tlsInspector === 'function';
  const [homeRes, dnsInfo, tlsInfo] = await Promise.all([
    fetchHomepage(),
    dnsInspector(target.dnsDomain, { allowLocalhost }),
    !useCustomTls && target.protocol === 'http:' && allowLocalhost
      ? Promise.resolve({
          sslValid: false,
          sslIssuer: null,
          sslDaysRemaining: null,
          sslValidTo: null,
          sslProtocol: null
        })
      : tlsInspector(target.hostname, {
          port: target.port ? Number(target.port) : 443,
          allowLocalhost,
          lookupFn
        })
  ]);

  if (!homeRes.ok || !homeRes.html || !homeRes.html.trim()) {
    throw new Error(`Homepage returned unusable response (HTTP ${homeRes.status}).`);
  }

  const homeRoot = parseHtml(homeRes.html);
  const companyName = extractCompanyName(homeRoot, target.domain);
  const description = extractDescription(homeRoot);
  const secScore = scoreSecurityHeaders(homeRes.headers);

  let publicEmails = extractPublicEmails(homeRoot, target.domain);
  let socialLinks = extractSocialLinks(homeRoot);
  const htmlSources = [homeRes.html];

  const discovered = discoverSubpageLinks(homeRoot, homeRes.finalUrl);
  let hasPricingPage = Boolean(discovered.pricing);
  let pricingUrl = discovered.pricing || null;
  let isHiring = Boolean(
    discovered.externalCareersUrl || discovered.externalAtsPlatform || (!checkSubpages && discovered.careers)
  );
  let careersUrl = discovered.externalCareersUrl || discovered.careers || null;
  let atsPlatform = discovered.externalAtsPlatform || detectAtsFromUrlOrHtml(homeRes.html);

  // Optionally inspect up to 4 high-signal subpages concurrently
  if (checkSubpages) {
    const baseOrigin = new URL(homeRes.finalUrl).origin;
    const subpageTargets = [
      { kind: 'pricing', url: discovered.pricing || `${baseOrigin}/pricing` },
      { kind: 'contact', url: discovered.contact || `${baseOrigin}/contact` },
      { kind: 'about', url: discovered.about || `${baseOrigin}/about` },
      {
        kind: 'careers',
        url: discovered.externalCareersUrl ? null : discovered.careers || `${baseOrigin}/careers`
      }
    ].filter((t) => Boolean(t.url));

    const subResults = await Promise.allSettled(
      subpageTargets.map(async (sub) => {
        const res = await safeFetchHtml(sub.url, {
          timeoutMs: SUBPAGE_FETCH_TIMEOUT_MS,
          maxBytes: MAX_SUBPAGE_BYTES,
          allowLocalhost,
          fetchImpl,
          lookupFn
        });
        return { kind: sub.kind, res };
      })
    );

    const emailBag = new Set(publicEmails);

    for (const outcome of subResults) {
      if (outcome.status !== 'fulfilled') continue;
      const { kind, res } = outcome.value;
      const subRoot = parseHtml(res.html || '');
      if (isLikelySoft404(res, subRoot, homeRes.finalUrl)) continue;

      htmlSources.push(res.html);
      for (const e of extractPublicEmails(subRoot, target.domain)) emailBag.add(e);
      socialLinks = mergeSocialLinks(socialLinks, extractSocialLinks(subRoot));

      const subAts = detectAtsFromUrlOrHtml(res.finalUrl) || detectAtsFromUrlOrHtml(res.html);
      if (subAts && !atsPlatform) atsPlatform = subAts;

      if (kind === 'pricing') {
        hasPricingPage = true;
        pricingUrl = res.finalUrl;
      } else if (kind === 'careers') {
        const textLower = (subRoot.text || '').toLowerCase();
        const hiringHint =
          Boolean(subAts) ||
          /\b(open roles|open positions|join our team|we['’]?re hiring|view openings|current openings|careers at|job openings)\b/i.test(
            textLower
          ) ||
          /\/(careers|jobs|hiring)/i.test(new URL(res.finalUrl).pathname);
        if (hiringHint) {
          isHiring = true;
          careersUrl = res.finalUrl;
        }
      }
    }

    publicEmails = sortPublicEmails([...emailBag], target.domain);
  }

  const { detectedTechnologies, technologiesByCategory } = detectTechnologies({
    htmlSources,
    headers: homeRes.headers,
    dnsInfo,
    atsPlatform
  });

  const profile = {
    domain: target.domain,
    url: homeRes.finalUrl,
    status: 'succeeded',
    companyName,
    description,
    detectedTechnologies,
    technologiesByCategory,
    technologyCount: detectedTechnologies.length,
    emailProvider: dnsInfo.emailProvider,
    emailSendingServices: dnsInfo.emailSendingServices,
    hasMx: dnsInfo.hasMx,
    hasSpf: dnsInfo.hasSpf,
    hasDmarc: dnsInfo.hasDmarc,
    dmarcPolicy: dnsInfo.dmarcPolicy,
    mxRecords: dnsInfo.mxRecords,
    sslValid: tlsInfo.sslValid,
    sslIssuer: tlsInfo.sslIssuer,
    sslDaysRemaining: tlsInfo.sslDaysRemaining,
    sslProtocol: tlsInfo.sslProtocol,
    securityHeadersScore: secScore.score,
    securityHeaders: secScore.headers,
    hasPricingPage,
    pricingUrl,
    isHiring,
    careersUrl,
    atsPlatform,
    publicEmails,
    socialLinks,
    salesReadinessSignals: [],
    httpStatus: homeRes.status,
    responseTimeMs: homeRes.responseTimeMs,
    profiledAt: new Date().toISOString(),
    error: null
  };

  profile.salesReadinessSignals = buildSalesReadinessSignals({
    ...profile,
    missingSecurityHeaders: secScore.missing
  });

  return profile;
}

module.exports = {
  isPrivateIp,
  assertPublicHost,
  normalizeDomainInput,
  safeFetchHtml,
  detectEmailProviderFromMx,
  parseSpfAndTxtSignals,
  parseDmarcRecords,
  inspectDns,
  parseCertificateInfo,
  inspectTls,
  scoreSecurityHeaders,
  detectTechnologies,
  isValidPublicEmail,
  extractPublicEmails,
  extractSocialLinks,
  extractCompanyName,
  buildSalesReadinessSignals,
  profileDomain,
  TECH_RULES,
  ATS_RULES
};
