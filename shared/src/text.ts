// Shared text normalization for goal matching and topic grouping.

const STOPWORDS = new Set([
  'a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'with', 'about', 'my', 'me', 'i',
  'is', 'are', 'how', 'what', 'want', 'learn', 'learning', 'study', 'studying', 'new',
  'y', 'el', 'la', 'los', 'las', 'de', 'del', 'en', 'con', 'para', 'por', 'un', 'una',
  'sobre', 'mi', 'mis', 'que', 'como', 'aprender', 'estudiar',
]); // prettier-ignore

/** Lowercase, strip accents, split on non-alphanumerics, drop stopwords, trim plural "s". */
export function tokenize(text: string): string[] {
  const normalized = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
    .map((t) => (t.length > 4 && t.endsWith('s') ? t.slice(0, -1) : t));
  return [...new Set(normalized)];
}
