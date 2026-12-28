# B2B Domain Tech Stack, DNS/SPF/DMARC, SSL & Sales Lead Profiler | MCP

Enrich up to **1,000 B2B prospect domains per run** before cold outreach, ABM qualification, or cybersecurity/deliverability pitching — **zero LLM API keys, zero headless browser bloat, 100% deterministic Node.js 22**.

Built as a fast, lightweight alternative to expensive BuiltWith / Wappalyzer / Clearbit subscriptions for **AI SDR agents (Clay, Make, n8n, LangGraph, Claude MCP)** and B2B growth teams.

## What You Get Per Enriched Domain

- **65+ Technology Stack Fingerprints** (HTML, HTTP Headers, DNS TXT/MX):
  - **CMS:** WordPress, Shopify, Webflow, Squarespace, Wix, Framer, Ghost, Contentful, Sanity, Drupal, HubSpot CMS
  - **Frontend:** Next.js, React, Nuxt.js, Vue.js, Angular, SvelteKit, Astro, Gatsby, Remix, Tailwind CSS, jQuery, Alpine.js
  - **Cloud & CDN:** Cloudflare, Vercel, Netlify, AWS CloudFront, AWS, Fastly, Akamai, Google Cloud, Azure, Fly.io, Render, Heroku, GitHub Pages
  - **Analytics & Telemetry:** GA4, Google Tag Manager, Segment, PostHog, Mixpanel, Amplitude, Plausible, Fathom, Hotjar, Microsoft Clarity, FullStory, Heap, Datadog RUM, Sentry
  - **CRM, Chat & Sales Tech:** HubSpot, Intercom, Drift, Zendesk, Crisp, Freshchat, Salesforce/Pardot, Marketo, Calendly, Clearbit, 6sense, Qualified, Chili Piper
  - **Payments & Marketing:** Stripe, Paddle, PayPal, Braintree, Adyen, Chargebee, Lemon Squeezy, Klaviyo, Mailchimp, Meta Pixel, LinkedIn Insight Tag, Google Ads, Customer.io, Braze, OneTrust, Cookiebot
- **Email Infrastructure & Deliverability Audit (Live DNS):**
  - Primary corporate `emailProvider` (Google Workspace, Microsoft 365, Proofpoint, Mimecast, Zoho, Fastmail, Proton, Cloudflare Email Routing, etc.)
  - Outbound `emailSendingServices` detected from SPF (SendGrid, Resend, Mailgun, Postmark, Amazon SES, HubSpot, Klaviyo, Mailchimp, Brevo, Customer.io, etc.)
  - `hasMx`, `hasSpf`, `hasDmarc`, and `dmarcPolicy` (`reject` / `quarantine` / `none`)
- **TLS/SSL & Web Security Posture:**
  - Live port-443 certificate check: `sslValid`, `sslIssuer` (Let's Encrypt, DigiCert, Google Trust Services, etc.), `sslDaysRemaining`
  - `securityHeadersScore` (0–100) across HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, and Permissions-Policy
- **Buying Intent & Contact Intelligence (Homepage + `/pricing`, `/contact`, `/about`, `/careers`):**
  - `hasPricingPage` (PLG vs. enterprise sales-led motion)
  - `isHiring` + `atsPlatform` (Greenhouse, Lever, Ashby, Workable, BambooHR, SmartRecruiters, Recruitee, Rippling, Workday)
  - Filtered, deduplicated `publicEmails` (`sales@`, `hello@`, `contact@`, `security@` — automatically excludes `@2x.png` image assets, placeholders, and tracker tokens)
  - Official `socialLinks` (LinkedIn, X, GitHub, YouTube)
  - **`salesReadinessSignals`**: ready-to-use pitch hooks for AI SDR personalization

## Transparent Pay-Per-Event Pricing

| Event | Price | Notes |
| :--- | :---: | :--- |
| `domain-profiled` | **$0.02 / domain** | Charged **only** for succeeded domains. Failed / unreachable domains cost **$0**. |
| `actor-start` | **$0.005 / run** | Flat fee charged once per batch run (1 to 1,000 domains). |

### Exact Cost Examples
- **10 domains:** `$0.205`
- **100 domains:** `$2.005`
- **500 domains:** `$10.005`
- **1,000 domains:** `$20.005`

## Input Parameters

| Parameter | Type | Default | Description |
| :--- | :---: | :---: | :--- |
| `domains` | `string[]` | *Required* | 1 to 1,000 prospect domains or URLs (e.g. `["stripe.com", "https://linear.app"]`). Deduplicated automatically. |
| `checkSubpages` | `boolean` | `true` | Politely inspects `/pricing`, `/contact`, `/about`, and `/careers` for hiring/ATS, pricing, and public contact email signals. |
| `concurrency` | `integer` | `6` | Parallel domains profiled concurrently (`1`–`15`). Runs smoothly on 256 MB RAM. |

### Example Input

```json
{
  "domains": [
    "stripe.com",
    "linear.app",
    "webflow.com"
  ],
  "checkSubpages": true,
  "concurrency": 6
}
```

## Outputs (Dataset + 1-Click CRM CSV)

- **Apify Dataset (JSON / CSV / Excel)** with 3 tailored console views:
  - *B2B Lead Enrichment Overview*
  - *DNS, Email Auth & SSL Security*
  - *SDR Outreach & Buying Signals*
- **Key-Value Store Artifacts:**
  - **`ENRICHED_LEADS.csv`** — Ready to import directly into HubSpot, Salesforce, Clay, or Apollo
  - **`OUTPUT_SUMMARY.md`** — Executive Markdown overview of tech stacks, hiring/pricing coverage, and security gaps
  - **`RUN_METRICS.json`** — Batch throughput and billing telemetry

## Connect via MCP Server (Claude Desktop, Cursor, AI SDR Agents)

Use Apify's hosted MCP endpoint to give your AI agents instant B2B domain enrichment as a native tool:

```json
{
  "mcpServers": {
    "apify-domain-tech-profiler": {
      "command": "npx",
      "args": [
        "-y",
        "@apify/actors-mcp-server",
        "--actors",
        "melodious_surfline/domain-tech-profiler"
      ],
      "env": {
        "APIFY_TOKEN": "<YOUR_APIFY_TOKEN>"
      }
    }
  }
}
```

## Compliance & Safety

- Reads only publicly accessible HTTP responses, DNS records, and TLS handshakes — no login walls bypassed, no private personal scraping.
- Enforces strict SSRF protection blocking RFC 1918 private networks, loopback, link-local, and cloud metadata IPs across initial requests, HTTP redirects, and TLS probes.
