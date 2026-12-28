# Website to Markdown, llms.txt and llms-full.txt

Preparing a docs site for a retrieval pipeline? Get a ZIP of individual Markdown pages, a linked llms.txt index and one combined llms-full.txt file in the same run. No external AI key is required.


## Start with a small export

1. Replace the example URL with your public documentation homepage. Set `maxPages` to 10 and keep `includeFullTxt` enabled.
2. Check the run limit. Ten converted pages cost **$0.013**, 25 cost **$0.025**, and 100 cost **$0.085**. Pay $0.0008 per converted page and $0.005 once per run with a successful export, even across multiple domains. Failed pages have no page fee.
3. Open the ZIP in the key-value store. Use the individual files for page-level retrieval or the combined text for a single upload. Check that headings, lists and links survived conversion before processing more pages.

Need to find crawler blocks or missing schema on the original pages? Run the [CitePulse AEO audit](https://apify.com/melodious_surfline/citepulse-aeo) on those URLs.

## How the crawl works

The crawler follows sitemaps and internal links. It reads server-rendered HTML without running client-side JavaScript. Pages requiring sign-in, JavaScript or bot checks may be skipped. Only crawl content you are authorized to use. Check the generated files before publishing them.

## Input Parameters

| Parameter | Type | Default | Description |
| :--- | :---: | :---: | :--- |
| `urls` | `string[]` | *Required* | 1 to 100 websites or starting URLs (e.g. `["https://linear.app", "https://docs.example.com"]`). |
| `maxPages` | `integer` | `25` | Maximum unique HTML pages crawled per domain (`1`–`200`). |
| `concurrency` | `integer` | `4` | Polite parallel fetch concurrency per domain (`1`–`10`). |
| `includeFullTxt` | `boolean` | `true` | Generates `/llms-full.txt` full Markdown corpus alongside `/llms.txt`. |
| `includeSubdomains` | `boolean` | `false` | Follow same-brand subdomains (e.g. `docs.example.com`, `blog.example.com`). |
| `excludeOptionalFromFullTxt` | `boolean` | `true` | Keeps Legal/Privacy links under `## Optional` in `/llms.txt` while omitting boilerplate legal text from `/llms-full.txt`. |
| `pathIncludePatterns` | `string[]` | `[]` | Optional URL path substrings to restrict crawling (e.g. `["/docs", "/pricing"]`). |
| `pathExcludePatterns` | `string[]` | `[]` | Optional URL path substrings to skip (e.g. `["/tag/", "/archive/"]`). |

### Example input

Replace the reserved example hostname with a site you have permission to process.

```json
{"urls":["https://orbit.example/"],"maxPages":3,"includeFullTxt":true}
```

## Outputs (1-Click Key-Value Store Downloads + Dataset)

Successful runs write files to the **Key-Value Store** (linked directly on the Apify Run Output tab):
- **`LLMS.txt`** — Review before publishing at `https://yourdomain.com/llms.txt`
- **`LLMS_FULL.txt`** — Combined Markdown text for `https://yourdomain.com/llms-full.txt`, Cursor `@Docs`, or Claude Projects
- **`LLMS_TXT_BUNDLE.zip`** — Archive containing `<domain>/llms.txt`, `<domain>/llms-full.txt`, `<domain>/pages/*.md` (YAML frontmatter), and `DEPLOY_GUIDE.md`
- **`OUTPUT_SUMMARY.md`** — Crawl summary & LLM context-window token report

Plus structured **Dataset** items (`JSON` / `CSV` / `Excel`) with `hostname`, `brandName`, `pagesCrawled`, `sitemapUrlsDiscovered`, `totalWords`, `estimatedTokens`, `sectionCounts`, `llmsTxt`, `llmsFullTxt`, and `pages[]`.

### Sample Markdown page

This excerpt comes from a local test crawl of three fictional documentation pages. The address has been replaced with orbit.example.

```markdown
# Export events

Select the events you want to share. Choose Export and download a CSV with the event name, start time, end time and owner.

## Guides

- [Create a calendar](https://orbit.example/docs/start)
- [Export events](https://orbit.example/docs/export)
```
