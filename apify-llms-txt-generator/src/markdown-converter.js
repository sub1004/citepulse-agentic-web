/**
 * CitePulse Bulk llms.txt Generator — Deterministic HTML-to-Clean-Markdown Converter
 *
 * Zero-LLM-cost DOM extraction & Markdown synthesis:
 * - Extracts <a href> discovery links across full DOM (including <nav>/<header>) before stripping chrome
 * - Strips scripts, styles, SVGs, cookie banners, navbars, footers, sidebars, and forms
 * - Converts headings, paragraphs, GFM tables, nested lists, fenced code blocks, blockquotes, and Q&A details
 * - Classifies each page into llmstxt.org H2 sections: Product, Docs & Guides, Pricing, Blog & Resources, Optional
 */

const { parse } = require('node-html-parser');

const CATEGORY_META = {
  product: { id: 'product', heading: 'Product', order: 1 },
  docs: { id: 'docs', heading: 'Docs & Guides', order: 2 },
  pricing: { id: 'pricing', heading: 'Pricing', order: 3 },
  blog: { id: 'blog', heading: 'Blog & Resources', order: 4 },
  optional: { id: 'optional', heading: 'Optional', order: 5 }
};

function decodeEntities(str = '') {
  return String(str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '...')
    .replace(/&rsquo;|&lsquo;|&#39;|&apos;/gi, "'")
    .replace(/&rdquo;|&ldquo;|&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function collapseInlineWhitespace(str = '') {
  return decodeEntities(str).replace(/\s+/g, ' ').trim();
}

function countWords(text = '') {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`|_\-\[\]()]/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function truncateAtWord(str = '', maxLen = 160) {
  const clean = collapseInlineWhitespace(str);
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const base = lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${base.replace(/[.,;:!\-]+$/, '')}...`;
}

function deriveBrandName(hostname = '', ogSiteName = '', rawTitle = '') {
  if (ogSiteName && ogSiteName.trim().length >= 2 && ogSiteName.trim().length <= 42) {
    return collapseInlineWhitespace(ogSiteName);
  }
  if (rawTitle) {
    const parts = rawTitle.split(/\s*[|\-–—:]\s*/).map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      if (last.length >= 2 && last.length <= 30) {
        return last;
      }
    }
  }
  const cleanHost = String(hostname || 'Website').replace(/^www\./i, '');
  const primary = cleanHost.split('.')[0] || 'Website';
  return primary.charAt(0).toUpperCase() + primary.slice(1);
}

function cleanPageTitle(rawTitle = '', h1 = '', brandName = '', isHomepage = false) {
  const cleanH1 = collapseInlineWhitespace(h1);
  const cleanRaw = collapseInlineWhitespace(rawTitle);

  if (isHomepage) {
    if (cleanRaw && cleanRaw.length <= 85) return cleanRaw;
    if (brandName && cleanH1) return `${brandName} — ${truncateAtWord(cleanH1, 65)}`;
    return brandName || cleanH1 || 'Home';
  }

  if (cleanRaw) {
    const suffixPattern = brandName
      ? new RegExp(`\\s*[|\\-–—:]\\s*${brandName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
      : null;
    const stripped = suffixPattern ? cleanRaw.replace(suffixPattern, '').trim() : cleanRaw;
    if (stripped.length >= 3 && stripped.length <= 90) {
      return stripped;
    }
  }

  if (cleanH1 && cleanH1.length >= 2) {
    return truncateAtWord(cleanH1, 90);
  }
  return cleanRaw || brandName || 'Page';
}

function classifyPageCategory(urlStr, title = '', h1 = '') {
  let u;
  try {
    u = new URL(urlStr);
  } catch {
    return 'product';
  }

  const host = u.hostname.toLowerCase();
  const pathname = (u.pathname || '/').toLowerCase();
  const titleHint = `${title} ${h1}`.toLowerCase();

  // Root path classification depends on subdomain
  if (pathname === '/' || pathname === '') {
    if (/^(docs|developer|developers|dev|api|help|support)\./.test(host)) return 'docs';
    if (/^(blog|news)\./.test(host)) return 'blog';
    return 'product';
  }

  // 1. Optional / secondary legal & utility pages (per llmstxt.org ## Optional spec)
  if (
    /\/(privacy|terms|tos|legal|cookie|cookies|gdpr|dpa|subprocessors|imprint|disclaimer|careers|jobs|hiring|contact|login|signin|sign-in|signup|sign-up|register|status|sitemap|brand-assets|press-kit)(\/|$|-)/i.test(
      pathname
    )
  ) {
    return 'optional';
  }

  // 2. Pricing & Plans
  if (
    /\/(pricing|plans|billing|rate-card|enterprise-pricing|cost)(\/|$|-)/i.test(pathname) ||
    /\b(pricing|plans & pricing|subscription plans)\b/i.test(titleHint)
  ) {
    return 'pricing';
  }

  // 3. Docs, Guides, API Reference, Tutorials, FAQ, Changelog
  if (
    /^(docs|developer|developers|dev|api|help|support)\./.test(host) ||
    /\/(docs|documentation|guide|guides|api|api-reference|reference|sdk|cli|mcp|quickstart|getting-started|tutorial|tutorials|learn|manual|handbook|faq|faqs|help|support|changelog|release-notes|integrations-docs)(\/|$|-)/i.test(
      pathname
    )
  ) {
    return 'docs';
  }

  // 4. Blog, Case Studies, Comparisons & Resources
  if (
    /^(blog|news)\./.test(host) ||
    /\/(blog|blogs|post|posts|article|articles|news|resources|case-studies|case-study|customers|benchmarks|whitepaper|whitepapers|webinar|webinars|podcast|compare|vs)(\/|$|-)/i.test(
      pathname
    )
  ) {
    return 'blog';
  }

  // 5. Core Product, Features, Solutions, Security, Enterprise, About
  return 'product';
}

function renderTableMarkdown(tableNode) {
  const rows = tableNode.querySelectorAll('tr');
  if (!rows || rows.length === 0) return '';

  const matrix = [];
  let maxCols = 0;

  for (const tr of rows) {
    const cells = tr.querySelectorAll('th, td');
    if (!cells || cells.length === 0) continue;
    const rowValues = cells.map((c) =>
      collapseInlineWhitespace(c.text || '').replace(/\|/g, '\\|')
    );
    if (rowValues.every((v) => !v)) continue;
    maxCols = Math.max(maxCols, rowValues.length);
    matrix.push(rowValues);
  }

  if (matrix.length === 0 || maxCols === 0) return '';

  const normalized = matrix.map((r) => {
    const padded = r.slice(0, maxCols);
    while (padded.length < maxCols) padded.push('');
    return padded;
  });

  const header = `| ${normalized[0].join(' | ')} |`;
  const divider = `| ${normalized[0].map(() => '---').join(' | ')} |`;
  const body = normalized.slice(1).map((r) => `| ${r.join(' | ')} |`);

  return `\n\n${[header, divider, ...body].join('\n')}\n\n`;
}

function nodeToMarkdown(node, baseUrl, context = { listDepth: 0, inPre: false }) {
  if (!node) return '';

  // TextNode
  if (node.nodeType === 3) {
    const raw = node.rawText ?? node.text ?? '';
    if (context.inPre) {
      return decodeEntities(raw);
    }
    const decoded = decodeEntities(raw).replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ');
    return decoded;
  }

  if (node.nodeType !== 1) return '';

  const tag = (node.rawTagName || node.tagName || '').toLowerCase();

  if (
    tag === 'script' ||
    tag === 'style' ||
    tag === 'noscript' ||
    tag === 'svg' ||
    tag === 'canvas' ||
    tag === 'iframe'
  ) {
    return '';
  }

  if (tag === 'br') return '  \n';
  if (tag === 'hr') return '\n\n---\n\n';

  if (/^h[1-6]$/.test(tag)) {
    const level = Number.parseInt(tag[1], 10);
    const text = collapseInlineWhitespace(
      node.childNodes.map((c) => nodeToMarkdown(c, baseUrl, context)).join('')
    );
    if (!text) return '';
    return `\n\n${'#'.repeat(level)} ${text}\n\n`;
  }

  if (tag === 'pre') {
    const codeChild = node.querySelector('code');
    const classAttr = (codeChild?.getAttribute('class') || node.getAttribute('class') || '').trim();
    const langMatch = classAttr.match(/(?:language|lang)-([a-z0-9_+-]+)/i);
    const lang = langMatch ? langMatch[1].toLowerCase() : '';
    const codeRaw = decodeEntities((codeChild || node).rawText || (codeChild || node).text || '')
      .replace(/^\n+|\n+$/g, '');
    if (!codeRaw.trim()) return '';
    return `\n\n\`\`\`${lang}\n${codeRaw}\n\`\`\`\n\n`;
  }

  if (tag === 'code') {
    const inlineCode = collapseInlineWhitespace(node.rawText || node.text || '');
    if (!inlineCode) return '';
    const fence = inlineCode.includes('`') ? '``' : '`';
    return `${fence}${inlineCode}${fence}`;
  }

  if (tag === 'strong' || tag === 'b') {
    const inner = collapseInlineWhitespace(
      node.childNodes.map((c) => nodeToMarkdown(c, baseUrl, context)).join('')
    );
    return inner ? `**${inner}**` : '';
  }

  if (tag === 'em' || tag === 'i') {
    const inner = collapseInlineWhitespace(
      node.childNodes.map((c) => nodeToMarkdown(c, baseUrl, context)).join('')
    );
    return inner ? `*${inner}*` : '';
  }

  if (tag === 'a') {
    const href = (node.getAttribute('href') || '').trim();
    const label = collapseInlineWhitespace(node.text || '');
    if (!label) return '';
    if (!href || href.startsWith('#') || /^(javascript|mailto|tel):/i.test(href)) {
      return label;
    }
    try {
      const resolved = new URL(href, baseUrl).href;
      return `[${label.replace(/\[/g, '(').replace(/\]/g, ')')}](${resolved})`;
    } catch {
      return label;
    }
  }

  if (tag === 'img') {
    const alt = collapseInlineWhitespace(node.getAttribute('alt') || '');
    const src = (node.getAttribute('src') || '').trim();
    if (!alt || alt.length < 3 || !src || src.startsWith('data:')) return '';
    try {
      const resolved = new URL(src, baseUrl).href;
      return `![${alt}](${resolved})`;
    } catch {
      return '';
    }
  }

  if (tag === 'table') {
    return renderTableMarkdown(node);
  }

  if (tag === 'ul' || tag === 'ol') {
    const ordered = tag === 'ol';
    const items = node.childNodes.filter(
      (c) => c.nodeType === 1 && (c.rawTagName || c.tagName || '').toLowerCase() === 'li'
    );
    if (items.length === 0) return '';

    const indent = '  '.repeat(context.listDepth);
    const renderedItems = [];
    let num = 1;

    for (const li of items) {
      const parts = [];
      const nestedBlocks = [];

      for (const child of li.childNodes) {
        const childTag =
          child.nodeType === 1 ? (child.rawTagName || child.tagName || '').toLowerCase() : '';
        if (childTag === 'ul' || childTag === 'ol') {
          const nested = nodeToMarkdown(child, baseUrl, {
            ...context,
            listDepth: context.listDepth + 1
          }).trimEnd();
          if (nested) nestedBlocks.push(nested);
        } else {
          parts.push(nodeToMarkdown(child, baseUrl, context));
        }
      }

      const lineText = parts.join('').replace(/\s+/g, ' ').trim();
      const bullet = ordered ? `${num++}. ` : '- ';
      if (lineText || nestedBlocks.length > 0) {
        let entry = `${indent}${bullet}${lineText}`;
        if (nestedBlocks.length > 0) {
          entry += `\n${nestedBlocks.map((b) => b.replace(/^\n+/, '')).join('\n')}`;
        }
        renderedItems.push(entry);
      }
    }

    if (renderedItems.length === 0) return '';
    return context.listDepth === 0
      ? `\n\n${renderedItems.join('\n')}\n\n`
      : `\n${renderedItems.join('\n')}`;
  }

  if (tag === 'blockquote') {
    const inner = node.childNodes
      .map((c) => nodeToMarkdown(c, baseUrl, context))
      .join('')
      .trim();
    if (!inner) return '';
    const quoted = inner
      .split(/\r?\n/)
      .map((line) => `> ${line.trimEnd()}`)
      .join('\n');
    return `\n\n${quoted}\n\n`;
  }

  if (tag === 'details') {
    const summaryNode = node.querySelector('summary');
    const summaryText = summaryNode ? collapseInlineWhitespace(summaryNode.text || '') : '';
    if (summaryNode) summaryNode.remove();
    const bodyMd = node.childNodes
      .map((c) => nodeToMarkdown(c, baseUrl, context))
      .join('')
      .trim();
    if (!summaryText && !bodyMd) return '';
    return `\n\n### ${summaryText || 'Details'}\n\n${bodyMd}\n\n`;
  }

  if (tag === 'p') {
    const inner = node.childNodes
      .map((c) => nodeToMarkdown(c, baseUrl, context))
      .join('')
      .replace(/[ \t]+/g, ' ')
      .trim();
    return inner ? `\n\n${inner}\n\n` : '';
  }

  if (tag === 'dt') {
    const inner = collapseInlineWhitespace(
      node.childNodes.map((c) => nodeToMarkdown(c, baseUrl, context)).join('')
    );
    return inner ? `\n\n**${inner}**\n` : '';
  }

  if (tag === 'dd') {
    const inner = collapseInlineWhitespace(
      node.childNodes.map((c) => nodeToMarkdown(c, baseUrl, context)).join('')
    );
    return inner ? `: ${inner}\n` : '';
  }

  const childrenMd = node.childNodes.map((c) => nodeToMarkdown(c, baseUrl, context)).join('');
  if (
    tag === 'section' ||
    tag === 'article' ||
    tag === 'main' ||
    tag === 'div' ||
    tag === 'header'
  ) {
    return `\n${childrenMd}\n`;
  }
  return childrenMd;
}

function normalizeMarkdownSpacing(md = '') {
  return String(md)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Parses raw HTML for a crawled URL and returns clean Markdown, metadata,
 * category classification, and discovered links.
 */
function extractPageContent(html, pageUrl, { isHomepage = false, siteBrandHint = '' } = {}) {
  const root = parse(String(html || ''), {
    lowerCaseTagName: true,
    comment: false,
    blockTextElements: {
      script: true,
      noscript: true,
      style: true
    }
  });

  let parsedUrl;
  try {
    parsedUrl = new URL(pageUrl);
  } catch {
    parsedUrl = new URL('https://example.com/');
  }

  // 1. Metadata extraction
  const rawTitle = collapseInlineWhitespace(root.querySelector('title')?.text || '');
  const ogSiteName = collapseInlineWhitespace(
    root.querySelector('meta[property="og:site_name"]')?.getAttribute('content') || ''
  );
  const metaDescription = collapseInlineWhitespace(
    root.querySelector('meta[name="description"]')?.getAttribute('content') ||
      root.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
      ''
  );
  const canonicalRaw = (
    root.querySelector('link[rel="canonical"]')?.getAttribute('href') || ''
  ).trim();
  let canonicalUrl = pageUrl;
  if (canonicalRaw) {
    try {
      canonicalUrl = new URL(canonicalRaw, pageUrl).href;
    } catch {}
  }

  const lastModified =
    root.querySelector('meta[property="article:modified_time"]')?.getAttribute('content') ||
    root.querySelector('time[datetime]')?.getAttribute('datetime') ||
    null;

  const firstH1 = collapseInlineWhitespace(root.querySelector('h1')?.text || '');
  const brandName =
    siteBrandHint || deriveBrandName(parsedUrl.hostname, ogSiteName, rawTitle);

  // 2. Collect all links BEFORE stripping <nav>/<header>/<footer> so navigation menus are discovered
  const discoveredLinks = [];
  for (const a of root.querySelectorAll('a[href]')) {
    const rawHref = (a.getAttribute('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(rawHref)) {
      continue;
    }
    try {
      const resolved = new URL(rawHref, pageUrl);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        discoveredLinks.push({
          url: resolved.href,
          text: collapseInlineWhitespace(a.text || '')
        });
      }
    } catch {}
  }

  // 3. Extract first substantive paragraph fallback before removing chrome
  let leadParagraph = '';
  const candidateContainer =
    root.querySelector('main') ||
    root.querySelector('article') ||
    root.querySelector('[role="main"]') ||
    root.querySelector('body') ||
    root;

  for (const p of candidateContainer.querySelectorAll('p')) {
    const txt = collapseInlineWhitespace(p.text || '');
    if (txt.length >= 35) {
      leadParagraph = txt;
      break;
    }
  }

  // 4. Strip noisy layout chrome for clean RAG Markdown conversion
  const noiseSelectors = [
    'script',
    'style',
    'noscript',
    'svg',
    'canvas',
    'iframe',
    'form',
    'nav',
    'footer',
    'aside',
    '[role="navigation"]',
    '[role="contentinfo"]',
    '[aria-hidden="true"]',
    '.cookie-banner',
    '#cookie-banner',
    '.advertisement',
    '.sidebar'
  ];
  for (const sel of noiseSelectors) {
    for (const el of root.querySelectorAll(sel)) {
      el.remove();
    }
  }

  const mainEl =
    root.querySelector('main') ||
    root.querySelector('article') ||
    root.querySelector('[role="main"]');
  let contentRoot = mainEl;
  if (!contentRoot || collapseInlineWhitespace(contentRoot.text || '').length < 60) {
    for (const hdr of root.querySelectorAll('header, [role="banner"]')) {
      hdr.remove();
    }
    contentRoot = root.querySelector('body') || root;
  }

  // Collect H2/H3 outline from contentRoot
  const headings = [];
  for (const h of contentRoot.querySelectorAll('h1, h2, h3')) {
    const text = collapseInlineWhitespace(h.text || '');
    if (text) {
      headings.push({
        level: Number.parseInt((h.rawTagName || h.tagName || 'h2')[1], 10),
        text
      });
    }
  }

  let markdown = normalizeMarkdownSpacing(nodeToMarkdown(contentRoot, pageUrl));
  const title = cleanPageTitle(rawTitle, firstH1, brandName, isHomepage);

  // Ensure Markdown begins with a top-level H1 heading for clean standalone & llms-full.txt use
  if (!markdown.startsWith('# ')) {
    const headingTitle = firstH1 || title;
    markdown = markdown ? `# ${headingTitle}\n\n${markdown}` : `# ${headingTitle}`;
  }

  // Cap single-page Markdown at 60,000 chars so massive auto-generated API logs never bloat memory
  if (markdown.length > 60_000) {
    markdown = `${markdown.slice(0, 60_000).trimEnd()}\n\n*[Truncated at 60,000 characters]*`;
  }

  const description = truncateAtWord(
    metaDescription ||
      leadParagraph ||
      (headings.length > 1
        ? `Covers ${headings
            .slice(0, 3)
            .map((h) => h.text)
            .join(', ')}.`
        : `${title} reference page on ${brandName}.`),
    160
  );

  const category = classifyPageCategory(pageUrl, title, firstH1);
  const wordCount = countWords(markdown);
  const estimatedTokens = Math.max(1, Math.ceil(markdown.length / 4));

  return {
    url: pageUrl,
    canonicalUrl,
    title,
    rawTitle,
    h1: firstH1 || title,
    brandName,
    description,
    category,
    categoryHeading: CATEGORY_META[category]?.heading || 'Product',
    headings: headings.slice(0, 25),
    lastModified,
    wordCount,
    charCount: markdown.length,
    estimatedTokens,
    markdown,
    discoveredLinks
  };
}

module.exports = {
  CATEGORY_META,
  decodeEntities,
  collapseInlineWhitespace,
  truncateAtWord,
  deriveBrandName,
  cleanPageTitle,
  classifyPageCategory,
  extractPageContent
};
