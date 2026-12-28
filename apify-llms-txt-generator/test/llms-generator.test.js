const test = require('node:test');

test('Unbilled and offline SDK responses do not count as charges', async () => {
  const { safeCharge } = require('../src/main');
  for (const reply of [undefined, {}, { chargedCount: 0 }, { chargedCount: 0, eventChargeLimitReached: true }]) {
    const result = await safeCharge({ charge: async () => reply }, 'unit-test');
    assert.equal(result.charged, false);
    assert.equal(result.limitReached, Boolean(reply?.eventChargeLimitReached));
  }
});
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { extractPageContent, classifyPageCategory } = require('../src/markdown-converter');
const { isPrivateIp, assertPublicHost, parseSitemapXml } = require('../src/site-crawler');
const { createLocalFallbackActor } = require('../src/local-actor-shim');
const { executeLlmsGeneratorRun, normalizeDomainTasks } = require('../src/main');

test('Apify Store .actor schemas, Pay-Per-Event pricing & Dockerfile integrity', () => {
  const actorRoot = path.resolve(__dirname, '..');

  const actorJson = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'actor.json'), 'utf8')
  );
  assert.equal(actorJson.actorSpecification, 1);
  assert.equal(actorJson.name, 'llms-txt-gen');
  assert.equal(actorJson.input, './input_schema.json');
  assert.equal(actorJson.output, './output_schema.json');
  assert.equal(actorJson.storages.dataset, './dataset_schema.json');
  assert.ok(fs.existsSync(path.resolve(actorRoot, '.actor', actorJson.dockerfile)));
  assert.ok(fs.existsSync(path.resolve(actorRoot, '.actor', actorJson.readme)));

  const dockerfileSrc = fs.readFileSync(path.join(actorRoot, 'Dockerfile'), 'utf8');
  assert.ok(dockerfileSrc.includes('FROM apify/actor-node:22'));

  const inputSchema = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'input_schema.json'), 'utf8')
  );
  assert.equal(inputSchema.schemaVersion, 1);
  assert.equal(inputSchema.properties.maxPages.default, 25);
  assert.equal(inputSchema.properties.maxPages.maximum, 200);
  assert.equal(inputSchema.properties.concurrency.default, 4);
  assert.equal(inputSchema.properties.includeFullTxt.default, true);

  const datasetSchema = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'dataset_schema.json'), 'utf8')
  );
  assert.equal(datasetSchema.actorSpecification, 1);
  for (const col of [
    'hostname',
    'status',
    'brandName',
    'pagesCrawled',
    'sitemapUrlsDiscovered',
    'totalWords',
    'estimatedTokens',
    'existingLlmsTxtFound'
  ]) {
    assert.ok(
      datasetSchema.views.overview.transformation.fields.includes(col),
      `Missing overview column ${col}`
    );
  }

  const outputSchema = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'output_schema.json'), 'utf8')
  );
  assert.equal(outputSchema.actorOutputSchemaVersion, 1);
  assert.ok(outputSchema.properties.llmsTxt);
  assert.ok(outputSchema.properties.llmsFullTxt);
  assert.ok(outputSchema.properties.llmsBundleZip);

  const ppeSpec = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'pay_per_event.json'), 'utf8')
  );
  assert.equal(ppeSpec.pricingModel, 'PAY_PER_EVENT');
  const pageEvent = ppeSpec.recommendedStoreEvents.find((e) => e.eventName === 'page-crawled');
  const packEvent = ppeSpec.recommendedStoreEvents.find(
    (e) => e.eventName === 'llms-pack-generated'
  );
  assert.ok(pageEvent && pageEvent.eventPriceUsd === 0.0008);
  assert.ok(packEvent && packEvent.eventPriceUsd === 0.005);
});

test('SSRF guards block private IPs & localhost unless explicitly enabled for tests', async () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.42'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('192.168.1.10'), true);
  assert.equal(isPrivateIp('172.20.0.1'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('8.8.8.8'), false);

  await assert.rejects(() => assertPublicHost('localhost', false), /Private or local/);
  await assert.rejects(() => assertPublicHost('127.0.0.1', false), /Private IP/);
  await assert.rejects(() => assertPublicHost('169.254.169.254', false), /Private IP/);
  await assert.doesNotReject(() => assertPublicHost('127.0.0.1', true));
});

test('Deterministic HTML-to-Markdown converter & section classifier handle tables, code, lists & nav stripping', () => {
  assert.equal(classifyPageCategory('https://acme.dev/'), 'product');
  assert.equal(classifyPageCategory('https://acme.dev/features/branching'), 'product');
  assert.equal(classifyPageCategory('https://acme.dev/docs/quickstart'), 'docs');
  assert.equal(classifyPageCategory('https://docs.acme.dev/'), 'docs');
  assert.equal(classifyPageCategory('https://acme.dev/pricing'), 'pricing');
  assert.equal(classifyPageCategory('https://acme.dev/blog/v2-release'), 'blog');
  assert.equal(classifyPageCategory('https://acme.dev/privacy'), 'optional');

  const sampleHtml = `<!DOCTYPE html>
<html>
<head>
  <title>Quickstart Guide | PulseDB</title>
  <meta property="og:site_name" content="PulseDB" />
  <meta name="description" content="Connect your Node.js app to PulseDB serverless Postgres in 2 minutes." />
</head>
<body>
  <nav><a href="/pricing">Pricing</a><a href="/docs/api">API</a></nav>
  <main>
    <h1>PulseDB Quickstart Guide</h1>
    <p>Install the official client SDK and connect via TLS connection pooling.</p>
    <pre><code class="language-bash">npm install @pulsedb/serverless</code></pre>
    <h2>Supported Regions</h2>
    <table>
      <tr><th>Region</th><th>Latency</th></tr>
      <tr><td>us-east-1</td><td>1.8ms</td></tr>
      <tr><td>eu-central-1</td><td>2.1ms</td></tr>
    </table>
    <ul>
      <li>Zero cold starts
        <ul><li>Sub-millisecond wakeups</li></ul>
      </li>
      <li>Read the <a href="/docs/api">API Reference</a></li>
    </ul>
  </main>
  <footer>Copyright 2026 PulseDB Inc.</footer>
</body>
</html>`;

  const extracted = extractPageContent(sampleHtml, 'https://pulsedb.example/docs/quickstart');
  assert.equal(extracted.brandName, 'PulseDB');
  assert.equal(extracted.title, 'Quickstart Guide');
  assert.equal(extracted.category, 'docs');
  assert.equal(extracted.categoryHeading, 'Docs & Guides');
  assert.ok(extracted.discoveredLinks.some((l) => l.url === 'https://pulsedb.example/pricing'));
  assert.ok(extracted.markdown.includes('# PulseDB Quickstart Guide'));
  assert.ok(extracted.markdown.includes('```bash\nnpm install @pulsedb/serverless\n```'));
  assert.ok(extracted.markdown.includes('| Region | Latency |'));
  assert.ok(extracted.markdown.includes('[API Reference](https://pulsedb.example/docs/api)'));
  assert.equal(extracted.markdown.includes('Copyright 2026 PulseDB Inc.'), false);

  const sm = parseSitemapXml(`<?xml version="1.0"?>
    <sitemapindex><sitemap><loc>https://pulsedb.example/sitemap-docs.xml</loc></sitemap></sitemapindex>
  `);
  assert.deepEqual(sm.childSitemaps, ['https://pulsedb.example/sitemap-docs.xml']);
});

test('End-to-end site-wide crawl via CLI: parses sitemapindex + internal links & generates spec-compliant llms.txt + llms-full.txt + ZIP', async (t) => {
  let serverPort = 0;

  const multiPageSite = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${serverPort}`;

    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`);
    }

    if (req.url === '/llms.txt') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not Found');
    }

    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      return res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <sitemap><loc>${base}/sitemap-core.xml</loc></sitemap>
        </sitemapindex>`);
    }

    if (req.url === '/sitemap-core.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      return res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>${base}/</loc><priority>1.0</priority></url>
          <url><loc>${base}/features</loc><priority>0.9</priority></url>
          <url><loc>${base}/docs/quickstart</loc><priority>0.9</priority></url>
          <url><loc>${base}/pricing</loc><priority>0.8</priority></url>
          <url><loc>${base}/blog/why-rag-matters</loc><priority>0.6</priority></url>
          <url><loc>${base}/privacy</loc><priority>0.2</priority></url>
          <url><loc>${base}/assets/logo.png</loc></url>
        </urlset>`);
    }

    const pages = {
      '/': `<!DOCTYPE html><html><head><title>NovaScale — Serverless Vector Search for AI Teams</title><meta property="og:site_name" content="NovaScale"/><meta name="description" content="NovaScale indexes 100M+ embeddings with sub-5ms p99 latency and zero shard management."/></head><body><nav><a href="/features">Features</a><a href="/docs/quickstart">Docs</a><a href="/docs/api">API Reference</a><a href="/pricing">Pricing</a></nav><main><h1>Serverless Vector Search Built for Production RAG</h1><p>NovaScale delivers sub-5ms hybrid semantic + BM25 search across 100M+ vectors without cluster tuning.</p></main></body></html>`,
      '/features': `<!DOCTYPE html><html><head><title>Platform Features | NovaScale</title><meta name="description" content="Hybrid dense + sparse retrieval, instant namespace cloning, and SOC2 encryption."/></head><body><main><h1>Platform Features</h1><p>Combine dense embeddings with lexical BM25 filters in a single HTTP query.</p></main></body></html>`,
      '/docs/quickstart': `<!DOCTYPE html><html><head><title>Quickstart in 3 Minutes | NovaScale</title><meta name="description" content="Create an index, upsert vectors, and run hybrid search in TypeScript or Python."/></head><body><main><h1>Quickstart in 3 Minutes</h1><p>Install the SDK and query your first namespace.</p><pre><code class="language-ts">import { NovaClient } from '@novascale/sdk';</code></pre><p>Next, explore the <a href="/docs/api">HTTP API Reference</a>.</p></main></body></html>`,
      '/docs/api': `<!DOCTYPE html><html><head><title>HTTP API Reference | NovaScale</title><meta name="description" content="REST endpoints for vector upsert, metadata filtering, and namespace snapshots."/></head><body><main><h1>HTTP API Reference</h1><p>Authenticate requests with Bearer API keys over HTTPS.</p></main></body></html>`,
      '/pricing': `<!DOCTYPE html><html><head><title>Pricing & Plans | NovaScale</title><meta name="description" content="Pay-as-you-go vector storage starting at $0/month for up to 1M dimensions."/></head><body><main><h1>Simple Usage-Based Pricing</h1><table><tr><th>Plan</th><th>Price</th></tr><tr><td>Starter</td><td>$0/mo</td></tr><tr><td>Pro</td><td>$49/mo</td></tr></table></main></body></html>`,
      '/blog/why-rag-matters': `<!DOCTYPE html><html><head><title>Why Clean Markdown Beats Raw HTML in RAG | NovaScale</title><meta name="description" content="Benchmarks showing 38% higher answer recall when stripping DOM boilerplate."/></head><body><main><h1>Why Clean Markdown Beats Raw HTML in RAG</h1><p>Clean Markdown reduces context token waste by over 60% compared to raw DOM dumps.</p></main></body></html>`,
      '/privacy': `<!DOCTYPE html><html><head><title>Privacy Policy | NovaScale</title><meta name="description" content="GDPR data processing terms, SOC2 Type II controls, and cookie policy."/></head><body><main><h1>Privacy Policy</h1><p>Boilerplate legal privacy terms that should stay under Optional in llms.txt.</p></main></body></html>`
    };

    if (pages[req.url]) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(pages[req.url]);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  });

  await new Promise((r) => multiPageSite.listen(0, '127.0.0.1', r));
  serverPort = multiPageSite.address().port;
  t.after(() => multiPageSite.close());

  const targetUrl = `http://127.0.0.1:${serverPort}`;
  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'citepulse-llms-e2e-'));
  const defaultKvDir = path.join(tmpStorage, 'key_value_stores', 'default');
  fs.mkdirSync(defaultKvDir, { recursive: true });

  fs.writeFileSync(
    path.join(defaultKvDir, 'INPUT.json'),
    JSON.stringify({
      urls: [targetUrl, `${targetUrl}/`, 'invalid://bad-domain'],
      maxPages: 25,
      concurrency: 3,
      includeFullTxt: true,
      excludeOptionalFromFullTxt: true
    }),
    'utf8'
  );

  const actorRoot = path.resolve(__dirname, '..');
  const proc = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', 'src/main.js'], {
      cwd: actorRoot,
      env: {
        ...process.env,
        APIFY_LOCAL_STORAGE_DIR: tmpStorage,
        CRAWLEE_STORAGE_DIR: tmpStorage,
        CITEPULSE_ALLOW_LOCALHOST: '1'
      }
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString('utf8')));
    child.stderr.on('data', (d) => (stderr += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });

  assert.equal(proc.status, 0, `Actor CLI exited non-zero:\n${proc.stderr}\n${proc.stdout}`);

  // Verify Dataset items (1 succeeded domain + 1 invalid domain; duplicate root URL deduplicated!)
  const metrics = JSON.parse(fs.readFileSync(path.join(defaultKvDir, 'RUN_METRICS.json'), 'utf8'));
  assert.equal(metrics.billingTelemetry.pagesCharged, 0);
  const datasetDir = path.join(tmpStorage, 'datasets', 'default');
  const itemFiles = fs
    .readdirSync(datasetDir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('__'))
    .sort();
  assert.equal(itemFiles.length, 2);

  const items = itemFiles.map((f) => JSON.parse(fs.readFileSync(path.join(datasetDir, f), 'utf8')));
  const okRow = items.find((i) => i.status === 'succeeded');
  const errRow = items.find((i) => i.status === 'error');

  assert.ok(okRow);
  assert.ok(errRow);
  assert.equal(okRow.brandName, 'NovaScale');
  // 6 sitemap HTML pages + /docs/api discovered via internal navigation link = 7 crawled pages!
  assert.equal(okRow.pagesCrawled, 7);
  assert.equal(okRow.sitemapUrlsDiscovered, 6);
  assert.equal(okRow.existingLlmsTxtFound, false);
  assert.deepEqual(okRow.sectionCounts, {
    product: 2,
    docs: 2,
    pricing: 1,
    blog: 1,
    optional: 1
  });

  // Verify spec-compliant /llms.txt structure
  assert.ok(okRow.llmsTxt.startsWith('# NovaScale\n\n> NovaScale indexes 100M+ embeddings'));
  assert.ok(okRow.llmsTxt.includes('## Product'));
  assert.ok(okRow.llmsTxt.includes('## Docs & Guides'));
  assert.ok(okRow.llmsTxt.includes('## Pricing'));
  assert.ok(okRow.llmsTxt.includes('## Blog & Resources'));
  assert.ok(okRow.llmsTxt.includes('## Optional'));
  assert.ok(okRow.llmsTxt.includes(`[HTTP API Reference](${targetUrl}/docs/api)`));
  assert.ok(okRow.llmsTxt.includes(`[Privacy Policy](${targetUrl}/privacy)`));

  // Verify /llms-full.txt includes clean Markdown & omits Optional boilerplate legal text when configured
  assert.ok(okRow.llmsFullTxt.includes('# NovaScale — Complete Knowledge Base (llms-full.txt)'));
  assert.ok(okRow.llmsFullTxt.includes('## Table of Contents'));
  assert.ok(okRow.llmsFullTxt.includes('| Starter | $0/mo |'));
  assert.ok(okRow.llmsFullTxt.includes("import { NovaClient } from '@novascale/sdk';"));
  assert.equal(
    okRow.llmsFullTxt.includes('Boilerplate legal privacy terms'),
    false,
    'Expected Optional legal text excluded from llms-full.txt when excludeOptionalFromFullTxt=true'
  );

  // Verify Key-Value Store artifacts
  const kvFiles = fs.readdirSync(defaultKvDir);
  const llmsFile = kvFiles.find((f) => f.startsWith('LLMS.txt'));
  const llmsFullFile = kvFiles.find((f) => f.startsWith('LLMS_FULL.txt'));
  const zipFile = kvFiles.find((f) => f.startsWith('LLMS_TXT_BUNDLE.zip'));
  const summaryFile = kvFiles.find((f) => f.startsWith('OUTPUT_SUMMARY.md'));

  assert.ok(llmsFile, 'Expected LLMS.txt in Key-Value Store');
  assert.ok(llmsFullFile, 'Expected LLMS_FULL.txt in Key-Value Store');
  assert.ok(zipFile, 'Expected LLMS_TXT_BUNDLE.zip in Key-Value Store');
  assert.ok(summaryFile, 'Expected OUTPUT_SUMMARY.md in Key-Value Store');

  const zipBuf = fs.readFileSync(path.join(defaultKvDir, zipFile));
  assert.equal(zipBuf.readUInt32LE(0), 0x04034b50, 'Expected valid PKZIP magic header');
  assert.ok(zipBuf.includes(Buffer.from('DEPLOY_GUIDE.md')));
  assert.ok(zipBuf.includes(Buffer.from('llms.txt')));
  assert.ok(zipBuf.includes(Buffer.from('llms-full.txt')));
  assert.ok(zipBuf.includes(Buffer.from('/pages/001-index.md')));
});

test('Pay-Per-Event (Actor.charge) charges per crawled page & halts mid-crawl cleanly on spending cap', async (t) => {
  let port = 0;
  const site = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${port}`;
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end(
        `<urlset><url><loc>${base}/</loc></url><url><loc>${base}/docs</loc></url><url><loc>${base}/pricing</loc></url><url><loc>${base}/blog</loc></url></urlset>`
      );
    }
    if (req.url === '/robots.txt' || req.url === '/llms.txt') {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<!DOCTYPE html><html><head><title>Page ${req.url} | CapTest</title><meta name="description" content="Sample page ${req.url} description for PPE cap verification."/></head><body><main><h1>Page ${req.url}</h1><p>Clean content body for ${req.url}.</p></main></body></html>`
    );
  });

  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  port = site.address().port;
  t.after(() => site.close());

  process.env.CITEPULSE_ALLOW_LOCALHOST = '1';
  const baseUrl = `http://localhost:${port}`;

  const chargeEvents = [];
  const pushedRows = [];
  const kvRecords = new Map();

  const mockActor = {
    async init() {},
    async exit() {},
    async getInput() {
      return {
        urls: ['ftp://unsupported.example', baseUrl],
        maxPages: 10,
        concurrency: 1
      };
    },
    async pushData(row) {
      pushedRows.push(row);
    },
    async setValue(key, val) {
      kvRecords.set(key, val);
    },
    async charge({ eventName, count }) {
      chargeEvents.push({ eventName, count });
      const pagesSoFar = chargeEvents.filter((e) => e.eventName === 'page-crawled').length;
      if (eventName === 'page-crawled' && pagesSoFar >= 2) {
        return { chargedCount: count, eventChargeLimitReached: true };
      }
      return { chargedCount: count, eventChargeLimitReached: false };
    }
  };

  const result = await executeLlmsGeneratorRun(mockActor);

  // Invalid ftp:// URL was NOT charged; baseUrl crawled exactly 2 pages then stopped cleanly on cap!
  assert.deepEqual(chargeEvents, [
    { eventName: 'page-crawled', count: 1 },
    { eventName: 'page-crawled', count: 1 }
  ]);
  assert.equal(result.billingTelemetry.pagesCharged, 2);
  assert.equal(result.billingTelemetry.packsCharged, 0);
  assert.equal(result.billingTelemetry.chargeLimitReached, true);
  assert.equal(result.totalPagesCrawled, 2);
  assert.equal(pushedRows.length, 2);
  assert.ok(kvRecords.get('LLMS.txt').includes('# CapTest'));
  assert.ok(kvRecords.get('OUTPUT_SUMMARY.md').includes('Spending Cap Notice'));
});

test('Offline local fallback Actor shim persists INPUT, Dataset & Key-Value Store cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'citepulse-llms-shim-'));
  const kvDir = path.join(tmpDir, 'key_value_stores', 'default');
  fs.mkdirSync(kvDir, { recursive: true });
  fs.writeFileSync(
    path.join(kvDir, 'INPUT.json'),
    JSON.stringify({ url: 'stripe.com' }),
    'utf8'
  );

  const shim = createLocalFallbackActor(tmpDir);
  await shim.init();
  const input = await shim.getInput();
  assert.equal(input.url, 'stripe.com');

  const tasks = normalizeDomainTasks(['stripe.com', 'https://stripe.com/']);
  assert.equal(tasks.length, 1);

  await shim.pushData({ hostname: 'stripe.com', status: 'succeeded' });
  await shim.setValue('LLMS.txt', '# Stripe\n', { contentType: 'text/markdown; charset=utf-8' });
  const chargeRes = await shim.charge({ eventName: 'page-crawled', count: 1 });
  assert.equal(chargeRes.eventChargeLimitReached, false);
  await shim.exit();

  assert.ok(fs.existsSync(path.join(kvDir, 'LLMS.txt')));
  assert.ok(fs.existsSync(path.join(tmpDir, 'datasets', 'default', '000000001.json')));
});
