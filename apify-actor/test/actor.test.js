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

const { syncEngine, CORE_FILES } = require('../scripts/sync-engine');
const { executeBatchRun, normalizeUrlsBatch } = require('../src/main');

test('Self-contained package & Apify Store .actor schema validation', () => {
  const actorRoot = path.resolve(__dirname, '..');
  const syncRes = syncEngine({ verifyOnly: true });
  assert.deepEqual(syncRes.files, CORE_FILES);

  // Ensure none of the synced engine files require db.js or node:sqlite
  for (const file of CORE_FILES) {
    const src = fs.readFileSync(path.join(actorRoot, 'lib', file), 'utf8');
    assert.equal(/db\.js|require\(['"`]\.\/db['"`]\)|node:sqlite/.test(src), false);
  }

  // Validate .actor JSON configurations
  const actorJson = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'actor.json'), 'utf8')
  );
  assert.equal(actorJson.actorSpecification, 1);
  assert.equal(actorJson.input, './input_schema.json');
  assert.equal(actorJson.output, './output_schema.json');
  assert.equal(actorJson.storages.dataset, './dataset_schema.json');
  assert.ok(fs.existsSync(path.resolve(actorRoot, '.actor', actorJson.dockerfile)));
  assert.ok(fs.existsSync(path.resolve(actorRoot, '.actor', actorJson.readme)));

  const inputSchema = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'input_schema.json'), 'utf8')
  );
  assert.equal(inputSchema.schemaVersion, 1);
  assert.equal(inputSchema.properties.urls.maxItems, 500);
  assert.equal(inputSchema.properties.includeFixPack.default, true);
  assert.equal(inputSchema.properties.concurrency.default, 4);
  assert.ok(inputSchema.properties.competitorUrl);
  assert.ok(inputSchema.properties.sampleQuery);

  const datasetSchema = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'dataset_schema.json'), 'utf8')
  );
  assert.equal(datasetSchema.actorSpecification, 1);
  const overviewFields = datasetSchema.views.overview.transformation.fields;
  for (const requiredCol of [
    'hostname',
    'overallScore',
    'grade',
    'projectedScoreAfterFixes',
    'chatgptScore',
    'perplexityScore',
    'claudeScore',
    'googleAioScore',
    'llmsTxtExists',
    'blockedSearchBots',
    'topFix'
  ]) {
    assert.ok(overviewFields.includes(requiredCol), `Missing dataset column: ${requiredCol}`);
  }

  const outputSchema = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'output_schema.json'), 'utf8')
  );
  assert.equal(outputSchema.actorOutputSchemaVersion, 1);

  const ppeSpec = JSON.parse(
    fs.readFileSync(path.join(actorRoot, '.actor', 'pay_per_event.json'), 'utf8')
  );
  assert.equal(ppeSpec.pricingModel, 'PAY_PER_EVENT');
  assert.ok(ppeSpec.recommendedStoreEvents.some((e) => e.eventName === 'domain-audited'));
});

test('URL normalization deduplicates domains & preserves invalid entries cleanly', () => {
  const tasks = normalizeUrlsBatch([
    'stripe.com',
    'https://stripe.com/',
    'https://linear.app/pricing',
    'not a url',
    'ftp://bad-scheme.example.com'
  ]);
  assert.equal(tasks.length, 4);
  assert.equal(tasks[0].valid, true);
  assert.equal(tasks[0].normalizedUrl, 'https://stripe.com/');
  assert.equal(tasks[1].valid, true);
  assert.equal(tasks[1].normalizedUrl, 'https://linear.app/pricing');
  assert.equal(tasks[2].valid, false);
  assert.equal(tasks[3].valid, false);
});

test('End-to-end Apify CLI / SDK execution: audits batch, compares competitor, writes Dataset, Markdown Summary & ZIP bundle', async (t) => {
  const blockedSpaSite = http.createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: PerplexityBot\nDisallow: /\nUser-agent: OAI-SearchBot\nDisallow: /\n');
    }
    if (req.url === '/llms.txt' || req.url === '/llms-full.txt' || req.url === '/sitemap.xml') {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html><head><title>App</title></head><body><div id="app"></div></body></html>');
  });

  const optimizedSaasSite = http.createServer((req, res) => {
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
Sitemap: http://127.0.0.1/sitemap.xml
      `);
    }
    if (req.url === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      return res.end(
        '# FlowLedger\n\n> Automated treasury & reconciliation API for B2B finance teams.\n\n## Core Docs\n- [API Guide](https://flowledger.example/docs): Quickstart\n'
      );
    }
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end('<?xml version="1.0"?><urlset><url><loc>https://flowledger.example/</loc></url></urlset>');
    }
    if (req.url === '/llms-full.txt') {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <title>FlowLedger — Automated B2B Treasury & Invoice API</title>
  <meta name="description" content="FlowLedger automates B2B ledger reconciliation in 3 minutes and cuts manual close work by 92% for 1,800+ companies." />
  <meta property="og:title" content="FlowLedger" />
  <meta property="og:site_name" content="FlowLedger" />
  <link rel="canonical" href="https://flowledger.example/" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "name": "FlowLedger",
        "url": "https://flowledger.example",
        "sameAs": ["https://github.com/flowledger", "https://linkedin.com/company/flowledger"]
      },
      {
        "@type": "WebPage",
        "name": "FlowLedger Treasury Platform",
        "dateModified": "2026-12-20",
        "speakable": { "@type": "SpeakableSpecification", "cssSelector": ["h1", ".tldr"] }
      },
      {
        "@type": "FAQPage",
        "mainEntity": [
          {
            "@type": "Question",
            "name": "How much does FlowLedger cost?",
            "acceptedAnswer": { "@type": "Answer", "text": "Starter plans begin at $39/month with unlimited bank feeds." }
          }
        ]
      }
    ]
  }
  </script>
</head>
<body>
  <main>
    <h1>Reconcile Every B2B Invoice in Under 3 Minutes</h1>
    <p class="tldr">FlowLedger serves 1,800+ finance teams, reducing month-end close time by 92% with 99.95% matching precision. Updated <time datetime="2026-12-20">2026-12-20</time>.</p>
    <h2>How does FlowLedger automate treasury workflows?</h2>
    <p>FlowLedger syncs live bank feeds with NetSuite, QuickBooks, and Stripe via webhook APIs to match incoming ACH and wire payments automatically within seconds.</p>
    <h2>What does FlowLedger cost per month?</h2>
    <p>Growth plans start at $39/month and Enterprise plans cost $149/month with SOC2 controls and zero setup fees.</p>
    <ul>
      <li>Onboarding time: 3 minutes</li>
      <li>Accuracy rate: 99.95%</li>
      <li>Supported ERPs: 18+ integrations</li>
    </ul>
    <table>
      <tr><th>Tier</th><th>Monthly Price</th></tr>
      <tr><td>Growth</td><td>$39</td></tr>
    </table>
    <a href="/docs">Documentation</a>
    <a href="https://github.com/flowledger">GitHub</a>
  </main>
</body>
</html>`);
  });

  const competitorSite = http.createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nAllow: /\n');
    }
    if (req.url === '/llms.txt' || req.url === '/llms-full.txt' || req.url === '/sitemap.xml') {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!DOCTYPE html><html lang="en"><head><title>RivalPay — Finance Tool</title><meta name="description" content="RivalPay helps businesses track invoices and payments online with basic reporting tools." /></head><body><main><h1>RivalPay</h1><h2>Features</h2><p>Track invoices online in one dashboard with automated reminders for overdue accounts.</p></main></body></html>'
    );
  });

  await new Promise((r) => blockedSpaSite.listen(0, '127.0.0.1', r));
  await new Promise((r) => optimizedSaasSite.listen(0, '127.0.0.1', r));
  await new Promise((r) => competitorSite.listen(0, '127.0.0.1', r));

  t.after(() => {
    blockedSpaSite.close();
    optimizedSaasSite.close();
    competitorSite.close();
  });

  const poorUrl = `http://127.0.0.1:${blockedSpaSite.address().port}/poor`;
  const richUrl = `http://127.0.0.1:${optimizedSaasSite.address().port}/rich`;
  const compUrl = `http://127.0.0.1:${competitorSite.address().port}`;

  const tmpStorage = fs.mkdtempSync(path.join(os.tmpdir(), 'citepulse-apify-e2e-'));
  const defaultKvDir = path.join(tmpStorage, 'key_value_stores', 'default');
  fs.mkdirSync(defaultKvDir, { recursive: true });

  fs.writeFileSync(
    path.join(defaultKvDir, 'INPUT.json'),
    JSON.stringify({
      urls: [poorUrl, richUrl, richUrl, 'invalid://not-a-domain'],
      includeFixPack: true,
      competitorUrl: compUrl,
      concurrency: 3,
      sampleQuery: 'Best automated B2B invoice reconciliation tool?'
    }),
    'utf8'
  );

  // Execute src/main.js asynchronously so in-process local HTTP servers respond immediately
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
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });

  assert.equal(proc.status, 0, `Actor process failed:\n${proc.stderr}\n${proc.stdout}`);

  // Inspect Dataset items written to storage/datasets/default
  const metrics = JSON.parse(fs.readFileSync(path.join(defaultKvDir, 'RUN_METRICS.json'), 'utf8'));
  assert.equal(metrics.billingTelemetry.domainsCharged, 0);
  const datasetDir = path.join(tmpStorage, 'datasets', 'default');
  const itemFiles = fs
    .readdirSync(datasetDir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('__'))
    .sort();
  assert.equal(itemFiles.length, 3, 'Expected 3 deduplicated dataset rows (poor, rich, invalid)');

  const items = itemFiles.map((f) => JSON.parse(fs.readFileSync(path.join(datasetDir, f), 'utf8')));
  const poorItem = items.find((i) => i.requestedUrl === poorUrl);
  const richItem = items.find((i) => i.requestedUrl === richUrl);
  const errItem = items.find((i) => i.status === 'error');

  assert.ok(poorItem && poorItem.overallScore < 35);
  assert.ok(poorItem.blockedSearchBots.includes('PerplexityBot'));
  assert.ok(poorItem.blockedSearchBots.includes('OAI-SearchBot'));
  assert.ok(poorItem.projectedScoreAfterFixes > poorItem.overallScore);
  assert.ok(poorItem.generatedPack && poorItem.generatedPack.llmsTxt.includes('# '));

  assert.ok(richItem && richItem.overallScore >= 85);
  assert.equal(richItem.llmsTxtExists, true);
  assert.equal(richItem.blockedSearchBots.length, 0);
  assert.ok(typeof richItem.competitorDelta === 'number' && richItem.competitorDelta > 20);
  assert.equal(richItem.ragCitationLikelihood, 'high');

  assert.ok(errItem && errItem.overallScore === null);
  assert.equal(errItem.generatedPack, null);

  // Verify Key-Value Store artifacts: OUTPUT_SUMMARY.md, SUMMARY_REPORT_MD, AEO_FIX_PACK_BUNDLE.zip
  const kvFiles = fs.readdirSync(defaultKvDir);
  const summaryFile = kvFiles.find((f) => f.startsWith('OUTPUT_SUMMARY.md'));
  const summaryAliasFile = kvFiles.find((f) => f.startsWith('SUMMARY_REPORT_MD'));
  const zipFile = kvFiles.find((f) => f.startsWith('AEO_FIX_PACK_BUNDLE.zip'));

  assert.ok(summaryFile, 'Expected OUTPUT_SUMMARY.md in Key-Value Store');
  assert.ok(summaryAliasFile, 'Expected SUMMARY_REPORT_MD in Key-Value Store');
  assert.ok(zipFile, 'Expected AEO_FIX_PACK_BUNDLE.zip in Key-Value Store');

  const summaryText = fs.readFileSync(path.join(defaultKvDir, summaryFile), 'utf8');
  assert.ok(summaryText.includes('Portfolio AEO Scorecard'));
  assert.ok(summaryText.includes('PerplexityBot'));

  const zipBuf = fs.readFileSync(path.join(defaultKvDir, zipFile));
  assert.equal(zipBuf.readUInt32LE(0), 0x04034b50, 'Expected valid PKZIP header magic');
  assert.ok(zipBuf.includes(Buffer.from('DEPLOY_GUIDE.md')));
  assert.ok(zipBuf.includes(Buffer.from('llms.txt')));
});

test('Pay-Per-Event (Actor.charge) charges only succeeded URLs & halts cleanly on spending cap', async (t) => {
  const sampleSite = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html lang="en"><head><title>Sample SaaS</title><meta name="description" content="Sample B2B SaaS platform for automated cloud cost monitoring and alerts." /></head><body><main><h1>Sample SaaS</h1><p>Monitor cloud spend in real time.</p></main></body></html>');
  });
  await new Promise((r) => sampleSite.listen(0, '127.0.0.1', r));
  t.after(() => sampleSite.close());

  process.env.CITEPULSE_ALLOW_LOCALHOST = '1';
  const base = `http://localhost:${sampleSite.address().port}`;

  const chargeEvents = [];
  const pushedRows = [];
  const kvStore = new Map();

  const mockActor = {
    async init() {},
    async exit() {},
    async getInput() {
      return {
        urls: ['bad://invalid-url', `${base}/page-1`, `${base}/page-2`, `${base}/page-3`],
        includeFixPack: true,
        concurrency: 1
      };
    },
    async pushData(row) {
      pushedRows.push(row);
    },
    async setValue(key, val) {
      kvStore.set(key, val);
    },
    async charge({ eventName, count }) {
      chargeEvents.push({ eventName, count });
      // The first successful audit exhausts this budget. Its pack is free.
      if (eventName === 'domain-audited') {
        return { chargedCount: count, eventChargeLimitReached: true };
      }
      return { chargedCount: count, eventChargeLimitReached: false };
    }
  };

  const result = await executeBatchRun(mockActor);

  // Verify invalid URL was NOT charged, page-1 WAS charged, and page-2/page-3 were skipped due to cap!
  assert.deepEqual(chargeEvents, [
    { eventName: 'actor-start', count: 1 },
    { eventName: 'domain-audited', count: 1 }
  ]);
  assert.equal(result.billingTelemetry.fixPacksCharged, 0);
  assert.ok(kvStore.get('AEO_FIX_PACK_BUNDLE.zip').length > 0);
  assert.equal(result.billingTelemetry.chargeLimitReached, true);
  assert.equal(result.succeededCount, 1);
  assert.equal(result.failedCount, 1);
  assert.equal(pushedRows.length, 2); // 1 invalid + 1 succeeded before limit stop
  assert.ok(kvStore.get('OUTPUT_SUMMARY.md').includes('Spending Cap Notice'));
});
