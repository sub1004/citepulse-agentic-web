# AEO client reports and citation tracking

What changed after a release? Deliver a branded PDF with a priority page, owner-specific actions and a comparison against the last successful audit. Check up to 500 URLs for technical issues. Optionally run a small set of buyer questions through OpenAI web search and compare brand mentions and cited domains.


## Start with one URL

1. Replace the sample with a public page you manage. Enter your agency and client names. The optional logo takes a PNG or JPEG data URL up to 256 KB and 1200 px per side. The linked input builder converts your image in your browser.
2. One successful audit costs **$0.06**. Ten in one run cost **$0.51**. Pay $0.01 per run and $0.05 per successful URL. PDF, change tracking and proposed code files are included. OpenAI usage is separate and off by default.
3. Open **CLIENT_REPORT.pdf** from the output after at least one successful audit. Review **CHANGES.json** for URL-level differences and the Dataset for the full list. The report focuses on regressions first, then lower-scoring pages. One client per run works best.

## Monitor a client weekly

- Enter a unique projectId for that client and keep the input URLs stable. The first run creates a baseline. Future successful audits compare the same requested URLs. Failed pages keep their last successful baseline.
- Save the input as an Apify task. In [Schedules](https://console.apify.com/schedules), select that task, choose the time zone and set `0 9 * * 1` for Monday at 09:00. Each scheduled run incurs normal fees. Avoid overlapping runs for the same project.
- Alerts include newly blocked search bots, the loss of detected schema types or llms.txt, a drop of at least five score points or fewer citations on the same completed query set. Changes appear in the report and exports.
- The optional named store retains up to 2,000 URL hashes, scores, bot names, flags, timestamps and search totals. Its name appears in CHANGES.json. Remove that store in your Apify account to reset history. Leave projectId blank to skip history.

## Measure real citations with OpenAI web search

Enable liveSearch, enter one to five neutral questions in searchQueries and provide your own OpenAI API key in the encrypted field. Use clientName and competitorName for exact text matches and competitorUrl for the rival domain. The same questions are shared across the batch. Only questions and the search instructions go to OpenAI. Set provider spending controls separately. The Apify budget does not cap OpenAI charges.

The Actor uses GPT-5 mini with the Responses web search tool. **SEARCH_EVIDENCE.json** contains answers, source links and status for each query. The PDF links selected sources. Cited answers count exact domains or their subdomains in URL annotations. Mentions use literal names with word boundaries. An incomplete search is unavailable and excluded from the denominator. Compare citation counts only when the same ordered questions all completed. These are samples from the API and may differ from consumer ChatGPT results.

For a searchable collection of pages, use the [website to Markdown and llms.txt generator](https://apify.com/melodious_surfline/llms-txt-gen).

## Technical scores

Scores estimate readiness from server HTML, metadata and crawler rules. They do not predict rankings. JavaScript is not executed. Technical checks require no external API key.

## What You Get Per Audited URL

### 1. 5-Pillar AEO / GEO Scorecard (0–100 + Letter Grade `S`–`F`)
- **Pillar 1 — AI Crawler Access & Governance (25 pts):** Evaluates 11 AI user-agents (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`, `Googlebot`, `Applebot` vs `GPTBot`, `ClaudeBot`, `Google-Extended`, `Applebot-Extended`, `CCBot`), `meta robots` / `X-Robots-Tag`, and XML Sitemap discovery.
- **Pillar 2 — Schema.org & Entity Knowledge Graph (25 pts):** Checks JSON-LD syntax, `Organization`/`SoftwareApplication`/`Product` identity, `sameAs` social grounding, and `FAQPage`/`HowTo`/`Article`/`Speakable` markup.
- **Pillar 3 — RAG Answer Citability & Fact Density (20 pts):** Checks `H1`->`H2`->`H3` chunking boundaries, 30–90 word Direct-Answer Capsules, semantic `<table>`/`<ul>` structures, and quantitative stat anchors.
- **Pillar 4 — `/llms.txt` & Non-JS Agent Readability (15 pts):** Checks the format of `/llms.txt` and detects HTML error pages and server-rendered text-to-HTML signal ratio.
- **Pillar 5 — Citation Metadata, Freshness & Authority (15 pts):** Audits citation card Title/Description precision, canonical/OpenGraph tags, `dateModified` recency signals, and outbound authority links.

### 2. Per-Engine Citation Readiness Scores
Individual `0–100` scores computed from a different weighting of the audit signals for each engine:
- `chatgptScore` (ChatGPT Search / `OAI-SearchBot`)
- `perplexityScore` (Perplexity Answer Engine / `PerplexityBot`)
- `claudeScore` (Claude Web Search / `Claude-SearchBot`)
- `googleAioScore` (Google AI Overviews / `Googlebot` + Schema Graph)

### 3. Auto-Generated 4-File AEO Fix Pack (`includeFixPack: true`)
Saved directly inside each Dataset item (`generatedPack`) **and** packaged as a single downloadable **`AEO_FIX_PACK_BUNDLE.zip`** in the run's Key-Value Store:
1. `robots.txt` (*Balanced Mode*: Permits search crawler access while blocking pretraining scrapes + *Max Visibility Mode*)
2. `llms.txt` (Markdown map built from your real headings, metadata, and canonical product/docs links)
3. `aeo-schema.jsonld.html` (`@graph` with `Organization`, `WebSite`, `WebPage` `SpeakableSpecification`, and `FAQPage`)
4. `aeo-answer-capsule.html` (Semantic Non-JS TL;DR + `<details>` FAQ snippet to review before embedding in `<main>`)

### 4. Competitor Battlecard Diff & RAG Answer Simulator
- **`competitorUrl` (Optional):** Crawls a rival domain once and calculates `competitorDelta`, per-engine score gaps, and prioritized overtake actions across your entire URL batch.
- **`sampleQuery` (Optional):** Runs a local heuristic on the page text and JSON-LD. No live AI search is performed.

---

## Input Parameters

| Field | Type | Default | Description |
| :--- | :---: | :---: | :--- |
| `urls` | `string[]` | *Required* | 1 to 500 URLs or bare domains (`"stripe.com"`, `"https://linear.app/pricing"`). Automatically normalized & deduplicated. |
| `includeFixPack` | `boolean` | `true` | Generates tailored `robots.txt`, `llms.txt`, `JSON-LD`, and `Answer Capsule` files + `AEO_FIX_PACK_BUNDLE.zip`. |
| `competitorUrl` | `string` | `""` | Optional reference competitor URL for side-by-side battlecard score deltas. |
| `concurrency` | `integer` | `4` | Parallel URLs audited simultaneously (`1`–`10`). |
| `sampleQuery` | `string` | `""` | Optional buyer prompt used by the built-in RAG Citation Simulator. |

### Example input

Replace the reserved example hostname with a real public site you have permission to audit.

```json
{"urls":["https://orbit.example/"],"includeFixPack":true}
```

## Sample audit output

This excerpt comes from a local test site with a deliberate OAI-SearchBot block. Its address has been replaced with orbit.example. The first thing to check is whether the site owner intended to block that crawler.

```json
{
  "url": "https://orbit.example/",
  "overallScore": 26,
  "grade": "F",
  "blockedSearchBots": ["OAI-SearchBot"],
  "topFix": "+9 pts: No Schema.org JSON-LD Markup Found",
  "jsonLdTypes": [],
  "llmsTxtExists": false
}
```

### Key-value store files
- **`OUTPUT_SUMMARY.md`** — Client-ready Markdown Executive Report & Portfolio Scorecard Table
- **`AEO_FIX_PACK_BUNDLE.zip`** — Ready-to-unzip folder per successful audit when enabled with `robots.txt`, `llms.txt`, `aeo-schema.jsonld.html`, and `aeo-answer-capsule.html`
- **`RUN_METRICS.json`** — Machine-readable batch telemetry
