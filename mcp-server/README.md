# Read Worthy — MCP server

A **Model Context Protocol** server that lets _any_ MCP-capable agent (Kiro,
Claude Desktop, ChatGPT, Cursor…) use Read Worthy. It is a **thin
client** of the deployed HTTP API — it scores nothing locally; each tool call
maps to one endpoint.

- **Transport:** `stdio` (this package), plus a remote Streamable HTTP endpoint (`src/remote.ts`, deployed with the API at `/mcp`) for ChatGPT, Claude Code and Kiro: connect them with the URL only, see [docs/mcp.md](../docs/mcp.md)
- **SDK:** [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk)
- **Runtime:** TypeScript, Node 26 ESM
- **Entry:** `dist/index.js` (built from `src/index.ts`)

## Ten tools

| Tool                             | What it does                                                    | Endpoint                                 |
| -------------------------------- | --------------------------------------------------------------- | ---------------------------------------- |
| `submit_urls`                    | Send 1–500 URLs to the inbox for async analysis                 | `POST /imports`                          |
| `list_recommendations`           | List analyzed docs with state (Read/Skim/Skip), Priority, title | `GET /documents[?state=]`                |
| `explain_document`               | Fetch one doc's full LLM explanation, scores, and state         | `GET /documents/{id}`                    |
| `organize_document`              | Archive/unarchive, star, add or remove labels (never deletes)   | `PATCH /documents/{id}`                  |
| `list_topics`                    | List topics with counts per recommendation and minutes left     | `GET /topics`                            |
| `set_current_focus`              | Set the current learning goal, or clear it                      | `POST /focus/goals`, `PUT /focus/active` |
| `get_contextual_recommendations` | Re-rank saved links for a goal, with the reason                 | `GET /focus/recommendations`             |
| `create_reading_plan`            | Build and save an ordered reading plan for a goal               | `POST /plans`                            |
| `get_reading_plan`               | Fetch a saved plan with progress and a stale flag               | `GET /plans/{id}`                        |
| `export_markdown`                | Export links as Markdown notes for Obsidian or Basic Memory     | `GET /export/markdown`                   |

Sign-in works for email/password and Google accounts: `make mcp-login` opens your browser once.

## Quick start

```bash
# from the repo root
npm install
npm run build -w mcp-server
npm test  -w mcp-server      # no-network tests

# one-time sign-in: opens your browser, saves a refresh token to ~/.config/read-worthy/mcp-credentials.json
make mcp-login ENV=prod
```

Then point your MCP client at `node /absolute/path/to/mcp-server/dist/index.js`
with no env. It prints `read-worthy MCP server ready on stdio` to **stderr**
(stdout is the MCP channel) and then speaks MCP.

## Configuration (environment only — no hardcoded URL/token/credentials)

Provide `READ_WORTHY_API_URL` **plus** one auth strategy. In order of preference:

- **Refresh token** (recommended — **no password on disk**): run `read-worthy-login`
  once; it opens your browser on the Cognito sign-in page (email/password or Google;
  your password never reaches this tool) and saves a Cognito **refresh token**, the client id, the API URL and the Hosted UI domain to
  `~/.config/read-worthy/mcp-credentials.json` (mode `0600`; override with
  `READ_WORTHY_CREDENTIALS_FILE`). Env variables override the file. The server exchanges it for fresh id tokens and
  renews them automatically. The refresh token lasts 365 days and is revocable
  from Cognito — it is **not** your password. This is how OAuth-style MCP
  servers (GitHub, Slack, Google) work.

  ```bash
  make mcp-login ENV=prod            # first time: reads the values from SSM
  node mcp-server/dist/login.js      # later, to renew: no arguments needed
  node mcp-server/dist/login.js --password   # no browser (e.g. over SSH)
  ```

- **Email + password** (`READ_WORTHY_EMAIL` + `READ_WORTHY_PASSWORD` + `READ_WORTHY_COGNITO_CLIENT_ID`):
  convenient, also auto-renews, but keeps your password in the config/env —
  avoid for anything shared.
- **`READ_WORTHY_ID_TOKEN`** (quick tests / MFA accounts): a ready-made id token. It
  **cannot be renewed**, so the server errors clearly once it expires (~1h).

## Full guide

Install instructions **per client** (Kiro, Claude Desktop, ChatGPT), the
tool/endpoint contract with input/output examples, the **MCP vs A2A vs OpenAPI**
decision, and the MCP best-practices this server follows:

👉 [`docs/mcp.md`](../docs/mcp.md) (starts with a step-by-step setup)
