const STOPWORDS = new Set(
  "a an and are as at be by can do does for from has have how i in is it its my of on or the to was what when where which who will with you your we our that this there than then they them their".split(
    " ",
  ),
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+(?:[.,][0-9]+)*/g) ?? [])
    .map((t) => t.replace(/,/g, ""))
    .filter((t) => !STOPWORDS.has(t));
}

export interface Bm25Doc {
  id: string;
  tokens: string[];
}

/**
 * Okapi BM25 over a candidate set. IDF statistics are computed from the caller's
 * visible documents only, so ranking never depends on restricted content.
 */
export function bm25Rank(
  queryTokens: string[],
  docs: Bm25Doc[],
  k1 = 1.5,
  b = 0.75,
): { id: string; score: number }[] {
  const n = docs.length;
  if (n === 0) return [];
  const avgLen = docs.reduce((s, d) => s + d.tokens.length, 0) / n || 1;
  const df = new Map<string, number>();
  const tfs = docs.map((d) => {
    const tf = new Map<string, number>();
    for (const t of d.tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return tf;
  });
  const uniq = [...new Set(queryTokens)];
  const scored = docs.map((d, i) => {
    let score = 0;
    for (const q of uniq) {
      const f = tfs[i].get(q);
      if (!f) continue;
      const idf = Math.log(1 + (n - (df.get(q) ?? 0) + 0.5) / ((df.get(q) ?? 0) + 0.5));
      score += (idf * f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.tokens.length) / avgLen));
    }
    return { id: d.id, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b2) => b2.score - a.score);
}
