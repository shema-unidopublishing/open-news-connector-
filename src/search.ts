import type { Article } from "./adapters/types.js";

const STOP = new Set(
  "a an and are as at be by for from has have in is it its of on or that the to was were will with what who how why when about after into over new news latest".split(" "),
);

export function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

export interface SearchOptions {
  query?: string;
  topic?: string;
  limit: number;
  now?: number;
}

/**
 * Keyword search with field weights and a gentle recency boost.
 * Good enough for a few hundred recent articles; a publisher with a real
 * search API should put it behind a SourceAdapter instead.
 */
export function search(articles: Article[], opts: SearchOptions): Article[] {
  return searchScored(articles, opts).map((s) => s.a);
}

/** The same search, keeping each match's score (null when there is no query), for merging results across sources. */
export function searchScored(articles: Article[], opts: SearchOptions): Array<{ a: Article; score: number | null }> {
  const topic = opts.topic?.toLowerCase().trim();
  const pool = topic ? articles.filter((a) => a.topics.some((t) => t.toLowerCase().includes(topic))) : articles;
  const terms = tokenize(opts.query ?? "");
  if (terms.length === 0) return pool.slice(0, opts.limit).map((a) => ({ a, score: null }));

  const now = opts.now ?? Date.now();
  const scored: Array<{ a: Article; score: number }> = [];
  for (const a of pool) {
    const fields: Array<[string[], number]> = [
      [tokenize(a.headline), 4],
      [tokenize(a.topics.join(" ")), 3],
      [tokenize(a.authors.join(" ")), 3],
      [tokenize(a.summary), 2],
      [tokenize(a.paragraphs.join(" ")), 1],
    ];
    let score = 0;
    let matched = 0;
    for (const term of terms) {
      let termScore = 0;
      for (const [tokens, weight] of fields) {
        let hits = 0;
        for (const t of tokens) if (t === term || (term.length >= 5 && t.startsWith(term))) hits++;
        if (hits) termScore += weight * (1 + Math.log(hits));
      }
      if (termScore > 0) matched++;
      score += termScore;
    }
    if (matched === 0) continue;
    // Favor articles that match more of the query, then newer ones.
    const coverage = matched / terms.length;
    const ageDays = Math.max(0, (now - Date.parse(a.published)) / 86_400_000);
    const recency = 1 / (1 + ageDays / 30);
    scored.push({ a, score: score * coverage * coverage * (0.7 + 0.3 * recency) });
  }
  return scored.sort((x, y) => y.score - x.score).slice(0, opts.limit);
}
