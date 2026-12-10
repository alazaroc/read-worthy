# MCP server

The `mcp-server/` workspace is a **Model Context Protocol** server that lets any
MCP-capable agent use Read Worthy over `stdio`. It is a **thin client**
of the deployed HTTP API — it performs no scoring, extraction, or
classification locally; every tool call maps to one API endpoint.

- Transport: `stdio`
- SDK: [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk)
- Language: TypeScript, Node 26 ESM
- Entry: `mcp-server/dist/index.js` (built from `mcp-server/src/index.ts`)

## Connect it step by step

Four steps, done once. No password or token ends up in any config file.

**1. Build the server** (from the repo root):

```bash
npm install
npm run build -w mcp-server
```

**2. Get the API URL and the Cognito client id** of your deployment (replace
`prod` with your environment). On the hosted app they are
`https://83foyzvs5m.execute-api.eu-south-2.amazonaws.com` and
`5ia396anof692a21ruc65n1bbi`.

```bash
aws ssm get-parameter --name /read-worthy/prod/api-url --query Parameter.Value --output text
aws ssm get-parameter --name /read-worthy/prod/user-pool-client-id --query Parameter.Value --output text
```

**3. Sign in once with `read-worthy-login`.** It saves a refresh token (not your
password) to `~/.config/read-worthy/mcp-credentials.json`, readable only by you.

- **Email + password account:**

  ```bash
  READ_WORTHY_COGNITO_CLIENT_ID=<client-id> READ_WORTHY_API_URL=<api-url> node mcp-server/dist/login.js
  ```

- **Google account** (no app password):

  ```bash
  READ_WORTHY_COGNITO_CLIENT_ID=<client-id> READ_WORTHY_API_URL=<api-url> node mcp-server/dist/login.js --from-browser
  ```

  Then open the app signed in, open the developer console (Cmd+Option+J on
  macOS, Ctrl+Shift+J on Windows/Linux) and run:

  ```js
  copy(Object.entries(localStorage).find(([k]) => k.endsWith('.refreshToken'))[1]);
  ```

  The console prints `undefined`: that is normal, the token is now in your
  clipboard. Paste it in the terminal (it is not shown) and press Enter. The
  script checks it with Cognito before saving it.

**4. Add the server to your MCP client** with no env:

```json
{
  "mcpServers": {
    "read-worthy": {
      "command": "node",
      "args": ["/absolute/path/to/read-worthy/mcp-server/dist/index.js"]
    }
  }
}
```

In Kiro that is `~/.kiro/settings/mcp.json`; in Kiro Crew, add it on the MCP
Servers page. Open a new chat so the tools load, then ask things like _"what
should I read this week?"_, _"show me my SKIP documents older than a month"_ or
_"archive the ones I confirm and label the rest AWS"_.

The token lasts 365 days. When the server reports it expired, repeat step 3. To
revoke local access, delete the credentials file.

## Configuration (environment only)

No URL, token, email, or password is ever hardcoded. The server reads:

| Variable                        | Required              | Purpose                                                                             |
| ------------------------------- | --------------------- | ----------------------------------------------------------------------------------- |
| `READ_WORTHY_API_URL`           | yes                   | Deployed API base URL (stack output `ApiUrl` / SSM `api-url`).                      |
| `READ_WORTHY_REFRESH_TOKEN`     | one-of                | Cognito **refresh token** (recommended; mint with `read-worthy-login`).             |
| `READ_WORTHY_COGNITO_CLIENT_ID` | with refresh/password | Cognito app client id the token was issued for.                                     |
| `READ_WORTHY_EMAIL`             | one-of                | With `READ_WORTHY_PASSWORD` + `READ_WORTHY_COGNITO_CLIENT_ID`, signs in at startup. |
| `READ_WORTHY_PASSWORD`          | one-of                | Password for `USER_PASSWORD_AUTH` (kept in env — avoid if shared).                  |
| `READ_WORTHY_ID_TOKEN`          | one-of                | A ready-made Cognito **id token** (quick tests / MFA; not renewable).               |
| `READ_WORTHY_COGNITO_REGION`    | no                    | Cognito region (defaults to `eu-south-2`, falls back to `AWS_REGION`).              |
| `READ_WORTHY_CREDENTIALS_FILE`  | no                    | Where `read-worthy-login` saves credentials (default below).                        |

Without any `READ_WORTHY_*` variable, the server reads the credentials file that
`read-worthy-login` saves (`~/.config/read-worthy/mcp-credentials.json`, owner-only
permissions). Any variable you do set overrides the value in the file.

Pick ONE auth strategy, in order of preference:
**refresh token** (no password on disk) → **email/password** → **id token**.

### No password in your config — `read-worthy-login`

A serious MCP integration never stores your password. Run `read-worthy-login` **once**:
it signs you in interactively (the password is read without echo and never
written anywhere) and saves a Cognito **refresh token**, the client id and the
API URL to `~/.config/read-worthy/mcp-credentials.json` (mode `0600`). Your MCP
client config then needs only the command, with no env and no token in it. If
you run it without `READ_WORTHY_API_URL`, nothing is saved and the token is printed for
you to put in `READ_WORTHY_REFRESH_TOKEN`.

Read the two values from SSM (replace `prod` with your environment):

```bash
aws ssm get-parameter --name /read-worthy/prod/api-url --query Parameter.Value --output text
aws ssm get-parameter --name /read-worthy/prod/user-pool-client-id --query Parameter.Value --output text
```

```bash
npm run build -w mcp-server
READ_WORTHY_COGNITO_CLIENT_ID=<app-client-id> \
READ_WORTHY_API_URL=https://<api-id>.execute-api.<region>.amazonaws.com \
node mcp-server/dist/login.js
```

A refresh token lasts 365 days, is **revocable from Cognito**, and is **not your
password** — exactly the OAuth-style flow GitHub/Slack/Google MCP servers use.
After 365 days the server fails with a clear error: run `read-worthy-login` again.

### Google accounts — `read-worthy-login --from-browser`

An account created with "Continue with Google" has no app password. Run
`read-worthy-login --from-browser` instead: it asks you to open the app signed in, run
this line in the browser's developer console (it copies your session's refresh
token to the clipboard), and paste it (input is hidden):

```js
copy(Object.entries(localStorage).find(([k]) => k.endsWith('.refreshToken'))[1]);
```

It checks the token with Cognito before saving it to the same credentials file.

### Token lifetime & automatic renewal

Cognito id tokens are short-lived (this pool issues **1-hour** tokens). In
**refresh-token** and **email/password** modes the server does not just mint one
token at startup: when the API answers a tool call with `401` (token expired),
it obtains a fresh id token — from the refresh token, or by re-running
`USER_PASSWORD_AUTH` — and retries the call once, transparently. So a persistent
MCP connection survives well past one hour with no restart. In **`READ_WORTHY_ID_TOKEN`
mode** there is nothing to renew from, so once that token expires the server
fails fast with an actionable message. The server fails fast at startup too when
configuration is missing or a Cognito challenge (password change, MFA) blocks
sign-in.

## Tools

### `submit_urls` → `POST /imports`

Submit one or more URLs for asynchronous analysis.

- **Input**

  ```json
  { "urls": ["https://example.com/a", "https://example.com/b"] }
  ```

  `urls`: array of valid URL strings (1–500). The server joins them with
  newlines into the API's `{ "urls": "<newline-separated>" }` body.

- **Output** — the created batch summary:

  ```json
  {
    "batchId": "b_01H...",
    "total": 2,
    "pending": 2,
    "duplicates": 0,
    "blocked": [],
    "rejected": []
  }
  ```

### `list_recommendations` → `GET /documents[?state=]`

List one page (up to 100) of documents with their recommendation, score,
title/url, a short `summary`, `topics`, `starred`, `archived`, `labels` and
`addedAt`. Archived documents are left out unless `includeArchived` is true.
When `nextCursor` is not null, call again with `cursor` to get the next page.

- **Input**

  ```json
  { "state": "READ", "includeArchived": false, "cursor": "<nextCursor>" }
  ```

  All optional. `state`: one of `READ` | `SKIM` | `SKIP`; omit for all documents.

- **Output**

  ```json
  {
    "counts": { "READ": 1, "SKIM": 0, "SKIP": 0, "total": 1 },
    "documents": [
      {
        "documentId": "d1",
        "state": "READ",
        "mkv": 72,
        "title": "Great article",
        "url": "https://example.com/a/",
        "status": "completed"
      }
    ],
    "nextCursor": null
  }
  ```

### `explain_document` → `GET /documents/{documentId}`

Fetch one document's full recommendation: the written explanation, the scores,
and the state.

- **Input**

  ```json
  { "documentId": "d1" }
  ```

- **Output**

  ```json
  {
    "documentId": "d1",
    "state": "SKIM",
    "scores": {
      "relevance": 50,
      "novelty": 40,
      "redundancy": 30,
      "freshness": 20,
      "mkv": 41
    },
    "explanation": "Mostly things you already know; skim the last section.",
    "title": "Known topic",
    "url": "https://example.com/a/",
    "status": "completed"
  }
  ```

### `organize_document` → `PATCH /documents/{documentId}`

Archive or unarchive a document (reversible, never deletes), add/remove it from
Favorites, set an explicit content preference (`more`/`less`) or acquired-knowledge
signal (`read`/`known`), and add or remove the user's own labels. Labels are merged
with the current set, so adding one never drops the others. Verdict-accuracy
feedback is separate and is not a ranking signal. The tool description tells the
agent to show the list and get confirmation before archiving several documents,
and that a `SKIP` verdict alone is not a reason to archive.

- **Input**

  ```json
  {
    "documentId": "d1",
    "favorite": true,
    "contentPreference": "more",
    "knowledgeSignal": "known",
    "addLabels": ["AWS SAA"],
    "removeLabels": ["later"]
  }
  ```

  At least one of `archived`, `favorite`, `starred` (deprecated alias),
  `contentPreference`, `knowledgeSignal`, `addLabels`, `removeLabels`.

- **Output** — the updated document in the `list_recommendations` shape.

### `list_topics` → `GET /topics`

List the topics detected across the library, with link counts per recommendation
(Read / Skim / Skip) and the estimated minutes left to read. Topic merges the user
made in the app are applied.

- **Input** — `{ "query": "mcp" }` (optional, up to 60 characters: only topics whose name contains it).
- **Output** — topic groups with counts and minutes left.

### `set_current_focus` → `POST /focus/goals` and `PUT /focus/active`

Set what the user wants to learn now (a temporary learning goal), or `null` to go back
to general recommendations. It never edits the permanent Knowledge Profile. Creating a
goal makes one small Bedrock call to expand its keywords.

- **Input** — `{ "goal": "Anthropic certifications" }` (2–200 characters) or `{ "goal": null }`.
- **Output** — `{ "activeGoal": "…", "note": "Your Knowledge Profile is unchanged." }`.

### `get_contextual_recommendations` → `GET /focus/recommendations`

Re-rank the saved links for a goal. A link that is Skip in the general ranking can be
Read for this goal, and the answer says why. Links that cover only part of a goal with
several words come apart as `partialMatches`. Archived links and links already marked
read or known are left out (archived ones appear, flagged, with `includeArchived`). No
stored score changes. Deterministic: no model call.

- **Input** — `{ "goal": "…", "includeArchived": false }`, both optional. Without `goal`, the active one is used; a new goal text becomes the active goal.
- **Output** — `goal`, `excluded`, `documents[]` (each with `recommendationForGoal`, `generalRecommendation`, `change`, `why`, `minutes`, `archived`) and `partialMatches[]`.

### `create_reading_plan` → `POST /plans`

Build and save an ordered reading plan for a goal from the user's own links:
introductory before advanced, redundant links left out (with the twin named), inferred
gaps, minutes per item. No official syllabus is assumed. Deterministic: no model call.

- **Input** — `{ "goal": "…" }` (optional; the active goal by default).
- **Output** — the saved plan.

### `get_reading_plan` → `GET /plans/{planId}`

Fetch a saved plan with its progress and a `stale` flag that says whether the library
or the goal changed since it was built.

- **Input** — `{ "planId": "…" }` (optional; the most recently updated plan by default).
- **Output** — the plan plus `stale`.

### `export_markdown` → `GET /export/markdown`

Export saved links as Markdown notes for Obsidian or Basic Memory, read-only. Each note
has frontmatter (`source`, `topics`, `labels`, `difficulty`, `recommendation`, `goals`,
`knowledge`, `favorite`, `archived`, `readingMinutes`, `exportedAt`) and the sections
Summary, Concepts, Why it was recommended and For your goal. A goal with a saved plan
also gets an index note that links the notes in plan order. Scores are not exported.
The tool returns the files, so the agent writes them where the user wants.

- **Input** — `{ "goal": "…", "topic": "…", "includeArchived": false }`, all optional. Without `goal` or `topic`, everything is exported; archived links are skipped unless `includeArchived` is true.
- **Output** — `{ "note": "…", "files": [ { "path": "…", "content": "…" } ] }`.

## Tool → endpoint map

| Tool                             | Endpoint                                        |
| -------------------------------- | ----------------------------------------------- |
| `submit_urls`                    | `POST /imports`                                 |
| `list_recommendations`           | `GET /documents[?state=]`                       |
| `explain_document`               | `GET /documents/{id}`                           |
| `organize_document`              | `PATCH /documents/{id}`                         |
| `list_topics`                    | `GET /topics`                                   |
| `set_current_focus`              | `POST /focus/goals`, `PUT /focus/active`        |
| `get_contextual_recommendations` | `GET /focus/recommendations`                    |
| `create_reading_plan`            | `POST /plans`                                   |
| `get_reading_plan`               | `GET /plans/{id}` (`GET /plans` for the latest) |
| `export_markdown`                | `GET /export/markdown`                          |

## Run it locally

```bash
npm install
npm run build -w mcp-server

# id-token mode
READ_WORTHY_API_URL="$(aws ssm get-parameter --name <api-url-param> --query Parameter.Value --output text)" \
READ_WORTHY_ID_TOKEN="<cognito-id-token>" \
node mcp-server/dist/index.js

# email/password mode
READ_WORTHY_API_URL="https://<api-id>.execute-api.<region>.amazonaws.com" \
READ_WORTHY_EMAIL="you@example.com" \
READ_WORTHY_PASSWORD="•••••••" \
READ_WORTHY_COGNITO_CLIENT_ID="<app-client-id>" \
node mcp-server/dist/index.js
```

The server prints `read-worthy MCP server ready on stdio` to **stderr**
(stdout is the MCP channel) and then speaks MCP over stdio.

### Wire it into an MCP client

Add it to any MCP client config (Kiro `.kiro/settings/mcp.json`, Claude Desktop,
etc.):

```json
{
  "mcpServers": {
    "read-worthy": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-server/dist/index.js"],
      "env": {
        "READ_WORTHY_API_URL": "https://<api-id>.execute-api.<region>.amazonaws.com",
        "READ_WORTHY_COGNITO_CLIENT_ID": "<app-client-id>",
        "READ_WORTHY_REFRESH_TOKEN": "<from read-worthy-login>"
      }
    }
  }
}
```

## Run it from a Kiro cloud session

In a Kiro cloud session you do not need the repo — install the **Kiro Power**
(`power/`), which wires this same server from any agent. The Power runs it with
`npx read-worthy-mcp-server`, so the package must be published to npm first
(`npm publish -w mcp-server`). Set the `READ_WORTHY_*` environment the Power's
`mcp.json` expects (API URL + client id + refresh token from `read-worthy-login`), then
just talk to the agent: "add these links to my
Read Worthy", "what should I read?", "why is this one a SKIP?", "what should I read first to learn MCP?". See
[`power/skills/connect-to-read-worthy/SKILL.md`](../power/skills/connect-to-read-worthy/SKILL.md).

## Testing

A no-network test suite (`mcp-server/test/server.test.ts`, run with `node --test`)
asserts the ten tool names and input schemas, validates each schema's
accept/reject behavior, and exercises every handler against a stubbed `fetch`.
`mcp-server/test/credentials.test.ts` covers the saved credentials file:

```bash
npm test -w mcp-server
```

A PostFileSave hook (`.kiro/hooks/mcp-contract-on-save.json`) runs a contract
guard on every edit of the server source, rebuilding and asserting the ten
tools and their schemas are still present.

## Install into each client

The server speaks MCP over `stdio`, so any MCP-capable client runs it the same
way: it launches `node .../mcp-server/dist/index.js` as a child process and sets
the `READ_WORTHY_*` environment. Build once first:

```bash
npm install
npm run build -w mcp-server
```

### Kiro (recommended — this is the evaluated product)

After `read-worthy-login` has saved your credentials, add it to `.kiro/settings/mcp.json`
(project) or `~/.kiro/settings/mcp.json` (user level). No env, no token:

```json
{
  "mcpServers": {
    "read-worthy": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-server/dist/index.js"]
    }
  }
}
```

Do not put a token in a project-level `mcp.json`: that file is versioned.

Then just talk to Kiro: _"add these 5 links to my Read Worthy"_, _"what
should I read?"_, _"why is this one a SKIP?"_. Kiro picks the tool from its
description and shows you the result.

### Claude Desktop

Same shape, in `claude_desktop_config.json` (macOS:
`~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "read-worthy": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-server/dist/index.js"],
      "env": {
        "READ_WORTHY_API_URL": "https://<api-id>.execute-api.<region>.amazonaws.com",
        "READ_WORTHY_COGNITO_CLIENT_ID": "<app-client-id>",
        "READ_WORTHY_REFRESH_TOKEN": "<from read-worthy-login>"
      }
    }
  }
}
```

Restart Claude Desktop; the ten tools appear under the 🔌 connector menu.

### ChatGPT

ChatGPT supports MCP connectors (Developer mode / "Connectors" — availability
depends on your plan). Because the server is **local stdio**, point ChatGPT at it
the way its connector UI expects (a local MCP command, or via a bridge such as
`npx mcp-remote` if you expose it over HTTP). The tools, inputs and outputs are
identical to the Kiro case above — that is the whole point of MCP: **one server,
every client, no rewrite**. For the challenge demo, prefer Kiro (the evaluated
product); mention ChatGPT only as "works with any MCP client".

> Any client gets the **same ten tools**. The server is the integration; the
> client is interchangeable.

## MCP vs A2A vs OpenAPI — which standard, and why MCP here

There is no single "agent endpoint standard"; there are three, solving different
layers. Picking the wrong one over-engineers a simple case or under-powers a
complex one.

| Standard    | Connects                            | Shape                                          | Use it when                                                                            |
| ----------- | ----------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| **MCP**     | an agent **↓ to** tools & data      | tools / resources / prompts over stdio or HTTP | you want one integration to work in Kiro, Claude, Cursor, ChatGPT without rewriting it |
| **A2A**     | agents **↔ to each other** as peers | an `AgentCard` at `/.well-known/agent.json`    | two or more autonomous agents must discover and delegate to each other                 |
| **OpenAPI** | describes **REST endpoints**        | an `openapi.json` document                     | you already have a REST API and want a machine-readable contract / quick bridge        |

**Why MCP for Read Worthy.** The need is "let any agent send links to my
app and read the recommendations back" — an agent reaching **tools**, the
vertical MCP case. A2A would be over-engineering (there is no second autonomous
agent to negotiate with; the `AgentCard` you may have seen is an A2A artifact and
is not needed here). The app's HTTP API is already REST, so publishing an
`openapi.json` is an **optional** nicety — but MCP is the direct, client-agnostic
answer and it is what the challenge's MCP lesson evaluates.

MCP was donated to the Linux Foundation and is the de-facto standard; WebMCP (a
browser variant where a site exposes actions to in-page agents) is emerging and
is the natural future home for the browser extension — noted, not built.

## MCP server best-practices this server follows

- **Verb+object tool names, stable across versions** — `submit_urls`,
  `list_recommendations`, `explain_document`, `set_current_focus`. The model chooses a tool by its
  name and description, so these read like intents.
- **Rich descriptions on every tool and every parameter.** Each tool's
  description states what it does, which endpoint it maps to, and what it
  returns; the model's tool choice is only as good as these strings.
- **Typed schemas with validation** — `zod` schemas are the single source of
  truth for the contract (`urls` must be 1–500 valid URLs; `state` is a closed
  enum). The SDK rejects bad input before the handler runs.
- **Structured, readable errors — never stack traces.** Every handler is wrapped
  so a failure returns `{ isError: true, content: [{ text: "Error: …" }] }`, and
  misconfiguration fails fast at startup with an actionable stderr message.
- **Thin and stateless.** The server scores nothing locally; each tool is one API
  call, so behavior always matches the deployed app. Submission is explicitly
  asynchronous (`submit_urls` returns a batch, you poll with
  `list_recommendations`).
- **Secrets only via environment**, never in code or args — API URL + a Cognito
  id token (or the email/password trio). A contract-guard hook re-verifies the
  ten tools and their schemas on every edit of the server source.
