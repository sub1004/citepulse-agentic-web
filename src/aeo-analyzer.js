/**
 * CitePulse AEO — 5-Pillar Deep AEO / GEO Scoring & RAG Citability Engine
 */

const { parse } = require('node-html-parser');
const { evaluateAiCrawlerMatrix } = require('./robots-parser');
const { generateCodePack } = require('./code-generator');

const QUESTION_PATTERN =
  /(\?$|^(what|how|why|when|where|who|which|can|does|is|are|should)\b|무엇|어떻게|왜|얼마|언제|누가|가능한가|차이|방법|비교|질문|faq)/i;

const SOCIAL_DOMAINS = [
  'github.com',
  'linkedin.com',
  'twitter.com',
  'x.com',
  'youtube.com',
  'instagram.com',
  'facebook.com',
  'wikipedia.org',
  'wikidata.org',
  'crunchbase.com'
];

function cleanText(str = '') {
  return String(str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(text = '') {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function deriveBrandName(hostname, ogSiteName, title) {
  if (ogSiteName && ogSiteName.trim().length >= 2 && ogSiteName.trim().length <= 40) {
    return ogSiteName.trim();
  }
  if (title) {
    const splitParts = title.split(/\s*[|\-–—:]\s*/).filter(Boolean);
    if (splitParts.length >= 2) {
      const last = splitParts[splitParts.length - 1].trim();
      if (last.length >= 2 && last.length <= 28) return last;
    }
  }
  const base = (hostname || 'Site').replace(/^www\./i, '').split('.')[0];
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function collectJsonLdTypes(node, outTypes, outEntities) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, outTypes, outEntities);
    return;
  }
  if (node['@type']) {
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    for (const t of types) {
      if (typeof t === 'string') outTypes.add(t);
    }
    outEntities.push({
      type: types.join(', '),
      name: node.name || node.headline || null,
      hasSameAs: Array.isArray(node.sameAs) && node.sameAs.length > 0,
      hasMainEntity: Boolean(node.mainEntity),
      hasDateModified: Boolean(node.dateModified || node.datePublished),
      hasSpeakable: Boolean(node.speakable)
    });
  }
  if (node['@graph']) {
    collectJsonLdTypes(node['@graph'], outTypes, outEntities);
  }
}

function inspectLlmsTxt(llmsResp) {
  if (!llmsResp || !llmsResp.valid || !llmsResp.text) {
    return {
      exists: false,
      hasH1: false,
      hasBlockquote: false,
      sectionCount: 0,
      linkCount: 0,
      preview: ''
    };
  }
  const text = llmsResp.text;
  const lines = text.split(/\r?\n/);
  const hasH1 = lines.some((l) => /^#\s+\S+/.test(l.trim()));
  const hasBlockquote = lines.some((l) => /^>\s+\S+/.test(l.trim()));
  const sectionCount = lines.filter((l) => /^##\s+\S+/.test(l.trim())).length;
  const linkMatches = text.match(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g) || [];
  return {
    exists: true,
    hasH1,
    hasBlockquote,
    sectionCount,
    linkCount: linkMatches.length,
    preview: text.slice(0, 500)
  };
}

function extractHtmlSignals(bundle) {
  const html = bundle.page.text || '';
  const root = parse(html, {
    lowerCaseTagName: true,
    comment: false,
    blockTextElements: {
      script: true,
      noscript: true,
      style: true
    }
  });

  const htmlEl = root.querySelector('html');
  const lang = (htmlEl && htmlEl.getAttribute('lang')) || '';

  const titleEl = root.querySelector('title');
  const title = cleanText(titleEl ? titleEl.text : '');

  const getMeta = (attr, val) => {
    const el = root.querySelector(`meta[${attr}="${val}"], meta[${attr}="${val.toLowerCase()}"]`);
    return cleanText((el && el.getAttribute('content')) || '');
  };

  const metaDescription = getMeta('name', 'description') || getMeta('property', 'og:description');
  const metaRobots = getMeta('name', 'robots');
  const ogTitle = getMeta('property', 'og:title');
  const ogSiteName = getMeta('property', 'og:site_name');
  const ogType = getMeta('property', 'og:type');
  const ogImage = getMeta('property', 'og:image');
  const articleModified =
    getMeta('property', 'article:modified_time') ||
    getMeta('property', 'article:published_time') ||
    getMeta('name', 'last-modified');

  const canonicalEl = root.querySelector('link[rel="canonical"]');
  const canonical = (canonicalEl && canonicalEl.getAttribute('href')) || '';

  // Parse JSON-LD structured data BEFORE removing script tags
  const ldScripts = root.querySelectorAll('script[type="application/ld+json"]');
  const schemaTypesSet = new Set();
  const schemaEntities = [];
  let validJsonLdBlocks = 0;
  let invalidJsonLdBlocks = 0;

  for (const script of ldScripts) {
    const raw = (script.text || script.innerHTML || '').trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      validJsonLdBlocks++;
      collectJsonLdTypes(parsed, schemaTypesSet, schemaEntities);
    } catch {
      invalidJsonLdBlocks++;
    }
  }

  // Extract headings
  const h1 = root
    .querySelectorAll('h1')
    .map((el) => cleanText(el.text))
    .filter(Boolean);
  const h2 = root
    .querySelectorAll('h2')
    .map((el) => cleanText(el.text))
    .filter(Boolean);
  const h3 = root
    .querySelectorAll('h3')
    .map((el) => cleanText(el.text))
    .filter(Boolean);

  // Extract Q&A pairs and Direct Answer Capsules (30-110 words after a heading)
  const qaPairs = [];
  let directAnswerCapsules = 0;
  const headingNodes = root.querySelectorAll('h2, h3, dt, summary');
  for (const hNode of headingNodes) {
    const hText = cleanText(hNode.text);
    if (!hText || hText.length > 140) continue;

    let next = hNode.nextElementSibling;
    // If inside <summary>, check parent <details> for <p>
    if (!next && hNode.rawTagName === 'summary' && hNode.parentNode) {
      next = hNode.parentNode.querySelector('p, div');
    }
    if (next) {
      const nextTag = (next.rawTagName || '').toLowerCase();
      if (['p', 'dd', 'div', 'ul', 'ol'].includes(nextTag)) {
        const answerText = cleanText(next.text);
        const wc = countWords(answerText);
        if (wc >= 14 && wc <= 110 && answerText.length >= 45 && answerText.length <= 650) {
          directAnswerCapsules++;
          if (QUESTION_PATTERN.test(hText) && qaPairs.length < 6) {
            qaPairs.push({ question: hText, answer: answerText });
          }
        }
      }
    }
  }

  const questionHeadingCount = [...h2, ...h3].filter((t) => QUESTION_PATTERN.test(t)).length;

  // Lists, tables, time tags
  const listCount = root.querySelectorAll('ul, ol').length;
  const tableCount = root.querySelectorAll('table').length;
  const timeElements = root.querySelectorAll('time');
  let timeDateValue = '';
  if (timeElements.length > 0) {
    timeDateValue =
      timeElements[0].getAttribute('datetime') || cleanText(timeElements[0].text).slice(0, 30);
  }

  // Links: internal vs external authority vs social entity grounding
  const anchors = root.querySelectorAll('a[href]');
  const internalLinks = [];
  const externalDomains = new Set();
  const socialLinks = new Set();

  for (const a of anchors) {
    const href = (a.getAttribute('href') || '').trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) {
      continue;
    }
    try {
      const resolved = new URL(href, bundle.finalUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;

      if (resolved.origin === bundle.origin) {
        const linkText = cleanText(a.text);
        if (linkText.length >= 2 && linkText.length <= 60 && internalLinks.length < 30) {
          internalLinks.push({ text: linkText, url: resolved.href });
        }
      } else {
        const extHost = resolved.hostname.toLowerCase();
        externalDomains.add(extHost);
        if (SOCIAL_DOMAINS.some((d) => extHost === d || extHost.endsWith('.' + d))) {
          socialLinks.add(resolved.href);
        }
      }
    } catch {
      // Ignore malformed href
    }
  }

  // Remove noisy non-content nodes to inspect pure Non-JS RAG readable text
  root.querySelectorAll('script, style, noscript, svg, nav, footer, iframe').forEach((n) => n.remove());

  const paragraphs = root
    .querySelectorAll('p')
    .map((p) => cleanText(p.text))
    .filter((t) => t.length >= 45);
  const leadParagraph = paragraphs[0] ? paragraphs[0].slice(0, 280) : '';

  const bodyNode = root.querySelector('main, article, body') || root;
  const readableText = cleanText(bodyNode.text);
  const wordCount = countWords(readableText);
  const htmlLength = Math.max(1, html.length);
  const textToHtmlRatio = Number(((readableText.length / htmlLength) * 100).toFixed(1));

  // Quantitative / statistic fact anchors (percentages, currencies, years, benchmarks)
  const statMatches =
    readableText.match(
      /(\b\d+(\.\d+)?%|\$\d[\d,.]*|₩\s?\d[\d,.]*|\b\d[\d,]*\s?(명|개|원|달러|배|초|분|시간|만|억|x|ms|sec|days|hours|users|customers)\b)/gi
    ) || [];

  const schemaTypes = [...schemaTypesSet];
  const dateModified =
    articleModified ||
    (schemaEntities.find((e) => e.hasDateModified) ? 'Schema Date Present' : '') ||
    timeDateValue;

  const sitemapUrl =
    bundle.sitemap.valid
      ? `${bundle.origin}/sitemap.xml`
      : null;

  const brandName = deriveBrandName(bundle.hostname, ogSiteName, title);

  return {
    origin: bundle.origin,
    hostname: bundle.hostname,
    finalUrl: bundle.finalUrl,
    brandName,
    lang,
    title,
    metaDescription,
    metaRobots,
    xRobotsTag: bundle.page.xRobotsTag || '',
    canonical,
    ogTitle,
    ogSiteName,
    ogType,
    ogImage,
    dateModified,
    schema: {
      validBlocks: validJsonLdBlocks,
      invalidBlocks: invalidJsonLdBlocks,
      types: schemaTypes,
      entities: schemaEntities
    },
    headings: {
      h1: h1.slice(0, 5),
      h2: h2.slice(0, 14),
      h3: h3.slice(0, 16),
      h1Count: h1.length,
      h2Count: h2.length,
      h3Count: h3.length,
      questionHeadingCount
    },
    content: {
      wordCount,
      readableChars: readableText.length,
      textToHtmlRatio,
      directAnswerCapsules,
      listCount,
      tableCount,
      statAnchorCount: statMatches.length,
      statSamples: [...new Set(statMatches)].slice(0, 6),
      ragPreviewSnippet: readableText.slice(0, 900)
    },
    leadParagraph,
    qaPairs,
    internalLinks,
    externalDomainCount: externalDomains.size,
    socialLinks: [...socialLinks].slice(0, 6),
    sitemapUrl
  };
}

function gradeFromScore(score) {
  if (score >= 90) return 'S';
  if (score >= 80) return 'A';
  if (score >= 68) return 'B';
  if (score >= 52) return 'C';
  if (score >= 38) return 'D';
  return 'F';
}

function analyzeSiteBundle(bundle) {
  if (!bundle.page.ok && !bundle.page.text) {
    const statusInfo = bundle.page.status ? `HTTP ${bundle.page.status}` : bundle.page.error || 'Unreachable';
    throw new Error(
      `대상 사이트 응답 실패 (${statusInfo}). 사이트 방화벽(WAF/Cloudflare)이 외부 봇 요청을 차단 중일 수 있습니다. 'HTML 직접 붙여넣기' 모드로 진단해 보세요.`
    );
  }

  const crawlerEval = evaluateAiCrawlerMatrix(
    bundle.robots.text,
    bundle.robots.valid,
    bundle.pathname
  );
  const extracted = extractHtmlSignals(bundle);
  if (!extracted.sitemapUrl && crawlerEval.sitemaps.length > 0) {
    extracted.sitemapUrl = crawlerEval.sitemaps[0];
  }
  const llmsEval = inspectLlmsTxt(bundle.llms);

  // =========================================================================
  // PILLAR 1: AI Crawler & Search Index Access (25 pts)
  // =========================================================================
  const p1Checks = [];
  let p1Score = 0;

  // 1A. Critical AI Search Bots Access (14 pts)
  const blockedCritical = crawlerEval.summary.blockedCriticalSearch;
  if (blockedCritical.length === 0) {
    const pts = crawlerEval.summary.explicitSearchCount >= 2 ? 14 : 12;
    p1Score += pts;
    p1Checks.push({
      status: crawlerEval.summary.explicitSearchCount >= 2 ? 'pass' : 'warn',
      points: pts,
      maxPoints: 14,
      fixTab: 'robots',
      title: {
        ko: '핵심 AI 검색 인용 봇 접근 허용',
        en: 'Core AI Search Citation Crawlers Allowed'
      },
      detail: {
        ko:
          crawlerEval.summary.explicitSearchCount >= 2
            ? 'OAI-SearchBot, PerplexityBot 등 주요 AI 검색 봇이 명시적으로 허용되어 있습니다.'
            : '차단된 검색 봇은 없으나, AI 검색 봇(OAI-SearchBot·PerplexityBot·Claude-SearchBot) 명시적 Allow 선언을 권장합니다.',
        en:
          crawlerEval.summary.explicitSearchCount >= 2
            ? 'Key AI search indexers (OAI-SearchBot, PerplexityBot) are explicitly permitted.'
            : 'No search bots blocked, but adding explicit Allow rules prevents accidental WAF/wildcard blocks.'
      }
    });
  } else {
    const pts = Math.max(0, 14 - blockedCritical.length * 4);
    p1Score += pts;
    p1Checks.push({
      status: 'fail',
      points: pts,
      maxPoints: 14,
      fixTab: 'robots',
      title: {
        ko: `치명적 노출 손실: AI 검색 봇 차단됨 (${blockedCritical.join(', ')})`,
        en: `Critical Visibility Leak: AI Search Bots Blocked (${blockedCritical.join(', ')})`
      },
      detail: {
        ko: `${blockedCritical.join(', ')} 접근이 차단되어 ChatGPT/Perplexity 실시간 답변에 출처로 인용될 수 없습니다.`,
        en: `${blockedCritical.join(', ')} cannot index this URL, preventing live citations and referral clicks.`
      }
    });
  }

  // 1B. Search vs Training Policy Separation (5 pts)
  if (crawlerEval.summary.trainingPolicyDefinedCount >= 2) {
    p1Score += 5;
    p1Checks.push({
      status: 'pass',
      points: 5,
      maxPoints: 5,
      fixTab: 'robots',
      title: {
        ko: '검색 인용 봇 vs 모델 학습 봇 정책 분리 완료',
        en: 'Search Citation vs. Model Training Bot Policy Defined'
      },
      detail: {
        ko: `학습 전용 크롤러(${crawlerEval.summary.trainingPolicyDefinedCount}종)에 대한 명시적 허용/차단 정책이 설정되어 있습니다.`,
        en: `Explicit governance rules found for ${crawlerEval.summary.trainingPolicyDefinedCount} foundation model training bots.`
      }
    });
  } else {
    p1Score += 2;
    p1Checks.push({
      status: 'warn',
      points: 2,
      maxPoints: 5,
      fixTab: 'robots',
      title: {
        ko: '모델 사전학습 크롤러(GPTBot·CCBot 등) 정책 미분리',
        en: 'No Explicit Policy Separating Search vs. Training Scrapers'
      },
      detail: {
        ko: 'OAI-SearchBot(검색 유입)과 GPTBot/CCBot(무단 학습 수집)을 분리 선언하면 트래픽은 얻고 IP는 보호할 수 있습니다.',
        en: 'Separate OAI-SearchBot (referral traffic) from GPTBot/CCBot (raw training scrapes) in robots.txt.'
      }
    });
  }

  // 1C. Meta Robots / X-Robots-Tag Snippet Permission (3 pts)
  const combinedDirectives = `${extracted.metaRobots} ${extracted.xRobotsTag}`.toLowerCase();
  const hasNoIndexOrNoSnippet = /noindex|nosnippet|none/.test(combinedDirectives);
  if (!hasNoIndexOrNoSnippet) {
    p1Score += 3;
    p1Checks.push({
      status: 'pass',
      points: 3,
      maxPoints: 3,
      fixTab: null,
      title: {
        ko: '인덱싱 및 스니펫 인용 제한 없음 (noindex/nosnippet 통과)',
        en: 'No noindex / nosnippet Citation Blockers'
      },
      detail: {
        ko: 'HTML meta robots 및 HTTP X-Robots-Tag 헤더에서 스니펫 인용 차단이 감지되지 않았습니다.',
        en: 'Page permits indexing and snippet extraction across meta tags and HTTP headers.'
      }
    });
  } else {
    p1Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 3,
      fixTab: null,
      title: {
        ko: 'noindex 또는 nosnippet 태그로 AI 인용 차단됨',
        en: 'noindex or nosnippet Directive Blocking AI Citations'
      },
      detail: {
        ko: `감지된 지시어(${combinedDirectives.trim()})가 검색 엔진과 AI 요약 엔진의 문장 인용을 막고 있습니다.`,
        en: `Directive "${combinedDirectives.trim()}" prevents search and answer engines from quoting this page.`
      }
    });
  }

  // 1D. Sitemap Discovery (3 pts)
  const hasSitemap = bundle.sitemap.valid || crawlerEval.sitemaps.length > 0;
  if (hasSitemap) {
    p1Score += 3;
    p1Checks.push({
      status: 'pass',
      points: 3,
      maxPoints: 3,
      fixTab: 'robots',
      title: {
        ko: 'XML 사이트맵 감지 완료',
        en: 'XML Sitemap Discoverable'
      },
      detail: {
        ko: '크롤러가 전체 문서 구조를 빠르게 탐색할 수 있는 Sitemap 경로가 확인되었습니다.',
        en: 'AI search indexers can discover site URLs via XML sitemap.'
      }
    });
  } else {
    p1Checks.push({
      status: 'warn',
      points: 0,
      maxPoints: 3,
      fixTab: 'robots',
      title: {
        ko: 'robots.txt 내 Sitemap 선언 및 /sitemap.xml 미감지',
        en: 'Missing Sitemap Declaration in robots.txt'
      },
      detail: {
        ko: 'robots.txt 하단에 Sitemap URL을 명시하면 신규·수정 페이지의 AI 검색 색인 속도가 빨라집니다.',
        en: 'Declare your Sitemap URL inside robots.txt to speed up AI search discovery.'
      }
    });
  }

  // =========================================================================
  // PILLAR 2: Schema.org & Entity Knowledge Graph (25 pts)
  // =========================================================================
  const p2Checks = [];
  let p2Score = 0;
  const typesLower = extracted.schema.types.map((t) => t.toLowerCase());

  // 2A. Valid JSON-LD Presence (9 pts)
  if (extracted.schema.validBlocks > 0 && extracted.schema.invalidBlocks === 0) {
    p2Score += 9;
    p2Checks.push({
      status: 'pass',
      points: 9,
      maxPoints: 9,
      fixTab: 'jsonld',
      title: {
        ko: `유효한 JSON-LD 구조화 데이터 감지 (${extracted.schema.types.slice(0, 4).join(', ')})`,
        en: `Valid JSON-LD Structured Data Found (${extracted.schema.types.slice(0, 4).join(', ')})`
      },
      detail: {
        ko: `${extracted.schema.validBlocks}개의 JSON-LD 블록이 문법 오류 없이 파싱되었습니다.`,
        en: `Parsed ${extracted.schema.validBlocks} valid Schema.org JSON-LD block(s).`
      }
    });
  } else if (extracted.schema.validBlocks > 0 && extracted.schema.invalidBlocks > 0) {
    p2Score += 5;
    p2Checks.push({
      status: 'warn',
      points: 5,
      maxPoints: 9,
      fixTab: 'jsonld',
      title: {
        ko: 'JSON-LD 문법 오류가 있는 블록 존재',
        en: 'Malformed JSON-LD Script Detected'
      },
      detail: {
        ko: `유효 블록 ${extracted.schema.validBlocks}개 외에 JSON 파싱 실패 블록 ${extracted.schema.invalidBlocks}개가 있어 수정이 필요합니다.`,
        en: `${extracted.schema.invalidBlocks} JSON-LD script(s) failed JSON parsing and will be ignored by crawlers.`
      }
    });
  } else {
    p2Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 9,
      fixTab: 'jsonld',
      title: {
        ko: 'JSON-LD(Schema.org) 구조화 데이터 없음',
        en: 'No Schema.org JSON-LD Markup Found'
      },
      detail: {
        ko: 'LLM과 Google AI Overviews가 브랜드·제품·FAQ 관계를 정확히 파악하려면 JSON-LD 스키마가 필수입니다.',
        en: 'Answer engines rely heavily on JSON-LD to disambiguate brand entities, pricing, and FAQs.'
      }
    });
  }

  // 2B. Core Entity Identity & sameAs Grounding (8 pts)
  const hasIdentityType = typesLower.some((t) =>
    ['organization', 'corporation', 'localbusiness', 'softwareapplication', 'product', 'brand', 'website', 'person'].includes(t)
  );
  const hasSameAs = extracted.schema.entities.some((e) => e.hasSameAs);
  if (hasIdentityType && hasSameAs) {
    p2Score += 8;
    p2Checks.push({
      status: 'pass',
      points: 8,
      maxPoints: 8,
      fixTab: 'jsonld',
      title: {
        ko: '브랜드 엔티티 정의 및 외부 권위 프로필(sameAs) 연결 완료',
        en: 'Entity Identity & sameAs Knowledge Graph Links Present'
      },
      detail: {
        ko: 'Organization/Product 엔티티와 공식 외부 채널(sameAs)이 연결되어 환각(Hallucination) 위험이 낮습니다.',
        en: 'Entity schema includes sameAs links, anchoring your brand across knowledge graphs.'
      }
    });
  } else if (hasIdentityType) {
    p2Score += 5;
    p2Checks.push({
      status: 'warn',
      points: 5,
      maxPoints: 8,
      fixTab: 'jsonld',
      title: {
        ko: '기본 엔티티 스키마는 있으나 sameAs 외부 프로필 연결 누락',
        en: 'Entity Schema Present, Missing sameAs Disambiguation Links'
      },
      detail: {
        ko: 'GitHub, LinkedIn, 위키/공식 SNS URL을 sameAs 배열로 연결하면 동명이인/유사 브랜드 혼동을 막아줍니다.',
        en: 'Add sameAs URLs (LinkedIn, GitHub, official profiles) to prevent LLM brand confusion.'
      }
    });
  } else {
    p2Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 8,
      fixTab: 'jsonld',
      title: {
        ko: 'Organization / Product / SoftwareApplication 엔티티 정의 누락',
        en: 'Missing Organization / Product Entity Definition'
      },
      detail: {
        ko: '이 사이트가 누구의 어떤 제품·서비스인지 정의하는 핵심 엔티티 노드가 없습니다.',
        en: 'Define an Organization or SoftwareApplication node so AI engines classify your brand accurately.'
      }
    });
  }

  // 2C. High-Citation Answer Schema: FAQPage / HowTo / Article / Speakable (8 pts)
  const hasAnswerSchema = typesLower.some((t) =>
    ['faqpage', 'howto', 'qapage', 'article', 'techarticle', 'newsarticle', 'blogposting'].includes(t)
  );
  const hasSpeakable = extracted.schema.entities.some((e) => e.hasSpeakable);
  if (hasAnswerSchema) {
    const pts = hasSpeakable ? 8 : 7;
    p2Score += pts;
    p2Checks.push({
      status: 'pass',
      points: pts,
      maxPoints: 8,
      fixTab: 'jsonld',
      title: {
        ko: '고인용 답변형 스키마(FAQPage / HowTo / Article) 적용됨',
        en: 'Answer-Ready Schema (FAQPage / HowTo / Article) Active'
      },
      detail: {
        ko: '질문-답변 또는 아티클 스키마가 존재하여 AI 검색 엔진의 직접 인용 확률이 높습니다.',
        en: 'Structured Q&A or Article markup gives answer engines pre-chunked facts to cite.'
      }
    });
  } else {
    p2Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 8,
      fixTab: 'jsonld',
      title: {
        ko: 'FAQPage / Speakable 답변 스키마 미적용',
        en: 'Missing FAQPage & Speakable Answer Schema'
      },
      detail: {
        ko: '핵심 질문 3~5개를 FAQPage JSON-LD로 제공하면 ChatGPT·Google AI 요약 노출률이 크게 상승합니다.',
        en: 'Adding FAQPage + Speakable JSON-LD provides ready-made Q&A pairs for AI answer synthesis.'
      }
    });
  }

  // =========================================================================
  // PILLAR 3: RAG Answer Citability & Content Architecture (20 pts)
  // =========================================================================
  const p3Checks = [];
  let p3Score = 0;

  // 3A. Clear H1 & Logical H2/H3 Hierarchy (5 pts)
  if (extracted.headings.h1Count === 1 && extracted.headings.h2Count >= 2) {
    p3Score += 5;
    p3Checks.push({
      status: 'pass',
      points: 5,
      maxPoints: 5,
      fixTab: 'capsule',
      title: {
        ko: `명확한 헤딩 계층 구조 (H1 1개, H2 ${extracted.headings.h2Count}개)`,
        en: `Clean Heading Hierarchy (1 H1, ${extracted.headings.h2Count} H2s)`
      },
      detail: {
        ko: 'RAG 청킹(Chunking) 시 섹션별 주제 경계가 명확하게 분리됩니다.',
        en: 'RAG retrievers split documents on H1/H2 boundaries; your hierarchy chunks cleanly.'
      }
    });
  } else if (extracted.headings.h1Count >= 1 && extracted.headings.h2Count >= 1) {
    p3Score += 3;
    p3Checks.push({
      status: 'warn',
      points: 3,
      maxPoints: 5,
      fixTab: 'capsule',
      title: {
        ko: `헤딩 구조 개선 필요 (H1 ${extracted.headings.h1Count}개, H2 ${extracted.headings.h2Count}개)`,
        en: `Heading Hierarchy Needs Refinement (${extracted.headings.h1Count} H1, ${extracted.headings.h2Count} H2)`
      },
      detail: {
        ko: '페이지당 단일 H1과 3개 이상의 주제별 H2 소제목을 유지하면 문단 벡터 검색 정확도가 높아집니다.',
        en: 'Use exactly 1 H1 and descriptive H2 subheadings to improve vector chunk retrieval.'
      }
    });
  } else {
    p3Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 5,
      fixTab: 'capsule',
      title: {
        ko: '시맨틱 헤딩(H1/H2) 구조 부재',
        en: 'Missing Semantic H1/H2 Structure'
      },
      detail: {
        ko: 'H1/H2 태그가 부족하여 AI 검색기가 페이지의 핵심 주제와 섹션을 구분하기 어렵습니다.',
        en: 'Lack of H1/H2 tags makes it difficult for RAG pipelines to segment key topics.'
      }
    });
  }

  // 3B. Question Headings & Concise Direct-Answer Capsules (6 pts)
  if (extracted.content.directAnswerCapsules >= 2 && extracted.headings.questionHeadingCount >= 1) {
    p3Score += 6;
    p3Checks.push({
      status: 'pass',
      points: 6,
      maxPoints: 6,
      fixTab: 'capsule',
      title: {
        ko: `질문형 소제목 및 즉답형 문단(${extracted.content.directAnswerCapsules}개) 우수`,
        en: `Question Headings & Direct-Answer Capsules (${extracted.content.directAnswerCapsules} found)`
      },
      detail: {
        ko: '소제목 직후 30~90단어 길이의 명확한 결론 문단이 배치되어 AI가 그대로 발췌하기 좋습니다.',
        en: 'Concise 30-90 word answer paragraphs right after headings maximize verbatim AI citations.'
      }
    });
  } else if (extracted.content.directAnswerCapsules >= 1) {
    p3Score += 3;
    p3Checks.push({
      status: 'warn',
      points: 3,
      maxPoints: 6,
      fixTab: 'capsule',
      title: {
        ko: '질문형(Q&A) 소제목 및 TL;DR 요약 블록 보강 권장',
        en: 'Add Question-Style Subheadings & TL;DR Answer Block'
      },
      detail: {
        ko: '고객이 ChatGPT에 물어볼 법한 자연어 질문형 H2/H3와 두괄식 2~3문장 답변을 추가하세요.',
        en: 'Add natural-language question headings followed immediately by a 2-sentence direct answer.'
      }
    });
  } else {
    p3Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 6,
      fixTab: 'capsule',
      title: {
        ko: '즉답형 요약 캡슐(Direct Answer Capsule) 미감지',
        en: 'No Direct-Answer Capsules Detected'
      },
      detail: {
        ko: '서술이 모호하거나 마케팅 슬로건 위주여서 AI가 팩트로 인용할 만한 완결된 정의 문단이 부족합니다.',
        en: 'Marketing slogans rarely get cited; embed a concise TL;DR definition & FAQ capsule.'
      }
    });
  }

  // 3C. Structured Lists & Comparison Tables (4 pts)
  if (extracted.content.tableCount >= 1 || extracted.content.listCount >= 3) {
    p3Score += 4;
    p3Checks.push({
      status: 'pass',
      points: 4,
      maxPoints: 4,
      fixTab: 'capsule',
      title: {
        ko: `구조화된 목록(${extracted.content.listCount}개) 및 표(${extracted.content.tableCount}개) 활용`,
        en: `Structured Lists (${extracted.content.listCount}) & Tables (${extracted.content.tableCount})`
      },
      detail: {
        ko: '불릿 리스트와 HTML 표(<table>)는 Perplexity와 AI Overviews가 비교 답변을 생성할 때 최우선 추출합니다.',
        en: 'Semantic lists and HTML tables are heavily favored by Perplexity & Google AI Overviews.'
      }
    });
  } else if (extracted.content.listCount >= 1) {
    p3Score += 2;
    p3Checks.push({
      status: 'warn',
      points: 2,
      maxPoints: 4,
      fixTab: 'capsule',
      title: {
        ko: '비교표(<table>) 또는 스펙 요약 리스트 추가 권장',
        en: 'Consider Adding a Feature/Pricing Comparison Table'
      },
      detail: {
        ko: '핵심 스펙·요금·장단점을 HTML 표나 구조화된 목록으로 정리하면 비교형 질문 인용률이 올라갑니다.',
        en: 'Adding a structured HTML comparison table captures high-intent "X vs Y" AI queries.'
      }
    });
  } else {
    p3Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 4,
      fixTab: 'capsule',
      title: {
        ko: '구조화된 목록(<ul>/<ol>) 및 표(<table>) 없음',
        en: 'No Semantic Lists or Tables Found'
      },
      detail: {
        ko: '단순 div 나열 대신 시맨틱 ul/ol/table 태그를 사용해야 크롤러가 항목 구조를 인식합니다.',
        en: 'Replace generic div layouts with semantic <ul>, <ol>, and <table> elements.'
      }
    });
  }

  // 3D. Quantitative & Factual Density (5 pts)
  if (extracted.content.statAnchorCount >= 3) {
    p3Score += 5;
    p3Checks.push({
      status: 'pass',
      points: 5,
      maxPoints: 5,
      fixTab: 'capsule',
      title: {
        ko: `구체적 수치·팩트 앵커 풍부 (${extracted.content.statAnchorCount}건 감지)`,
        en: `Strong Quantitative Fact Anchors (${extracted.content.statAnchorCount} detected)`
      },
      detail: {
        ko: `수치·비율·가격 데이터(${extracted.content.statSamples.slice(0, 3).join(', ')})가 포함되어 인용 신뢰도가 높습니다.`,
        en: `Concrete metrics (${extracted.content.statSamples.slice(0, 3).join(', ')}) boost citation probability by 30-40% in GEO studies.`
      }
    });
  } else if (extracted.content.statAnchorCount >= 1) {
    p3Score += 3;
    p3Checks.push({
      status: 'warn',
      points: 3,
      maxPoints: 5,
      fixTab: 'capsule',
      title: {
        ko: '정량적 근거(수치·가격·벤치마크) 보강 여지 있음',
        en: 'Moderate Quantitative Fact Density'
      },
      detail: {
        ko: '추상적 형용사("빠른", "저렴한") 대신 구체적 수치(예: "3분 내 설정", "월 $29")를 명시하면 인용률이 상승합니다.',
        en: 'Replace vague claims ("fast", "affordable") with verifiable numbers, benchmarks, and pricing.'
      }
    });
  } else {
    p3Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 5,
      fixTab: 'capsule',
      title: {
        ko: '인용 가능한 정량 수치·스펙 데이터 부족',
        en: 'Low Factual / Quantitative Density'
      },
      detail: {
        ko: 'GEO 연구에 따르면 구체적 통계·수치·스펙이 포함된 문장이 LLM 출처로 채택될 확률이 약 37% 더 높습니다.',
        en: 'GEO benchmarks show adding concrete statistics and specs lifts AI Engine citation rates by ~37%.'
      }
    });
  }

  // =========================================================================
  // PILLAR 4: llms.txt & Non-JS Agent Readability (15 pts)
  // =========================================================================
  const p4Checks = [];
  let p4Score = 0;

  // 4A. /llms.txt Standard Markdown Map (7 pts)
  if (llmsEval.exists && llmsEval.hasH1 && llmsEval.linkCount >= 1) {
    const fullSpec = llmsEval.hasBlockquote && llmsEval.sectionCount >= 1;
    const pts = fullSpec ? 7 : 5;
    p4Score += pts;
    p4Checks.push({
      status: fullSpec ? 'pass' : 'warn',
      points: pts,
      maxPoints: 7,
      fixTab: 'llms',
      title: {
        ko: `/llms.txt 마크다운 맵 감지됨 (링크 ${llmsEval.linkCount}개)`,
        en: `/llms.txt Agent Markdown Map Live (${llmsEval.linkCount} links)`
      },
      detail: {
        ko: fullSpec
          ? 'llms.txt v2 표준(H1 제목, 요약 인용구, H2 섹션, 마크다운 링크)을 완벽히 준수합니다.'
          : 'llms.txt가 존재하나 요약 인용구(> summary) 또는 H2 섹션 구조 보완이 권장됩니다.',
        en: fullSpec
          ? 'Complies with the llms.txt v2 spec (# H1, > summary blockquote, ## sections, clean links).'
          : 'llms.txt exists; add a > summary blockquote and ## sections for full v2 compliance.'
      }
    });
  } else {
    p4Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 7,
      fixTab: 'llms',
      title: {
        ko: '/llms.txt AI 에이전트 전용 마크다운 맵 미설치',
        en: 'Missing /llms.txt Markdown Map for AI Agents'
      },
      detail: {
        ko: 'AI 에이전트와 코딩/리서치 도구가 불필요한 HTML 없이 핵심 페이지를 즉시 파악할 수 있도록 /llms.txt 배포를 권장합니다.',
        en: 'Publish /llms.txt at your domain root so AI agents can read a clean Markdown map of your site.'
      }
    });
  }

  // 4B. Server-Rendered Non-JS Text Readability & Signal Ratio (8 pts)
  if (extracted.content.wordCount >= 180 && extracted.content.textToHtmlRatio >= 4) {
    p4Score += 8;
    p4Checks.push({
      status: 'pass',
      points: 8,
      maxPoints: 8,
      fixTab: 'capsule',
      title: {
        ko: `비-JS 서버 렌더링 본문 가독성 우수 (${extracted.content.wordCount}단어, 텍스트 비율 ${extracted.content.textToHtmlRatio}%)`,
        en: `Strong Non-JS Server-Rendered Text (${extracted.content.wordCount} words, ${extracted.content.textToHtmlRatio}% signal)`
      },
      detail: {
        ko: '자바스크립트를 실행하지 않는 AI 크롤러(OAI-SearchBot·ClaudeBot·PerplexityBot)도 본문을 온전히 읽을 수 있습니다.',
        en: 'AI crawlers that skip heavy JS execution can cleanly read your server-rendered content.'
      }
    });
  } else if (extracted.content.wordCount >= 60) {
    p4Score += 4;
    p4Checks.push({
      status: 'warn',
      points: 4,
      maxPoints: 8,
      fixTab: 'capsule',
      title: {
        ko: `초기 HTML 본문 분량 다소 적음 (${extracted.content.wordCount}단어)`,
        en: `Thin Server-Rendered HTML Copy (${extracted.content.wordCount} words)`
      },
      detail: {
        ko: '초기 HTML 응답에 포함된 텍스트가 적습니다. 핵심 기능·가격·FAQ는 SSR/SSG 정적 HTML로 노출하세요.',
        en: 'Most AI bots do not execute client-side JS; ensure core facts & FAQs render in initial HTML.'
      }
    });
  } else {
    p4Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 8,
      fixTab: 'capsule',
      title: {
        ko: `클라이언트 렌더링(CSR) 사각지대 경고 (초기 텍스트 ${extracted.content.wordCount}단어)`,
        en: `Client-Side JS Blind Spot Warning (Only ${extracted.content.wordCount} words in raw HTML)`
      },
      detail: {
        ko: '대부분의 AI 크롤러는 무거운 React/SPA JS 번들을 실행하지 않아 빈 화면으로 인식합니다. SSR 또는 정적 요약 블록이 시급합니다!',
        en: 'AI crawlers see an almost empty HTML shell! Pre-render key content via SSR/SSG or static HTML.'
      }
    });
  }

  // =========================================================================
  // PILLAR 5: Citation Metadata, Freshness & Authority (15 pts)
  // =========================================================================
  const p5Checks = [];
  let p5Score = 0;

  // 5A. Title & Meta Description Precision (5 pts)
  const titleLen = extracted.title.length;
  const descLen = extracted.metaDescription.length;
  if (titleLen >= 12 && titleLen <= 75 && descLen >= 50 && descLen <= 220) {
    p5Score += 5;
    p5Checks.push({
      status: 'pass',
      points: 5,
      maxPoints: 5,
      fixTab: null,
      title: {
        ko: 'Title 및 Meta Description 인용 요약 최적화 완료',
        en: 'Optimal Title & Meta Description for Citation Cards'
      },
      detail: {
        ko: `제목(${titleLen}자)과 설명(${descLen}자)이 AI 답변 하단 출처 카드 노출에 적합합니다.`,
        en: `Title (${titleLen} chars) and description (${descLen} chars) fit AI citation card previews cleanly.`
      }
    });
  } else if (titleLen >= 5 && descLen >= 15) {
    p5Score += 3;
    p5Checks.push({
      status: 'warn',
      points: 3,
      maxPoints: 5,
      fixTab: null,
      title: {
        ko: `Title(${titleLen}자) 또는 Meta Description(${descLen}자) 길이 조정 권장`,
        en: `Tune Title (${titleLen}c) or Meta Description (${descLen}c) Length`
      },
      detail: {
        ko: 'Title은 15~65자, Meta Description은 핵심 가치와 타겟을 담아 70~160자로 작성할 때 클릭률이 가장 높습니다.',
        en: 'Aim for a 15-65 char Title and a crisp 70-160 char Meta Description summarizing your value prop.'
      }
    });
  } else {
    p5Checks.push({
      status: 'fail',
      points: 0,
      maxPoints: 5,
      fixTab: null,
      title: {
        ko: 'Title 또는 Meta Description 누락',
        en: 'Missing Title or Meta Description'
      },
      detail: {
        ko: '출처 카드에 표시될 메타 요약이 누락되어 AI 검색 결과 클릭 전환율이 저하됩니다.',
        en: 'Missing title or meta description degrades how your brand appears in AI source footnotes.'
      }
    });
  }

  // 5B. Canonical, Language & OpenGraph Brand Attribution (5 pts)
  const hasCanonical = Boolean(extracted.canonical);
  const hasOgBrand = Boolean(extracted.ogTitle && (extracted.ogSiteName || extracted.metaDescription));
  const hasLang = Boolean(extracted.lang);
  const metaPts = (hasCanonical ? 2 : 0) + (hasOgBrand ? 2 : 0) + (hasLang ? 1 : 0);
  p5Score += metaPts;
  p5Checks.push({
    status: metaPts >= 4 ? 'pass' : metaPts >= 2 ? 'warn' : 'fail',
    points: metaPts,
    maxPoints: 5,
    fixTab: null,
    title: {
      ko: 'Canonical 대표 URL, 언어(lang) 및 OpenGraph 출처 메타데이터',
      en: 'Canonical URL, Language & OpenGraph Source Attribution'
    },
    detail: {
      ko: `Canonical(${hasCanonical ? '있음' : '없음'}) · OpenGraph(${hasOgBrand ? '있음' : '부족'}) · html lang(${extracted.lang || '미지정'})`,
      en: `Canonical: ${hasCanonical ? 'Yes' : 'Missing'} · OpenGraph: ${hasOgBrand ? 'Yes' : 'Incomplete'} · lang: ${extracted.lang || 'unset'}`
    }
  });

  // 5C. Freshness Timestamp & Outbound Authority Citations (5 pts)
  const hasFreshness = Boolean(extracted.dateModified);
  const hasExternalCitations = extracted.externalDomainCount >= 1;
  const authPts = (hasFreshness ? 3 : 0) + (hasExternalCitations ? 2 : 0);
  p5Score += authPts;
  p5Checks.push({
    status: authPts >= 4 ? 'pass' : authPts >= 2 ? 'warn' : 'fail',
    points: authPts,
    maxPoints: 5,
    fixTab: 'jsonld',
    title: {
      ko: '문서 최신성(dateModified) 및 외부 신뢰 출처 연결',
      en: 'Content Freshness Signal & Authoritative Reference Links'
    },
    detail: {
      ko: `최신 수정일 시그널(${hasFreshness ? '감지됨' : '미감지'}) · 외부 도메인 연결(${extracted.externalDomainCount}개). 최신 날짜 메타가 있는 문서는 AI 검색 우선순위가 높습니다.`,
      en: `Freshness signal: ${hasFreshness ? 'Detected' : 'Missing'} · Outbound domains: ${extracted.externalDomainCount}. Recency timestamps strongly boost RAG reranking.`
    }
  });

  // =========================================================================
  // Overall & Engine-Specific Citation Readiness Scores
  // =========================================================================
  const overallScore = Math.min(100, Math.max(0, p1Score + p2Score + p3Score + p4Score + p5Score));
  const grade = gradeFromScore(overallScore);

  const botAllowed = (name) => {
    const found = crawlerEval.matrix.find((b) => b.agent === name);
    return found ? found.allowed : true;
  };

  // Engine-specific scores reflect each AI platform's actual crawler & ranking preferences
  const chatgptScore =
    !botAllowed('OAI-SearchBot') || hasNoIndexOrNoSnippet
      ? Math.min(22, Math.round(overallScore * 0.25))
      : Math.min(
          100,
          Math.round(
            (p1Score / 25) * 28 +
              (p3Score / 20) * 32 +
              (p2Score / 25) * 20 +
              (p4Score / 15) * 10 +
              (p5Score / 15) * 10
          )
        );

  const perplexityScore =
    !botAllowed('PerplexityBot') || hasNoIndexOrNoSnippet
      ? Math.min(20, Math.round(overallScore * 0.22))
      : Math.min(
          100,
          Math.round(
            (p1Score / 25) * 26 +
              (p3Score / 20) * 34 +
              (p4Score / 15) * 22 +
              (p5Score / 15) * 18
          )
        );

  const claudeScore =
    !botAllowed('Claude-SearchBot') || hasNoIndexOrNoSnippet
      ? Math.min(22, Math.round(overallScore * 0.25))
      : Math.min(
          100,
          Math.round(
            (p1Score / 25) * 24 +
              (p4Score / 15) * 34 +
              (p3Score / 20) * 26 +
              (p2Score / 25) * 16
          )
        );

  const googleAioScore =
    !botAllowed('Googlebot') || hasNoIndexOrNoSnippet
      ? Math.min(18, Math.round(overallScore * 0.2))
      : Math.min(
          100,
          Math.round(
            (p2Score / 25) * 38 +
              (p3Score / 20) * 26 +
              (p1Score / 25) * 18 +
              (p5Score / 15) * 18
          )
        );

  const pillars = [
    {
      id: 'crawlers',
      score: p1Score,
      maxScore: 25,
      name: { ko: 'AI 크롤러 접근 & 색인 정책', en: 'AI Crawler Access & Governance' },
      checks: p1Checks
    },
    {
      id: 'schema',
      score: p2Score,
      maxScore: 25,
      name: { ko: 'JSON-LD 엔티티 & 답변 스키마', en: 'Schema.org & Entity Graph' },
      checks: p2Checks
    },
    {
      id: 'citability',
      score: p3Score,
      maxScore: 20,
      name: { ko: 'RAG 인용 구조 & 팩트 밀도', en: 'RAG Answer Citability & Facts' },
      checks: p3Checks
    },
    {
      id: 'agent_readability',
      score: p4Score,
      maxScore: 15,
      name: { ko: 'llms.txt & 비-JS 본문 가독성', en: 'llms.txt & Non-JS Readability' },
      checks: p4Checks
    },
    {
      id: 'metadata',
      score: p5Score,
      maxScore: 15,
      name: { ko: '출처 메타데이터 & 최신성 신뢰도', en: 'Citation Metadata & Freshness' },
      checks: p5Checks
    }
  ];

  // Build prioritized Quick-Win Roadmap sorted by recoverable points!
  const actionRoadmap = [];
  for (const pillar of pillars) {
    for (const check of pillar.checks) {
      const gain = check.maxPoints - check.points;
      if (gain >= 2) {
        actionRoadmap.push({
          pillarId: pillar.id,
          potentialGain: gain,
          status: check.status,
          fixTab: check.fixTab,
          title: check.title,
          detail: check.detail
        });
      }
    }
  }
  actionRoadmap.sort((a, b) => b.potentialGain - a.potentialGain);

  // Realistic projected lift after applying the 4 auto-generated files
  // (robots.txt & llms.txt recover ~100%; JSON-LD ~85%; Answer Capsule ~55% of content/CSR gaps)
  const fixableGain = actionRoadmap.reduce((acc, item) => {
    if (!item.fixTab) return acc;
    if (item.fixTab === 'robots' || item.fixTab === 'llms') return acc + item.potentialGain;
    if (item.fixTab === 'jsonld') return acc + Math.round(item.potentialGain * 0.85);
    if (item.fixTab === 'capsule') return acc + Math.round(item.potentialGain * 0.55);
    return acc;
  }, 0);

  const cappedGain = overallScore < 40 ? Math.min(44, fixableGain) : fixableGain;
  const projectedScoreAfterFixes = Math.min(96, Math.max(overallScore, overallScore + cappedGain));

  const generatedPack = generateCodePack(extracted);

  return {
    url: bundle.finalUrl,
    requestedUrl: bundle.requestedUrl,
    origin: bundle.origin,
    hostname: bundle.hostname,
    fetchedAt: new Date().toISOString(),
    httpStatus: bundle.page.status,
    responseTimeMs: bundle.page.elapsedMs,
    sourceMode: bundle.page.sourceMode || 'live_crawl',
    overallScore,
    projectedScoreAfterFixes,
    grade,
    engineScores: {
      chatgpt: chatgptScore,
      perplexity: perplexityScore,
      claude: claudeScore,
      googleAio: googleAioScore
    },
    crawlerMatrix: crawlerEval,
    llmsInspection: llmsEval,
    pillars,
    actionRoadmap: actionRoadmap.slice(0, 6),
    extracted,
    generatedPack
  };
}

/**
 * Competitor Side-by-Side AEO Battlecard Gap Analysis
 */
function compareAudits(yours, competitor) {
  const scoreDelta = yours.overallScore - competitor.overallScore;
  const pillarGaps = yours.pillars.map((p, idx) => {
    const compP = competitor.pillars[idx];
    return {
      id: p.id,
      name: p.name,
      yourScore: p.score,
      competitorScore: compP.score,
      maxScore: p.maxScore,
      delta: p.score - compP.score
    };
  });

  const engineGaps = {
    chatgpt: yours.engineScores.chatgpt - competitor.engineScores.chatgpt,
    perplexity: yours.engineScores.perplexity - competitor.engineScores.perplexity,
    claude: yours.engineScores.claude - competitor.engineScores.claude,
    googleAio: yours.engineScores.googleAio - competitor.engineScores.googleAio
  };

  const overtakeActions = pillarGaps
    .filter((g) => g.delta < 0)
    .sort((a, b) => a.delta - b.delta)
    .map((g) => ({
      pillarId: g.id,
      deficit: Math.abs(g.delta),
      name: g.name
    }));

  return {
    scoreDelta,
    winner: scoreDelta > 0 ? 'yours' : scoreDelta < 0 ? 'competitor' : 'tie',
    pillarGaps,
    engineGaps,
    overtakeActions
  };
}

/**
 * Offline Zero-Cost RAG Answer & Citation Simulator
 * Shows how an AI Answer Engine synthesizes an answer from the audited page's non-JS HTML & schema,
 * and flags exact citation blockers or missing facts.
 */
function simulateRagCitation(audit, userQuery = '') {
  const ext = audit.extracted;
  const brand = ext.brandName || audit.hostname;
  const blockedBots = audit.crawlerMatrix.summary.blockedCriticalSearch;
  const query =
    userQuery.trim() ||
    (/[가-힣]/.test(ext.title || '')
      ? `${brand}의 핵심 서비스와 주요 특징, 추천 대상은?`
      : `What is ${brand}, what are its key features, and is it worth using?`);

  const citationLikelihood =
    blockedBots.length >= 2
      ? 'low'
      : audit.overallScore >= 72
        ? 'high'
        : audit.overallScore >= 48
          ? 'medium'
          : 'low';

  const extractedFacts = [];
  if (ext.metaDescription) extractedFacts.push(ext.metaDescription);
  if (ext.leadParagraph && ext.leadParagraph !== ext.metaDescription) {
    extractedFacts.push(ext.leadParagraph);
  }
  if (ext.headings.h2.length > 0) {
    extractedFacts.push(`Topics detected: ${ext.headings.h2.slice(0, 5).join(' · ')}`);
  }
  if (ext.content.statSamples && ext.content.statSamples.length > 0) {
    extractedFacts.push(`Quantitative anchors: ${ext.content.statSamples.join(', ')}`);
  }

  const blindSpots = [];
  if (blockedBots.length > 0) {
    blindSpots.push({
      ko: `robots.txt에서 ${blockedBots.join(', ')} 접근이 차단되어 해당 엔진에서는 실시간 출처 인용이 누락됩니다.`,
      en: `robots.txt blocks ${blockedBots.join(', ')}, preventing live citation links on those engines.`
    });
  }
  if (ext.schema.validBlocks === 0) {
    blindSpots.push({
      ko: 'JSON-LD 엔티티 스키마가 없어 요금·기능·FAQ 정보를 경쟁사 블로그나 서드파티 리뷰에서 대신 가져올 위험이 큽니다.',
      en: 'No JSON-LD schema found; AI engines may pull outdated info from third-party review sites instead of your domain.'
    });
  }
  if (ext.content.wordCount < 100) {
    blindSpots.push({
      ko: `초기 HTML 내 읽을 수 있는 단어가 ${ext.content.wordCount}개뿐이어서 RAG 검색 청크 점수가 낮게 산출됩니다.`,
      en: `Only ${ext.content.wordCount} server-rendered words available for vector chunk indexing.`
    });
  }
  if (!audit.llmsInspection.exists) {
    blindSpots.push({
      ko: '/llms.txt가 없어 AI 에이전트가 핵심 문서 경로를 한 번에 탐색하지 못합니다.',
      en: 'No /llms.txt present to guide AI research agents to your canonical pages.'
    });
  }

  const isKo = /[가-힣]/.test(query);
  const simulatedAnswer =
    blockedBots.includes('OAI-SearchBot') && blockedBots.includes('PerplexityBot')
      ? isKo
        ? `[인용 실패 경고] 현재 ${audit.hostname}의 robots.txt가 주요 AI 검색 봇을 차단하고 있어, 공식 사이트 대신 외부 커뮤니티나 서드파티 요약글만 인용됩니다.`
        : `[Citation Blocked] ${audit.hostname} blocks primary AI search bots in robots.txt, forcing answer engines to cite third-party directories instead of your official site.`
      : isKo
        ? `**${brand}**(${audit.hostname})은(는) ${ext.metaDescription || ext.leadParagraph || ext.title || '해당 도메인의 공식 웹 서비스'}입니다.${
            ext.headings.h2.length > 0
              ? ` 주요 제공 영역으로는 **${ext.headings.h2.slice(0, 3).join(', ')}** 등이 확인됩니다.`
              : ''
          }${
            ext.content.statSamples.length > 0
              ? ` 공개된 지표 기준 ${ext.content.statSamples.slice(0, 2).join(', ')} 등의 수치 정보가 페이지 내에 명시되어 있습니다.`
              : ' 다만 공식 페이지 내 정형화된 FAQ 스키마 및 정량 스펙 요약이 보강되면 직접 인용 순위가 더 높아질 수 있습니다.'
          } [출처: ${audit.hostname}]`
        : `**${brand}** (${audit.hostname}) provides ${ext.metaDescription || ext.leadParagraph || ext.title || 'digital products and resources hosted on its official domain'}.${
            ext.headings.h2.length > 0
              ? ` Core areas highlighted on the page include **${ext.headings.h2.slice(0, 3).join(', ')}**.`
              : ''
          }${
            ext.content.statSamples.length > 0
              ? ` Notable verifiable figures mentioned on-page include ${ext.content.statSamples.slice(0, 2).join(', ')}.`
              : ' Adding structured FAQPage JSON-LD and concrete benchmark figures would strengthen first-party citation rank.'
          } [Source: ${audit.hostname}]`;

  return {
    query,
    citationLikelihood,
    simulatedAnswer,
    extractedFacts,
    blindSpots
  };
}

module.exports = {
  analyzeSiteBundle,
  compareAudits,
  simulateRagCitation,
  extractHtmlSignals
};
