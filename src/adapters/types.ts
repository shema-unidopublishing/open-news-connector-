/** A normalized article, whatever system it came from. */
export interface Article {
  /** Stable, URL-safe id derived from the article's canonical URL or guid. */
  id: string;
  headline: string;
  /** Author names, in byline order. */
  authors: string[];
  /** ISO 8601 publication time. */
  published: string;
  /** Canonical URL on the publisher's site. */
  url: string;
  /** Short standfirst or dek, verbatim from the publisher. May be empty. */
  summary: string;
  /** Body as plain-text paragraphs, verbatim and in order. */
  paragraphs: string[];
  topics: string[];
}

/**
 * Anything that can list a publisher's recent articles. Add a new CMS or API
 * by implementing this interface and registering it in adapters/index.ts.
 */
export interface SourceAdapter {
  /** All articles currently available to search, newest first. */
  list(): Promise<Article[]>;
}
