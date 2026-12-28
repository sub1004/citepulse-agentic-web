/**
 * CitePulse AEO — Autonomous Monetization Engine
 * 1. Real backend paywall redaction for the 4-file Auto-Fix Code Pack (one-time unlock, zero subscription)
 * 2. Lemon Squeezy hosted checkout + HMAC-SHA256 webhook verification
 * 3. Contextual Affiliate Partner Matcher (/go/:partner tracked redirects)
 */

const crypto = require('node:crypto');

function getPricingConfig() {
  const usd = Math.max(1, Number(process.env.UNLOCK_PRICE_USD || 14));
  const krw = Math.max(1000, Number(process.env.UNLOCK_PRICE_KRW || 19000));
  const env = process.env;
  const origin = URL.parse(env.SITE_ORIGIN || '');
  const liveLemonSqueezy = Boolean(
    env.LEMONSQUEEZY_API_KEY?.trim() && env.LEMONSQUEEZY_WEBHOOK_SECRET?.trim() &&
    /^[1-9]\d*$/.test(env.LEMONSQUEEZY_STORE_ID) && /^[1-9]\d*$/.test(env.LEMONSQUEEZY_VARIANT_ID) &&
    origin?.protocol === 'https:' && origin.origin === env.SITE_ORIGIN.replace(/\/$/, '') &&
    Number.isSafeInteger(Math.round(usd * 100))
  );
  const allowDemoUnlock = env.NODE_ENV !== 'production' && env.ALLOW_DEMO_UNLOCK === 'true' &&
    !env.LEMONSQUEEZY_API_KEY && !liveLemonSqueezy;

  return {
    priceUsd: usd,
    priceUsdCents: Math.round(usd * 100),
    priceKrw: krw,
    liveLemonSqueezy,
    allowDemoUnlock,
    adsenseClientId: (process.env.ADSENSE_CLIENT_ID || '').trim(),
    sponsorText: (process.env.SPONSOR_TEXT || '').trim(),
    sponsorUrl: (process.env.SPONSOR_URL || '').trim()
  };
}

function makeRedactedPreview(fullText = '', visibleLines = 7, label = 'file') {
  const lines = String(fullText || '').split('\n');
  const totalLines = lines.length;
  const shown = lines.slice(0, Math.min(visibleLines, Math.max(3, Math.floor(totalLines * 0.35))));
  const hiddenCount = Math.max(0, totalLines - shown.length);

  if (hiddenCount === 0) {
    return {
      preview: fullText,
      totalLines,
      hiddenLines: 0
    };
  }

  return {
    preview: `${shown.join('\n')}\n\n# ─────────────────────────────────────────────────────────────\n# 🔒 +${hiddenCount} more tailored lines locked in this ${label}\n# Unlock the complete 4-file production bundle (one-time payment)\n# to copy & download without watermarks or truncation.\n# ─────────────────────────────────────────────────────────────`,
    totalLines,
    hiddenLines: hiddenCount
  };
}

/**
 * Redacts generatedPack on the server unless `isUnlocked` is true.
 * Guarantees free visitors see transparent value previews while paying buyers get full files.
 */
function sanitizeReportForAccess(report, isUnlocked = false) {
  if (!report) return null;
  const pack = report.generatedPack || {};

  if (isUnlocked) {
    return {
      ...report,
      packUnlocked: true,
      packStats: {
        robotsLines: String(pack.robotsBalanced || '').split('\n').length,
        llmsLines: String(pack.llmsTxt || '').split('\n').length,
        jsonLdLines: String(pack.jsonLdHtml || '').split('\n').length,
        capsuleLines: String(pack.answerCapsuleHtml || '').split('\n').length
      }
    };
  }

  const rBal = makeRedactedPreview(pack.robotsBalanced, 9, 'robots.txt');
  const rMax = makeRedactedPreview(pack.robotsMaxVisibility, 9, 'robots.txt');
  const llms = makeRedactedPreview(pack.llmsTxt, 7, 'llms.txt');
  const jsonld = makeRedactedPreview(pack.jsonLdHtml, 10, 'Schema.org JSON-LD');
  const capsule = makeRedactedPreview(pack.answerCapsuleHtml, 8, 'RAG Answer Capsule HTML');

  return {
    ...report,
    packUnlocked: false,
    packStats: {
      robotsLines: rBal.totalLines,
      llmsLines: llms.totalLines,
      jsonLdLines: jsonld.totalLines,
      capsuleLines: capsule.totalLines
    },
    generatedPack: {
      robotsBalanced: rBal.preview,
      robotsMaxVisibility: rMax.preview,
      llmsTxt: llms.preview,
      jsonLdHtml: jsonld.preview,
      answerCapsuleHtml: capsule.preview
    }
  };
}

// ==================== CONTEXTUAL AFFILIATE ENGINE ====================
const AFFILIATE_CATALOG = {
  cloudflare: {
    id: 'cloudflare',
    name: 'Cloudflare AI Bot Governance',
    badge: 'Bot & WAF Control',
    envKey: 'AFF_CLOUDFLARE_URL',
    defaultUrl: 'https://www.cloudflare.com/application-services/products/bot-management/',
    pitch: {
      en: 'Allow OAI-SearchBot & PerplexityBot while blocking unauthorized scrapers at the edge with zero latency.',
      ko: '엣지 레벨에서 검색 인용 봇(OAI-SearchBot·PerplexityBot)은 허용하고 무단 학습 크롤러만 정밀 차단하세요.'
    },
    cta: { en: 'Configure Free Edge Rules →', ko: '무료 엣지 봇 제어 보기 →' }
  },
  vercel: {
    id: 'vercel',
    name: 'Vercel SSR & Edge Hosting',
    badge: 'Fix Non-JS Blind Spots',
    envKey: 'AFF_VERCEL_URL',
    defaultUrl: 'https://vercel.com/',
    pitch: {
      en: 'Serve instant server-rendered HTML so non-JS AI crawlers index 100% of your copy, pricing, and FAQs.',
      ko: '자바스크립트를 실행하지 않는 AI 봇도 모든 본문을 읽을 수 있게 SSR/SSG 정적 HTML을 즉시 배포하세요.'
    },
    cta: { en: 'Deploy SSR Faster →', ko: 'SSR 호스팅 살펴보기 →' }
  },
  mintlify: {
    id: 'mintlify',
    name: 'Mintlify AI-Native Docs',
    badge: 'Auto /llms.txt Docs',
    envKey: 'AFF_MINTLIFY_URL',
    defaultUrl: 'https://mintlify.com/',
    pitch: {
      en: 'Automatically generate and maintain spec-compliant /llms.txt & /llms-full.txt for your product documentation.',
      ko: '제품 문서에 표준 /llms.txt와 /llms-full.txt를 자동으로 생성·유지보수하는 AI 친화 문서 플랫폼입니다.'
    },
    cta: { en: 'Build AI-Ready Docs →', ko: 'AI 친화 문서 보기 →' }
  },
  semrush: {
    id: 'semrush',
    name: 'Semrush AI Visibility & SEO Suite',
    badge: 'Authority & Backlinks',
    envKey: 'AFF_SEMRUSH_URL',
    defaultUrl: 'https://www.semrush.com/',
    pitch: {
      en: 'Track domain authority, entity mentions, and high-converting search topics that drive AI Overviews citations.',
      ko: 'Google AI Overviews와 LLM 인용 순위를 좌우하는 도메인 권위·백링크·키워드 격차를 추적하세요.'
    },
    cta: { en: 'Check Domain Authority →', ko: '도메인 권위 분석 보기 →' }
  }
};

function getAffiliateDestination(partnerId) {
  const item = AFFILIATE_CATALOG[partnerId];
  if (!item) return null;
  const configured = (process.env[item.envKey] || '').trim();
  return configured || item.defaultUrl;
}

/**
 * Selects the 3 most contextually relevant affiliate recommendations based on audit bottlenecks.
 */
function getRecommendedToolsForAudit(audit) {
  const picks = [];
  const hostname = audit.normalizedHostname || audit.hostname || '';
  const blocked = audit.crawlerMatrix?.summary?.blockedCriticalSearch?.length || 0;
  const wordCount = audit.extracted?.content?.wordCount || 0;
  const hasLlms = Boolean(audit.llmsInspection?.exists);

  if (wordCount < 160) picks.push('vercel');
  if (blocked > 0 || (audit.crawlerMatrix?.summary?.trainingPolicyDefinedCount || 0) < 2) {
    picks.push('cloudflare');
  }
  if (!hasLlms) picks.push('mintlify');
  picks.push('semrush');

  // Ensure deterministic 3 unique items
  const uniqueIds = [...new Set([...picks, 'cloudflare', 'semrush', 'mintlify'])].slice(0, 3);
  return uniqueIds.map((id) => {
    const p = AFFILIATE_CATALOG[id];
    return {
      id: p.id,
      name: p.name,
      badge: p.badge,
      pitch: p.pitch,
      cta: p.cta,
      trackUrl: `/go/${p.id}?host=${encodeURIComponent(hostname)}`
    };
  });
}

// ==================== LEMON SQUEEZY CHECKOUT & WEBHOOK ====================
async function createLemonSqueezyCheckout({ token, hostname, reportId, email = '', siteOrigin }) {
  const apiKey = process.env.LEMONSQUEEZY_API_KEY;
  const storeId = process.env.LEMONSQUEEZY_STORE_ID;
  const variantId = process.env.LEMONSQUEEZY_VARIANT_ID;

  if (!apiKey || !storeId || !variantId) {
    throw new Error('Lemon Squeezy is not configured.');
  }

  const pricing = getPricingConfig();
  if (!pricing.liveLemonSqueezy) throw new Error('Checkout is unavailable.');
  const cleanOrigin = new URL(process.env.SITE_ORIGIN).origin;
  const redirectUrl = `${cleanOrigin}/score/${encodeURIComponent(hostname)}?unlock=${encodeURIComponent(token)}&paid=1`;

  const payload = {
    data: {
      type: 'checkouts',
      attributes: {
        test_mode: false,
        custom_price: pricing.priceUsdCents,
        checkout_options: { discount: false },
        product_options: {
          enabled_variants: [Number(variantId)],
          name: `CitePulse AEO 4-File Fix Pack — ${hostname}`,
          description: `Instant unlock of tailored robots.txt, llms.txt v2, Schema.org JSON-LD, and RAG Answer Capsule HTML for ${hostname}.`,
          redirect_url: redirectUrl,
          receipt_button_text: 'Open Unlocked Code Pack',
          receipt_link_url: redirectUrl
        },
        checkout_data: {
          ...(email ? { email } : {}),
          custom: {
            unlock_token: token,
            hostname,
            report_id: reportId || ''
          }
        }
      },
      relationships: {
        store: { data: { type: 'stores', id: String(storeId) } },
        variant: { data: { type: 'variants', id: String(variantId) } }
      }
    }
  };

  const resp = await fetch('https://api.lemonsqueezy.com/v1/checkouts', {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.api+json',
      'Content-Type': 'application/vnd.api+json',
      Authorization: `Bearer ${apiKey}`
    },
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify(payload)
  });

  const data = await resp.json();
  const checkout = data?.data?.attributes;
  const url = URL.parse(checkout?.url || '');
  if (!resp.ok || url?.protocol !== 'https:' || checkout.test_mode !== false) {
    throw new Error('Lemon Squeezy live checkout creation failed.');
  }

  return {
    checkoutUrl: data.data.attributes.url,
    checkoutId: data.data.id
  };
}

function verifyLemonSqueezySignature(rawBodyBuffer, signatureHex) {
  const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;
  if (!secret || !signatureHex) return false;
  const hmac = crypto.createHmac('sha256', secret);
  const digest = Buffer.from(hmac.update(rawBodyBuffer).digest('hex'), 'utf8');
  const signature = Buffer.from(String(signatureHex).trim(), 'utf8');
  if (digest.length !== signature.length) return false;
  return crypto.timingSafeEqual(digest, signature);
}

module.exports = {
  getPricingConfig,
  sanitizeReportForAccess,
  getAffiliateDestination,
  getRecommendedToolsForAudit,
  createLemonSqueezyCheckout,
  verifyLemonSqueezySignature
};
