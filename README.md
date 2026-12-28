# ⚡ CitePulse: Autonomous Agentic Web Readiness & AEO Suite

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](./LICENSE)
[![Node.js 22.5+ / 24+](https://img.shields.io/badge/Node.js-22.5%2B%20%7C%2024%2B-339933.svg)](https://nodejs.org/)
[![Automated Tests](https://img.shields.io/badge/Tests-33%2F33%20Passing-0ea5e9.svg)](./test/aeo-engine.test.js)
[![Live Cloud Actors](https://img.shields.io/badge/Apify%20Cloud-3%20Live%20Actors%20%2B%20MCP-f97316.svg)](https://apify.com/melodious_surfline/citepulse-aeo)

**CitePulse** is a deterministic, zero-LLM-bloat **Agentic Web Interoperability & Answer Engine Optimization (AEO / GEO) Suite** that audits any website across **7 Agentic Readiness Signals**, simulates how non-JavaScript RAG crawlers perceive a domain, and compiles **4 drop-in, non-destructive remediation artifacts** (`robots.txt`, `llms.txt v2`, `Schema.org @graph JSON-LD`, and `Semantic RAG Answer Capsules`).

It runs standalone on **Node.js 22.5+ / 24+ (`node:sqlite` WAL)** AND powers **3 live, serverless Cloud Micro-Actors on Apify Store** with native **Model Context Protocol (MCP)** integration for Claude, Cursor, LangGraph, and autonomous research agents.

---

## 🌐 Try It Live in the Cloud Right Now (3 Deployed Apify Store Actors)

No local setup or external AI API keys required — test our live production micro-actors directly in your browser or connect them via MCP:

| Cloud Micro-Actor | Live Apify Store URL | Core Capability |
| :--- | :--- | :--- |
| **1. CitePulse AEO Auditor & Citation Tracker** | **[`apify.com/melodious_surfline/citepulse-aeo`](https://apify.com/melodious_surfline/citepulse-aeo)** | Batch-audits up to 500 URLs across 5 pillars & 11 AI bots, tracks historical regressions (`CHANGES.json`), exports branded `CLIENT_REPORT.pdf` + `AEO_FIX_PACK_BUNDLE.zip`, and optionally verifies live citations. |
| **2. Website-to-Markdown & `llms.txt` Compiler** | **[`apify.com/melodious_surfline/llms-txt-gen`](https://apify.com/melodious_surfline/llms-txt-gen)** | Crawls sitemaps & internal docs (up to 200 pages/domain) without headless browser overhead, compiling spec-compliant `/llms.txt`, `/llms-full.txt`, and clean YAML-frontmatter Markdown archives (`LLMS_TXT_BUNDLE.zip`). |
| **3. Domain Tech, DNS/DMARC & Security Profiler (`MCP`)** | **[`apify.com/melodious_surfline/domain-tech-profiler`](https://apify.com/melodious_surfline/domain-tech-profiler)** | Enriches up to 1,000 domains/run across 65+ stack fingerprints, live DNS `MX`/`SPF`/`DMARC` posture, port-443 TLS certificate health, and HTTP security headers (`0–100`). |

---

## 🚨 Problem & Vision: Why 80%+ of the Modern Web Breaks for AI Agents

Search and discovery are shifting from classic 10-blue-link browsers to **autonomous AI agents, RAG pipelines, and real-time Answer Engines** (ChatGPT Search, Perplexity, Claude Web Search, Google AI Overviews). Yet when we audited leading production websites, **over 80% suffered from severe agentic blind spots**:

1. **Conflated `robots.txt` Governance (`RFC 9309`)**: Site owners add blanket `Disallow: /` rules to stop raw foundation-model pretraining scrapes (`GPTBot`, `CCBot`, `ClaudeBot`), accidentally blocking **live search citation bots** (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`) — erasing their own referral traffic and forcing LLMs to cite outdated third-party aggregators.
2. **Client-Side JavaScript Blind Spots**: Most AI retrieval crawlers skip heavy client-side React/SPA execution for latency and cost reasons. To an agent, a JavaScript-only landing page is an empty `<div id="root"></div>`.
3. **Missing `/llms.txt` Navigation Maps**: Without a clean Markdown index at `/llms.txt`, research and coding agents waste context windows parsing Mega-Menus, cookie banners, andminified DOM wrappers.
4. **Zero Entity Grounding (`Schema.org` `@graph`)**: Even iconic tech brands omit `Organization` `sameAs` disambiguation, `FAQPage` Q&A pairs, and `SpeakableSpecification` selectors — increasing hallucination risk on pricing, capabilities, and identity.

**Our Vision — Democratizing the Open Agentic Web:** Fortune 500 enterprises can hire `$10,000/mo` GEO/AEO consultancies; small businesses, open-source maintainers, nonprofits, and public institutions cannot. **CitePulse** turns opaque agentic web specs into deterministic, self-serve diagnostics and drop-in open-standard files in under 10 seconds.

---

## 🏗️ System Architecture

```mermaid
flowchart LR
    subgraph Fetch["1. SSRF-Guarded Parallel Fetcher"]
        U["Target URL / Domain"] --> F["DNS & Redirect SSRF Guard<br/>(Blocks RFC1918, CGNAT, 169.254.169.254)"]
        F --> P1["GET / (Raw Non-JS HTML)"]
        F --> P2["GET /robots.txt (RFC 9309)"]
        F --> P3["GET /llms.txt & /llms-full.txt"]
        F --> P4["GET /sitemap.xml"]
    end

    subgraph Engine["2. 7-Signal Agentic Readiness Analyzer"]
        P1 & P2 & P3 & P4 --> S["Deterministic AST & Policy Engine<br/>(Zero External LLM Cost)"]
        S --> M1["Signal 1: 11-Bot Search vs Training Matrix"]
        S --> M2["Signal 2: Schema.org @graph & sameAs"]
        S --> M3["Signal 3: H1/H2 Chunking & Answer Capsules"]
        S --> M4["Signal 4: Quantitative Fact Anchors"]
        S --> M5["Signal 5: llms.txt v2 Spec Compliance"]
        S --> M6["Signal 6: Non-JS SSR Text-to-HTML Ratio"]
        S --> M7["Signal 7: Canonical, Freshness & Authority"]
        M1 & M2 & M3 & M4 & M5 & M6 & M7 --> SC["5-Pillar Scorecard (0–100, Grade S–F)<br/>+ 4 Per-Engine Citation Models"]
    end

    subgraph Compiler["3. Non-Destructive Remediation Compiler"]
        SC --> R1["Dual-Policy robots.txt<br/>(Search Citations ON / Pretraining OFF)"]
        SC --> R2["Spec-Compliant /llms.txt v2<br/>+ /llms-full.txt Markdown Corpus"]
        SC --> R3["Schema.org @graph JSON-LD<br/>(Organization + Speakable + FAQPage)"]
        SC --> R4["Semantic Non-JS HTML<br/>Direct-Answer Capsule"]
    end

    subgraph Cloud["4. Multi-Surface Delivery & Cloud Micro-Actors"]
        R1 & R2 & R3 & R4 --> W["CitePulse Web Studio (:4173)<br/>SSR /score/:domain + Live SVG Badges"]
        R1 & R2 & R3 & R4 --> A1["Apify Actor #1<br/>melodious_surfline/citepulse-aeo"]
        R2 --> A2["Apify Actor #2<br/>melodious_surfline/llms-txt-gen"]
        F --> A3["Apify Actor #3<br/>melodious_surfline/domain-tech-profiler"]
        A1 & A2 & A3 --> MCP["Model Context Protocol (MCP)<br/>Claude / Cursor / LangGraph Agents"]
    end
```

---

## 📊 Real Production Benchmark Findings (14 Live Audited Domains)

Every score below was produced by CitePulse's deterministic engine against live production HTTP responses (`/`, `/robots.txt`, `/llms.txt`, `/sitemap.xml`):

| Domain | AEO Score | Grade | Projected After Fix Pack | ChatGPT Search | Perplexity | Claude Search | Google AIO | `/llms.txt` Live? | Key Structural Finding |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **`netlify.com`** | **85 / 100** | **A** | `96 / 100` | 89 | 91 | 86 | 84 | ✅ Yes | Strongest all-around: explicit bot governance + `/llms.txt` + 4 Schema types. |
| **`cloudflare.com`** | **81 / 100** | **A** | `95 / 100` | 83 | 84 | 81 | 79 | ✅ Yes | Full `25/25` AI crawler governance + live `/llms.txt`; missing `FAQPage` schema. |
| **`supabase.com`** | **80 / 100** | **A** | `96 / 100` | 83 | 85 | 81 | 81 | ✅ Yes | Rich `SoftwareApplication` JSON-LD + `20/20` RAG citability & fact density. |
| **`stripe.com`** | **78 / 100** | **B** | `100 / 100` | 80 | 82 | 78 | 78 | ✅ Yes | Ships `/llms.txt` + `Organization` JSON-LD, but lacks explicit search-bot rules & `FAQPage`/`Speakable` (`+22 pt` easy lift). |
| **`figma.com`** | **76 / 100** | **B** | `96 / 100` | 81 | 77 | 67 | 82 | ❌ No | `25/25` bot rules, but `4/15` on Agent Readability (no `/llms.txt`, thin SSR text). |
| **`gitlab.com`** | **73 / 100** | **B** | `96 / 100` | 79 | 75 | 65 | 81 | ❌ No | Strong `20/20` fact density & 4 JSON-LD entities, held back by missing `/llms.txt`. |
| **`vercel.com`** | **70 / 100** | **B** | `91 / 100` | 69 | 69 | 71 | 68 | ✅ Yes | Live `/llms.txt` + `SoftwareApplication` schema, but marketing hero lacks Q&A capsules (`12/20`). |
| **`github.com`** | **69 / 100** | **B** | `94 / 100` | 74 | 91 | 72 | 59 | ✅ Yes | `0/25` on homepage Schema.org JSON-LD — causing a **32-point drop** on Google AI Overviews vs Perplexity! |
| **`notion.so`** | **68 / 100** | **B** | `95 / 100` | 71 | 67 | 59 | 74 | ✅ Yes | Has `/llms.txt` & JSON-LD, but heavy client-side JS lowers non-JS agent readability (`4/15`). |
| **`shopify.com`** | **63 / 100** | **C** | `95 / 100` | 70 | 85 | 70 | 55 | ✅ Yes | High semantic copy (`20/20`) + `/llms.txt`, yet **zero JSON-LD (`0/25`)** on root landing page. |
| **`llmstxt.org`** | **59 / 100** | **C** | `97 / 100` | 60 | 78 | 69 | 44 | ✅ Yes | Perfect `15/15` `/llms.txt` reference site, but `0/25` Schema.org markup hurts Google AIO (`44`). |
| **`linear.app`** | **52 / 100** | **C** | `90 / 100` | 52 | 67 | 56 | 41 | ✅ Yes | Adopts `/llms.txt`, but minimal non-JS prose & `0/25` JSON-LD starve structured answer synthesis. |
| **`openai.com`** | **51 / 100** | **D** | `92 / 100` | 54 | 65 | 44 | 48 | ❌ No | **Surprising irony:** OpenAI's own homepage ships zero JSON-LD (`0/25`) and no `/llms.txt` (`4/15`)! |
| **`example.com`** | **18 / 100** | **F** | `91 / 100` | 20 | 19 | 16 | 13 | ❌ No | Minimalist HTML baseline with no sitemap, schema, headings, or `/llms.txt`. |

---

## 🛠️ Inside the 4-File Non-Destructive Remediation Pack

For every audited URL, `src/code-generator.js` synthesizes production-ready artifacts from the site's **actual** crawled headings, canonical links, metadata, and social entities — never generic lorem ipsum:

1. **`robots.txt` (Dual Governance Policy)**
   - *Balanced Policy (Default)*: Explicitly `Allow`s `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`, `Googlebot`, and `Applebot` for live citations while `Disallow`ing foundation-model pretraining scrapers (`GPTBot`, `ClaudeBot`, `Google-Extended`, `Applebot-Extended`, `CCBot`).
   - *Max Visibility Policy*: Explicitly `Allow`s all 11 search and foundation-model crawlers for maximum parametric brand recall.
2. **`/llms.txt` (v2 Markdown Map)**
   - Categorizes discovered internal links into `## Core Pages & Offerings`, `## Documentation, Guides & FAQ`, and `## Optional` (isolating login/legal noise from LLM context windows).
3. **`aeo-schema.jsonld.html` (`Schema.org` `@graph`)**
   - Interlinked `Organization` (with extracted `sameAs` knowledge-graph anchors), `WebSite`, `WebPage` (`SpeakableSpecification` CSS selectors + `dateModified`), and `FAQPage` Q&A entities.
4. **`aeo-answer-capsule.html` (Semantic Non-JS RAG Capsule)**
   - Accessible `<section class="aeo-citation-capsule">` with a concise 30–90 word TL;DR definition and native `<details><summary>` Q&A pairs readable by every non-JS crawler.

---

## 🔒 Security, Reliability & Engineering Depth

- **Multi-Layer SSRF Defense (`src/crawler.js` & `apify-domain-tech-profiler/src/profiler.js`)**: Blocks loopback (`127.0.0.0/8`, `::1`), RFC 1918 private networks (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local / cloud metadata endpoints (`169.254.169.254`), and `.local`/`.internal` hosts — enforced on initial DNS lookup **and** re-verified on every HTTP `301`/`302` redirect hop.
- **Soft-404 & Formula Injection Guards**: Detects SPAs returning `HTTP 200 <!DOCTYPE html>` for missing `/llms.txt` or `/robots.txt`, and neutralizes CSV spreadsheet formula injection (`=`, `+`, `-`, `@`) in lead exports.
- **Cryptographic Ledger Isolation (`src/db.js` + `src/monetization.js`)**: Uses Node's built-in `node:sqlite` (`WAL` mode) with `crypto.timingSafeEqual` HMAC-SHA256 webhook verification. Sandbox demo unlocks (`provider = 'demo_sandbox'`) are structurally isolated from the `live_orders` / `verified_sales` SQL view, with cumulative partial & full refund accounting.
- **33/33 Automated Tests Passing**:
  - `test/aeo-engine.test.js` (`5/5`): RFC 9309 bot matrix, SSRF guards, SSR pages/badges/sitemap, HMAC webhook & refund state machine, HTTP 429 rate limiting.
  - `apify-actor/test/` (`9/9`): Batch auditing, competitor deltas, historical regression tracking (`CHANGES.json`), Pay-Per-Event cap safety, PDF/ZIP export.
  - `apify-llms-txt-generator/test/` (`7/7`): Sitemap index traversal, HTML-to-Markdown table/code conversion, `llms.txt` + `llms-full.txt` bundling.
  - `apify-domain-tech-profiler/test/` (`12/12`): 65+ stack signatures, DNS SPF/DMARC parsing, TLS certificate expiry math, redirect SSRF defense, CSV sanitization.

---

## 🚀 Local Quickstart (< 60 Seconds)

**Prerequisites:** **Node.js v22.5+ or v24+** (uses native `node:sqlite` and `node:test` — only 1 lightweight runtime dependency: `node-html-parser`).

```bash
# 1. Install the single root dependency & run core engine tests (5/5 passing)
npm install
npm test

# 2. Launch CitePulse Web Studio, SSR pSEO Directory & REST API (:4173)
npm start

# Optional: Install & run all 3 Apify Cloud Micro-Actor suites (33/33 total tests)
npm run install:actors && npm run test:all
```

Then open:
- **Live AEO Audit & Competitor Battlecard Studio:** `http://localhost:4173`
- **Public SSR Leaderboard Directory:** `http://localhost:4173/directory`
- **Dynamic Agent Endpoints:** `http://localhost:4173/llms.txt` · `http://localhost:4173/robots.txt` · `http://localhost:4173/sitemap.xml`

### Connect to Claude Desktop / Cursor via MCP

```json
{
  "mcpServers": {
    "citepulse-agentic-suite": {
      "command": "npx",
      "args": [
        "-y",
        "@apify/actors-mcp-server",
        "--actors",
        "melodious_surfline/citepulse-aeo,melodious_surfline/llms-txt-gen,melodious_surfline/domain-tech-profiler"
      ],
      "env": {
        "APIFY_TOKEN": "<YOUR_APIFY_TOKEN>"
      }
    }
  }
}
```

### Run via Docker

```bash
docker build -t citepulse-aeo .
docker run --rm -p 4173:4173 citepulse-aeo
```

---

## 📂 Repository Structure

```text
citepulse-agentic-web-submission/
├── src/
│   ├── aeo-analyzer.js        # 7-Signal / 5-Pillar AEO & Engine Citation Readiness Engine
│   ├── robots-parser.js       # RFC 9309 parser & 11-Bot Search vs Training Policy Matrix
│   ├── code-generator.js      # Non-Destructive 4-File Remediation Compiler
│   ├── crawler.js             # Parallel SSRF-guarded HTTP fetcher & soft-404 detector
│   ├── seo-pages.js           # Zero-framework SSR HTML pages, SVG badges, sitemap & llms.txt
│   ├── db.js                  # Native node:sqlite WAL persistence & verified_sales ledger
│   ├── monetization.js        # Server-side preview redaction & HMAC-SHA256 webhook verifier
│   ├── batch-seeder.js        # Polite multi-domain benchmark crawler CLI
│   └── server.js              # HTTP server, rate limiter, REST endpoints & bundle exporter
├── public/                    # Bilingual (EN/KO) Web Studio UI (HTML/CSS/Vanilla JS)
├── test/                      # Core automated integration & security test suite (5/5)
├── apify-actor/               # Cloud Actor #1: melodious_surfline/citepulse-aeo (9/9 tests)
├── apify-llms-txt-generator/  # Cloud Actor #2: melodious_surfline/llms-txt-gen (7/7 tests)
├── apify-domain-tech-profiler/# Cloud Actor #3: melodious_surfline/domain-tech-profiler (12/12 tests)
├── Dockerfile                 # Production Node 24 Alpine container
├── publish_to_github.bat      # 1-step GitHub remote setup & push helper
└── LICENSE                    # MIT Open-Source License
```

---

## 📜 License

Released under the [MIT License](./LICENSE). Built to keep the Agentic Web open, discoverable, and interoperable for builders of every size.
