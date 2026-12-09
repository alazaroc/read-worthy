// Explore topics: group the AI-generated (or user-corrected) topics of a
// library. Topics are NOT personal labels: labels (userLabels) are the user's
// own tags; topics describe the content and can be corrected per document
// (userTopics) or merged across the library (aliases).

import type { Difficulty, RecommendationState } from './constants.js';
import type { KnowledgeDocument } from './types.js';
import { tokenize } from './text.js';

type TopicSource = Pick<KnowledgeDocument, 'extraction' | 'userTopics'>;

/** Topics in force for a document: the user's corrections win over the AI's. */
export function effectiveTopics(doc: TopicSource): string[] {
  const topics = doc.userTopics?.length ? doc.userTopics : (doc.extraction?.topics ?? []);
  return topics.map((t) => t.trim()).filter(Boolean);
}

/** Spelling-insensitive key: "Well-Architected" and "well architected" match. */
export function topicKey(topic: string): string {
  const tokens = tokenize(topic).sort();
  return tokens.length > 0 ? tokens.join(' ') : topic.trim().toLowerCase();
}

export interface TopicGroup {
  /** Stable id: the topic key of the canonical name. */
  id: string;
  name: string;
  /** Other spellings merged into this group (automatically or by the user). */
  aliases: string[];
  documentIds: string[];
  counts: Record<RecommendationState, number>;
  /** Active documents not yet read or known. */
  pending: number;
  /** Estimated minutes still to read (READ + SKIM, not read/known). Null if unknown. */
  pendingMinutes: number | null;
  archived: number;
  /** Difficulty spread, to tell intro material from advanced. */
  difficulty: Partial<Record<Difficulty, number>>;
}

type GroupableDoc = TopicSource &
  Pick<
    KnowledgeDocument,
    | 'documentId'
    | 'status'
    | 'degraded'
    | 'archived'
    | 'knowledgeSignal'
    | 'recommendationState'
    | 'readingMinutes'
  >;

/**
 * Group topics. `aliases` maps a topic key (see {@link topicKey}) to the
 * canonical name the user chose; spellings with the same key merge on their own.
 */
export function groupTopics(
  docs: GroupableDoc[],
  aliases: Record<string, string> = {}
): TopicGroup[] {
  interface Acc {
    spellings: Map<string, number>;
    canonical?: string;
    group: TopicGroup;
    minutes: number;
    unknownMinutes: boolean;
  }
  const byId = new Map<string, Acc>();

  for (const doc of docs) {
    if (doc.degraded || doc.status !== 'completed' || !doc.recommendationState) continue;
    const seen = new Set<string>();
    for (const raw of effectiveTopics(doc)) {
      const canonical = aliases[topicKey(raw)];
      const id = topicKey(canonical ?? raw);
      if (seen.has(id)) continue;
      seen.add(id);

      let acc = byId.get(id);
      if (!acc) {
        acc = {
          spellings: new Map(),
          canonical,
          group: {
            id,
            name: canonical ?? raw,
            aliases: [],
            documentIds: [],
            counts: { READ: 0, SKIM: 0, SKIP: 0 },
            pending: 0,
            pendingMinutes: null,
            archived: 0,
            difficulty: {},
          },
          minutes: 0,
          unknownMinutes: false,
        };
        byId.set(id, acc);
      }
      acc.spellings.set(raw, (acc.spellings.get(raw) ?? 0) + 1);
      if (canonical) acc.canonical = canonical;
      const g = acc.group;
      g.documentIds.push(doc.documentId);
      if (doc.archived) {
        g.archived++;
        continue;
      }
      g.counts[doc.recommendationState]++;
      const difficulty = doc.extraction?.difficulty;
      if (difficulty) g.difficulty[difficulty] = (g.difficulty[difficulty] ?? 0) + 1;
      if (!doc.knowledgeSignal && doc.recommendationState !== 'SKIP') {
        g.pending++;
        if (typeof doc.readingMinutes === 'number') acc.minutes += doc.readingMinutes;
        else acc.unknownMinutes = true;
      }
    }
  }

  return [...byId.values()]
    .map((acc) => {
      const ranked = [...acc.spellings.entries()].sort((a, b) => b[1] - a[1]);
      const name = acc.canonical ?? ranked[0][0];
      return {
        ...acc.group,
        name,
        aliases: ranked.map(([s]) => s).filter((s) => s !== name),
        pendingMinutes:
          acc.group.pending > 0 && !acc.unknownMinutes ? acc.minutes : acc.minutes || null,
      };
    })
    .sort((a, b) => b.documentIds.length - a.documentIds.length || a.name.localeCompare(b.name));
}
