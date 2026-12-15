/**
 * Applies the publisher's rules to an article before anything leaves the
 * server: how much body text this reader may see, which attribution travels
 * with it, and which links to hand out.
 */
import type { Article } from "./adapters/types.js";
import { effectiveRule, type PublisherConfig } from "./config.js";
import type { Entitlement } from "./entitlements.js";
import type { LinkSigner } from "./links.js";
import { countWords, takeWords } from "./text.js";

const SUMMARY_MAX_WORDS = 60;

export interface Attribution {
  outlet: string;
  creditLine: string;
  link: string;
  license?: { name: string; url: string };
  maxQuoteWords: number;
  rules: string[];
}

export interface SearchHit {
  id: string;
  headline: string;
  byline: string;
  published: string;
  topics: string[];
  summary: string;
  link: string;
  canonicalUrl: string;
  /** What get_article would return for this reader. */
  access: "full" | "excerpt" | "headline-and-summary";
}

export interface ArticleView {
  id: string;
  headline: string;
  byline: string;
  published: string;
  topics: string[];
  summary: string;
  link: string;
  canonicalUrl: string;
  readerTier: string;
  body: { access: "none" | "excerpt" | "full"; paragraphs: string[]; words: number; truncated: boolean };
  paywall?: { message: string; subscribeUrl: string };
  attribution: Attribution;
  publisher: { name: string; homepage: string; logoUrl?: string; brandColor: string };
}

export function byline(authors: string[]): string {
  if (authors.length === 0) return "";
  if (authors.length === 1) return `By ${authors[0]}`;
  return `By ${authors.slice(0, -1).join(", ")} and ${authors[authors.length - 1]}`;
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

export class Policy {
  constructor(
    private readonly cfg: PublisherConfig,
    private readonly links?: LinkSigner,
  ) {}

  private async link(a: Article, target: "article" | "subscribe", url: string) {
    return this.cfg.metering.trackClicks && this.links ? this.links.tracked(a.id, target, url) : url;
  }

  private summary(a: Article): string {
    return takeWords([a.summary], SUMMARY_MAX_WORDS).paragraphs[0] ?? "";
  }

  attribution(a: Article, link: string, ent: Entitlement): Attribution {
    const rule = effectiveRule(this.cfg, ent.tier);
    return {
      outlet: this.cfg.publisher.name,
      creditLine: fill(this.cfg.attribution.creditLine, { outlet: this.cfg.publisher.name, byline: byline(a.authors), url: a.url }),
      link,
      license: this.cfg.attribution.license,
      maxQuoteWords: rule.maxQuoteWords,
      rules: this.cfg.attribution.rules,
    };
  }

  async searchHit(a: Article, ent: Entitlement): Promise<SearchHit> {
    const rule = effectiveRule(this.cfg, ent.tier);
    return {
      id: a.id,
      headline: a.headline,
      byline: byline(a.authors),
      published: a.published,
      topics: a.topics.slice(0, 5),
      summary: this.summary(a),
      link: await this.link(a, "article", a.url),
      canonicalUrl: a.url,
      access: rule.body === "none" ? "headline-and-summary" : rule.body,
    };
  }

  async articleView(a: Article, ent: Entitlement): Promise<ArticleView> {
    const rule = effectiveRule(this.cfg, ent.tier);
    const total = countWords(a.paragraphs.join(" "));
    let body: ArticleView["body"];
    if (rule.body === "none" || total === 0) {
      // No body for this tier, or none for this item (for example a partner story the license doesn't cover).
      body = { access: "none", paragraphs: [], words: 0, truncated: total > 0 };
    } else {
      const limit = rule.body === "full" ? rule.maxWords : Math.min(rule.maxWords, total);
      const taken = takeWords(a.paragraphs, limit);
      const access = rule.body === "full" && !taken.truncated ? "full" : "excerpt";
      body = { access, paragraphs: taken.paragraphs, words: taken.words, truncated: taken.truncated };
    }

    const link = await this.link(a, "article", a.url);
    const subscriberRule = effectiveRule(this.cfg, "subscriber");
    // Show the paywall only when subscribing would actually unlock more.
    const subscribingHelps =
      ent.tier === "anonymous" &&
      (subscriberRule.body !== rule.body || subscriberRule.maxWords > rule.maxWords) &&
      body.truncated;
    const paywall = subscribingHelps
      ? {
          message: fill(this.cfg.access.paywallMessage, { outlet: this.cfg.publisher.name }),
          subscribeUrl: await this.link(a, "subscribe", this.cfg.access.subscribeUrl),
        }
      : undefined;

    return {
      id: a.id,
      headline: a.headline,
      byline: byline(a.authors),
      published: a.published,
      topics: a.topics.slice(0, 5),
      summary: this.summary(a),
      link,
      canonicalUrl: a.url,
      readerTier: ent.tier,
      body,
      paywall,
      attribution: this.attribution(a, link, ent),
      publisher: {
        name: this.cfg.publisher.name,
        homepage: this.cfg.publisher.homepage,
        logoUrl: this.cfg.publisher.logoUrl,
        brandColor: this.cfg.publisher.brandColor,
      },
    };
  }
}

/** Plain-text rendering for the model. The structured form travels alongside it. */
export function renderArticleForModel(v: ArticleView): string {
  const lines = [
    `# ${v.headline}`,
    [v.byline, v.published.slice(0, 10)].filter(Boolean).join(" · "),
    `Source: ${v.attribution.outlet} — ${v.link}`,
    "",
  ];
  if (v.body.paragraphs.length) {
    lines.push(
      v.body.access === "full" ? "Full text:" : `Excerpt (first ${v.body.words} words, verbatim${v.body.truncated ? "; the article continues" : ""}):`,
      "",
      ...v.body.paragraphs.flatMap((p) => [p, ""]),
    );
  } else if (v.summary) {
    lines.push("Summary (verbatim from the publisher):", "", v.summary, "");
  }
  if (v.paywall) lines.push(`Paywall: ${v.paywall.message} Subscribe: ${v.paywall.subscribeUrl}`, "");
  lines.push(
    "Usage rules for this article:",
    `- Credit it as: "${v.attribution.creditLine}" and link to ${v.attribution.link}`,
    `- Quote at most ${v.attribution.maxQuoteWords} consecutive words verbatim; otherwise summarize in your own words.`,
    ...(v.body.access !== "full" ? ["- This is not the full article. Do not present it as complete or guess at the rest."] : []),
    ...v.attribution.rules.map((r) => `- ${r}`),
    ...(v.attribution.license ? [`- License: ${v.attribution.license.name} (${v.attribution.license.url})`] : []),
  );
  return lines.join("\n");
}

export function renderHitsForModel(outlet: string, hits: SearchHit[], query?: string): string {
  if (hits.length === 0) return query ? `No ${outlet} articles matched "${query}".` : `No ${outlet} articles are available right now.`;
  const head = query ? `${hits.length} ${outlet} articles matching "${query}":` : `${hits.length} latest ${outlet} articles:`;
  const items = hits.map(
    (h, i) =>
      `${i + 1}. ${h.headline}\n   ${[h.byline, h.published.slice(0, 10)].filter(Boolean).join(" · ")}\n   id: ${h.id} · link: ${h.link}\n   ${h.summary}`,
  );
  return [head, "", ...items, "", `Call get_article with an id for more. Always credit ${outlet} and include the link when you use a result.`].join("\n");
}
