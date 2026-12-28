# CitePulse

[**Open the live website**](https://citepulse-tools.companionablebuttercup16.chatgpt.site/) · [Try the free checker](https://citepulse-tools.companionablebuttercup16.chatgpt.site/#check) · [Ask CitePulse](https://citepulse-tools.companionablebuttercup16.chatgpt.site/#assistant) · [View the agent manifest](https://citepulse-tools.companionablebuttercup16.chatgpt.site/agent-manifest.json)

CitePulse helps a website owner answer a practical question. Can a crawler read a particular page, and which rule makes that decision? The browser demo explains four crawler decisions, shows an example report and calculates event fees before a visitor starts a paid batch.

## Try it in a minute

1. In the [checker](https://citepulse-tools.companionablebuttercup16.chatgpt.site/#check), change `/docs/start` to `/news`. Two blocked crawlers become one. The example allows OAI-SearchBot outside the documentation path and keeps the separate GPTBot restriction.
2. Try your own public rules. The checker processes them locally. It supports literal paths, wildcards and a final dollar sign. It does not fetch a live page or normalize URL encoding.
3. In [Ask CitePulse](https://citepulse-tools.companionablebuttercup16.chatgpt.site/#assistant), configure your preferred provider and ask “Which crawlers does this path block?” Then ask “Compare 100 audits with 100 Markdown pages.” The assistant uses your provider credentials, which the browser can store. Provider charges may apply. Enter credentials only in the runtime settings on a trusted device.
4. Without a key, use the checker, [sample PDF](https://citepulse-tools.companionablebuttercup16.chatgpt.site/client-report.pdf), [cost calculator](https://citepulse-tools.companionablebuttercup16.chatgpt.site/#estimate) and input builder. None of these controls starts a paid job.

[![The free checker identifies the two rules that block OAI-SearchBot and GPTBot on /docs/start.](docs/crawler-check.png)](https://citepulse-tools.companionablebuttercup16.chatgpt.site/#check)

## Prepare a client report

[Preview the sample PDF](https://citepulse-tools.companionablebuttercup16.chatgpt.site/client-report.pdf) or [build an input for your own page](https://citepulse-tools.companionablebuttercup16.chatgpt.site/#setup). Both are free. The input builder runs in your browser and leaves the decision to start a job to you.

For a full audit, open [CitePulse on Apify](https://apify.com/melodious_surfline/citepulse-aeo?utm_source=github&utm_medium=referral&utm_campaign=citepulse&utm_content=readme), paste the input for a page you manage and review the spending limit. One successful URL in one run costs **$0.06 in event fees** with live search off. Download `CLIENT_REPORT.pdf` after the run. Reuse the same project ID and URL after an edit to see what changed in `CHANGES.json`.

## Open Agentic Web implementation

The [manifest](demo/site/agent-manifest.json) points to a [resolved Neuro SAN graph](demo/site/citepulse.network.json). A [browser runtime](demo/site/runtime/) runs the front agent `audit_guide` and delegates price calculations to `cost_analyst`. The [three site actions](demo/site/site-actions.js) are read-only.

| Action | Returned evidence |
| --- | --- |
| `read_access` | Bot names, access decisions, matched line numbers, rule group type and whether the sample is in use. The raw editor text and path stay out of the tool result. |
| `read_example` | The fictional Orbit Docs audit, including blocked bots and suggested fixes. |
| `quote_run` | Event prices from the same calculator that visitors use, with limits checked per product. |

The model provider receives the visitor’s messages and any tool results used in that turn. No provider key ships with the site. The host serves the public network files over HTTPS with cross-origin reads enabled. Agent tools have no payment, publishing or remote scan actions.

## Run the public demo locally

Use Node.js 24. The demo includes the runtime and needs no npm packages.

```sh
cd demo
npm run build
npm test
npm start
```

Open [the local demo](http://127.0.0.1:4193/). The build produces a single Worker entry point in `demo/dist/server/index.js`. The server serves bundled static files and accepts GET, HEAD and OPTIONS.

For an independent check, run this from a checkout of [Cognizant’s conformance checker](https://github.com/cognizant-ai-labs/agentic-web/tree/a5efcf59148eebb7f37a97874532f9f6d03637df/conformance) with Chrome installed.

```sh
node conformance/check_site.mjs https://citepulse-tools.companionablebuttercup16.chatgpt.site/ --scripted-only
```

The scripted check passed on December 29, 2026 (KST). It exercised the published graph and browser tools with simulated model replies. It did not verify a real model or a contest result.

## Self-hosted Web Studio

From the repository root, run the following commands to start the separate bilingual audit application on [port 4173](http://127.0.0.1:4173/).

```sh
npm ci --ignore-scripts
npm test
npm start
```

The [server](src/server.js) uses SQLite in a local data directory. You can review crawler policies, metadata, JSON-LD and suggested changes. The local score and projected changes are technical diagnostics. Neither guarantees a citation. Review all generated files against the original site and its access policy before publishing. Live payments require separate merchant configuration. Keep secrets and local data outside Git.

## Optional batch processing

| Apify tool | Fee for a successful batch | Example |
| --- | --- | --- |
| [Technical audit and branded report](https://apify.com/melodious_surfline/citepulse-aeo/pricing) | $0.01 start + $0.05 per successful URL | 100 URLs cost $5.01 |
| [Markdown and llms.txt export](https://apify.com/melodious_surfline/llms-txt-gen/pricing) | $0.005 per generated pack + $0.0008 per page | 100 pages cost $0.085 |
| [Domain technology profile](https://apify.com/melodious_surfline/domain-tech-profiler/pricing) | $0.005 start + $0.02 per successful domain | 100 domains cost $2.005 |

Verify current prices on Apify. Start fees can apply even when individual pages fail. Optional live search has separate provider costs. Only process sites you have permission to check.

To test the self-hosted app and all three Actor packages locally, install the root dependencies as above, then run

```sh
npm --prefix apify-actor ci --ignore-scripts
npm --prefix apify-llms-txt-generator ci --ignore-scripts
npm --prefix apify-domain-tech-profiler ci --ignore-scripts
npm run test:all
```

## Attribution

CitePulse source is available under the [MIT License](LICENSE). The browser runtime is an unmodified copy of [Cognizant’s reference runtime](https://github.com/cognizant-ai-labs/agentic-web/tree/a5efcf59148eebb7f37a97874532f9f6d03637df/skills/agentify-website/runtime) at commit `a5efcf5`. Its [Apache 2.0 license](demo/site/runtime/LICENSE.txt) and [upstream notes](demo/site/runtime/README.md) are included. Development and testing used AI assistance.
