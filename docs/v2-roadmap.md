# Read Worthy 2.0: focus, plans and what comes next

## Implemented

| Capability                                                                                                                                          | Where                                                                  | Cost                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Current focus (learning goals), separate from the Knowledge Profile                                                                                 | `shared/src/focus.ts`, `backend/src/handlers/focus.ts`, `FocusGoalBar` | 1 small Bedrock call per created or edited goal (keyword expansion, best effort) |
| Contextual recommendation: a global SKIP can be READ for a goal, with the reason                                                                    | `recommendForGoal`                                                     | Deterministic, from stored metadata. No stored score is modified                 |
| Quick actions: Mark read, I know this, favorite, archive                                                                                            | `DocumentRow`, `useDocumentActions`                                    | None                                                                             |
| Topic correction per document (`userTopics`) and topic merges                                                                                       | `TopicEditor`, `topics.ts` handler                                     | None                                                                             |
| Explore topics: counts per state, minutes left, merge, focus, plan                                                                                  | `ExploreTopicsPage`                                                    | None                                                                             |
| Reading plans: order, redundancy, gaps, sessions of 15/30/60 min, progress, stale detection                                                         | `shared/src/plans.ts`, `plans.ts` handler, `ReadingPlanPage`           | None (deterministic, metadata only)                                              |
| Markdown export (`GET /export/markdown`, MCP `export_markdown`, "Export Markdown" on a plan): one note per link with frontmatter, plus a plan index | `shared/src/markdown-export.ts`, `export.ts` handler                   | None                                                                             |
| MCP: `list_topics`, `set_current_focus`, `get_contextual_recommendations`, `create_reading_plan`, `get_reading_plan`                                | `mcp-server/src/tools.ts`                                              | None. Thin wrappers over the same API                                            |

Rules kept: archived and already read/known links never come back for a goal; opening a link never counts as reading it; a plan only lists the user's own documents; gaps are labeled as inferences.

## Ask Read Worthy: decision

**Not built yet.** The questions it would answer already have a structured answer:

| Question                            | Answered by                                      |
| ----------------------------------- | ------------------------------------------------ |
| What should I read about Anthropic? | `For you` with a goal, or the reading plan       |
| What first to learn MCP?            | Reading plan (intro before advanced)             |
| Which links explain the same?       | Plan "Left out" (redundant, with the twin named) |
| I have 20 minutes                   | Plan session selector (15/30/60)                 |
| Why priority 79?                    | Card "Why" line and "How does For you work?"     |
| What am I missing for my goal?      | Plan gaps                                        |

Build it only if, after using plans for a few weeks, free-form questions are still being asked that these screens cannot answer (for example comparing two specific links, or "summarize what I saved about X").

### Design if it is built

- One endpoint `POST /ask {question, goalId?}` in its own Lambda, no agent loop: **retrieve, then one Bedrock call**.
- Retrieval is deterministic: `recommendForGoal` / topic groups pick at most 25 documents. The prompt gets only title, topics, difficulty, minutes, 1-2 line summary and the contextual reason. No full text.
- The answer must be JSON `{answer, documentIds[]}`. The handler drops any id that is not in the retrieved set, so it can only cite real documents of that user.
- Isolation: documents are loaded by `ownerId = sub` only. Content of links is untrusted data and is never placed in the instruction part of the prompt (same rule as extraction).
- Cost control: per-user daily cap (reuse the usage counter pattern), `maxTokens` 600, log tokens and latency with the existing `bedrock-converse` wrapper, cache by `(question, library fingerprint)` for a day.
- UI: a sheet opened from `For you`, not a new top-level page.

## Markdown export for Second Brain

Implemented as a read-only export. One note per link under `read-worthy/<goal or first topic>/`, with frontmatter (`source`, `topics`, `labels`, `difficulty`, `recommendation`, `goals`, `knowledge`, `favorite`, `archived`, `readingMinutes`, `exportedAt`) and the sections Summary, Concepts, Why it was recommended and For your goal. A goal with a saved plan also gets `read-worthy/plans/<goal>.md`, which links the notes in plan order with `[[wikilinks]]` and progress checkboxes.

Rules: scores are not exported, only the recommendation and its reason; archived links are left out unless asked and then flagged; file names are stable (title words plus a hash of the documentId), so re-exporting overwrites instead of duplicating. There is no personal-notes field in the app, so none is exported.

Not done: a zip download and a sync into a vault. The MCP tool returns the files so an assistant can write them where the user wants.

## Measured on a real library (32 links, 19 SKIP, 4 archived)

| Goal                                 | Related links | Promoted from a lower general state      |
| ------------------------------------ | ------------- | ---------------------------------------- |
| Anthropic certifications             | 8             | 7 (6 of them SKIP)                       |
| Agentic DevOps                       | 13            | 7                                        |
| Obsidian and MCP                     | 12            | 4                                        |
| Second Brain and Universal AI Memory | 7             | 1                                        |
| AWS Well-Architected                 | 1             | 0 (the library has almost nothing on it) |

Two defects found and fixed with it: a single generic expanded keyword (such as "architecture") matched unrelated links, and the short word "AI" matched most of the library. Expanded keywords now need two agreeing hits when no word of the goal is found, very short words weigh less, and a plan only includes links with a relevance of at least 40. Keyword expansion barely changed results for goals whose own words already appear in the titles and topics.

## Backlog (ordered)

1. Check the promoted links of each goal by hand and keep a small golden set per goal in `recommendation-quality.test.ts`.
2. Suggest topic merges (token overlap) instead of only manual merges.
3. Weight evidence from the user's own labels and topic corrections more in goal matching.
4. Plan dependencies from explicit "prerequisite" claims in extractions, only if extraction starts producing them.
5. Ask Read Worthy (see decision above).
6. Zip download or vault sync for the Markdown export.
