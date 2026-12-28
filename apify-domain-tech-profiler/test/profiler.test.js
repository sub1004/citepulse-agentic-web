/**
 * Unit & Offline End-to-End Tests for B2B Domain Tech Stack & Lead Profiler Actor
 *
 * Covers:
 * 1. SSRF Guard (`isPrivateIp`, `assertPublicHost`, and 302 redirect to metadata IP)
 * 2. Technology Fingerprinting (CMS, Frontend, Cloud/CDN, Analytics, CRM/Chat, Payments, Marketing, DNS/ATS)
 * 3. DNS (MX/SPF/DMARC) & TLS Certificate Parsing
 * 4. Security Headers Scoring (0–100)
 * 5. Public Email Extraction & Image/Placeholder Filtering
 * 6. Offline E2E Local Server Run (homepage + /pricing + /careers + /contact + /about + CSV + Markdown outputs)
 * 7. Pay-Per-Event Cap Fairness (`actor-start`, `domain-profiled`, `$0` on failed domains, spending cap stop)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  isPrivateIp,
  assertPublicHost,
  normalizeDomainInput,
  safeFetchHtml,
  detectEmailProviderFromMx,
  parseSpfAndTxtSignals,
  parseDmarcRecords,
  parseCertificateInfo,
  scoreSecurityHeaders,
  detectTechnologies,
  isValidPublicEmail,
  extractPublicEmails,
  extractSocialLinks,
  profileDomain
} = require('../src/profiler');

const {
  executeDomainProfilerRun,
  normalizeDomainBatch,
  buildEnrichedLeadsCsv
} = require('../src/main');

const { createLocalFallbackActor } = require('../src/local-actor-shim');

// ---------------------------------------------------------------------------
// 1. SSRF Protection Tests
// ---------------------------------------------------------------------------

test('SSRF guard blocks RFC1918, loopback, CGNAT, metadata & IPv6 private IPs', () => {
  const blocked = [
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '10.255.0.42',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // AWS/GCP/Azure metadata
    '100.64.0.1', // CGNAT
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe'
  ];

  for (const ip of blocked) {
    assert.equal(isPrivateIp(ip), true, `Expected ${ip} to be blocked as private`);
  }

  const allowed = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '52.84.12.3', '2606:4700:4700::1111'];
  for (const ip of allowed) {
    assert.equal(isPrivateIp(ip), false, `Expected public IP ${ip} to be allowed`);
  }
});

test('assertPublicHost rejects localhost, .internal, metadata hostnames & private DNS resolutions', async () => {
  await assert.rejects(() => assertPublicHost('localhost', false), /SSRF guard blocked/i);
  await assert.rejects(() => assertPublicHost('metadata.google.internal', false), /SSRF guard blocked/i);
  await assert.rejects(() => assertPublicHost('db.corp.local', false), /SSRF guard blocked/i);
  await assert.rejects(() => assertPublicHost('169.254.169.254', false), /SSRF guard blocked/i);

  // Domain resolving to private IP via DNS rebinding
  const fakeLookupPrivate = async () => [{ address: '10.0.4.22', family: 4 }];
  await assert.rejects(
    () => assertPublicHost('rebind.attacker.example', false, fakeLookupPrivate),
    /SSRF guard blocked/i
  );

  // Domain resolving to public IP passes
  const fakeLookupPublic = async () => [{ address: '93.184.216.34', family: 4 }];
  const recs = await assertPublicHost('public.example.com', false, fakeLookupPublic);
  assert.equal(recs[0].address, '93.184.216.34');
});

test('safeFetchHtml blocks HTTP 302 redirect to cloud metadata IP (169.254.169.254)', async () => {
  const fakeLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  let fetchCalls = 0;
  const fakeFetch = async (url) => {
    fetchCalls += 1;
    assert.equal(url, 'https://public.example.com/');
    return {
      status: 302,
      headers: new Headers({ location: 'http://169.254.169.254/latest/meta-data/' }),
      body: null
    };
  };

  await assert.rejects(
    () =>
      safeFetchHtml('https://public.example.com/', {
        allowLocalhost: false,
        fetchImpl: fakeFetch,
        lookupFn: fakeLookup
      }),
    /SSRF guard blocked/i
  );
  assert.equal(fetchCalls, 1, 'Must block redirect BEFORE fetching metadata IP');
});

// ---------------------------------------------------------------------------
// 2. Technology Fingerprinting Tests
// ---------------------------------------------------------------------------

test('detectTechnologies accurately detects multi-category B2B stack from HTML, headers & DNS', () => {
  const sampleHtml = `
    <!doctype html>
    <html>
      <head>
        <script src="https://www.googletagmanager.com/gtag/js?id=G-ABC1234567"></script>
        <script src="https://cdn.segment.com/analytics.js/v1/key/analytics.min.js"></script>
        <script src="https://js.stripe.com/v3/"></script>
        <script src="https://js.hs-scripts.com/123456.js" id="hs-script-loader"></script>
        <script src="https://widget.intercom.io/widget/abc123"></script>
        <script src="https://us.i.posthog.com/static/array.js"></script>
        <link rel="stylesheet" href="/_next/static/css/app.css" />
        <style>:root { --tw-ring-inset: ; }</style>
      </head>
      <body>
        <script id="__NEXT_DATA__" type="application/json">{}</script>
        <a href="https://jobs.ashbyhq.com/acme">Careers</a>
      </body>
    </html>
  `;

  const headers = {
    server: 'Vercel',
    'x-vercel-id': 'iad1::abc',
    'cf-ray': '8899aabbccdd-IAD'
  };

  const dnsInfo = {
    emailProvider: 'Google Workspace',
    emailSendingServices: ['Google Workspace', 'SendGrid', 'Resend'],
    txtDetectedTech: ['HubSpot']
  };

  const { detectedTechnologies, technologiesByCategory } = detectTechnologies({
    htmlSources: [sampleHtml],
    headers,
    dnsInfo,
    atsPlatform: 'Ashby'
  });

  for (const expected of [
    'Next.js',
    'React',
    'Tailwind CSS',
    'Vercel',
    'Cloudflare',
    'Google Analytics 4',
    'Segment',
    'PostHog',
    'Stripe',
    'HubSpot',
    'Intercom',
    'Google Workspace',
    'SendGrid',
    'Resend',
    'Ashby'
  ]) {
    assert.ok(detectedTechnologies.includes(expected), `Expected ${expected} in detectedTechnologies`);
  }

  assert.ok(technologiesByCategory.payments.includes('Stripe'));
  assert.ok(technologiesByCategory.crmChat.includes('Intercom'));
  assert.ok(technologiesByCategory.emailInfrastructure.includes('SendGrid'));
  assert.ok(technologiesByCategory.recruitingAts.includes('Ashby'));
});

// ---------------------------------------------------------------------------
// 3. DNS (MX/SPF/DMARC) & TLS Parsing Tests
// ---------------------------------------------------------------------------

test('DNS parsers identify email provider, SPF sending services, TXT tech & DMARC policy', () => {
  assert.equal(detectEmailProviderFromMx(['aspmx.l.google.com', 'alt1.aspmx.l.google.com']), 'Google Workspace');
  assert.equal(detectEmailProviderFromMx(['acme-com.mail.protection.outlook.com']), 'Microsoft 365');
  assert.equal(detectEmailProviderFromMx(['mxa-001234.gslb.pphosted.com']), 'Proofpoint');
  assert.equal(detectEmailProviderFromMx(['mail.customcorp.io']), 'Custom / Self-Hosted');
  assert.equal(detectEmailProviderFromMx([]), null);

  const spf = parseSpfAndTxtSignals([
    ['v=spf1 include:_spf.google.com include:sendgrid.net include:_spf.hubspotemail.net ~all'],
    ['stripe-verification=abc123456'],
    ['hubspot-developer-verification=xyz']
  ]);
  assert.equal(spf.hasSpf, true);
  assert.ok(spf.emailSendingServices.includes('Google Workspace'));
  assert.ok(spf.emailSendingServices.includes('SendGrid'));
  assert.ok(spf.emailSendingServices.includes('HubSpot'));
  assert.ok(spf.txtDetectedTech.includes('Stripe'));

  const dmarcReject = parseDmarcRecords([['v=DMARC1; p=reject; rua=mailto:dmarc@acme.com']]);
  assert.equal(dmarcReject.hasDmarc, true);
  assert.equal(dmarcReject.dmarcPolicy, 'reject');

  const dmarcNone = parseDmarcRecords([['v=DMARC1; p=none; sp=none']]);
  assert.equal(dmarcNone.hasDmarc, true);
  assert.equal(dmarcNone.dmarcPolicy, 'none');

  const dmarcMissing = parseDmarcRecords([['unrelated txt record']]);
  assert.equal(dmarcMissing.hasDmarc, false);
  assert.equal(dmarcMissing.dmarcPolicy, null);
});

test('parseCertificateInfo computes SSL validity, issuer and days remaining accurately', () => {
  const fixedNow = Date.parse('2026-06-01T00:00:00Z');
  const cert = {
    issuer: { O: "Let's Encrypt", CN: 'R11' },
    valid_from: 'May 01 00:00:00 2026 GMT',
    valid_to: 'Jul 31 00:00:00 2026 GMT'
  };

  const valid = parseCertificateInfo(cert, true, 'TLSv1.3', fixedNow);
  assert.equal(valid.sslValid, true);
  assert.equal(valid.sslIssuer, "Let's Encrypt");
  assert.equal(valid.sslDaysRemaining, 60);
  assert.equal(valid.sslProtocol, 'TLSv1.3');

  const expired = parseCertificateInfo(
    { ...cert, valid_to: 'May 15 00:00:00 2026 GMT' },
    true,
    'TLSv1.3',
    fixedNow
  );
  assert.equal(expired.sslValid, false);
  assert.ok(expired.sslDaysRemaining < 0);

  const untrusted = parseCertificateInfo(cert, false, 'TLSv1.3', fixedNow);
  assert.equal(untrusted.sslValid, false);
});

// ---------------------------------------------------------------------------
// 4. Security Headers & Email Filtering Tests
// ---------------------------------------------------------------------------

test('scoreSecurityHeaders scores all 6 security headers out of 100', () => {
  const full = scoreSecurityHeaders({
    'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
    'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=()'
  });
  assert.equal(full.score, 100);
  assert.equal(full.missing.length, 0);

  const weak = scoreSecurityHeaders({
    'x-content-type-options': 'nosniff'
  });
  assert.equal(weak.score, 15);
  assert.ok(weak.missing.includes('HSTS'));
  assert.ok(weak.missing.includes('CSP'));
});

test('Public email extraction filters out image filenames, placeholders & noreply addresses', () => {
  assert.equal(isValidPublicEmail('sales@acme.io', 'acme.io'), true);
  assert.equal(isValidPublicEmail('hello@acme.io', 'acme.io'), true);
  assert.equal(isValidPublicEmail('hero-banner@2x.png', 'acme.io'), false);
  assert.equal(isValidPublicEmail('logo@3x.webp', 'acme.io'), false);
  assert.equal(isValidPublicEmail('icon@2x.svg', 'acme.io'), false);
  assert.equal(isValidPublicEmail('noreply@acme.io', 'acme.io'), false);
  assert.equal(isValidPublicEmail('user@example.com', 'acme.io'), false);
  assert.equal(isValidPublicEmail('abc1234567890abcdef1234567890@o123.ingest.sentry.io', 'acme.io'), false);

  const { parse } = require('node-html-parser');
  const root = parse(`
    <html><body>
      <img src="hero@2x.png" alt="banner@2x.jpg" />
      <script>const dsn = "1234567890abcdef1234567890abcdef@sentry.io";</script>
      <p>Reach us at support@acme.io or <a href="mailto:sales@acme.io?subject=Demo">Email Sales</a></p>
      <p>Do not email noreply@acme.io or test@example.com</p>
      <a href="https://www.linkedin.com/company/acme-corp/">LinkedIn</a>
      <a href="https://x.com/acmecorp">X</a>
      <a href="https://github.com/acmecorp">GitHub</a>
    </body></html>
  `);

  const emails = extractPublicEmails(root, 'acme.io');
  assert.deepEqual(emails, ['sales@acme.io', 'support@acme.io']);

  const socials = extractSocialLinks(root);
  assert.equal(socials.linkedin, 'https://www.linkedin.com/company/acme-corp');
  assert.equal(socials.x, 'https://x.com/acmecorp');
  assert.equal(socials.github, 'https://github.com/acmecorp');
  assert.equal(socials.youtube, null);
});

// ---------------------------------------------------------------------------
// 5. Normalization & Deduplication Tests
// ---------------------------------------------------------------------------

test('normalizeDomainBatch deduplicates www/URL variants and preserves invalid entries as errors', () => {
  const tasks = normalizeDomainBatch([
    'stripe.com',
    'https://www.stripe.com/pricing',
    'HTTP://STRIPE.COM/',
    'linear.app',
    'javascript:alert(1)',
    'not-a-domain'
  ]);

  const valid = tasks.filter((t) => t.valid);
  const invalid = tasks.filter((t) => !t.valid);
  assert.equal(valid.length, 2);
  assert.deepEqual(
    valid.map((t) => t.domain),
    ['stripe.com', 'linear.app']
  );
  assert.equal(invalid.length, 2);
});

// ---------------------------------------------------------------------------
// 6. Offline End-to-End Local Server & PPE Billing Fairness Tests
// ---------------------------------------------------------------------------

function startMockProspectServer() {
  const server = http.createServer((req, res) => {
    const commonHeaders = {
      'Content-Type': 'text/html; charset=utf-8',
      Server: 'Vercel',
      'X-Vercel-Id': 'sfo1::test',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    };

    if (req.url === '/' || req.url === '') {
      res.writeHead(200, commonHeaders);
      res.end(`<!doctype html><html><head>
        <title>OrbitFlow — Automated Revenue Ops</title>
        <meta name="description" content="OrbitFlow automates B2B revenue pipelines." />
        <meta property="og:site_name" content="OrbitFlow" />
        <script src="/_next/static/chunks/main.js"></script>
        <script src="https://www.googletagmanager.com/gtag/js?id=G-9999999999"></script>
      </head><body>
        <nav>
          <a href="/pricing">Pricing</a>
          <a href="/careers">Careers</a>
          <a href="/contact">Contact</a>
          <a href="/about">About</a>
        </nav>
        <main>
          <h1>OrbitFlow</h1>
          <img src="/assets/hero@2x.png" />
        </main>
        <footer>
          <a href="https://www.linkedin.com/company/orbitflow/">LinkedIn</a>
          <a href="https://github.com/orbitflow">GitHub</a>
        </footer>
      </body></html>`);
      return;
    }

    if (req.url === '/pricing') {
      res.writeHead(200, commonHeaders);
      res.end(`<!doctype html><html><head><title>Pricing | OrbitFlow</title>
        <script src="https://js.stripe.com/v3/"></script>
      </head><body><h1>Transparent Plans</h1><p>Starter $49/mo, Enterprise custom.</p></body></html>`);
      return;
    }

    if (req.url === '/careers') {
      res.writeHead(200, commonHeaders);
      res.end(`<!doctype html><html><head><title>Careers | OrbitFlow</title></head><body>
        <h1>Join our team — Open Roles</h1>
        <a href="https://boards.greenhouse.io/orbitflow">View openings on Greenhouse</a>
      </body></html>`);
      return;
    }

    if (req.url === '/contact') {
      res.writeHead(200, commonHeaders);
      res.end(`<!doctype html><html><head><title>Contact | OrbitFlow</title>
        <script src="https://js.hs-scripts.com/987654.js"></script>
      </head><body>
        <h1>Contact Sales</h1>
        <p>Email <a href="mailto:sales@orbitflow.io">sales@orbitflow.io</a> or hello@orbitflow.io</p>
      </body></html>`);
      return;
    }

    if (req.url === '/about') {
      res.writeHead(200, commonHeaders);
      res.end(`<!doctype html><html><head><title>About | OrbitFlow</title></head><body>
        <h1>About OrbitFlow</h1>
        <a href="https://x.com/orbitflow_ai">Follow us on X</a>
      </body></html>`);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('<html><head><title>404 Not Found</title></head><body>Not found</body></html>');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('E2E offline run enriches homepage + subpages and writes CSV, Markdown & Dataset', async () => {
  const { server, baseUrl } = await startMockProspectServer();
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-profiler-e2e-'));

  try {
    const kvDir = path.join(tmpStorage, 'key_value_stores', 'default');
    fs.mkdirSync(kvDir, { recursive: true });
    fs.writeFileSync(
      path.join(kvDir, 'INPUT.json'),
      JSON.stringify({
        domains: [baseUrl, 'invalid-host-without-tld'],
        checkSubpages: true,
        concurrency: 2
      }),
      'utf8'
    );

    const charges = [];
    const baseActor = createLocalFallbackActor(tmpStorage);
    const instrumentedActor = {
      ...baseActor,
      async charge({ eventName, count }) {
        charges.push({ eventName, count });
        return { chargedCount: count, eventChargeLimitReached: false };
      }
    };

    const mockDns = async () => ({
      hasMx: true,
      mxRecords: ['aspmx.l.google.com'],
      emailProvider: 'Google Workspace',
      hasSpf: true,
      spfRecord: 'v=spf1 include:_spf.google.com include:sendgrid.net ~all',
      emailSendingServices: ['Google Workspace', 'SendGrid'],
      txtDetectedTech: [],
      hasDmarc: false,
      dmarcPolicy: null,
      dmarcRecord: null
    });

    const mockTls = async () => ({
      sslValid: true,
      sslIssuer: "Let's Encrypt",
      sslDaysRemaining: 72,
      sslValidTo: '2027-03-01T00:00:00.000Z',
      sslProtocol: 'TLSv1.3'
    });

    const runResult = await executeDomainProfilerRun(instrumentedActor, {
      allowLocalhost: true,
      dnsInspector: mockDns,
      tlsInspector: mockTls
    });

    assert.equal(runResult.totalDomains, 2);
    assert.equal(runResult.succeededCount, 1);
    assert.equal(runResult.failedCount, 1);

    // Verify PPE fairness: actor-start once, domain-profiled ONCE (0 for invalid/failed domain!)
    assert.deepEqual(charges, [
      { eventName: 'actor-start', count: 1 },
      { eventName: 'domain-profiled', count: 1 }
    ]);

    const okRow = runResult.rows.find((r) => r.status === 'succeeded');
    assert.equal(okRow.companyName, 'OrbitFlow');
    assert.equal(okRow.hasPricingPage, true);
    assert.equal(okRow.isHiring, true);
    assert.equal(okRow.atsPlatform, 'Greenhouse');
    assert.deepEqual(okRow.publicEmails, ['sales@orbitflow.io', 'hello@orbitflow.io']);
    assert.equal(okRow.socialLinks.linkedin, 'https://www.linkedin.com/company/orbitflow');
    assert.equal(okRow.socialLinks.github, 'https://github.com/orbitflow');
    assert.equal(okRow.socialLinks.x, 'https://x.com/orbitflow_ai');
    assert.equal(okRow.securityHeadersScore, 65); // HSTS(25) + X-Frame(15) + nosniff(15) + Referrer(10)
    assert.equal(okRow.emailProvider, 'Google Workspace');
    assert.equal(okRow.hasMx, true);
    assert.equal(okRow.hasSpf, true);
    assert.equal(okRow.hasDmarc, false);
    assert.equal(okRow.sslValid, true);
    assert.equal(okRow.sslIssuer, "Let's Encrypt");
    assert.equal(okRow.sslDaysRemaining, 72);
    assert.ok(okRow.detectedTechnologies.includes('Next.js'));
    assert.ok(okRow.detectedTechnologies.includes('Stripe'));
    assert.ok(okRow.detectedTechnologies.includes('HubSpot'));
    assert.ok(okRow.detectedTechnologies.includes('Vercel'));
    assert.ok(okRow.detectedTechnologies.includes('Greenhouse'));
    assert.ok(okRow.salesReadinessSignals.some((s) => /Greenhouse/i.test(s)));
    assert.ok(okRow.salesReadinessSignals.some((s) => /missing DMARC/i.test(s)));

    // Verify Key-Value Store files exist and contain expected data
    const csvPath = path.join(kvDir, 'ENRICHED_LEADS.csv');
    const summaryPath = path.join(kvDir, 'OUTPUT_SUMMARY.md');
    const metricsPath = path.join(kvDir, 'RUN_METRICS.json');
    assert.ok(fs.existsSync(csvPath), 'ENRICHED_LEADS.csv should be written');
    assert.ok(fs.existsSync(summaryPath), 'OUTPUT_SUMMARY.md should be written');
    assert.ok(fs.existsSync(metricsPath), 'RUN_METRICS.json should be written');

    const csvText = fs.readFileSync(csvPath, 'utf8');
    assert.ok(csvText.includes('OrbitFlow'));
    assert.ok(csvText.includes('sales@orbitflow.io'));
    assert.ok(csvText.includes('Greenhouse'));
  } finally {
    server.close();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

test('PPE spending cap halts batch cleanly without over-charging', async () => {
  const { server: s1, baseUrl: u1 } = await startMockProspectServer();
  const { server: s2, baseUrl: u2 } = await startMockProspectServer();
  const { server: s3, baseUrl: u3 } = await startMockProspectServer();
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-profiler-cap-'));

  try {
    const kvDir = path.join(tmpStorage, 'key_value_stores', 'default');
    fs.mkdirSync(kvDir, { recursive: true });
    fs.writeFileSync(
      path.join(kvDir, 'INPUT.json'),
      JSON.stringify({
        domains: [u1, u2, u3],
        checkSubpages: false,
        concurrency: 1
      }),
      'utf8'
    );

    let domainCharges = 0;
    const baseActor = createLocalFallbackActor(tmpStorage);
    const cappedActor = {
      ...baseActor,
      async charge({ eventName, count }) {
        if (eventName === 'actor-start') {
          return { chargedCount: 1, eventChargeLimitReached: false };
        }
        domainCharges += 1;
        // Simulate Apify spending cap reached right after 1st domain!
        return { chargedCount: count, eventChargeLimitReached: domainCharges >= 1 };
      }
    };

    const runResult = await executeDomainProfilerRun(cappedActor, {
      allowLocalhost: true
    });

    assert.equal(domainCharges, 1, 'Should stop immediately once eventChargeLimitReached is true');
    assert.equal(runResult.succeededCount, 1);
    assert.equal(runResult.billingTelemetry.chargeLimitReached, true);
  } finally {
    s1.close();
    s2.close();
    s3.close();
    fs.rmSync(tmpStorage, { recursive: true, force: true });
  }
});

test('CSV export neutralizes spreadsheet formula injection', () => {
  const csv = buildEnrichedLeadsCsv([
    {
      domain: 'evil.example',
      status: 'succeeded',
      companyName: '=HYPERLINK("http://evil")',
      detectedTechnologies: ['React'],
      emailProvider: null,
      emailSendingServices: [],
      hasMx: false,
      hasSpf: false,
      hasDmarc: false,
      dmarcPolicy: null,
      sslValid: true,
      sslIssuer: "Let's Encrypt",
      sslDaysRemaining: 45,
      securityHeadersScore: 50,
      hasPricingPage: false,
      isHiring: false,
      atsPlatform: null,
      publicEmails: [],
      socialLinks: {},
      salesReadinessSignals: [],
      url: 'https://evil.example/',
      error: null
    }
  ]);

  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil"")"'), 'Formula cells should be safely escaped');
});
