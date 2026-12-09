# Read Worthy 2.0: focus, plans and what comes next

## Implemented

| Capability                                                                                                           | Where                                                                  | Cost                                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Current focus (learning goals), separate from the Knowledge Profile                                                  | `shared/src/focus.ts`, `backend/src/handlers/focus.ts`, `FocusGoalBar` | 1 small Bedrock call per created or edited goal (keyword expansion, best effort) |
| Contextual recommendation: a global SKIP can be READ for a goal, with the reason                                     | `recommendForGoal`                                                     | Deterministic, from stored metadata. No stored score is modified                 |
| Quick actions: Mark read, I know this, favorite, archive                                                             | `DocumentRow`, `useDocumentActions`                                    | None                                                                             |
| Topic correction per document (`userTopics`) and topic merges                                                        | `TopicEditor`, `topics.ts` handler                                     | None                                                                             |
| Explore topics: counts per state, minutes left, merge, focus, plan                                                   | `ExploreTopicsPage`                                                    | None                                                                             |
| Reading plans: order, redundancy, gaps, sessions of 15/30/60 min, progress, stale detection                          | `shared/src/plans.ts`, `plans.ts` handler, `ReadingPlanPage`           | None (deterministic, metadata only)                                              |
| MCP: `list_topics`, `set_current_focus`, `get_contextual_recommendations`, `create_reading_plan`, `get_reading_plan` | `mcp-server/src/tools.ts`                                              | None. Thin wrappers over the same API                                            |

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

## Markdown export for Second Brain (designed, not implemented)

Goal: Obsidian, Basic Memory and external assistants can read what Read Worthy knows, without Read Worthy becoming a notes app.

- Endpoint `GET /export/markdown?topic=|goalId=` returns a zip, or one file per document in the MCP tool `export_markdown`.
- One file per document, `read-worthy/<topic>/<slug>.md`:

```markdown
---
source: https://...
title: ...
documentId: ...
topics: [..] # effective topics (user corrections applied)
labels: [..] # user's own labels, kept apart from topics
difficulty: INTERMEDIATE
recommendation: SKIM # general
goals: ['Anthropic certifications']
knowledge: read | known | none
readingMinutes: 8
exportedAt: ...
---

## Summary

## Concepts

## Why it was recommended
```

- A goal or plan exports as an index note linking the documents in plan order with their reasons.
- Rules: never export archived links unless asked, never include scores as truth (only the state and reason), idempotent file names from `documentId`, export is read-only.
- Priority: P2, after plans have been used. The data is already stored, so the cost is one handler and one MCP tool.

## Backlog (ordered)

1. Measure with the real library: how many global SKIP become READ for a goal, and whether the promoted ones are right (small golden set per goal, extend `recommendation-quality.test.ts`).
2. Suggest topic merges (token overlap) instead of only manual merges.
3. Weight evidence from the user's own labels and topic corrections more in goal matching.
4. Plan dependencies from explicit "prerequisite" claims in extractions, only if extraction starts producing them.
5. Ask Read Worthy (see decision above).
6. Markdown export.
