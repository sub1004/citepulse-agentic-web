/**
 * CitePulse AEO — Auto-Fix Code Pack Generator
 * Synthesizes 4 production-ready files tailored to the crawled website:
 * 1. robots.txt (Dual Mode: Search-Allowed/Training-Blocked vs Max AI Visibility)
 * 2. llms.txt (v2 Markdown Standard site map for AI agents)
 * 3. aeo-schema.jsonld.html (Organization + WebSite + WebPage Speakable + FAQPage)
 * 4. aeo-answer-capsule.html (Semantic RAG Direct-Answer & Key Facts block)
 */

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function generateRobotsTxtPack(extracted) {
  const origin = extracted.origin || 'https://example.com';
  const sitemapUrl = extracted.sitemapUrl || `${origin}/sitemap.xml`;

  const balanced = `# =====================================================================
# CitePulse AEO Policy: AI Search Citations ON / Model Pretraining OFF
# Target: ${origin}
# Allows ChatGPT Search, Perplexity, Claude Search & Google AI Overviews
# while protecting proprietary content from raw LLM pretraining scrapes.
# =====================================================================

User-agent: *
Allow: /

# --- 1. ALLOW Live AI Answer & Search Citation Engines ---
User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: Googlebot
Allow: /

User-agent: Applebot
Allow: /

# --- 2. BLOCK Foundation Model Pretraining Scrapers ---
User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

User-agent: Google-Extended
Disallow: /

User-agent: Applebot-Extended
Disallow: /

User-agent: CCBot
Disallow: /

Sitemap: ${sitemapUrl}
`;

  const maxVisibility = `# =====================================================================
# CitePulse AEO Policy: Maximum AI Search & LLM Brand Memory
# Target: ${origin}
# Explicitly allows both live AI Answer Engines AND foundation model
# crawlers so future LLM weights retain parametric knowledge of your brand.
# =====================================================================

User-agent: *
Allow: /

# --- Live AI Search & Citation Crawlers ---
User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: Googlebot
Allow: /

User-agent: Applebot
Allow: /

# --- Foundation Model Memory Crawlers ---
User-agent: GPTBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Applebot-Extended
Allow: /

User-agent: CCBot
Allow: /

Sitemap: ${sitemapUrl}
`;

  return { balanced, maxVisibility };
}

function categorizeLinks(links = [], origin = '') {
  const docs = [];
  const product = [];
  const optional = [];
  const seen = new Set();

  for (const link of links) {
    if (!link.url || seen.has(link.url)) continue;
    seen.add(link.url);
    const lowerUrl = link.url.toLowerCase();
    const lowerText = (link.text || '').toLowerCase();

    if (/login|signin|signup|register|cart|checkout|privacy|terms|cookie/i.test(lowerUrl)) {
      optional.push(link);
    } else if (/doc|guide|api|faq|help|learn|tutorial|blog|resource|문서|가이드|도움말|블로그/i.test(lowerUrl + ' ' + lowerText)) {
      docs.push(link);
    } else {
      product.push(link);
    }
  }

  return {
    product: product.slice(0, 6),
    docs: docs.slice(0, 6),
    optional: optional.slice(0, 4),
    origin
  };
}

function generateLlmsTxt(extracted) {
  const brand = extracted.brandName || extracted.hostname || 'Site';
  const summary =
    extracted.metaDescription ||
    extracted.leadParagraph ||
    `${brand} official website, core offerings, and authoritative reference pages.`;
  const url = extracted.finalUrl || extracted.origin;
  const groups = categorizeLinks(extracted.internalLinks || [], extracted.origin);

  const lines = [
    `# ${brand}`,
    '',
    `> ${summary.replace(/\s+/g, ' ').trim()}`,
    '',
    extracted.leadParagraph && extracted.leadParagraph !== summary
      ? `${extracted.leadParagraph.replace(/\s+/g, ' ').trim()}\n`
      : null,
    '## Core Pages & Offerings',
    `- [${extracted.title || brand + ' Home'}](${url}): Primary overview and canonical landing page.`
  ].filter((x) => x !== null);

  for (const item of groups.product) {
    if (item.url === url) continue;
    lines.push(`- [${item.text}](${item.url}): Key product/service information on ${brand}.`);
  }

  if (groups.docs.length > 0) {
    lines.push('', '## Documentation, Guides & FAQ');
    for (const item of groups.docs) {
      lines.push(`- [${item.text}](${item.url}): Reference documentation and user guide.`);
    }
  } else {
    lines.push(
      '',
      '## Key Topics Covered',
      ...(extracted.headings.h2.slice(0, 5).map((h) => `- ${h}`) || [
        `- ${brand} core features and specifications`
      ])
    );
  }

  if (groups.optional.length > 0) {
    lines.push('', '## Optional');
    for (const item of groups.optional) {
      lines.push(`- [${item.text}](${item.url}): Policy or secondary account link.`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

function buildSmartFaqItems(extracted) {
  if (extracted.qaPairs && extracted.qaPairs.length >= 2) {
    return extracted.qaPairs.slice(0, 5);
  }

  const brand = extracted.brandName || extracted.hostname;
  const summary =
    extracted.metaDescription ||
    extracted.leadParagraph ||
    `${brand} provides specialized digital solutions and services accessible at ${extracted.origin}.`;

  const faqs = [...(extracted.qaPairs || [])];

  const isKorean =
    /[가-힣]/.test(extracted.title || '') ||
    /[가-힣]/.test(extracted.metaDescription || '') ||
    (extracted.lang || '').toLowerCase().startsWith('ko');

  if (isKorean) {
    if (faqs.length < 3) {
      faqs.push({
        question: `${brand}은(는) 어떤 서비스이며 핵심 가치는 무엇인가요?`,
        answer: summary
      });
    }
    if (extracted.headings.h2.length > 0 && faqs.length < 4) {
      const topTopics = extracted.headings.h2.slice(0, 4).join(', ');
      faqs.push({
        question: `${brand}에서 제공하는 주요 기능과 핵심 주제는 무엇인가요?`,
        answer: `${brand}의 핵심 구성 요소는 ${topTopics} 등으로 이루어져 있으며, 공식 웹사이트(${extracted.finalUrl})에서 최신 사양을 확인할 수 있습니다.`
      });
    }
    if (faqs.length < 4) {
      faqs.push({
        question: `${brand} 도입 및 시작은 어떻게 진행하나요?`,
        answer: `공식 페이지(${extracted.finalUrl})를 통해 서비스 상세 안내, 요금 정책 및 문의 절차를 바로 확인하고 시작할 수 있습니다.`
      });
    }
  } else {
    if (faqs.length < 3) {
      faqs.push({
        question: `What is ${brand} and who is it built for?`,
        answer: summary
      });
    }
    if (extracted.headings.h2.length > 0 && faqs.length < 4) {
      const topTopics = extracted.headings.h2.slice(0, 4).join(', ');
      faqs.push({
        question: `What are the core capabilities covered by ${brand}?`,
        answer: `${brand} focuses on ${topTopics}. Full specifications and live resources are available at ${extracted.finalUrl}.`
      });
    }
    if (faqs.length < 4) {
      faqs.push({
        question: `How do I get started with ${brand}?`,
        answer: `Visit ${extracted.finalUrl} to explore documentation, current plans, and onboarding options.`
      });
    }
  }

  return faqs.slice(0, 5);
}

function generateJsonLdSchema(extracted) {
  const brand = extracted.brandName || extracted.hostname;
  const origin = extracted.origin;
  const pageUrl = extracted.canonical || extracted.finalUrl || origin;
  const summary =
    extracted.metaDescription ||
    extracted.leadParagraph ||
    `${brand} official resource at ${pageUrl}`;
  const faqs = buildSmartFaqItems(extracted);

  const graph = [
    {
      '@type': 'Organization',
      '@id': `${origin}/#organization`,
      name: brand,
      url: origin,
      ...(extracted.ogImage ? { logo: extracted.ogImage } : {}),
      ...(extracted.socialLinks && extracted.socialLinks.length > 0
        ? { sameAs: extracted.socialLinks }
        : {})
    },
    {
      '@type': 'WebSite',
      '@id': `${origin}/#website`,
      url: origin,
      name: brand,
      publisher: { '@id': `${origin}/#organization` },
      inLanguage: extracted.lang || 'en'
    },
    {
      '@type': 'WebPage',
      '@id': `${pageUrl}#webpage`,
      url: pageUrl,
      name: extracted.title || brand,
      description: summary,
      isPartOf: { '@id': `${origin}/#website` },
      about: { '@id': `${origin}/#organization` },
      dateModified: extracted.dateModified || new Date().toISOString().split('T')[0],
      speakable: {
        '@type': 'SpeakableSpecification',
        cssSelector: ['.aeo-direct-answer', 'h1', '.aeo-faq-answer']
      }
    },
    {
      '@type': 'FAQPage',
      '@id': `${pageUrl}#faq`,
      mainEntity: faqs.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer
        }
      }))
    }
  ];

  const payload = {
    '@context': 'https://schema.org',
    '@graph': graph
  };

  return `<script type="application/ld+json">\n${JSON.stringify(payload, null, 2)}\n</script>`;
}

function generateAnswerCapsuleHtml(extracted) {
  const brand = extracted.brandName || extracted.hostname;
  const isKorean =
    /[가-힣]/.test(extracted.title || '') ||
    /[가-힣]/.test(extracted.metaDescription || '') ||
    (extracted.lang || '').toLowerCase().startsWith('ko');
  const summary =
    extracted.metaDescription ||
    extracted.leadParagraph ||
    `${brand} official overview and verified reference summary.`;
  const faqs = buildSmartFaqItems(extracted);
  const keyTopics = extracted.headings.h2.slice(0, 4);

  return `<!-- CitePulse AEO Direct-Answer & Citation Capsule -->
<!-- Place near the top or bottom of your <main> content so RAG crawlers extract crisp, high-confidence citations -->
<section class="aeo-citation-capsule" aria-label="${isKorean ? '핵심 요약 및 자주 묻는 질문' : 'Key Summary & Verified FAQ'}">
  <div class="aeo-direct-answer">
    <h2>${escapeHtml(isKorean ? `${brand} 핵심 요약 (TL;DR)` : `${brand} At a Glance (TL;DR)`)}</h2>
    <p><strong>${escapeHtml(brand)}</strong>: ${escapeHtml(summary)}</p>
    ${
      keyTopics.length > 0
        ? `<ul>\n${keyTopics.map((t) => `      <li>${escapeHtml(t)}</li>`).join('\n')}\n    </ul>`
        : ''
    }
  </div>

  <div class="aeo-faq-list">
    <h2>${isKorean ? '자주 묻는 질문 (FAQ)' : 'Frequently Asked Questions'}</h2>
${faqs
  .map(
    (f) => `    <details>
      <summary><strong>${escapeHtml(f.question)}</strong></summary>
      <p class="aeo-faq-answer">${escapeHtml(f.answer)}</p>
    </details>`
  )
  .join('\n')}
  </div>
</section>`;
}

function generateCodePack(extracted) {
  const robotsPack = generateRobotsTxtPack(extracted);
  return {
    robotsBalanced: robotsPack.balanced,
    robotsMaxVisibility: robotsPack.maxVisibility,
    llmsTxt: generateLlmsTxt(extracted),
    jsonLdHtml: generateJsonLdSchema(extracted),
    answerCapsuleHtml: generateAnswerCapsuleHtml(extracted)
  };
}

module.exports = {
  generateCodePack,
  buildSmartFaqItems
};
