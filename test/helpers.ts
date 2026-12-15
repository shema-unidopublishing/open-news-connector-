/** Test helpers: a synthetic publisher feed (no real articles) and a fake fetch. */
import { parseConfig } from "../src/config-schema.js";
import type { PublisherConfig } from "../src/config.js";

const LOREM =
  "The city council voted on Tuesday to expand the program after months of public hearings and a review of costs submitted by three agencies";

export function paragraph(n: number, words = 40): string {
  const base = LOREM.split(" ");
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(base[(i + n) % base.length]);
  return `Paragraph ${n}: ` + out.join(" ") + ".";
}

interface ItemSpec {
  slug: string;
  title: string;
  authors: string[];
  date: string;
  categories: string[];
  paragraphs: number;
}

export const ITEMS_PAGE_1: ItemSpec[] = [
  { slug: "water-rates-rise", title: "Water Rates Rise &amp; Residents Push Back", authors: ["Ana Ruiz", "Ben Cole"], date: "Fri, 11 Dec 2026 10:00:00 +0000", categories: ["Local Government", "Utilities"], paragraphs: 12 },
  { slug: "hospital-billing", title: "How a Hospital Billing Code Cost Patients Millions", authors: ["Chris Diaz"], date: "Thu, 10 Dec 2026 09:00:00 +0000", categories: ["Health Care"], paragraphs: 8 },
  { slug: "school-air", title: "School Air Filters Sat Unused for Two Years", authors: ["Dana Kim"], date: "Wed, 09 Dec 2026 12:00:00 +0000", categories: ["Education", "Health Care"], paragraphs: 3 },
];

export const ITEMS_PAGE_2: ItemSpec[] = [
  { slug: "wildfire-insurance", title: "Wildfire Insurance Pullback Leaves Towns Exposed", authors: ["Eli Park"], date: "Mon, 07 Dec 2026 08:00:00 +0000", categories: ["Climate", "Insurance"], paragraphs: 6 },
];

function itemXml(i: ItemSpec): string {
  const url = `https://www.example-gazette.org/article/${i.slug}`;
  const body = Array.from({ length: i.paragraphs }, (_, n) => `<p class="wp-block-paragraph">${paragraph(n + 1)}</p>`).join("\n");
  return `<item>
  <title>${i.title}</title>
  <link>${url}</link>
  ${i.authors.map((a) => `<dc:creator><![CDATA[${a}]]></dc:creator>`).join("")}
  <pubDate>${i.date}</pubDate>
  <guid isPermaLink="false">${url}</guid>
  <description><![CDATA[<p>The post <a href="${url}">${i.title}</a> appeared first on <a href="https://www.example-gazette.org">Example Gazette</a>.</p>]]></description>
  <content:encoded><![CDATA[<figure><img src="https://www.example-gazette.org/x.jpg" alt=""><figcaption>A photo caption that must not appear.</figcaption></figure>
${body}]]></content:encoded>
  ${i.categories.map((c) => `<category><![CDATA[${c}]]></category>`).join("")}
</item>`;
}

export function feedXml(items: ItemSpec[], next?: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Example Gazette</title>
  <link>https://www.example-gazette.org/</link>
  <atom:link href="https://www.example-gazette.org/feed" rel="self" type="application/rss+xml" />
  ${next ? `<atom:link href="${next}" rel="next" type="application/rss+xml" />` : ""}
  ${items.map(itemXml).join("\n")}
  <item><title>Off-site link is dropped</title><link>https://evil.example.com/x</link><guid>x</guid></item>
</channel>
</rss>`;
}

/** A fetch that serves the two feed pages and counts calls. */
export function fakeFetch(extra?: (url: string, init?: RequestInit) => Promise<Response> | undefined) {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const handled = extra?.(url, init);
    if (handled) return handled;
    if (url === "https://www.example-gazette.org/feed") return new Response(feedXml(ITEMS_PAGE_1, "https://www.example-gazette.org/feed/page/2"));
    if (url === "https://www.example-gazette.org/feed/page/2") return new Response(feedXml(ITEMS_PAGE_2));
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export function testConfig(overrides: Partial<Record<string, unknown>> = {}): PublisherConfig {
  return parseConfig({
    publisher: {
      id: "example-gazette",
      name: "Example Gazette",
      homepage: "https://www.example-gazette.org/",
      description: "A fictional local newsroom used in tests.",
      brandColor: "#0a5c36",
    },
    source: {
      type: "rss",
      feeds: ["https://www.example-gazette.org/feed"],
      maxPages: 3,
      bodyField: "content",
      summaryField: "firstParagraph",
      allowedHosts: ["example-gazette.org"],
      cacheSeconds: 600,
    },
    attribution: {
      creditLine: "{byline}, {outlet}. Originally published by {outlet}.",
      license: { name: "CC BY-ND 4.0", url: "https://creativecommons.org/licenses/by-nd/4.0/" },
      rules: ["Do not edit quoted text."],
    },
    access: {
      anonymous: { body: "none", maxWords: 0, maxQuoteWords: 25 },
      subscriber: { body: "full", maxWords: 5000, maxQuoteWords: 75 },
      licenseCap: { body: "excerpt", maxWords: 250, maxQuoteWords: 75 },
      subscribeUrl: "https://www.example-gazette.org/subscribe",
      paywallMessage: "Subscribe to {outlet} to keep reading.",
    },
    entitlements: { type: "demo-keys", keys: { "test-subscriber-key": "subscriber" } },
    metering: { publicStats: true, trackClicks: true },
    ...overrides,
  });
}
