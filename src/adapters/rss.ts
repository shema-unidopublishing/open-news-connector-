import type { Article, SourceAdapter } from "./types.js";
import { htmlToParagraphs, htmlToText, stableId } from "../text.js";
import { FeedDocument } from "../xml.js";

export interface RssOptions {
  feeds: string[];
  maxPages: number;
  bodyField: "content" | "description";
  summaryField: "description" | "firstParagraph";
  summarySkipPattern?: string;
  allowedHosts: string[];
  upgradeHttpLinks?: boolean;
  cacheSeconds: number;
  userAgent: string;
  bodyOnlyFor?: { requireAuthor?: boolean; excludeAuthorPattern?: string };
  bodyFrom?: { urlTemplate: string; idPattern: string; htmlPath?: string; dropParagraphPattern?: string; maxItems?: number };
  fetch?: typeof fetch;
  now?: () => number;
}

export function hostAllowed(url: string, allowed: string[]): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    return allowed.some((h) => u.hostname === h || u.hostname.endsWith("." + h));
  } catch {
    return false;
  }
}

function isoDate(s: string): string {
  const t = Date.parse(s);
  return new Date(Number.isFinite(t) ? t : 0).toISOString();
}

/** Parse one RSS 2.0, RSS 1.0 (RDF) or Atom document into articles plus the next-page URL, if any. */
/** Whether an item's byline qualifies it for body text under `bodyOnlyFor`. */
export function bodyAllowed(rawAuthors: string[], rule: RssOptions["bodyOnlyFor"]): boolean {
  if (!rule) return true;
  const names = rawAuthors.map((a) => a.trim()).filter(Boolean);
  if ((rule.requireAuthor ?? true) && names.length === 0) return false;
  if (rule.excludeAuthorPattern) {
    const re = new RegExp(rule.excludeAuthorPattern, "i");
    if (names.some((n) => re.test(n))) return false;
  }
  return true;
}

/**
 * Paragraph text from article HTML, reading only paragraph-like elements so
 * players, embeds and their captions never run into the story text.
 */
export function articleParagraphs(html: string, dropPattern?: string): string[] {
  const cleaned = html
    .replace(/<(script|style|figure|figcaption|aside|iframe|noscript|form|button)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const drop = dropPattern ? new RegExp(dropPattern, "i") : undefined;
  const out: string[] = [];
  for (const m of cleaned.matchAll(/<(p|h[2-4]|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = htmlToText(m[2]);
    if (!text || (drop && drop.test(text))) continue;
    out.push(text);
  }
  return out;
}

function pick(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

export function parseFeed(
  xml: string,
  opts: Pick<RssOptions, "bodyField" | "summaryField" | "allowedHosts" | "bodyOnlyFor" | "summarySkipPattern" | "upgradeHttpLinks">,
): { articles: Article[]; next?: string; guids: Map<string, string> } {
  const doc = new FeedDocument(xml);
  const skip = opts.summarySkipPattern ? new RegExp(opts.summarySkipPattern, "i") : null;
  const isRss = /<rss[\s>]/.test(doc.xml) || /<rdf:RDF[\s>]/.test(doc.xml);
  if (!isRss && !/<feed[\s>]/.test(doc.xml)) throw new Error("Not an RSS or Atom feed");

  const itemTag = isRss ? "item" : "entry";
  const firstItem = doc.xml.search(new RegExp(`<${itemTag}[\\s>]`));
  const head = firstItem >= 0 ? doc.xml.slice(0, firstItem) : doc.xml;
  const nextLink = [...doc.elements("atom:link", head), ...doc.elements("link", head)].find((l) => l.attrs.rel === "next");
  const next = nextLink?.attrs.href || undefined;

  const articles: Article[] = [];
  const guids = new Map<string, string>();
  for (const item of doc.elements(itemTag)) {
    const scope = item.inner;
    const rawUrl = (isRss
      ? doc.text(doc.first("link", scope))
      : (doc.elements("link", scope).find((l) => !l.attrs.rel || l.attrs.rel === "alternate")?.attrs.href ?? "")).trim();
    // Some feeds still list http:// links to pages their site serves over https.
    const url = opts.upgradeHttpLinks && /^http:\/\//i.test(rawUrl) ? "https://" + rawUrl.slice(7) : rawUrl;
    if (!hostAllowed(url, opts.allowedHosts)) continue;

    const headline = htmlToText(doc.text(doc.first("title", scope)));
    const authors = isRss
      ? [...doc.elements("dc:creator", scope), ...doc.elements("author", scope)].map((a) => doc.text(a))
      : doc.elements("author", scope).map((a) => doc.text(doc.first("name", a.inner)));
    const published = isoDate(
      doc.text(doc.first("pubDate", scope)) || doc.text(doc.first("published", scope)) || doc.text(doc.first("updated", scope)) || doc.text(doc.first("dc:date", scope)),
    );
    const contentHtml = doc.text(doc.first("content:encoded", scope)) || doc.text(doc.first("content", scope));
    const descriptionHtml = doc.text(doc.first("description", scope)) || doc.text(doc.first("summary", scope));
    const bodyHtml = opts.bodyField === "content" ? contentHtml || descriptionHtml : descriptionHtml;
    const paragraphs = htmlToParagraphs(bodyHtml);
    const summary = opts.summaryField === "firstParagraph" ? (paragraphs.find((p) => !skip || !skip.test(p)) ?? "") : htmlToText(descriptionHtml);
    const rawAuthors = authors.map((a) => htmlToText(a));
    const withBody = bodyAllowed(rawAuthors, opts.bodyOnlyFor);
    const topics = doc.elements("category", scope).map((c) => c.attrs.term || doc.text(c)).filter(Boolean);
    const guid = doc.text(doc.first("guid", scope)) || doc.text(doc.first("id", scope)) || url;

    const id = stableId(guid);
    if (withBody) guids.set(id, guid);
    articles.push({
      id,
      headline,
      authors: [...new Set(rawAuthors.flatMap((a) => a.replace(/^\s*by\s+/i, "").split(/\s+and\s+/i)).map((a) => a.trim()).filter(Boolean))],
      published,
      url,
      summary,
      paragraphs: withBody ? paragraphs : [],
      topics,
    });
  }
  return { articles, next, guids };
}

/** Reads one or more RSS/Atom feeds, following pagination, with an in-memory cache. */
export class RssAdapter implements SourceAdapter {
  private cache?: { at: number; articles: Article[] };
  private inflight?: Promise<Article[]>;

  constructor(private readonly opts: RssOptions) {}

  async list(): Promise<Article[]> {
    const now = (this.opts.now ?? Date.now)();
    if (this.cache && now - this.cache.at < this.opts.cacheSeconds * 1000) return this.cache.articles;
    if (!this.inflight) {
      this.inflight = this.load()
        .then((articles) => {
          this.cache = { at: (this.opts.now ?? Date.now)(), articles };
          return articles;
        })
        .finally(() => {
          this.inflight = undefined;
        });
    }
    try {
      return await this.inflight;
    } catch (err) {
      // Serve stale results rather than nothing if the publisher's feed blips.
      if (this.cache) return this.cache.articles;
      throw err;
    }
  }

  private async load(): Promise<Article[]> {
    const doFetch = this.opts.fetch ?? fetch;
    const seen = new Map<string, Article>();
    const qualified = new Map<string, string>();
    await Promise.all(
      this.opts.feeds.map(async (feed) => {
        let url: string | undefined = feed.replace("{page}", "1");
        for (let page = 1; url && page <= this.opts.maxPages; page++) {
          const res = await doFetch(url, {
            headers: { "user-agent": this.opts.userAgent, accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5" },
          });
          if (!res.ok) {
            if (page === 1) throw new Error(`Feed ${url} returned HTTP ${res.status}`);
            break;
          }
          const { articles, next, guids } = parseFeed(await res.text(), this.opts);
          for (const a of articles) {
            if (seen.has(a.id)) continue;
            seen.set(a.id, a);
            if (guids.has(a.id)) qualified.set(a.id, guids.get(a.id)!);
          }
          url = feed.includes("{page}") ? feed.replace("{page}", String(page + 1)) : next;
        }
      }),
    );
    const articles = [...seen.values()].sort((a, b) => b.published.localeCompare(a.published));
    if (this.opts.bodyFrom) await this.fillBodies(articles, qualified, this.opts.bodyFrom, doFetch);
    return articles;
  }

  /** Replace feed text with the full text from the publisher's own API, for qualifying items only. */
  private async fillBodies(articles: Article[], qualified: Map<string, string>, from: NonNullable<RssOptions["bodyFrom"]>, doFetch: typeof fetch): Promise<void> {
    const idRe = new RegExp(from.idPattern);
    const max = from.maxItems ?? 20;
    let n = 0;
    const jobs: Promise<void>[] = [];
    for (const a of articles) {
      // The feed's own text is only a summary here, so never present it as the body.
      a.paragraphs = [];
      const guid = qualified.get(a.id);
      if (!guid || n >= max) continue;
      const m = idRe.exec(guid);
      if (!m || !m[1] || !/^[A-Za-z0-9_-]{1,40}$/.test(m[1])) continue;
      const url = from.urlTemplate.replace("{id}", encodeURIComponent(m[1]));
      if (!hostAllowed(url, this.opts.allowedHosts)) continue;
      n++;
      jobs.push(
        (async () => {
          try {
            const res = await doFetch(url, { headers: { "user-agent": this.opts.userAgent, accept: "application/json" } });
            if (!res.ok) return;
            const html = pick(await res.json(), from.htmlPath ?? "content.rendered");
            if (typeof html !== "string") return;
            a.paragraphs = articleParagraphs(html, from.dropParagraphPattern);
          } catch {
            // Keep the headline, summary and link.
          }
        })(),
      );
    }
    await Promise.all(jobs);
  }
}
