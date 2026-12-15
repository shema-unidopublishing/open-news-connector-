import type { SourceConfig } from "../config.js";
import type { Article, SourceAdapter } from "./types.js";
import { RssAdapter } from "./rss.js";
import { stableId } from "../text.js";

export type { Article, SourceAdapter } from "./types.js";

/** Serves a fixed list of articles. Used by the tests and for offline demos. */
export class FixtureAdapter implements SourceAdapter {
  private readonly articles: Article[];
  constructor(raw: Array<Partial<Article> & { url: string; headline: string }>) {
    this.articles = raw
      .map((a) => ({
        id: a.id ?? stableId(a.url),
        headline: a.headline,
        authors: a.authors ?? [],
        published: a.published ?? new Date(0).toISOString(),
        url: a.url,
        summary: a.summary ?? "",
        paragraphs: a.paragraphs ?? [],
        topics: a.topics ?? [],
      }))
      .sort((a, b) => b.published.localeCompare(a.published));
  }
  async list(): Promise<Article[]> {
    return this.articles;
  }
}

export function createAdapter(source: SourceConfig, fetchImpl?: typeof fetch): SourceAdapter {
  switch (source.type) {
    case "rss":
      return new RssAdapter({ ...source, fetch: fetchImpl });
    case "fixture":
      return new FixtureAdapter(source.articles);
  }
}
