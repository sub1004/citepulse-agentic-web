/**
 * CitePulse Bulk llms.txt Generator — Spec-Compliant /llms.txt, /llms-full.txt & ZIP Pack Builder
 *
 * Implements the llmstxt.org standard:
 * 1. /llms.txt:
 *    - `# <Brand Name>` (H1)
 *    - `> <Concise authoritative site summary>` (Blockquote)
 *    - Categorized H2 sections:
 *      - `## Product`
 *      - `## Docs & Guides`
 *      - `## Pricing`
 *      - `## Blog & Resources`
 *      - `## Optional` (per llmstxt.org spec: skippable when LLM context window is tight)
 * 2. /llms-full.txt:
 *    - Complete concatenated clean Markdown corpus with Table of Contents & token metadata
 *      ready for Claude Projects, Cursor `@Docs`, NotebookLM, and RAG vector pipelines.
 */

const { CATEGORY_META, truncateAtWord } = require('./markdown-converter');
const { buildZipBuffer } = require('./zip-builder');

const SECTION_ORDER = ['product', 'docs', 'pricing', 'blog', 'optional'];

function sortPagesWithinSection(pages = [], rootUrl = '') {
  return [...pages].sort((a, b) => {
    if (a.url === rootUrl && b.url !== rootUrl) return -1;
    if (b.url === rootUrl && a.url !== rootUrl) return 1;
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.url.length - b.url.length;
  });
}

function groupPagesBySection(pages = [], rootUrl = '') {
  const grouped = {
    product: [],
    docs: [],
    pricing: [],
    blog: [],
    optional: []
  };

  for (const page of pages) {
    const key = grouped[page.category] ? page.category : 'product';
    grouped[key].push(page);
  }

  for (const key of SECTION_ORDER) {
    grouped[key] = sortPagesWithinSection(grouped[key], rootUrl);
  }

  return grouped;
}

/**
 * Generates spec-compliant `/llms.txt` content for a crawled domain.
 */
function generateSiteLlmsTxt(crawlResult, { includeFullTxt = true } = {}) {
  const brand = crawlResult.brandName || crawlResult.hostname || 'Website';
  const summary = truncateAtWord(
    crawlResult.siteSummary ||
      `${brand} official product overview, technical documentation, pricing, and reference guides.`,
    220
  );
  const grouped = groupPagesBySection(crawlResult.pages || [], crawlResult.rootUrl);

  const lines = [`# ${brand}`, '', `> ${summary}`, ''];

  if (includeFullTxt) {
    lines.push(
      `Complete full-text Markdown documentation corpus available at: [llms-full.txt](${crawlResult.origin}/llms-full.txt)`,
      ''
    );
  }

  for (const sectionKey of SECTION_ORDER) {
    const sectionPages = grouped[sectionKey];
    if (!sectionPages || sectionPages.length === 0) continue;

    const sectionTitle = CATEGORY_META[sectionKey].heading;
    lines.push(`## ${sectionTitle}`, '');

    for (const p of sectionPages) {
      const cleanTitle = (p.title || p.h1 || p.url).replace(/\[/g, '(').replace(/\]/g, ')');
      const desc = p.description ? `: ${truncateAtWord(p.description, 150)}` : '';
      lines.push(`- [${cleanTitle}](${p.url})${desc}`);
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Generates `/llms-full.txt` — complete concatenated clean Markdown knowledge base.
 */
function generateSiteLlmsFullTxt(
  crawlResult,
  { excludeOptionalFromFullTxt = true, generatedAtIso = new Date().toISOString() } = {}
) {
  const brand = crawlResult.brandName || crawlResult.hostname || 'Website';
  const summary =
    crawlResult.siteSummary ||
    `${brand} complete Markdown documentation & website knowledge base.`;

  const grouped = groupPagesBySection(crawlResult.pages || [], crawlResult.rootUrl);
  const orderedPages = [];

  for (const key of SECTION_ORDER) {
    if (key === 'optional' && excludeOptionalFromFullTxt) continue;
    orderedPages.push(...grouped[key]);
  }

  // Fallback: if every single crawled page happened to be 'optional', still include them
  if (orderedPages.length === 0 && Array.isArray(crawlResult.pages)) {
    orderedPages.push(...crawlResult.pages);
  }

  const bodyBlocks = orderedPages.map((p, idx) => {
    const headerMeta = [
      '---',
      '',
      `<!-- Page ${idx + 1}/${orderedPages.length} -->`,
      `Source: ${p.url}`,
      `Section: ${p.categoryHeading || CATEGORY_META[p.category]?.heading || 'Product'}`,
      p.lastModified ? `Last-Modified: ${p.lastModified}` : null,
      '',
      p.markdown.trim()
    ].filter((line) => line !== null);

    return headerMeta.join('\n');
  });

  const bodyText = bodyBlocks.join('\n\n');
  const approxTokens = Math.max(1, Math.ceil((bodyText.length + 400) / 4));

  const tocLines = orderedPages.map(
    (p) =>
      `- [${p.title || p.url}](${p.url}) — *${p.categoryHeading || 'Product'}* (~${p.estimatedTokens} tokens)`
  );

  const headerLines = [
    `# ${brand} — Complete Knowledge Base (llms-full.txt)`,
    '',
    `> ${summary}`,
    '',
    `- **Origin:** ${crawlResult.origin}`,
    `- **Pages Included:** ${orderedPages.length}`,
    `- **Estimated Tokens:** ~${approxTokens.toLocaleString('en-US')}`,
    `- **Generated At:** ${generatedAtIso}`,
    '',
    '## Table of Contents',
    '',
    ...tocLines,
    '',
    bodyText
  ];

  return headerLines.join('\n').trimEnd() + '\n';
}

function pageSlugFileName(page, index) {
  const num = String(index + 1).padStart(3, '0');
  try {
    const u = new URL(page.url);
    const rawSlug =
      u.pathname === '/' || !u.pathname
        ? 'index'
        : u.pathname
            .replace(/^\/+|\/+$/g, '')
            .replace(/[^a-zA-Z0-9._-]+/g, '-')
            .slice(0, 60);
    return `${num}-${rawSlug || 'page'}.md`;
  } catch {
    return `${num}-page.md`;
  }
}

function buildDomainPackArtifacts(
  crawlResult,
  {
    includeFullTxt = true,
    excludeOptionalFromFullTxt = true,
    generatedAtIso = new Date().toISOString()
  } = {}
) {
  const grouped = groupPagesBySection(crawlResult.pages || [], crawlResult.rootUrl);
  const sectionCounts = {
    product: grouped.product.length,
    docs: grouped.docs.length,
    pricing: grouped.pricing.length,
    blog: grouped.blog.length,
    optional: grouped.optional.length
  };

  const llmsTxt = generateSiteLlmsTxt(crawlResult, { includeFullTxt });
  const llmsFullTxt = includeFullTxt
    ? generateSiteLlmsFullTxt(crawlResult, { excludeOptionalFromFullTxt, generatedAtIso })
    : null;

  const totalWords = (crawlResult.pages || []).reduce((acc, p) => acc + (p.wordCount || 0), 0);
  const estimatedTokens = llmsFullTxt
    ? Math.max(1, Math.ceil(llmsFullTxt.length / 4))
    : (crawlResult.pages || []).reduce((acc, p) => acc + (p.estimatedTokens || 0), 0);

  return {
    sectionCounts,
    totalWords,
    estimatedTokens,
    llmsTxt,
    llmsFullTxt
  };
}

function buildLlmsBundleZip(succeededRows = []) {
  const files = [];
  const usedFolders = new Map();

  files.push({
    name: 'DEPLOY_GUIDE.md',
    content: [
      '# CitePulse — `/llms.txt` & `/llms-full.txt` Deployment Guide',
      '',
      'Each domain folder in this archive contains:',
      '',
      '1. `llms.txt` — Publish at `https://<your-domain>/llms.txt` (`Content-Type: text/markdown; charset=utf-8`). Gives ChatGPT Search, Perplexity, Claude, and coding agents a structured map of your Product, Docs, Pricing, and Resources.',
      '2. `llms-full.txt` — Publish at `https://<your-domain>/llms-full.txt` or upload directly into **Claude Projects**, **Cursor `@Docs`**, **ChatGPT Custom GPT Knowledge**, **NotebookLM**, or your RAG vector store.',
      '3. `pages/*.md` — Individual clean Markdown files with YAML frontmatter for every crawled page (ready for chunked vector indexing in Pinecone, pgvector, Weaviate, or Qdrant).',
      '4. `manifest.json` — Crawl metadata, token counts, and section breakdown.',
      '',
      '## Quick Framework Placement',
      '- **Next.js / Astro / Vite / Remix:** Copy `llms.txt` and `llms-full.txt` into your `public/` directory.',
      '- **Docusaurus / Mintlify / VitePress:** Place in `static/` (or `public/`).',
      '- **Nginx / Cloudflare Pages / Vercel:** Serve directly as static UTF-8 text/markdown files at root `/`.'
    ].join('\n')
  });

  for (const row of succeededRows) {
    const baseFolder = String(row.hostname || 'domain').replace(/[^a-zA-Z0-9.-]/g, '_');
    const seenCount = (usedFolders.get(baseFolder) || 0) + 1;
    usedFolders.set(baseFolder, seenCount);
    const folder = seenCount === 1 ? baseFolder : `${baseFolder}_${seenCount}`;

    if (row.llmsTxt) {
      files.push({ name: `${folder}/llms.txt`, content: row.llmsTxt });
    }
    if (row.llmsFullTxt) {
      files.push({ name: `${folder}/llms-full.txt`, content: row.llmsFullTxt });
    }

    const pages = Array.isArray(row.pages) ? row.pages : [];
    pages.forEach((p, idx) => {
      const frontmatter = [
        '---',
        `title: ${JSON.stringify(p.title || '')}`,
        `url: ${JSON.stringify(p.url || '')}`,
        `category: ${JSON.stringify(p.category || 'product')}`,
        `description: ${JSON.stringify(p.description || '')}`,
        `words: ${p.wordCount || 0}`,
        `estimatedTokens: ${p.estimatedTokens || 0}`,
        '---',
        '',
        p.markdown || ''
      ].join('\n');

      files.push({
        name: `${folder}/pages/${pageSlugFileName(p, idx)}`,
        content: frontmatter
      });
    });

    files.push({
      name: `${folder}/manifest.json`,
      content: JSON.stringify(
        {
          hostname: row.hostname,
          rootUrl: row.rootUrl,
          brandName: row.brandName,
          pagesCrawled: row.pagesCrawled,
          sitemapUrlsDiscovered: row.sitemapUrlsDiscovered,
          totalWords: row.totalWords,
          estimatedTokens: row.estimatedTokens,
          sectionCounts: row.sectionCounts,
          crawledAt: row.crawledAt
        },
        null,
        2
      )
    });
  }

  return buildZipBuffer(files);
}

module.exports = {
  SECTION_ORDER,
  groupPagesBySection,
  generateSiteLlmsTxt,
  generateSiteLlmsFullTxt,
  buildDomainPackArtifacts,
  buildLlmsBundleZip
};
