---
schemaVersion: '1.0'
id: 'read-worthy'
slug: 'read-worthy'
reviewStatus: 'approved'
lastReviewedAt: '2026-12-11'
---

# Read Worthy

> This is a case study, not a tutorial. It is written for engineers who want to judge how a small serverless product combines deterministic code with a language model, and what that cost in design effort. After reading it you can assess the architecture, the scoring approach, the operational setup and the known weaknesses. Code claims cite the repository at commit `main` on 10 December 2026.

## 1. Overview

Read Worthy is a serverless web app that reduces a reading backlog. A user describes once what they already know, what they are learning and what they care about, then pastes up to 500 links per batch (`backend/src/handlers/imports.ts:42`). Each link is fetched, analysed and given a verdict (Read, Skim or Skip), a 0 to 100 Priority score and a written reason, instead of being stored. The product goal is attention saved, not content stored (`README.md:5`).

The current version is 2.0.0 (`package.json:3`), tagged on 10 December 2026. It adds a second layer on top of the scoring: learning goals, topic exploration, reading plans and a Markdown export (`docs/v2-roadmap.md:3-14`). The repository ships a React PWA, an HTTP API, an asynchronous analysis worker, email digests, an MCP server with ten tools for agents, available locally or as a remote endpoint, and an optional browser extension (`mcp-server/src/tools.ts:419-530`, `browser-extension/manifest.json:2-4`). The code is open source under the MIT licence and also runs as a hosted app at `read.playingaws.com` (`README.md:9`). This report reflects the repository on 11 December 2026. Costs and usage were read from AWS in read-only mode (section 7).

## 2. Problem & Motivation

A read-it-later list grows faster than it is read, and most tools judge a link on its own merits. A great article about something the reader already understands still looks valuable. Read Worthy instead scores a document against one person's profile and prior knowledge, so a well-written article that adds nothing new to that person is skipped (`README.md:29`). The central idea is Marginal Knowledge Value (MKV): what a document adds to this user given what they already know. [inference]

The product is deliberately narrow. It is not a bookmark manager, a read-it-later app, an RSS reader or a general knowledge base, and changes that turn it into one are out of scope (`README.md:86-88`). Only an explicit "Already read / I know this" signal adds concepts to the user's acquired knowledge. Importing, favouriting or archiving a document never does (`README.md:44`).

## 3. Goals & Constraints

Goals that can be checked in the repository:

- Answer an import in a few seconds and never hold a request open: URL batches are queued and analysed in the background (`infra/cdk/lib/api-stack.ts:94-98`, `infra/cdk/lib/api-stack.ts:419-424`).
- Give every document a verdict, a score and an explanation, even when fetching or the model fails (`backend/src/handlers/analysis-worker.ts:257-259`, `backend/src/handlers/analysis-worker.ts:276`).
- Let a user point recommendations at a current learning goal without changing any stored score: a goal can promote a link that is Skip in general, and says why (`shared/src/focus.ts:270`, `docs/v2-roadmap.md:7-8`).
- Keep each user's data private to their Cognito identity (`backend/src/handlers/documents.ts:38`, `backend/src/handlers/documents.ts:203`).
- Cost nothing when nobody uses it: DynamoDB on demand, ARM64 Lambdas, no always-on compute (`infra/cdk/lib/storage-stack.ts:26-30`, `infra/cdk/lib/api-stack.ts:180`).

Constraints that shaped the design:

- A free hosted tier with a daily limit of 100 new URLs per user (`shared/src/constants.ts:16`). Duplicates and already-owned URLs do not consume it (`backend/src/handlers/imports.ts:225-229`).
- Sizing for tens to hundreds of documents per user, with no vector database. Embeddings are behind a flag that is off (`infra/cdk/lib/api-stack.ts:413`).
- Amazon Nova models in `eu-south-2` can only be invoked through an inference profile, so the model id is a profile id (`infra/cdk/lib/api-stack.ts:25-36`).
- One developer. Team size and time budget are not stated in the repository. [inference]

## 4. Architecture

![Read Worthy AWS architecture](../architecture/architecture.png)

The system has five parts, all defined in AWS CDK (`infra/cdk/lib/`).

1. **Frontend.** A React PWA is served from a private S3 bucket through CloudFront with origin access control, a viewer-response function that sets security headers and a fallback to the app shell for client-side routes (`infra/cdk/lib/frontend-stack.ts:35-75`). The service worker updates on prompt (`frontend/vite.config.ts:35`).
2. **Authentication.** A Cognito user pool with public self sign-up, 12-character passwords and MFA off (`infra/cdk/lib/auth-stack.ts:70-82`). Google sign-in is wired only when OAuth credentials are supplied (`infra/cdk/lib/auth-stack.ts:23-25`). A pre-signup trigger auto-confirms native accounts and leaves `email_verified` false on purpose, so verification is a non-blocking banner (`backend/src/handlers/pre-signup.ts:9-19`).
3. **Synchronous API.** An API Gateway HTTP API with a Cognito JWT authorizer and a route throttle of 50 requests per second with a burst of 100 (`infra/cdk/lib/api-stack.ts:137-166`). Eight Lambdas serve it, one per domain: profile, imports, documents and users, plus focus, topics, plans and export, which were added after version 1.3.0 (`infra/cdk/lib/api-stack.ts:294-390`, `infra/cdk/lib/api-stack.ts:440`). A ninth Lambda serves the remote MCP endpoint for agents that cannot run a local process, such as ChatGPT. It forwards each tool call to the same API with the caller's own token and adapts Cognito sign-in to what MCP clients expect (`infra/cdk/lib/api-stack.ts:209-243`, `mcp-server/src/remote.ts:1-25`). The focus Lambda makes one Bedrock call per created or edited goal and the topics Lambda one call to organize topics, with a 25 s timeout. Plans and export are deterministic (`backend/src/handlers/focus.ts:30-38`, `backend/src/handlers/topics.ts:22-30`, `backend/src/handlers/plans.ts:29-31`).
4. **Asynchronous analysis.** The imports Lambda canonicalizes and deduplicates URLs and enqueues them to SQS. A worker Lambda with 1024 MB, a 120 s timeout and reserved concurrency of 5 consumes the queue in batches of 5 with partial-batch failure reporting. Messages move to a dead-letter queue after 3 receives (`infra/cdk/lib/api-stack.ts:89-98`, `infra/cdk/lib/api-stack.ts:392-424`). Per document it fetches, extracts with Amazon Bedrock, scores, explains and persists, and updates counters (`backend/src/handlers/analysis-worker.ts:190`, `backend/src/handlers/analysis-worker.ts:242`).
5. **Scheduled jobs.** EventBridge rules run the email digest at fixed 00:00, 08:00 and 16:00 UTC slots and a daily job at 00:30 UTC that re-imports URLs the daily limit postponed (`infra/cdk/lib/api-stack.ts:511-527`, `infra/cdk/lib/api-stack.ts:565-569`). Emails go through Amazon SES in `eu-west-1` (`infra/cdk/lib/api-stack.ts:465-467`).

Data lives in four DynamoDB tables (users, profiles, batches, documents). Goals, topic merges and reading plans are not new tables: each is one item in the users table keyed `FOCUS#<owner>`, `TOPICS#<owner>` or `PLANS#<owner>` (`backend/src/handlers/focus.ts:38`, `backend/src/handlers/topics.ts:30`, `backend/src/handlers/plans.ts:34`). The tables are all on demand with point-in-time recovery and a retain policy. The documents table has three global secondary indexes: by owner, by owner and state, and by batch (`infra/cdk/lib/storage-stack.ts:26-30`, `infra/cdk/lib/storage-stack.ts:64-80`). The document id is a hash of owner and canonical URL, so re-importing is an idempotent upsert (`shared/src/url.ts:60-67`). Extracted text above 300 KB is offloaded to a private S3 bucket (`backend/src/handlers/analysis-worker.ts:54`, `infra/cdk/lib/storage-stack.ts:85-90`).

Trust boundaries are simple. Every API route is behind the JWT authorizer, each handler filters by the caller's Cognito subject, and code that fetches user-supplied URLs lives in two places: the analysis worker and the profile handler, which imports or syncs a profile from a URL (`backend/src/lib/retrieve.ts:14`, `backend/src/lib/retrieve.ts:444`, `backend/src/handlers/profile.ts:59`, `backend/src/handlers/profile.ts:125`). Both go through one guarded fetch function, which accepts only http and https on the default ports, refuses internal host names and any host that resolves to a private address, checks every redirect by hand and drops the Authorization header when a redirect leaves the original origin (`backend/src/lib/safe-fetch.ts:24`, `backend/src/lib/safe-fetch.ts:59`, `shared/src/url.ts:161-171`). It resolves DNS once to check and again to fetch, so a host that changes its answer between the two is not covered; the Lambdas run outside a VPC. The diagram shows the logical view derived from the CDK stacks, not account details.

## 5. Key Decisions & Trade-offs

**Hybrid scoring: the model reads, code decides.** Bedrock extracts topics, concepts and claims and scores relevance, novelty and redundancy semantically. Freshness, the final Priority and the Read/Skim/Skip mapping are pure functions in the shared package (`shared/src/scoring.ts:83-90`, `shared/src/scoring.ts:262-285`). Priority is `0.45 × relevance + 0.35 × novelty + 0.2 × (100 − redundancy)`, so freshness never penalises evergreen material. The alternative of letting the model produce the final verdict would be simpler but not reproducible or property-testable. The cost is two scoring paths to maintain. Revisit if model scores prove stable enough to drop the thresholds.

**A deterministic fallback instead of failing.** When extraction or LLM scoring fails, the worker scores from metadata and string matching and still returns a verdict (`backend/src/handlers/analysis-worker.ts:257-259`, `backend/src/handlers/analysis-worker.ts:276`). Degraded documents are flagged, so the UI does not present a weak verdict as a confident one. The trade-off is lower quality on those documents.

**SQS plus a bounded worker for analysis.** The API never calls Bedrock for batches. Reserved concurrency of 5 caps load on Bedrock and the host, and a queue visibility timeout of 720 s is six times the worker timeout (`infra/cdk/lib/api-stack.ts:93-98`, `infra/cdk/lib/api-stack.ts:407`). Large imports finish later but never block a request. A message delivered twice is skipped once its document is complete, so counters are not incremented again (`backend/src/handlers/analysis-worker.ts:131-136`).

**Goals as a lens, not a re-score.** A learning goal expands into keywords with one Bedrock call, then a deterministic function ranks the user's own documents from stored metadata. A general Skip can become Read for a goal, with the reason shown, and no stored score changes. Archived links and links the user marked as known never come back (`shared/src/focus.ts:180`, `shared/src/focus.ts:270`, `docs/v2-roadmap.md:16`). The alternative of re-scoring every document per goal with the model would cost a call per document and goal. The trade-off is keyword matching with known misses (see section 8). Revisit when a golden set per goal exists. A chat over the library, "Ask Read Worthy", was designed and deliberately not built, because the goal, plan and topic screens already answer the questions it would receive (`docs/v2-roadmap.md:18-40`).

**One Lambda per domain, four tables, no vector database.** Handlers dispatch on method and path inside a single file per domain. Counts for the library come from an atomic aggregate item, so they do not depend on pagination (`backend/src/handlers/documents.ts:58-64`). Semantic novelty by embeddings was deferred behind a feature flag that is off (`infra/cdk/lib/api-stack.ts:413`). The trade-off is string-based concept comparison for prior knowledge. Revisit if users hold thousands of documents.

**Application inference profile for cost attribution.** Bedrock calls go through an application inference profile so spend can be split by project and environment tags in Cost Explorer (`infra/cdk/lib/bedrock-profile.ts:19-27`, `infra/cdk/lib/api-stack.ts:275-281`). It is created by a custom resource because the CloudFormation resource type is unavailable in `eu-south-2`.

**Public sign-up with no email gate.** Auto-confirming accounts lowers friction but removes email verification as a barrier (`backend/src/handlers/pre-signup.ts:9-19`). The daily limit and the route throttle are the guardrails. [inference]

## 6. Engineering & Operations

**Delivery.** One GitHub Actions workflow runs Lint, Tests and Build on pull requests and on pushes to `main`, and deploys to production only from `main` or a manual dispatch on `main`. The `develop` and `test` path exists in the workflow, but the test environment is not in use (`.github/workflows/pipeline.yml:3-8`, `.github/workflows/pipeline.yml:163-166`). Deployment authenticates to AWS with OIDC and runs a deploy script that skips stacks whose inputs have not changed (`.github/workflows/pipeline.yml:192-203`, `scripts/deploy.sh:11`). All infrastructure is CDK, and stacks are tagged by type (`infra/cdk/bin/app.ts:45`).

**Tests.** Four kinds of test run in CI on every pull request and push to `main` (`.github/workflows/pipeline.yml:54-74`): unit tests for the backend and the frontend; property-based tests for the parts that must hold for any input, such as scoring, URL canonicalization and the worker's counters ; permission tests that check each user only reaches their own documents; and a fixed set of reading cases with the verdict a person would expect, which checks that recommendations stay useful (`backend/src/__tests__/recommendation-quality.test.ts:9`). The same cases can be run against Bedrock by hand; that run is not part of CI (`backend/package.json:11`).

**Local gates.** A pre-push hook runs `npm run validate` (build of shared, lint, CSS lint, typecheck, format check and tests) against the commits being pushed, in a temporary worktree when the working tree has local changes (`.husky/pre-push:3`, `package.json:32`).

**Resilience.** The Bedrock client retries throttling and transient errors up to 5 times with exponential backoff and full jitter (`backend/src/lib/bedrock-converse.ts:20-30`, `backend/src/lib/bedrock-converse.ts:70-76`). Page fetches time out after 15 seconds and degrade to metadata (`backend/src/lib/retrieve.ts:14`).

**Observability.** Lambdas have X-Ray active tracing (`infra/cdk/lib/api-stack.ts:181`). The repository defines no project-specific dashboards, alarms or runbooks. Monitoring is central: the separate observability project lists this app's Lambda functions by the `read-worthy-` name prefix.

**Not automated.** The SSM SecureString that holds per-user private-repository tokens is created by hand once (`infra/cdk/lib/api-stack.ts:100-107`). Rollback is a redeploy of a previous commit. No rollback automation exists in the repository.

## 7. Costs & Usage

**Costs come from AWS Cost Explorer and usage from Cognito, DynamoDB and CloudWatch, all read-only, queried on 10 December 2026 with the owner's permission [owner-confirmed: 2026-12-10].**

The figures cover the resources tagged `project=read-worthy`, as unblended cost before credits, in USD:

| Period                            | Cost                |
| --------------------------------- | ------------------- |
| October 2026                      | $0.12               |
| November 2026                     | $0.45               |
| 1 to 9 December 2026              | $0.04 (provisional) |
| Total, 30 September to 9 December | $0.61               |

By service over the same period: Secrets Manager $0.51, SQS $0.07, DynamoDB $0.02 and Bedrock $0.01. API Gateway and S3 are under $0.01 each, and Lambda, CloudFront and Cognito round to $0.00. The largest line is a Secrets Manager secret that held the private-repository tokens until a CloudFormation deployment replaced it with an SSM parameter on 2 December 2026. It no longer exists (`infra/cdk/lib/api-stack.ts:100-107`).

Three limits apply. Anything without the project tag is not included. Bedrock spend is attributed to the project only since 14 November 2026, when the application inference profile was deployed, so earlier model use is not separated (`infra/cdk/lib/bedrock-profile.ts:19-27`). The period is one app at low use, so the totals should not be extrapolated.

Usage on the same date:

| Measure                                    | Value                                                     |
| ------------------------------------------ | --------------------------------------------------------- |
| Accounts in the user pool                  | 2, one of them a test account                             |
| Links analysed, excluding the test account | 33, all from one person                                   |
| Lambda invocations, all functions          | 638 in October, 858 in November, 852 from 1 to 9 December |
| Analysis worker invocations since launch   | 109                                                       |

The app is used by its owner today. It has no web analytics, so visits to the landing page are not measured.

The code shows what drives cost:

- Bedrock is the variable cost: per analysed document there is one extraction call, one scoring call and one explanation call, with retries. Goals add one small call per created or edited goal and topic organizing adds one call per request. Recommendations for a goal, plans and the Markdown export are deterministic and make no model calls (`docs/v2-roadmap.md:7-13`, `backend/src/handlers/analysis-worker.ts:190`, `backend/src/handlers/analysis-worker.ts:242`). The model is Amazon Nova 2 Lite through a global inference profile (`infra/cdk/lib/api-stack.ts:36`).
- Everything else is pay-per-request: DynamoDB on demand, Lambda on ARM64, SQS, S3 and CloudFront (`infra/cdk/lib/storage-stack.ts:26-30`).
- Guardrails that bound spend: 100 new URLs per user per day, 500 URLs per batch, reserved worker concurrency of 5, an API throttle of 50 requests per second and a deduplicating document id (`shared/src/constants.ts:16`, `backend/src/handlers/imports.ts:42`, `infra/cdk/lib/api-stack.ts:164-166`, `shared/src/url.ts:60-67`).

The hosted app is described as free with a daily limit, funded by its owner, while a self-hosted copy runs on the installer's own AWS bill (`INSTALL.md:8`).

## 8. Challenges & Lessons Learned

Each item below is recorded in code comments or tests, not reconstructed from memory.

- **Model access in `eu-south-2`.** The on-demand Nova model id returns a validation error there. Only an inference profile works, and the global profile was chosen over the EU one so AWS can route to the least-loaded region (`infra/cdk/lib/api-stack.ts:25-36`).
- **IAM for cross-region profiles.** A hard-coded list of EU regions omitted one that the profile routes to and caused access-denied errors, so the policy uses region wildcards scoped to one model (`infra/cdk/lib/api-stack.ts:246-273`).
- **Missing CloudFormation support.** The application inference profile resource type does not exist in `eu-south-2`, so it is created through the Bedrock API in a custom resource (`infra/cdk/lib/bedrock-profile.ts:24-27`).
- **Counters under redelivery.** SQS delivers at least once, so a message can arrive again after the document was already analysed. In version 2.0.0 and earlier that second delivery counted the document twice. The fix was a check before any counter moves: a document already marked completed is acknowledged and skipped, which left the property-tested counter model untouched. A unit test delivers the same message twice and checks that no counter changes (`backend/src/handlers/analysis-worker.ts:131-136`).
- **Keyword matching needed measuring on a real library.** The repository records a check of goal matching against the owner's own library of 32 links, which found two defects: a single generic expanded keyword such as "architecture" matched unrelated links, and the short word "AI" matched most of the library. The fix requires two agreeing hits when no word of the goal is found, weighs very short words less and keeps plan items at a relevance of at least 40. The sample is small and comes from one user (`docs/v2-roadmap.md:50-60`, `shared/src/plans.ts:30`).
- **Passing tests are not quality.** Unit tests prove the code paths, so a separate golden set checks whether verdicts are useful, including that novel but irrelevant content is skipped rather than skimmed (`backend/src/__tests__/recommendation-quality.test.ts:39-45`).

What was not done: the repository has no load test, no cost measurement and no production incident log, so none of those are reported.

## 9. Evolution & Roadmap

Shipped, from the Git history (not from production telemetry): the first commit is dated 30 September 2026, version 1.0.0 is tagged on 5 October 2026 and version 1.3.0 on 2 December 2026. Commits per month are 27 in October, 16 in November and 55 in December up to the 10th. The browser extension (3 October), the MCP server and Kiro Power (4 October), the weekly email digest (25 October), the deferred-import queue (29 October) and Bedrock cost attribution (14 November) each have their own commit. Version 1.3.0 added the `organize_document` MCP tool and a reworked digest.

Version 2.0.0, tagged on 10 December 2026, brought the learning-goals work: learning goals on the For you page, quick actions, topic editing, Explore topics and reading plans, Markdown export and stricter goal matching based on real-library measurements, and a second round of matching and topic-grouping changes. On 10 December the MCP server also gained a remote endpoint with sign-in through the browser. Together these added five Lambdas and six MCP tools (`infra/cdk/lib/api-stack.ts:342-390`, `mcp-server/src/tools.ts:468-530`).

Planned or deferred, as recorded in the repository: the ordered backlog in the roadmap lists a golden set per goal, suggested topic merges, more weight for the user's own labels and topic corrections, plan dependencies from explicit prerequisite claims, the Ask Read Worthy chat and a zip download or vault sync for the Markdown export. Semantic novelty with embeddings remains behind a feature flag that is off (`docs/v2-roadmap.md:62-69`, `infra/cdk/lib/api-stack.ts:413`). These are intentions, not commitments. Recommendations from this review are listed in the internal audit, not in this report.

## 10. Resources

- Live app: [read.playingaws.com](https://read.playingaws.com)
- Repository: [github.com/alazaroc/read-worthy](https://github.com/alazaroc/read-worthy)
- Self-hosting guide: [INSTALL.md](https://github.com/alazaroc/read-worthy/blob/main/INSTALL.md)
- MCP server and Kiro Power: [docs/mcp.md](https://github.com/alazaroc/read-worthy/blob/main/docs/mcp.md)
- Releases: [github.com/alazaroc/read-worthy/releases](https://github.com/alazaroc/read-worthy/releases)
