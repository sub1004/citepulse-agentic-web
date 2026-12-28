const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const os = require('node:os');

// Isolate test SQLite DB & configure test secrets before importing app modules
process.env.CITEPULSE_DB_PATH = path.join(os.tmpdir(), `citepulse-autonomous-test-${Date.now()}.sqlite`);
process.env.ADMIN_STATS_KEY = 'test-secret-stats-key';
process.env.LEMONSQUEEZY_WEBHOOK_SECRET = 'whsec_test_12345';
process.env.LEMONSQUEEZY_STORE_ID = '123';
process.env.LEMONSQUEEZY_VARIANT_ID = '456';
delete process.env.LEMONSQUEEZY_API_KEY;
delete process.env.SITE_ORIGIN;
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEMO_UNLOCK = 'true';

const { parseRobotsTxt, evaluateAiCrawlerMatrix } = require('../src/robots-parser');
const { isPrivateIp, assertPublicHost } = require('../src/crawler');
const { createPendingUnlock } = require('../src/db');
const { createAppServer } = require('../src/server');

test('Production blocks demos and registration only creates a missing live webhook once', async (t) => {
  const {connect} = require('../scripts/connect-payments');
  const {getPricingConfig, createLemonSqueezyCheckout} = require('../src/monetization');
  const previous = {...process.env};
  t.after(() => {
    for (const k of ['NODE_ENV','LEMONSQUEEZY_API_KEY','SITE_ORIGIN','UNLOCK_PRICE_USD']) {
      if (previous[k] === undefined) delete process.env[k];
      else process.env[k] = previous[k];
    }
  });
  process.env.NODE_ENV = 'production';
  assert.equal(getPricingConfig().allowDemoUnlock, false);
  await assert.rejects(connect(), /Missing HTTPS/);
  process.env.LEMONSQUEEZY_API_KEY = 'testing-only';
  process.env.SITE_ORIGIN = 'https://shop.example.com';
  process.env.UNLOCK_PRICE_USD = '14';
  const hooks = [];
  const request = async (url, options) => {
    const {origin,pathname} = new URL(url);
    if (origin === process.env.SITE_ORIGIN) {
      assert.equal(options.headers?.Authorization, undefined);
      return Response.json(pathname === '/api/health'
        ? {service:'CitePulse AEO', checkout:'configured'} : {ignored:true});
    }
    assert.equal(origin,'https://api.lemonsqueezy.com');
    const result = attributes => Response.json({data:{attributes}});
    if (pathname === '/v1/stores/123') return result({currency:'USD'});
    if (pathname === '/v1/variants/456') return result({test_mode:false,is_subscription:false,price:1400,product_id:9});
    if (pathname === '/v1/products/9') return result({test_mode:false,store_id:123,status:'published'});
    if (pathname === '/v1/checkouts') {
      const fields = JSON.parse(options.body).data.attributes;
      assert.equal(fields.custom_price,1400);
      assert.equal(fields.test_mode,false);
      assert.deepEqual(fields.product_options.enabled_variants,[456]);
      assert.ok(fields.product_options.redirect_url.startsWith(process.env.SITE_ORIGIN + '/score/'));
      return result({test_mode:false,url:'https://shop.example.com/checkout'});
    }
    assert.equal(pathname,'/v1/webhooks');
    if (options.method === 'GET') return Response.json({data:hooks});
    const {secret,...settings} = JSON.parse(options.body).data.attributes;
    assert.equal(secret,process.env.LEMONSQUEEZY_WEBHOOK_SECRET);
    assert.deepEqual(settings.events,['order_created','order_refunded']);
    hooks.push({attributes:{...settings,store_id:123}});
    return Response.json({data:hooks[0]});
  };
  await assert.rejects(connect({request}), /No live webhook/);
  await connect({register:true,request});
  await connect({register:true,request});
  assert.equal(hooks.length,1);
  t.mock.method(globalThis, 'fetch', request);
  const session = await createLemonSqueezyCheckout({token:'test',hostname:'example.com'});
  assert.equal(session.checkoutUrl, 'https://shop.example.com/checkout');
});

test('RFC 9309 robots.txt parser separates AI search bots from training scrapers', () => {
  const sampleRobots = `
    User-agent: *
    Disallow: /admin

    User-agent: OAI-SearchBot
    Allow: /

    User-agent: PerplexityBot
    Disallow: /

    User-agent: GPTBot
    Disallow: /

    Sitemap: https://acme.test/sitemap.xml
  `;

  const parsed = parseRobotsTxt(sampleRobots);
  assert.equal(parsed.exists, true);
  assert.deepEqual(parsed.sitemaps, ['https://acme.test/sitemap.xml']);

  const matrix = evaluateAiCrawlerMatrix(sampleRobots, true, '/pricing');
  const oai = matrix.matrix.find((b) => b.agent === 'OAI-SearchBot');
  const pplx = matrix.matrix.find((b) => b.agent === 'PerplexityBot');
  const gpt = matrix.matrix.find((b) => b.agent === 'GPTBot');

  assert.equal(oai.allowed, true);
  assert.equal(oai.mode, 'explicit_allow');
  assert.equal(pplx.allowed, false);
  assert.equal(pplx.mode, 'explicit_block');
  assert.equal(gpt.allowed, false);
  assert.ok(matrix.summary.blockedCriticalSearch.includes('PerplexityBot'));
});

test('SSRF guard blocks private, loopback, and metadata IPs', async () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.8'), true);
  assert.equal(isPrivateIp('192.168.1.25'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('8.8.8.8'), false);

  await assert.rejects(() => assertPublicHost('localhost', false));
  await assert.rejects(() => assertPublicHost('169.254.169.254', false));
});

test('Autonomous pSEO engine: audits, redacts paywall, renders SSR pages/badges/sitemap, verifies Lemon Squeezy webhook & tracks affiliates', async (t) => {
  const poorSite = http.createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nDisallow: /\n');
    }
    if (req.url === '/llms.txt' || req.url === '/sitemap.xml') {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html><head><title>App</title></head><body><div id="root"></div></body></html>');
  });

  const richSite = http.createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(`
User-agent: *
Allow: /
User-agent: OAI-SearchBot
Allow: /
User-agent: ChatGPT-User
Allow: /
User-agent: PerplexityBot
Allow: /
User-agent: Claude-SearchBot
Allow: /
User-agent: GPTBot
Disallow: /
User-agent: CCBot
Disallow: /
Sitemap: http://localhost/sitemap.xml
      `);
    }
    if (req.url === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      return res.end(`# SuperFlow SaaS\n\n> SuperFlow automates B2B invoice reconciliation in 3 minutes.\n\n## Docs\n- [Quickstart](https://superflow.example/docs): Setup guide\n`);
    }
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end('<?xml version="1.0"?><urlset><url><loc>https://superflow.example/</loc></url></urlset>');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <title>SuperFlow — B2B Invoice Reconciliation SaaS Platform</title>
  <meta name="description" content="SuperFlow automates B2B invoice reconciliation and cuts manual finance hours by 94% for 2,400+ growing companies." />
  <meta property="og:title" content="SuperFlow" />
  <meta property="og:site_name" content="SuperFlow" />
  <link rel="canonical" href="https://superflow.example/" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "name": "SuperFlow",
        "url": "https://superflow.example",
        "sameAs": ["https://github.com/superflow", "https://linkedin.com/company/superflow"]
      },
      {
        "@type": "WebPage",
        "name": "SuperFlow Platform",
        "dateModified": "2026-12-20",
        "speakable": { "@type": "SpeakableSpecification", "cssSelector": ["h1", ".tldr"] }
      },
      {
        "@type": "FAQPage",
        "mainEntity": [
          {
            "@type": "Question",
            "name": "How much does SuperFlow cost?",
            "acceptedAnswer": { "@type": "Answer", "text": "Plans start at $29/month with a 14-day free trial." }
          }
        ]
      }
    ]
  }
  </script>
</head>
<body>
  <main>
    <h1>Automate B2B Invoice Reconciliation in 3 Minutes</h1>
    <p class="tldr">SuperFlow is used by 2,400+ finance teams to cut monthly reconciliation work by 94% with 99.9% accuracy. Updated <time datetime="2026-12-20">2026-12-20</time>.</p>

    <h2>How does SuperFlow work?</h2>
    <p>SuperFlow connects directly to bank feeds and ERP ledgers via API, matching incoming wires against open invoices automatically and alerting teams in Slack within seconds.</p>

    <h2>How much does SuperFlow cost?</h2>
    <p>Starter plans begin at $29/month and Pro plans cost $99/month with unlimited ERP connectors and zero setup fees.</p>

    <ul>
      <li>Setup time: under 3 minutes</li>
      <li>Matching accuracy: 98.4% verified</li>
      <li>Supported banks: 21+ institutions</li>
    </ul>
    <table>
      <tr><th>Plan</th><th>Price</th><th>Volume</th></tr>
      <tr><td>Pro</td><td>$29</td><td>5,000/mo</td></tr>
    </table>
    <a href="/pricing">Pricing</a>
    <a href="/docs/api">API Docs</a>
    <a href="https://github.com/superflow">GitHub</a>
  </main>
</body>
</html>`);
  });

  const appServer = createAppServer({ allowLocalhostCrawl: true, disableRateLimit: true });

  await new Promise((r) => poorSite.listen(0, '127.0.0.1', r));
  await new Promise((r) => richSite.listen(0, '127.0.0.1', r));
  await new Promise((r) => appServer.listen(0, '127.0.0.1', r));

  t.after(() => {
    poorSite.close();
    richSite.close();
    appServer.close();
  });

  const poorUrl = `http://localhost:${poorSite.address().port}`;
  const richUrl = `http://localhost:${richSite.address().port}`;
  const apiBase = `http://127.0.0.1:${appServer.address().port}`;

  // 1. Audit Poor SPA Site — verify realistic projected score & strict server paywall redaction
  const poorResp = await fetch(`${apiBase}/api/audit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: poorUrl })
  });
  assert.equal(poorResp.status, 200);
  const poorData = await poorResp.json();
  assert.ok(poorData.report.overallScore < 30);
  assert.ok(
    poorData.report.projectedScoreAfterFixes <= poorData.report.overallScore + 44,
    'Projected lift should be realistic, not inflated'
  );
  assert.equal(poorData.report.packUnlocked, false);
  assert.ok(poorData.report.generatedPack.jsonLdHtml.includes('locked'));
  assert.ok(Array.isArray(poorData.affiliates) && poorData.affiliates.length === 3);

  // 2. Bundle download MUST be rejected (402 Payment Required) without a paid unlock token
  const lockedBundleResp = await fetch(`${apiBase}/api/reports/${poorData.report.id}/bundle`);
  assert.equal(lockedBundleResp.status, 402);

  // 3. Audit Rich Site
  const richResp = await fetch(`${apiBase}/api/audit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: richUrl })
  });
  assert.equal(richResp.status, 200);
  const richData = await richResp.json();
  assert.ok(richData.report.overallScore >= 85);

  // 4. Verify SSR pSEO Page (/score/localhost), Dynamic Badge (/badge/localhost.svg), /directory, /sitemap.xml, /robots.txt, /llms.txt
  const scoreHtmlResp = await fetch(`${apiBase}/score/localhost`);
  assert.equal(scoreHtmlResp.status, 200);
  const scoreHtml = await scoreHtmlResp.text();
  assert.ok(scoreHtml.includes('application/ld+json'));
  assert.ok(scoreHtml.includes('FAQPage'));
  assert.ok(scoreHtml.includes('rel="canonical"'));
  assert.ok(scoreHtml.includes('PREVIEW MODE'));

  const badgeResp = await fetch(`${apiBase}/badge/localhost.svg`);
  assert.equal(badgeResp.status, 200);
  assert.ok(badgeResp.headers.get('content-type').includes('image/svg+xml'));
  const badgeSvg = await badgeResp.text();
  assert.ok(badgeSvg.includes('<svg') && badgeSvg.includes('AEO Score'));

  const sitemapResp = await fetch(`${apiBase}/sitemap.xml`);
  assert.equal(sitemapResp.status, 200);
  const sitemapXml = await sitemapResp.text();
  assert.ok(sitemapXml.includes('/score/localhost'));

  const llmsResp = await fetch(`${apiBase}/llms.txt`);
  assert.equal(llmsResp.status, 200);
  assert.ok((await llmsResp.text()).includes('# CitePulse AEO'));

  const robotsResp = await fetch(`${apiBase}/robots.txt`);
  assert.equal(robotsResp.status, 200);
  assert.ok((await robotsResp.text()).includes('OAI-SearchBot'));

  const dirResp = await fetch(`${apiBase}/directory`);
  assert.equal(dirResp.status, 200);
  assert.ok((await dirResp.text()).includes('/score/localhost'));

  // 5. Lemon Squeezy Webhook HMAC-SHA256 verification + Full Pack Unlock
  const pending = createPendingUnlock({
    hostname: 'localhost',
    reportId: richData.report.id,
    email: 'buyer@example.com',
    provider: 'lemonsqueezy',
    amountCents: 1400,
    currency: 'USD'
  });

  const webhookPayload = JSON.stringify({
    meta: {
      event_name: 'order_created',
      custom_data: { unlock_token: pending.token, hostname: 'localhost' }
    },
    data: {
      type: 'orders', id: '9991',
      attributes: {
        store_id: 123, first_order_item: {variant_id: 456}, test_mode: false,
        status: 'paid', user_email: 'buyer@example.com', subtotal: 1400, total: 1400, currency: 'USD'
      }
    }
  });

  // Invalid signature -> 401
  const badSigResp = await fetch(`${apiBase}/api/webhooks/lemonsqueezy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-signature': 'deadbeef' },
    body: webhookPayload
  });
  assert.equal(badSigResp.status, 401);

  const postEvent = async (attrs, event = 'order_created', id = '9991') => {
    const data = JSON.parse(webhookPayload);
    Object.assign(data.data.attributes, attrs);
    data.meta.event_name = event;
    data.data.id = id;
    const body = JSON.stringify(data);
    const hash = crypto.createHmac('sha256', process.env.LEMONSQUEEZY_WEBHOOK_SECRET).update(body).digest('hex');
    return fetch(apiBase + '/api/webhooks/lemonsqueezy', {
      method: 'POST', headers: { 'x-signature': hash }, body
    });
  };
  const {getRevenueStats, verifyUnlockToken} = require('../src/db');
  assert.equal((await postEvent({ test_mode: true })).status, 200);
  for (const wrong of [{store_id: 999}, {first_order_item: {variant_id: 22}},
                       {currency:'EUR'}, {subtotal: 1}, {total:0}]) {
    assert.equal((await postEvent(wrong)).status, 422);
  }
  assert.equal(verifyUnlockToken(pending.token, 'localhost'), false);
  assert.equal(getRevenueStats().paidUnlocks, 0);

  // Valid HMAC signature -> 200 and unlocks domain!
  const validSig = crypto
    .createHmac('sha256', process.env.LEMONSQUEEZY_WEBHOOK_SECRET)
    .update(webhookPayload)
    .digest('hex');

  const goodWebhookResp = await fetch(`${apiBase}/api/webhooks/lemonsqueezy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-signature': validSig },
    body: webhookPayload
  });
  assert.equal(goodWebhookResp.status, 200);
  assert.equal((await postEvent({})).status, 200);
  assert.equal((await postEvent({}, 'order_created', '9992')).status, 409);
  assert.equal(getRevenueStats().eventCounts.find(e => e.eventType==='unlock_paid').count, 1);

  // Now bundle download succeeds (200) and contains real valid JSON-LD!
  const unlockedBundleResp = await fetch(
    `${apiBase}/api/reports/${richData.report.id}/bundle?unlock=${encodeURIComponent(pending.token)}`
  );
  assert.equal(unlockedBundleResp.status, 200);
  const bundleText = await unlockedBundleResp.text();
  assert.ok(bundleText.includes('OAI-SearchBot'));
  assert.ok(bundleText.includes('FAQPage'));
  assert.ok(!bundleText.includes('lines locked'));

  // Unlocked SSR page displays UNLOCKED badge
  const unlockedPageResp = await fetch(`${apiBase}/score/localhost?unlock=${encodeURIComponent(pending.token)}`);
  assert.equal(unlockedPageResp.status, 200);
  assert.ok((await unlockedPageResp.text()).includes('✓ UNLOCKED'));

  // 6. Tracked Affiliate Redirect (/go/cloudflare)
  const affResp = await fetch(`${apiBase}/go/cloudflare?host=localhost`, { redirect: 'manual' });
  assert.equal(affResp.status, 302);
  assert.ok(affResp.headers.get('location').includes('cloudflare.com'));

  // 7. Admin Revenue Stats Endpoint (auth check + telemetry verification)
  const unauthStats = await fetch(`${apiBase}/api/stats`);
  assert.equal(unauthStats.status, 401);

  const authStats = await fetch(`${apiBase}/api/stats?key=${process.env.ADMIN_STATS_KEY}`);
  assert.equal(authStats.status, 200);
  const statsJson = await authStats.json();
  assert.ok(statsJson.indexedDomains >= 1);
  assert.equal(statsJson.paidUnlocks, 1);
  assert.equal(statsJson.revenueUsd, 14);
  assert.ok(statsJson.affiliateBreakdown.some((a) => a.partner === 'cloudflare' && a.clicks >= 1));
  assert.equal((await postEvent({refunded_amount: 300}, 'order_refunded')).status, 200);
  assert.equal(getRevenueStats().revenueUsd, 11);
  assert.equal((await postEvent({refunded_amount: 1400, status:'refunded'}, 'order_refunded')).status, 200);
  await postEvent({});
  assert.equal(verifyUnlockToken(pending.token, 'localhost'), false);
  assert.equal(getRevenueStats().revenueUsd, 0);
  assert.equal(getRevenueStats().paidUnlocks, 0);
});

test('Rate limiter throttles excessive audit requests with HTTP 429', async (t) => {
  process.env.RATE_LIMIT_MAX_AUDITS = '5';
  const server = createAppServer({ allowLocalhostCrawl: true, disableRateLimit: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());

  const apiBase = `http://127.0.0.1:${server.address().port}`;
  let got429 = false;
  for (let i = 0; i < 7; i++) {
    const resp = await fetch(`${apiBase}/api/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com', rawHtml: '<html><title>Test</title><body>Hello</body></html>' })
    });
    if (resp.status === 429) {
      got429 = true;
      break;
    }
  }
  assert.equal(got429, true, 'Expected rate limiter to trigger HTTP 429');
});
