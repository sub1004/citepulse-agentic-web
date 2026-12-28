/**
 * CitePulse AEO — Native Node 24 SQLite Persistence Layer (node:sqlite)
 * Powers autonomous pSEO directory, domain-level one-time unlock tokens, and lightweight revenue/click analytics.
 */

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = process.env.CITEPULSE_DB_PATH || path.join(DATA_DIR, 'citepulse.sqlite');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS audits (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    hostname TEXT NOT NULL,
    overall_score INTEGER NOT NULL,
    projected_score INTEGER NOT NULL,
    grade TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_audits_created_at ON audits(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audits_hostname ON audits(hostname);
  CREATE INDEX IF NOT EXISTS idx_audits_hostname_created ON audits(hostname, created_at DESC);

  CREATE TABLE IF NOT EXISTS unlocks (
    token TEXT PRIMARY KEY,
    hostname TEXT NOT NULL,
    report_id TEXT,
    email TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT 'lemonsqueezy',
    order_id TEXT NOT NULL DEFAULT '',
    amount_cents INTEGER NOT NULL DEFAULT 1400,
    currency TEXT NOT NULL DEFAULT 'USD',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    paid_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_unlocks_hostname_status ON unlocks(hostname, status);

  -- Only a signed, matching live webhook can populate this ledger.
  CREATE TABLE IF NOT EXISTS live_orders (
    order_id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE REFERENCES unlocks(token),
    total INTEGER NOT NULL CHECK(total > 0),
    refunded INTEGER NOT NULL DEFAULT 0 CHECK(refunded BETWEEN 0 AND total)
  );
  CREATE VIEW IF NOT EXISTS verified_sales AS
    SELECT u.token, u.currency, o.total - o.refunded AS amount_cents
    FROM live_orders o JOIN unlocks u ON u.token=o.token AND u.order_id=o.order_id
    WHERE u.provider='lemonsqueezy' AND u.status='paid' AND o.total > o.refunded;

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    hostname TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_events_type_created ON events(event_type, created_at DESC);
`);

function normalizeHostname(hostname = '') {
  return String(hostname)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0]
    .replace(/^www\./, '');
}

function generateShortId(prefix = 'cp', bytes = 4) {
  return `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
}

function saveAudit(auditResult) {
  const id = generateShortId('rpt', 4);
  const createdAt = auditResult.fetchedAt || new Date().toISOString();
  const normalizedHost = normalizeHostname(auditResult.hostname);
  const record = {
    ...auditResult,
    id,
    hostname: auditResult.hostname.toLowerCase(),
    normalizedHostname: normalizedHost,
    createdAt
  };

  db.prepare(`
    INSERT INTO audits (id, url, hostname, overall_score, projected_score, grade, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    record.url,
    normalizedHost,
    record.overallScore,
    record.projectedScoreAfterFixes,
    record.grade,
    JSON.stringify(record),
    createdAt
  );

  trackEvent('audit', normalizedHost, { score: record.overallScore, grade: record.grade });
  return record;
}

function getAuditById(id) {
  const row = db.prepare('SELECT payload_json FROM audits WHERE id = ?').get(id);
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json);
  } catch {
    return null;
  }
}

function getLatestAuditByHostname(rawHostname) {
  const norm = normalizeHostname(rawHostname);
  if (!norm) return null;

  const row = db
    .prepare(`
      SELECT payload_json
      FROM audits
      WHERE LOWER(REPLACE(hostname, 'www.', '')) = ?
      ORDER BY created_at DESC
      LIMIT 1
    `)
    .get(norm);

  if (!row) return null;
  try {
    return JSON.parse(row.payload_json);
  } catch {
    return null;
  }
}

function listRecentAudits(limit = 12) {
  const rows = db
    .prepare(`
      SELECT id, url, hostname, overall_score, projected_score, grade, created_at, payload_json
      FROM audits
      ORDER BY created_at DESC
      LIMIT ?
    `)
    .all(limit);

  return rows.map((r) => {
    let engineScores = {};
    let brandName = r.hostname;
    try {
      const parsed = JSON.parse(r.payload_json);
      engineScores = parsed.engineScores || {};
      brandName = parsed.extracted?.brandName || r.hostname;
    } catch {}
    return {
      id: r.id,
      url: r.url,
      hostname: normalizeHostname(r.hostname),
      brandName,
      overallScore: r.overall_score,
      projectedScoreAfterFixes: r.projected_score,
      grade: r.grade,
      engineScores,
      createdAt: r.created_at
    };
  });
}

function listDirectoryDomains({ page = 1, limit = 30, query = '', sort = 'score_desc' } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
  const offset = (safePage - 1) * safeLimit;
  const search = String(query || '').trim().toLowerCase();

  let orderClause = 'a.overall_score DESC, a.created_at DESC';
  if (sort === 'score_asc') orderClause = 'a.overall_score ASC, a.created_at DESC';
  else if (sort === 'recent') orderClause = 'a.created_at DESC';

  const latestSubquery = `
    SELECT LOWER(REPLACE(hostname, 'www.', '')) AS norm_host, MAX(created_at) AS max_created
    FROM audits
    GROUP BY norm_host
  `;

  const whereSearch = search ? `WHERE LOWER(REPLACE(a.hostname, 'www.', '')) LIKE ?` : '';
  const searchParams = search ? [`%${search}%`] : [];

  const totalRow = db
    .prepare(`
      SELECT COUNT(*) AS cnt
      FROM audits a
      INNER JOIN (${latestSubquery}) latest
        ON LOWER(REPLACE(a.hostname, 'www.', '')) = latest.norm_host
       AND a.created_at = latest.max_created
      ${whereSearch}
    `)
    .get(...searchParams);

  const rows = db
    .prepare(`
      SELECT a.id, a.url, LOWER(REPLACE(a.hostname, 'www.', '')) AS norm_host,
             a.overall_score, a.projected_score, a.grade, a.created_at, a.payload_json
      FROM audits a
      INNER JOIN (${latestSubquery}) latest
        ON LOWER(REPLACE(a.hostname, 'www.', '')) = latest.norm_host
       AND a.created_at = latest.max_created
      ${whereSearch}
      ORDER BY ${orderClause}
      LIMIT ? OFFSET ?
    `)
    .all(...searchParams, safeLimit, offset);

  const items = rows.map((r) => {
    let engineScores = {};
    let brandName = r.norm_host;
    let llmsExists = false;
    let blockedCount = 0;
    try {
      const p = JSON.parse(r.payload_json);
      engineScores = p.engineScores || {};
      brandName = p.extracted?.brandName || r.norm_host;
      llmsExists = Boolean(p.llmsInspection?.exists);
      blockedCount = p.crawlerMatrix?.summary?.blockedCriticalSearch?.length || 0;
    } catch {}
    return {
      id: r.id,
      url: r.url,
      hostname: r.norm_host,
      brandName,
      overallScore: r.overall_score,
      projectedScoreAfterFixes: r.projected_score,
      grade: r.grade,
      engineScores,
      llmsExists,
      blockedCount,
      createdAt: r.created_at
    };
  });

  const total = Number(totalRow?.cnt || 0);
  return {
    items,
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(total / safeLimit))
  };
}

function listAllIndexedHostnames(limit = 5000) {
  return db
    .prepare(`
      SELECT LOWER(REPLACE(hostname, 'www.', '')) AS hostname,
             MAX(created_at) AS updatedAt
      FROM audits
      GROUP BY LOWER(REPLACE(hostname, 'www.', ''))
      ORDER BY updatedAt DESC
      LIMIT ?
    `)
    .all(limit);
}

function listStaleHostnames(olderThanDays = 14, limit = 25) {
  const cutoff = new Date(Date.now() - olderThanDays * 86400 * 1000).toISOString();
  return db
    .prepare(`
      SELECT LOWER(REPLACE(hostname, 'www.', '')) AS hostname,
             MAX(created_at) AS lastAuditedAt
      FROM audits
      GROUP BY LOWER(REPLACE(hostname, 'www.', ''))
      HAVING lastAuditedAt < ?
      ORDER BY lastAuditedAt ASC
      LIMIT ?
    `)
    .all(cutoff, limit);
}

// ==================== ONE-TIME UNLOCK TOKENS ====================
function createPendingUnlock({
  hostname,
  reportId = null,
  email = '',
  provider = 'lemonsqueezy',
  amountCents = 1400,
  currency = 'USD'
}) {
  const token = generateShortId('ulk', 12);
  const normHost = normalizeHostname(hostname);
  const createdAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO unlocks (token, hostname, report_id, email, provider, order_id, amount_cents, currency, status, created_at)
    VALUES (?, ?, ?, ?, ?, '', ?, ?, 'pending', ?)
  `).run(
    token,
    normHost,
    reportId,
    String(email || '').slice(0, 140),
    provider,
    Number(amountCents) || 1400,
    currency === 'KRW' ? 'KRW' : 'USD',
    createdAt
  );

  trackEvent('checkout_start', normHost, { provider, amountCents, currency });
  return getUnlockByToken(token);
}

function unlockDemo(token) {
  db.prepare("UPDATE unlocks SET status='demo' WHERE provider='demo_sandbox' AND status='pending' AND token=?").run(token);
  return getUnlockByToken(token);
}

function recordLiveOrder(token, orderId, total, refunded, email) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const purchase = getUnlockByToken(token);
    const prior = db.prepare('SELECT * FROM live_orders WHERE order_id=? OR token=?').get(orderId, token);
    if (!purchase || purchase.provider !== 'lemonsqueezy' ||
        (prior && (prior.order_id !== orderId || prior.token !== token || prior.total !== total)) ||
        (!prior && purchase.status !== 'pending')) {
      db.exec('ROLLBACK');
      return false;
    }
    // Refunds are cumulative. Replays and late order_created events cannot restore access.
    if (!prior || prior.refunded < refunded) {
      db.prepare(`INSERT INTO live_orders(order_id, token, total, refunded) VALUES (?,?,?,?)
        ON CONFLICT(order_id) DO UPDATE SET refunded=excluded.refunded`).run(orderId, token, total, refunded);
      db.prepare(`UPDATE unlocks SET status=?, order_id=?, email=COALESCE(NULLIF(?,''),email),
        paid_at=COALESCE(paid_at,?) WHERE token=?`).run(
        refunded === total ? 'refunded' : 'paid', orderId, String(email || '').slice(0,140),
        new Date().toISOString(), token);
      trackEvent(refunded ? 'unlock_refund' : 'unlock_paid', purchase.hostname, { total, refunded });
    }
    db.exec('COMMIT');
    return true;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getUnlockByToken(token) {
  if (!token || typeof token !== 'string') return null;
  const row = db
    .prepare(`
      SELECT token, hostname, report_id AS reportId, email, provider, order_id AS orderId,
             amount_cents AS amountCents, currency, status, created_at AS createdAt, paid_at AS paidAt
      FROM unlocks
      WHERE token = ?
    `)
    .get(token.trim());
  return row || null;
}

function verifyUnlockToken(token, hostname) {
  if (!token || !hostname) return false;
  const rec = getUnlockByToken(token);
  if (!rec || normalizeHostname(rec.hostname) !== normalizeHostname(hostname)) return false;
  if (rec.provider === 'demo_sandbox') {
    return rec.status === 'demo' && require('./monetization').getPricingConfig().allowDemoUnlock;
  }
  return Boolean(db.prepare('SELECT 1 FROM verified_sales WHERE token=?').get(rec.token));
}

// ==================== AUTONOMOUS ANALYTICS ====================
function trackEvent(eventType, hostname = '', meta = {}) {
  try {
    db.prepare(`
      INSERT INTO events (event_type, hostname, meta_json, created_at)
      VALUES (?, ?, ?, ?)
    `).run(
      String(eventType).slice(0, 40),
      normalizeHostname(hostname),
      JSON.stringify(meta || {}).slice(0, 600),
      new Date().toISOString()
    );
  } catch {
    // Non-fatal analytics write
  }
}

function getRevenueStats() {
  const indexedDomains = db
    .prepare(`SELECT COUNT(DISTINCT LOWER(REPLACE(hostname, 'www.', ''))) AS cnt FROM audits`)
    .get().cnt;
  const totalAudits = db.prepare(`SELECT COUNT(*) AS cnt FROM audits`).get().cnt;

  const unlockAgg = db
    .prepare(`
      SELECT COUNT(*) AS paidCount,
             COALESCE(SUM(CASE WHEN currency = 'USD' THEN amount_cents ELSE 0 END), 0) AS usdCents,
             COALESCE(SUM(CASE WHEN currency = 'KRW' THEN amount_cents ELSE 0 END), 0) AS krwUnits
      FROM verified_sales
    `)
    .get();

  const eventCounts = db
    .prepare(`
      SELECT event_type AS eventType, COUNT(*) AS count
      FROM events
      GROUP BY event_type
    `)
    .all();

  const recentAffClicks = db
    .prepare(`
      SELECT meta_json AS metaJson, COUNT(*) AS count
      FROM events
      WHERE event_type = 'aff_click'
      GROUP BY meta_json
      ORDER BY count DESC
      LIMIT 20
    `)
    .all();

  const last24hCutoff = new Date(Date.now() - 86400 * 1000).toISOString();
  const last24hViews = db
    .prepare(`SELECT COUNT(*) AS cnt FROM events WHERE event_type = 'score_view' AND created_at >= ?`)
    .get(last24hCutoff).cnt;

  return {
    indexedDomains: Number(indexedDomains || 0),
    totalAudits: Number(totalAudits || 0),
    last24hScoreViews: Number(last24hViews || 0),
    paidUnlocks: Number(unlockAgg?.paidCount || 0),
    revenueUsd: Number(((unlockAgg?.usdCents || 0) / 100).toFixed(2)),
    revenueKrw: Number(unlockAgg?.krwUnits || 0),
    eventCounts,
    affiliateBreakdown: recentAffClicks.map((r) => {
      let partner = 'unknown';
      try {
        partner = JSON.parse(r.metaJson).partner || 'unknown';
      } catch {}
      return { partner, clicks: r.count };
    })
  };
}

module.exports = {
  db,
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
};
