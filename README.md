<div align="center">

# Read Worthy

**Only what is read-worthy.** Paste the links you keep meaning to read — get back the few that actually deserve your attention, and _why_.

It optimizes for **attention saved**, not content stored.

🌐 [Live app](https://read.playingaws.com) · 📦 [Self-host](INSTALL.md) · 🔌 [MCP & agents](docs/mcp.md)

[![CI/CD Pipeline](https://github.com/alazaroc/read-worthy/actions/workflows/pipeline.yml/badge.svg)](https://github.com/alazaroc/read-worthy/actions/workflows/pipeline.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A526-brightgreen)
![AWS Serverless](https://img.shields.io/badge/AWS-serverless-FF9900?logo=amazonaws&logoColor=white)
![Built with Kiro](https://img.shields.io/badge/built%20with-Kiro-5A3FFF)

</div>

> **Not** a bookmark manager, **not** a read-it-later app, **not** an RSS reader. It doesn't help you save more — it helps you read less, on purpose.

## Try it

No install, no setup. **[Open the app](https://read.playingaws.com)**, sign up with Google or your email, and paste a few links.

If you find the idea useful, ⭐ starring the repo helps others discover it.

## What makes it different

Most apps judge a link on its own merits. This one judges it against **you**. You describe once what you already know, what you're learning, and what you care about — and from then on every link is scored by what it actually adds _to you_. A great article about something you already understand adds nothing new, so it gets skipped.

Each analyzed link comes back with:

- a verdict — **Read**, **Skim**, or **Skip**;
- a **Priority** score (0–100), from relevance, novelty and non-redundancy;
- a short written **reason** — never an opaque score;
- separate personal signals: **Favorite**, **More/Less like this**, and **Already read / I know this**.

## How it works

1. **Describe what you know** — interests, what you're researching, what you already master.
2. **Paste your links** — up to 500 at once; they're analyzed in the background, nothing blocks.
3. **Read only what counts** — start with one clear recommendation, then stop. The library shows how many links do not need a full read; it does not pretend to know how much time you actually saved.

Keep the best recommendations in **Favorites**, get optional weekly/monthly digests, and use explicit preferences to tune future ranking. Marking something as **Already read** or **I know this** is the only signal that adds its concepts to your acquired knowledge.

## See it

▶️ **[Watch the 3-minute demo](https://youtu.be/w5zU5v465N4)** — profile, import, library, browser extension, and an agent driving it over MCP.

![The library: links scored and sorted most valuable first, each with a verdict, a reason, and a Priority score](docs/images/screenshot-library.png)

## Built on AWS, fully serverless

Hybrid by design: Bedrock semantically scores relevance, novelty and redundancy against your profile, while freshness, the final Priority (MKV) calculation and explicit-preference adjustments stay pure, reproducible code. Priority combines relevance, novelty and non-redundancy; freshness is a separate advisory signal. A deterministic scorer is kept as a fallback, so a Bedrock failure degrades gracefully instead of breaking. No idle cost when nobody's using it.

![Read Worthy AWS architecture](docs/case-study/architecture/architecture.png)

- **Frontend** — React + Vite + Tailwind PWA, Cognito auth, on S3 + CloudFront.
- **Backend** — TypeScript Lambdas (Node 26, ARM64), API Gateway HTTP API, SQS + a worker for async analysis, DynamoDB, S3, Amazon Bedrock.
- **Infra** — all of it as AWS CDK, one command to deploy.

## Learn toward a goal

Set a temporary **learning goal** (for example "Anthropic certifications") next to your permanent profile. A link that is Skip in general can be Read for that goal, and the card says why. No stored score changes, and archived or already-known links never come back.

- **Explore topics** shows counts per verdict and the minutes left, and lets you merge topics.
- **Reading plans** order your own links for a goal (introductory first, redundant ones left out, gaps flagged) in sessions of 15, 30 or 60 minutes.
- **Markdown export** writes one note per link, plus a plan index, for Obsidian or Basic Memory.

Details, costs and what is not built yet: [docs/v2-roadmap.md](docs/v2-roadmap.md).

## Use it from an agent (MCP)

Read Worthy speaks [MCP](docs/mcp.md), so any agent (Kiro, Claude Desktop…) can use it: _"add these links to my inbox"_, _"what should I read?"_, _"why is this one a skip?"_, _"archive the old ones I confirm"_, _"what should I read first to learn MCP?"_. A custom MCP server exposes ten tools: `submit_urls`, `list_recommendations`, `explain_document` and `organize_document`, plus `list_topics`, `set_current_focus`, `get_contextual_recommendations`, `create_reading_plan`, `get_reading_plan` and `export_markdown`. It runs locally over stdio (Kiro, Claude Desktop) or as a **remote endpoint** that ChatGPT, Claude Code and Kiro connect to with just the URL and a sign-in, nothing to install. A [Kiro Power](power/) packages the local one so an agent can connect with no access to this repo. Setup for each client: [docs/mcp.md](docs/mcp.md).

## Save a page while you browse

An optional [browser extension](browser-extension/README.md) adds a one-click button that sends the page you're reading straight to your inbox — no copy-pasting URLs. Manifest V3, works in Chrome, Brave, Edge, and Firefox.

## Run it yourself

It's open source and built to be copied — self-host it on your own AWS account in about 20 minutes. See **[INSTALL.md](INSTALL.md)** to deploy and **[CONTRIBUTING.md](CONTRIBUTING.md)** to hack on it. Issues and PRs are welcome.

Optional: set the `FEEDBACK_API_URL` GitHub variable (build-time `VITE_FEEDBACK_API_URL`) to point the footer's Feedback form at your own feedback service; left empty, the link goes to this repo's GitHub Issues.

## What Read Worthy is not

It optimizes for **attention saved**, not content stored — so it deliberately leaves things out. It is **not** a bookmark manager, **not** a read-it-later app, **not** an RSS reader, and **not** a general knowledge base. Every decision answers one question: _what deserves this user's attention, and why?_ Changes that turn it into one of those are out of scope.

## Recommendation quality

Unit tests prove the code paths; a separate golden set measures whether the verdicts are useful. It runs offline in CI against the deterministic scorer. To evaluate the configured Bedrock model against the same cases:

```bash
npm run eval:recommendations -w backend
```

This calls Bedrock (AWS credentials and `BEDROCK_MODEL_ID` required) and prints per-case agreement with the expected Read/Skim/Skip verdict.

## Documentation

| Document                                                                 | Contents                                     |
| ------------------------------------------------------------------------ | -------------------------------------------- |
| [INSTALL.md](INSTALL.md)                                                 | Deploy it on your own AWS account            |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                       | Local setup, checks and pull request rules   |
| [SECURITY.md](SECURITY.md)                                               | Reporting vulnerabilities                    |
| [docs/mcp.md](docs/mcp.md)                                               | MCP server, tools and Kiro Power             |
| [Architecture diagram](docs/case-study/architecture/architecture.drawio) | Editable draw.io source of the diagram above |

---

Built with [Kiro](https://kiro.dev) — spec-driven, with steering, hooks, MCP, a custom review agent, and property-based tests. · MIT License.
