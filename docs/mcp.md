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

Three steps, done once. No password or token ends up in any config file.

**1. Build the server** (from the repo root):

```bash
npm install
npm run build -w mcp-server
```

**2. Sign in once** with `make mcp-login ENV=prod`. It reads the API URL, client
id and Hosted UI domain from SSM, opens your browser on the Cognito sign-in page
(email/password or Google) and, when you finish, saves a refresh token (not your
password) to `~/.config/read-worthy/mcp-credentials.json`, readable only by you.
The redirect goes to `http://localhost:53682/callback`, which the auth stack
registers on the app client. To renew later, run `node mcp-server/dist/login.js`
with no arguments. Without a browser (SSH), use `--password`.

**3. Add the server to your MCP client** with no env:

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

The token lasts 365 days. When the server reports it expired, repeat step 2. To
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

### No password in your config: `read-worthy-login`

A serious MCP integration never stores your password. `make mcp-login` (or
`read-worthy-login`) opens your browser on the Cognito Hosted UI, where you sign in
with email/password or Google, and saves a Cognito **refresh token**, the client id,
the API URL and the Hosted UI domain to `~/.config/read-worthy/mcp-credentials.json`
(mode `0600`). Your MCP client config then needs no env and no token. Under the hood
it is OAuth authorization code with PKCE and a one-shot listener on
`http://localhost:53682/callback`.

```bash
make mcp-login ENV=prod                     # first time: values come from SSM
node mcp-server/dist/login.js               # renew later, no arguments
node mcp-server/dist/login.js --password    # no browser (e.g. over SSH): email + password in the terminal
```

A refresh token lasts 365 days, is **revocable from Cognito**, and is **not your
password**. After 365 days the server fails with a clear error: run the login again.
The Hosted UI exists only when Google sign-in is configured in the auth stack.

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
`mcp-server/test/credentials.test.ts` covers the saved credentials file and
`mcp-server/test/oauth-login.test.ts` covers the browser sign-in helpers (PKCE, authorize
URL, code exchange and the localhost listener), and `mcp-server/test/remote.test.ts` the
remote endpoint (OAuth metadata, 401 challenge, tool list and call, token facade):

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

The server needs **Node 26 or newer**. If the `node` that Kiro finds on its PATH is
older, put the absolute path to Node 26 in `command` (for example
`~/.nvm/versions/node/v26.15.0/bin/node`).

Tools run with confirmation by default. To skip the prompt for read-only tools, list them
in `autoApprove`; keep `submit_urls` and `organize_document` confirmed, because they
change your data.

Then just talk to Kiro: _"add these 5 links to my Read Worthy"_, _"what
should I read?"_, _"why is this one a SKIP?"_. Kiro picks the tool from its
description and shows you the result.

**How a message reaches the server.** There is no keyword matching. At the start of the
chat the client launches the server, asks for its tool list and gives the model every
name, description and input schema next to your message. The model picks the tool (for
example `get_contextual_recommendations` for _"what should I read first to learn MCP?"_),
the client runs it over stdio, and the server calls the API with your saved token. Tool
descriptions are therefore the only thing the model knows about each tool.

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

### Remote endpoint (ChatGPT, Claude Code, Kiro): just a URL

The API also serves the same ten tools over **Streamable HTTP** at
`https://<api-id>.execute-api.<region>.amazonaws.com/mcp`. It is one Lambda
(`mcp-server/src/remote.ts`): stateless, no cost at rest, and every tool call goes to the
same API with **your** token, so the API stays the only place that authorizes and scopes
data. Nothing is installed or built on your machine, and no id or token is copied.

A client only needs the URL. It registers itself, opens the Cognito sign-in page (email
and password, or Google) and stores its own token:

- **ChatGPT** (web; custom MCP servers are not available on every plan, and OpenAI renames
  these menus often, so if a label differs look for "custom MCP server" under Plugins):
  1. Open **Plugins** on chatgpt.com, press **+** and choose **Add custom MCP server**.
  2. Name: `Read Worthy`. Server URL: `<api-url>/mcp` (including `/mcp`).
  3. Authentication: **OAuth**. Leave any client id or secret fields empty: the server
     registers the client by itself.
  4. Accept the risk notice and choose **Create as a plugin**. ChatGPT lists the 10 tools.
  5. Sign in to Read Worthy in the window that opens (Google or email and password).
  6. Open your plugins, open Read Worthy and install it. In a new chat type `@`, pick the
     plugin and ask, for example, _"what should I read first to learn MCP?"_.

  Read-only tools run without asking; tools that change data ask for confirmation. After
  a server update, press **Refresh** on the plugin page and start a new chat.

- **Claude Code:** `claude mcp add --transport http read-worthy <api-url>/mcp`, then run
  `/mcp` inside Claude Code and choose to authenticate.
- **Kiro:** in `~/.kiro/settings/mcp.json` add `"read-worthy": { "url": "<api-url>/mcp" }`
  and authenticate when Kiro asks. (Kiro Web and cloud sessions do not run the OAuth
  step; there, use a Power.)

The API URL is the `api-url` SSM parameter (`/read-worthy/prod/api-url`).

Cognito cannot do what these clients expect on its own: it has no dynamic client
registration, matches redirect URIs exactly, does not advertise PKCE in its metadata and
rejects the `resource` parameter. The Lambda therefore acts as a thin OAuth facade
(`/.well-known/oauth-*`, `/oauth/register`, `/oauth/authorize`, `/oauth/callback`,
`/oauth/token`):

- registration hands every client the same public, PKCE-only Cognito app client
  (`McpClient`, 30-day refresh token, revocable without touching the web app);
- Cognito always redirects back to the Lambda's own `/oauth/callback`, which forwards the
  code to the redirect URI the client registered (HTTPS or loopback only, carried in
  `state`), so Cognito needs one fixed URI;
- the code is useless without the client's PKCE verifier, and the token endpoint returns
  Cognito's ID token as the access token, because that is what the API's authorizer accepts.

It exists only when Google sign-in is configured, because it needs the Hosted UI domain.
The local stdio server remains the option for clients that cannot do OAuth.

> Every client gets the **same ten tools**: local stdio (Kiro, Claude Desktop) or the remote endpoint (ChatGPT, Claude Code, Kiro).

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
