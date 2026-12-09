// Structured Markdown export of the library, for Obsidian, Basic Memory and
// external assistants. Read-only and deterministic: it only restates what is
// already stored. Scores are not exported as truth, only the recommendation and
// its written reason; archived documents are left out unless asked.

import { recommendForGoal, type ContextualItem, type LearningGoal } from './focus.js';
import { sha256Hex } from './sha256.js';
import { tokenize } from './text.js';
import { effectiveTopics, groupTopics, topicKey } from './topics.js';
import type { ReadingPlan } from './plans.js';
import type { KnowledgeDocument } from './types.js';

export const MAX_EXPORT_DOCUMENTS = 500;
const ROOT = 'read-worthy';

export interface MarkdownFile {
  path: string;
  content: string;
}

export interface ExportOptions {
  goal?: Pick<LearningGoal, 'text' | 'keywords'>;
  topic?: string;
  aliases?: Record<string, string>;
  plan?: ReadingPlan;
  includeArchived?: boolean;
  exportedAt: string;
}

const yamlString = (value: string) => JSON.stringify(value);
const yamlList = (values: string[]) => `[${values.map(yamlString).join(', ')}]`;

/** Stable, readable file stem: title words + short hash of the documentId. */
export function fileStem(
  doc: Pick<KnowledgeDocument, 'documentId' | 'metadata' | 'canonicalUrl'>
): string {
  const words = tokenize(doc.metadata?.title ?? doc.canonicalUrl)
    .slice(0, 8)
    .join('-');
  return `${words || 'document'}-${sha256Hex(doc.documentId).slice(0, 6)}`;
}

const folderOf = (doc: KnowledgeDocument, aliases: Record<string, string>): string => {
  const first = effectiveTopics(doc)[0];
  if (!first) return 'untopiced';
  const name = aliases[topicKey(first)] ?? first;
  return tokenize(name).join('-') || 'untopiced';
};

function section(title: string, body: string | undefined): string {
  return body && body.trim() ? `## ${title}\n\n${body.trim()}\n` : '';
}

export function documentToMarkdown(
  doc: KnowledgeDocument,
  options: {
    goals: string[];
    reason?: string;
    aliases: Record<string, string>;
    exportedAt: string;
    /** Folder name; defaults to the document's first topic. */
    folder?: string;
  }
): MarkdownFile {
  const title = doc.metadata?.title?.trim() || doc.canonicalUrl;
  const front = [
    '---',
    `source: ${yamlString(doc.canonicalUrl)}`,
    `title: ${yamlString(title)}`,
    `documentId: ${yamlString(doc.documentId)}`,
    `topics: ${yamlList(effectiveTopics(doc))}`,
    `labels: ${yamlList(doc.userLabels ?? [])}`,
    `difficulty: ${doc.extraction?.difficulty ?? 'unknown'}`,
    `recommendation: ${doc.recommendationState ?? 'unknown'}`,
    `goals: ${yamlList(options.goals)}`,
    `knowledge: ${doc.knowledgeSignal ?? 'none'}`,
    `favorite: ${Boolean(doc.starred)}`,
    `archived: ${Boolean(doc.archived)}`,
    ...(doc.readingMinutes ? [`readingMinutes: ${doc.readingMinutes}`] : []),
    `exportedAt: ${yamlString(options.exportedAt)}`,
    '---',
  ].join('\n');

  const concepts = (doc.extraction?.concepts ?? []).map((c) => `- ${c}`).join('\n');
  const body = [
    `# ${title}\n`,
    section('Summary', doc.extraction?.summary),
    section('Concepts', concepts),
    section('Why it was recommended', doc.explanationUnavailable ? undefined : doc.explanation),
    section('For your goal', options.reason),
  ]
    .filter(Boolean)
    .join('\n');

  return {
    path: `${ROOT}/${options.folder ?? folderOf(doc, options.aliases)}/${fileStem(doc)}.md`,
    content: `${front}\n\n${body}`.trimEnd() + '\n',
  };
}

/** Index note of a reading plan: links the exported notes in plan order. */
export function planToMarkdown(
  plan: ReadingPlan,
  pathOf: Map<string, string>,
  exportedAt: string
): MarkdownFile {
  const done = new Set(plan.done);
  const link = (id: string, title: string) => {
    const path = pathOf.get(id);
    return path ? `[[${path.replace(/\.md$/, '')}|${title}]]` : title;
  };
  const items = plan.items
    .map(
      (i) =>
        `${i.position}. [${done.has(i.documentId) ? 'x' : ' '}] ${link(i.documentId, i.title)} (${i.level}, ${i.action === 'READ' ? 'read' : 'skim'}${i.minutes ? `, ${i.minutes} min` : ''})\n   ${i.reason}`
    )
    .join('\n');
  const content = [
    '---',
    `goal: ${yamlString(plan.goalText)}`,
    `planId: ${yamlString(plan.planId)}`,
    `exportedAt: ${yamlString(exportedAt)}`,
    '---',
    '',
    `# Reading plan: ${plan.goalText}\n`,
    section('Order', items),
    section('What seems to be missing (inferred)', plan.gaps.map((g) => `- ${g}`).join('\n')),
    section('Left out', plan.leftOut.map((l) => `- ${l.title}: ${l.reason}`).join('\n')),
  ]
    .filter((part) => part !== '')
    .join('\n');
  return {
    path: `${ROOT}/plans/${tokenize(plan.goalText).join('-') || 'plan'}.md`,
    content: content.trimEnd() + '\n',
  };
}

/** Select documents (goal, topic or everything) and render one note each. */
export function exportMarkdown(docs: KnowledgeDocument[], options: ExportOptions): MarkdownFile[] {
  const aliases = options.aliases ?? {};
  const reasons = new Map<string, ContextualItem['reason']>();
  let selected: KnowledgeDocument[];

  if (options.goal) {
    const ranked = recommendForGoal(docs, options.goal, {
      includeArchived: options.includeArchived,
    });
    ranked.items.forEach((i) => reasons.set(i.documentId, i.reason));
    selected = docs.filter((d) => reasons.has(d.documentId));
  } else if (options.topic) {
    const key = topicKey(aliases[topicKey(options.topic)] ?? options.topic);
    const group = groupTopics(docs, aliases).find((g) => g.id === key);
    const ids = new Set(group?.documentIds ?? []);
    selected = docs.filter((d) => ids.has(d.documentId));
  } else {
    selected = docs;
  }
  if (!options.includeArchived) selected = selected.filter((d) => !d.archived);
  selected = selected
    .filter((d) => d.status === 'completed' && !d.degraded)
    .slice(0, MAX_EXPORT_DOCUMENTS);

  const goals = options.goal ? [options.goal.text] : [];
  const files = selected.map((doc) =>
    documentToMarkdown(doc, {
      goals,
      reason: reasons.get(doc.documentId),
      aliases,
      exportedAt: options.exportedAt,
      folder: options.goal ? tokenize(options.goal.text).join('-') || 'goal' : undefined,
    })
  );
  if (options.plan) {
    const pathOf = new Map(selected.map((d, i) => [d.documentId, files[i].path]));
    files.push(planToMarkdown(options.plan, pathOf, options.exportedAt));
  }
  return files;
}
