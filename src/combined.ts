/**
 * Open News Connector: one MCP link that covers every live source on this
 * deployment.
 *
 * Nothing is blended across publishers. Each story keeps its own source's
 * access rules, credit line, license, quote limit and tracked link, exactly as
 * that source's own connector would serve it. This module only fans a request
 * out to the sources and merges the answers, with each item labeled by outlet.
 * Article ids are "<source>:<id>" so get_article knows which rules apply.
 */
import type { SourceAdapter } from "./adapters/index.js";
import type { Article } from "./adapters/types.js";
import { renderBriefForModel, type BriefView } from "./brief.js";
import { effectiveRule, type PublisherConfig } from "./config.js";
import { addDirectoryTool, type Directory } from "./directory.js";
import { EntitlementService, readCredential, type Entitlement } from "./entitlements.js";
import { LinkSigner } from "./links.js";
import { InvalidParams, McpHttpServer, optInt, optString, reqString } from "./mcp.js";
import type { MeterSink } from "./metering.js";
import { Policy, renderArticleForModel, type SearchHit } from "./policy.js";
import { searchScored } from "./search.js";
import { CARD_HTML, CARD_URI } from "./ui/card.js";
import { BRIEFING_HTML, BRIEFING_URI, RATES_HTML, RATES_URI, SEARCH_HTML, SEARCH_URI } from "./ui/widgets.js";
import { CARDS_TITLE, renderCardsForModel } from "./cards.js";
import { RatesService, type RatesSnapshot, filterRows, movesNotices, recentMoves, renderMovesForBrief, renderRatesForModel } from "./rates.js";

export const OPEN_NEWS_NAME = "Open News Connector";

export const SHOW_BRIEFING_HINT =
  "To show the briefing, call show_briefing with your cards: for each, the headline, the bold lede sentence, the rest of the text, " +
  "any event happening today, Key People, Key Numbers, Ask next questions, and the ids of the stories it uses as sources. " +
  "It adds each story's link, credit and license, and the Rate moves card, and shows the reader the cards. " +
  "Write the cards as text only if show_briefing fails.";

interface BriefCardIn {
  headline: string;
  lede: string;
  body: string;
  today?: string;
  people: Array<{ name: string; role: string }>;
  numbers: Array<{ value: string; label: string }>;
  ask: string[];
  sources: string[];
}

function briefStr(o: Record<string, unknown>, k: string, max: number, where: string, required = true): string | undefined {
  const v = o[k];
  if (v === undefined || v === null || v === "") {
    if (required) throw new InvalidParams(`${where}.${k} is required`);
    return undefined;
  }
  if (typeof v !== "string") throw new InvalidParams(`${where}.${k} must be text`);
  const t = v.trim();
  if (t.length > max) throw new InvalidParams(`${where}.${k} must be at most ${max} characters`);
  return t;
}

function briefList(o: Record<string, unknown>, k: string, max: number, where: string): unknown[] {
  const v = o[k];
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) throw new InvalidParams(`${where}.${k} must be a list of at most ${max}`);
  return v;
}

function obj(v: unknown, where: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new InvalidParams(`${where} must be an object`);
  return v as Record<string, unknown>;
}

function parseBriefCards(a: Record<string, unknown>): BriefCardIn[] {
  const raw = a.cards;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 5) throw new InvalidParams("cards must be a list of 1 to 5 cards");
  return raw.map((c0, i) => {
    const w = `cards[${i}]`;
    const c = obj(c0, w);
    const sources = briefList(c, "sources", 6, w).map((x, j) => {
      if (typeof x !== "string" || x.length > 80) throw new InvalidParams(`${w}.sources[${j}] must be a story id`);
      return x;
    });
    if (!sources.length) throw new InvalidParams(`${w}.sources needs at least one story id from daily_brief`);
    return {
      headline: briefStr(c, "headline", 160, w)!,
      lede: briefStr(c, "lede", 500, w)!,
      body: briefStr(c, "body", 1200, w)!,
      today: briefStr(c, "today", 240, w, false),
      people: briefList(c, "people", 3, w).map((p, j) => {
        const o = obj(p, `${w}.people[${j}]`);
        return { name: briefStr(o, "name", 80, `${w}.people[${j}]`)!, role: briefStr(o, "role", 140, `${w}.people[${j}]`)! };
      }),
      numbers: briefList(c, "numbers", 3, w).map((n, j) => {
        const o = obj(n, `${w}.numbers[${j}]`);
        return { value: briefStr(o, "value", 24, `${w}.numbers[${j}]`)!, label: briefStr(o, "label", 80, `${w}.numbers[${j}]`)! };
      }),
      ask: briefList(c, "ask", 4, w).map((q, j) => {
        if (typeof q !== "string" || q.length > 120) throw new InvalidParams(`${w}.ask[${j}] must be a question under 120 characters`);
        return q.trim();
      }),
      sources,
    };
  });
}


export interface Member {
  /** The source's id on this deployment, as in /s/<id>/mcp. */
  id: string;
  kind: string;
  cfg: PublisherConfig;
  adapter: SourceAdapter;
  /** Path prefix of the source's own connector, where its tracked links resolve ("" for the root). */
  basePath: string;
}

export interface CombinedDeps {
  members: Member[];
  meter: MeterSink;
  directory?: Directory;
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  now?: () => number;
  version: string;
  /** Central bank policy rates for policy_rates and the briefing (one is made if not given). */
  rates?: RatesService;
}

export type CombinedHit = SearchHit & {
  outlet: string;
  source: string;
  creditLine: string;
  /** The outlet's brand color and license, for the cards. */
  brandColor: string;
  license?: { name: string; url: string };
};

/** Tool _meta that shows a card in Claude (MCP Apps) and ChatGPT (Apps SDK). */
function cardMeta(uri: string, invoking: string, invoked: string): Record<string, unknown> {
  return {
    ui: { resourceUri: uri },
    "ui/resourceUri": uri,
    "openai/outputTemplate": uri,
    "openai/widgetAccessible": false,
    "openai/toolInvocation/invoking": invoking,
    "openai/toolInvocation/invoked": invoked,
  };
}

/** Resource _meta for a card that makes no outside requests. */
function cardResourceMeta(description: string): Record<string, unknown> {
  return {
    ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
    "openai/widgetDescription": description,
    "openai/widgetPrefersBorder": false,
    "openai/widgetCSP": { connect_domains: [], resource_domains: [] },
  };
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id",
  "access-control-expose-headers": "mcp-session-id, www-authenticate",
};

function norm(s: string): string {
  return s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "");
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}

function byline(authors: string[]): string {
  if (authors.length === 0) return "";
  if (authors.length === 1) return `By ${authors[0]}`;
  return `By ${authors.slice(0, -1).join(", ")} and ${authors[authors.length - 1]}`;
}

function instructions(members: Member[]): string {
  const news = members.filter((m) => m.kind === "news").map((m) => m.cfg.publisher.name);
  const pub = members.filter((m) => m.kind !== "news").map((m) => m.cfg.publisher.name);
  return [
    `This connector searches journalism and official releases from ${members.length} sources whose licenses allow this use: ` +
      `newsrooms (${news.join(", ")})${pub.length ? ` and public sources (${pub.join(", ")})` : ""}. None of them is affiliated with or endorses it.`,
    `Use search_articles to find coverage, get_article for the text this reader may see, and daily_brief for a roundup or "what's new". ` +
      `Pass sources to limit a call to named outlets. Use policy_rates for central bank policy rates and recent rate moves. ` +
      `When the reader asks for a briefing, call daily_brief (its default is the five-card briefing) and write it exactly as the rules it returns describe: five synthesized storylines, each with Key People, Key Numbers, questions to ask next and its sources.`,
    `Each result names its outlet. Whenever you use a story, name that outlet and the byline and include the link the tool returns. ` +
      `Follow each story's own quote limit and usage rules; they differ by outlet. Never present an excerpt as a full article or guess at text you were not given.`,
  ].join(" ");
}

export function createCombined(deps: CombinedDeps) {
  const env = deps.env ?? {};
  const now = deps.now ?? Date.now;
  const members = deps.members;
  const byId = new Map(members.map((m) => [m.id, m]));
  const entitlements = new Map(members.map((m) => [m.id, new EntitlementService(m.cfg.entitlements, { env, fetch: deps.fetch, now })]));
  const linkSecret = env.LINK_SIGNING_SECRET;
  const rates = deps.rates ?? new RatesService({ fetch: deps.fetch, now });
  /** Recent rate moves for the briefing, given up on after a few seconds so the briefing is never held up. */
  async function briefMoves(early: Promise<RatesSnapshot | undefined>): Promise<string> {
    try {
      const snap = await Promise.race([early, new Promise<undefined>((r) => setTimeout(() => r(undefined), 4000))]);
      return snap ? renderMovesForBrief(recentMoves(snap, 7, now()), snap) : "";
    } catch {
      return "";
    }
  }
  const sourceList = members.map((m) => `${m.id} (${m.cfg.publisher.name})`).join(", ");

  function pick(sources: string[] | undefined, fallback: (m: Member) => boolean = () => true): Member[] {
    if (!sources || sources.length === 0) return members.filter(fallback);
    const want = new Set(sources.map(norm));
    const chosen = members.filter((m) => want.has(norm(m.id)) || want.has(norm(m.cfg.publisher.name)));
    if (chosen.length === 0) throw new InvalidParams(`No source matches ${sources.join(", ")}. Sources: ${sourceList}.`);
    return chosen;
  }

  function parseSources(a: Record<string, unknown>): string[] | undefined {
    const v = a.sources;
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > 20 || !v.every((x) => typeof x === "string" && x.length <= 80)) {
      throw new InvalidParams("sources must be a list of up to 20 source ids or names");
    }
    return v as string[];
  }

  const sourcesSchema = {
    type: "array",
    items: { type: "string", maxLength: 80 },
    maxItems: 20,
    description: `Optional: only these sources, by id or name. Sources: ${sourceList}.`,
  };

  async function buildServer(origin: string, credential: string | undefined, client: string): Promise<McpHttpServer> {
    const ents = new Map<string, Entitlement>();
    await Promise.all(members.map(async (m) => ents.set(m.id, await entitlements.get(m.id)!.check(credential))));
    const policies = new Map(
      members.map((m) => [m.id, new Policy(m.cfg, linkSecret ? new LinkSigner(origin + m.basePath, linkSecret, m.cfg.source.allowedHosts) : undefined)]),
    );
    const main = ents.get(members[0].id)!;
    const at = () => new Date(now()).toISOString();

    async function hit(m: Member, a: Article): Promise<CombinedHit> {
      const h = await policies.get(m.id)!.searchHit(a, ents.get(m.id)!);
      return {
        ...h,
        id: `${m.id}:${a.id}`,
        outlet: m.cfg.publisher.name,
        source: m.id,
        creditLine: fill(m.cfg.attribution.creditLine, { outlet: m.cfg.publisher.name, byline: byline(a.authors), url: a.url }),
        brandColor: m.cfg.publisher.brandColor,
        ...(m.cfg.attribution.license ? { license: { name: m.cfg.attribution.license.name, url: m.cfg.attribution.license.url } } : {}),
      };
    }

    /** Lists each chosen source, skipping any whose feed is down so one outage doesn't sink the answer. */
    async function lists(chosen: Member[]): Promise<{ ok: Array<{ m: Member; articles: Article[] }>; down: string[] }> {
      const got = await Promise.allSettled(chosen.map(async (m) => ({ m, articles: await m.adapter.list() })));
      const ok: Array<{ m: Member; articles: Article[] }> = [];
      const down: string[] = [];
      got.forEach((g, i) => (g.status === "fulfilled" ? ok.push(g.value) : down.push(chosen[i].cfg.publisher.name)));
      return { ok, down };
    }

    const server = new McpHttpServer({ name: "open-news", title: OPEN_NEWS_NAME, version: deps.version, instructions: instructions(members) })
      .tool({
        name: "search_articles",
        title: "Search the news",
        description:
          `Search recent stories from ${members.length} newsrooms and public sources by keyword, topic or author. ` +
          `Leave query empty for the latest stories. Returns each story's outlet, headline, byline, date, short summary, link and article id.`,
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", maxLength: 200, description: "Keywords, a topic, or an author's name. Omit for the latest stories." },
            topic: { type: "string", maxLength: 80, description: "Only return stories tagged with this topic." },
            sources: sourcesSchema,
            limit: { type: "integer", minimum: 1, maximum: 10, default: 6, description: "How many stories to return (1-10)." },
          },
          additionalProperties: false,
        },
        annotations: { title: "Search the news", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        _meta: cardMeta(SEARCH_URI, "Searching the news…", "Stories ready"),
        parse: (a) => ({ query: optString(a, "query", 200), topic: optString(a, "topic", 80), chosen: pick(parseSources(a)), limit: optInt(a, "limit", 1, 10, 6) }),
        handler: async ({ query, topic, chosen, limit }) => {
          const { ok, down } = await lists(chosen);
          const t = now();
          const scored = ok.flatMap(({ m, articles }) => searchScored(articles, { query, topic, limit, now: t }).map((s) => ({ m, ...s })));
          // With a query, best match first; without one, newest first. Ties go to the newer story.
          scored.sort((x, y) => (y.score ?? 0) - (x.score ?? 0) || y.a.published.localeCompare(x.a.published));
          const hits = await Promise.all(scored.slice(0, limit).map((s) => hit(s.m, s.a)));
          await deps.meter.record({ type: "search", at: at(), reader: main.readerHash, tier: main.tier, results: hits.length, client });
          const lines = hits.length
            ? [
                query ? `${hits.length} stories matching "${query}":` : `${hits.length} latest stories:`,
                "",
                ...hits.map(
                  (h, i) =>
                    `${i + 1}. ${h.headline} (${h.outlet})\n   ${[h.byline, h.published.slice(0, 10)].filter(Boolean).join(" · ")}\n   id: ${h.id} · link: ${h.link}\n   ${h.summary}`,
                ),
                "",
                "Call get_article with an id for more. Name each story's outlet and include its link when you use it.",
              ]
            : [query ? `No stories matched "${query}".` : "No stories are available right now."];
          if (down.length) lines.push("", `Couldn't reach ${down.join(", ")} just now, so they're missing from these results.`);
          return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: { ...(query ? { query } : {}), results: hits, unavailable: down } };
        },
      })
      .tool({
        name: "get_article",
        title: "Read a story",
        description:
          `Get one story by id (from search_articles or daily_brief): outlet, headline, byline, the text this reader may see under that outlet's license, ` +
          `the credit line, quote limit and link. Shows an article card where supported.`,
        inputSchema: {
          type: "object",
          properties: { id: { type: "string", minLength: 3, maxLength: 80, description: "Article id from search_articles, like propublica:abc123." } },
          required: ["id"],
          additionalProperties: false,
        },
        annotations: { title: "Read a story", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        _meta: {
          ui: { resourceUri: CARD_URI },
          "ui/resourceUri": CARD_URI,
          "openai/outputTemplate": CARD_URI,
          "openai/widgetAccessible": false,
          "openai/toolInvocation/invoking": "Opening story…",
          "openai/toolInvocation/invoked": "Story ready",
        },
        parse: (a) => ({ id: reqString(a, "id", 80) }),
        handler: async ({ id }) => {
          const i = id.indexOf(":");
          const m = i > 0 ? byId.get(id.slice(0, i)) : undefined;
          if (!m) {
            return { isError: true, content: [{ type: "text", text: `"${id}" isn't an id from this connector. Ids look like source:article, for example from search_articles.` }] };
          }
          const articleId = id.slice(i + 1);
          let list: Article[];
          try {
            list = await m.adapter.list();
          } catch {
            return { isError: true, content: [{ type: "text", text: `${m.cfg.publisher.name} can't be reached right now. Try again in a few minutes.` }] };
          }
          const article = list.find((a) => a.id === articleId);
          if (!article) {
            return { isError: true, content: [{ type: "text", text: `No ${m.cfg.publisher.name} story with id "${id}" is available now. Search again to get a current id.` }] };
          }
          const ent = ents.get(m.id)!;
          const view = await policies.get(m.id)!.articleView(article, ent);
          const out = { ...view, id };
          await deps.meter.record({ type: "article", at: at(), reader: ent.readerHash, tier: ent.tier, articleId: id, body: view.body.access, words: view.body.words, client });
          if (view.paywall) await deps.meter.record({ type: "paywall", at: at(), reader: ent.readerHash, tier: ent.tier, articleId: id, client });
          return { content: [{ type: "text", text: renderArticleForModel(out) }], structuredContent: out as unknown as Record<string, unknown> };
        },
      })
      .resource({
        uri: CARD_URI,
        name: "article-card",
        title: "Article card",
        description: "Shows a story with its outlet, credit and links.",
        mimeType: "text/html;profile=mcp-app",
        _meta: {
          ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
          "openai/widgetDescription": "A news story card with its outlet's credit and a link back.",
          "openai/widgetPrefersBorder": false,
          "openai/widgetCSP": { connect_domains: [], resource_domains: [] },
        },
        read: async () => CARD_HTML,
      })
      .resource({
        uri: SEARCH_URI,
        name: "search-results",
        title: "Search results",
        description: "Shows search results with each story's outlet, byline, license and link.",
        mimeType: "text/html;profile=mcp-app",
        _meta: cardResourceMeta("A list of news stories, each with its outlet, byline, license and a link back."),
        read: async () => SEARCH_HTML,
      })
      .resource({
        uri: RATES_URI,
        name: "policy-rates",
        title: "Policy rates",
        description: "Shows central bank policy rates, recent moves, reference rates and every source notice.",
        mimeType: "text/html;profile=mcp-app",
        _meta: cardResourceMeta("A table of central bank policy rates with recent moves and source credits."),
        read: async () => RATES_HTML,
      })
      .resource({
        uri: BRIEFING_URI,
        name: "daily-briefing",
        title: "Daily briefing",
        description: "Shows the five-card daily briefing with its sources, credits and Rate moves.",
        mimeType: "text/html;profile=mcp-app",
        _meta: cardResourceMeta("A daily news briefing as swipeable cards, each with its sources and credits."),
        read: async () => BRIEFING_HTML,
      })
      .tool({
        name: "daily_brief",
        title: "Daily news brief",
        description:
          `Get the latest stories from every live source, with links and the rules for writing them up. ` +
          `By default it returns the five-card briefing: five synthesized storylines, each with Key People, Key Numbers, questions to ask next and sources. ` +
          `Use it when the reader asks for a briefing, a roundup or what's new.`,
        inputSchema: {
          type: "object",
          properties: {
            topic: { type: "string", maxLength: 80, description: "Optional: only stories on this topic." },
            sources: sourcesSchema,
            sinceHours: { type: "integer", minimum: 1, maximum: 168, description: "How far back to look, in hours (default 48 for cards, 24 otherwise)." },
            format: {
              type: "string",
              enum: ["cards", "brief", "synthesis"],
              default: "cards",
              description:
                "cards (default): the five-card briefing across all sources. brief: a story-by-story roundup of the newsrooms. synthesis: the newsrooms' main threads in prose, each claim linked.",
            },
          },
          additionalProperties: false,
        },
        annotations: { title: "Daily news brief", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        parse: (a) => {
          const format = optString(a, "format", 20) ?? "cards";
          if (format !== "cards" && format !== "brief" && format !== "synthesis") throw new InvalidParams('format must be "cards", "brief" or "synthesis"');
          const cards = format === "cards";
          return {
            topic: optString(a, "topic", 80),
            chosen: pick(parseSources(a), cards ? () => true : (m) => m.kind === "news"),
            sinceHours: optInt(a, "sinceHours", 1, 168, cards ? 48 : 24),
            format: format as "cards" | "brief" | "synthesis",
          };
        },
        handler: async ({ topic, chosen, sinceHours, format }) => {
          // Start the rates fetch now, so it runs while the stories load.
          const early = format === "cards" && !topic ? rates.get().catch(() => undefined) : undefined;
          const { ok, down } = await lists(chosen);
          const t = now();
          const cutoff = t - sinceHours * 3600_000;
          const tp = topic?.toLowerCase().trim();
          const per = chosen.length > 6 ? 3 : chosen.length > 3 ? 4 : 6;
          let fellBack = false;
          const groups = ok.map(({ m, articles }) => {
            const pool = tp ? articles.filter((a) => a.topics.some((x) => x.toLowerCase().includes(tp))) : articles;
            return { m, recent: pool.filter((a) => Date.parse(a.published) >= cutoff).slice(0, per), pool };
          });
          if (groups.every((g) => g.recent.length === 0) && groups.some((g) => g.pool.length)) {
            fellBack = true;
            for (const g of groups) g.recent = g.pool.slice(0, 2);
          }
          const filled = groups.filter((g) => g.recent.length).sort((x, y) => y.recent[0].published.localeCompare(x.recent[0].published));
          const sections = await Promise.all(filled.map(async (g) => ({ title: g.m.cfg.publisher.name, stories: await Promise.all(g.recent.map((a) => hit(g.m, a))) })));
          const quote = Math.min(...(filled.length ? filled : groups).map((g) => effectiveRule(g.m.cfg, ents.get(g.m.id)!.tier).maxQuoteWords), 75);
          if (format === "cards") {
            const stories = sections.reduce((n, s) => n + s.stories.length, 0);
            await deps.meter.record({ type: "brief", at: at(), reader: main.readerHash, tier: main.tier, stories, topical: !!topic, format, client });
            let text = renderCardsForModel({ date: new Date(t).toISOString().slice(0, 10), windowHours: sinceHours, fellBackToLatest: fellBack, sections, maxQuoteWords: quote });
            if (down.length) text += `\n\nCouldn't reach ${down.join(", ")} just now, so they're missing from this briefing. Say so.`;
            if (early) text += await briefMoves(early);
            text += `\n\n${SHOW_BRIEFING_HINT}`;
            return {
              content: [{ type: "text", text }],
              structuredContent: { title: CARDS_TITLE, format, date: new Date(t).toISOString().slice(0, 10), windowHours: sinceHours, fellBackToLatest: fellBack, maxQuoteWords: quote, sections, unavailable: down },
            };
          }
          const view: BriefView = {
            title: format === "synthesis" ? "Today's news, synthesized" : "Today's news brief",
            format,
            date: new Date(t).toISOString().slice(0, 10),
            windowHours: sinceHours,
            fellBackToLatest: fellBack,
            style: "Plain, factual and neutral. Name the outlet for every story. Keep each outlet's reporting attributed to that outlet.",
            outlet: "each story's outlet",
            readerTier: main.tier,
            maxQuoteWords: quote,
            creditLine: "<outlet>: <byline> (<link>)",
            sections,
          };
          const stories = sections.reduce((n, s) => n + s.stories.length, 0);
          await deps.meter.record({ type: "brief", at: at(), reader: main.readerHash, tier: main.tier, stories, topical: !!topic, format, client });
          let text = renderBriefForModel(view);
          if (down.length) text += `\n\nCouldn't reach ${down.join(", ")} just now, so they're missing from this brief. Say so.`;
          return { content: [{ type: "text", text }], structuredContent: { ...view, unavailable: down } as unknown as Record<string, unknown> };
        },
      })
      .tool({
        name: "show_briefing",
        title: "Show the briefing",
        description:
          "Show the daily briefing you wrote from daily_brief as cards. Pass up to five cards, each with its headline, the bold lede sentence, " +
          "the rest of its text, any event happening today, Key People, Key Numbers, Ask next questions and the ids of the stories it uses. " +
          "The connector adds each story's outlet, link, credit and license, and the Rate moves card. Use only story ids that daily_brief returned.",
        inputSchema: {
          type: "object",
          properties: {
            cards: {
              type: "array",
              minItems: 1,
              maxItems: 5,
              items: {
                type: "object",
                properties: {
                  headline: { type: "string", maxLength: 160 },
                  lede: { type: "string", maxLength: 500, description: "The first sentence, shown in bold." },
                  body: { type: "string", maxLength: 1200, description: "The rest of the card's 60 to 80 words." },
                  today: { type: "string", maxLength: 240, description: "Optional: an event a source names for today." },
                  people: { type: "array", maxItems: 3, items: { type: "object", properties: { name: { type: "string", maxLength: 80 }, role: { type: "string", maxLength: 140 } }, required: ["name", "role"], additionalProperties: false } },
                  numbers: { type: "array", maxItems: 3, items: { type: "object", properties: { value: { type: "string", maxLength: 24 }, label: { type: "string", maxLength: 80 } }, required: ["value", "label"], additionalProperties: false } },
                  ask: { type: "array", maxItems: 4, items: { type: "string", maxLength: 120 } },
                  sources: { type: "array", minItems: 1, maxItems: 6, items: { type: "string", maxLength: 80 }, description: "Story ids from daily_brief, like propublica:abc123." },
                },
                required: ["headline", "lede", "body", "sources"],
                additionalProperties: false,
              },
            },
            stories: { type: "integer", minimum: 0, maximum: 1000, description: "How many stories daily_brief returned." },
            outlets: { type: "integer", minimum: 0, maximum: 100, description: "How many outlets they came from." },
            note: { type: "string", maxLength: 300, description: "Optional: a short note, such as why there are fewer than five cards." },
          },
          required: ["cards"],
          additionalProperties: false,
        },
        annotations: { title: "Show the briefing", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        _meta: cardMeta(BRIEFING_URI, "Laying out the briefing…", "Briefing ready"),
        parse: (a) => ({
          cards: parseBriefCards(a),
          stories: a.stories === undefined ? undefined : optInt(a, "stories", 0, 1000, 0),
          outlets: a.outlets === undefined ? undefined : optInt(a, "outlets", 0, 100, 0),
          note: optString(a, "note", 300),
        }),
        handler: async ({ cards, stories, outlets, note }) => {
          const early = rates.get().catch(() => undefined);
          // Look each story up again, so every link, credit and license comes from the source itself.
          const wanted = new Map<string, Set<string>>();
          for (const c of cards) for (const id of c.sources) {
            const i = id.indexOf(":");
            const m = i > 0 ? byId.get(id.slice(0, i)) : undefined;
            if (m) (wanted.get(m.id) ?? wanted.set(m.id, new Set()).get(m.id)!).add(id.slice(i + 1));
          }
          const found = new Map<string, CombinedHit>();
          await Promise.all([...wanted].map(async ([mid, ids]) => {
            const m = byId.get(mid)!;
            try {
              const articles = await m.adapter.list();
              for (const a of articles) if (ids.has(a.id)) found.set(`${mid}:${a.id}`, await hit(m, a));
            } catch {
              /* that source is down; its stories show as missing */
            }
          }));
          const missing = [...new Set(cards.flatMap((c) => c.sources).filter((id) => !found.has(id)))];
          const out = cards.map((c) => ({
            ...c,
            sources: c.sources.filter((id) => found.has(id)).map((id) => {
              const h = found.get(id)!;
              return { id, outlet: h.outlet, headline: h.headline, byline: h.byline, link: h.link, creditLine: h.creditLine, brandColor: h.brandColor, license: h.license };
            }),
          }));
          const empty = out.filter((c) => !c.sources.length).map((c) => c.headline);
          if (empty.length) {
            return {
              isError: true,
              content: [{ type: "text", text: `These cards have no story ids this connector can find: ${empty.map((h) => `"${h}"`).join(", ")}. Use the ids daily_brief returned (like propublica:abc123), or call daily_brief again for current ids.` }],
            };
          }
          let moves: { days: number; rows: unknown[]; notices: string[] } | undefined;
          try {
            const snap = await Promise.race([early, new Promise<undefined>((r) => setTimeout(() => r(undefined), 4000))]);
            if (snap) {
              const rows = recentMoves(snap, 7, now()).filter((r) => r.lastChange && r.previous !== undefined);
              if (rows.length) {
                moves = {
                  days: 7,
                  rows: rows.map((r) => ({
                    country: r.country,
                    code: r.code,
                    bank: r.bank,
                    display: r.display.replace(" (target range)", "").replace(" to ", "\u2013") + "%",
                    changed: r.lastChange,
                    changeBp: Math.round((r.rate - (r.previous as number)) * 100),
                    sources: r.sources,
                  })),
                  notices: movesNotices(rows, snap),
                };
              }
            }
          } catch {
            /* no rate moves card */
          }
          const date = new Date(now()).toISOString().slice(0, 10);
          await deps.meter.record({ type: "brief", at: at(), reader: main.readerHash, tier: main.tier, stories: found.size, topical: false, format: "cards-shown", client });
          const text = [
            `Showing the reader today's briefing as ${out.length} card${out.length === 1 ? "" : "s"}${moves ? " plus a Rate moves card" : ""}, with each story's link and credit.`,
            missing.length ? `These ids weren't found and were left off: ${missing.join(", ")}.` : "",
            "Don't repeat the cards in your reply. One short line is enough, unless this app can't show cards: then write the briefing out as text, with each source's link.",
            "",
            ...out.flatMap((c, i) => [
              `${i + 1}. ${c.headline}`,
              `   ${c.lede} ${c.body}`,
              ...c.sources.map((x) => `   Source: ${x.outlet}, ${x.headline} (${x.link})`),
            ]),
          ].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
          return {
            content: [{ type: "text", text }],
            structuredContent: { title: CARDS_TITLE, date, ...(stories ? { stories } : {}), ...(outlets ? { outlets } : {}), ...(note ? { note } : {}), cards: out, ...(moves ? { moves } : {}) },
          };
        },
      })
      .tool({
        name: "policy_rates",
        title: "Central bank policy rates",
        description:
          "Current central bank policy rates for about forty countries and the euro area, with the date each last changed, plus reference rates " +
          "(SOFR and other New York Fed rates, the ECB's other two rates, and Mexico's TIIE 28, CETES 28 and bank funding rate). " +
          "Based on the BIS policy rate dataset, topped up the same day from the New York Fed, ECB, Bank of Canada, Norges Bank, Sveriges Riksbank and Banco de México. " +
          "Use it for questions about interest rates, repo rates, rate decisions or which central banks moved recently. " +
          "Open News Connector is not affiliated with the New York Fed, the BIS or any central bank, and none of them endorses it.",
        inputSchema: {
          type: "object",
          properties: {
            countries: {
              type: "array",
              items: { type: "string", maxLength: 60 },
              maxItems: 50,
              description: 'Optional: countries, ISO codes or central banks, such as ["United States", "euro area", "JP"]. Leave out for all.',
            },
            changed_within_days: { type: "integer", minimum: 1, maximum: 400, description: "Optional: only rates that changed in this many days." },
            include_other: { type: "boolean", description: "Include the other reference rates (default true when no filter is given)." },
          },
          additionalProperties: false,
        },
        annotations: { title: "Central bank policy rates", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        _meta: cardMeta(RATES_URI, "Checking policy rates…", "Rates ready"),
        parse: (a) => {
          const c = a.countries;
          if (c !== undefined && (!Array.isArray(c) || c.length > 50 || !c.every((x) => typeof x === "string" && x.length <= 60))) {
            throw new InvalidParams("countries must be a list of up to 50 names or codes");
          }
          const within = a.changed_within_days === undefined ? undefined : optInt(a, "changed_within_days", 1, 400, 7);
          const io = a.include_other;
          if (io !== undefined && typeof io !== "boolean") throw new InvalidParams("include_other must be true or false");
          const filtered = (c && c.length > 0) || within !== undefined;
          return { countries: c as string[] | undefined, within, includeOther: io ?? !filtered };
        },
        handler: async ({ countries, within, includeOther }) => {
          const snap = await rates.get();
          const { rows, unknown } = filterRows(snap.rows, countries, within, now());
          let other = includeOther ? snap.other : [];
          if (includeOther && countries?.length) {
            const names = new Set(rows.map((r) => r.country));
            other = other.filter((o) => names.has(o.country));
          }
          const text = renderRatesForModel(snap, rows, other, unknown);
          return {
            content: [{ type: "text", text }],
            structuredContent: { asOf: snap.fetchedAt, rows, other, unavailable: snap.unavailable, notices: snap.notices, unknown },
          };
        },
      })
      .prompt({
        name: "daily_briefing",
        title: CARDS_TITLE,
        description: "The five-card daily briefing: five storylines that connect the day's reporting across every live source, each with Key People, Key Numbers, questions to ask next and sources.",
        arguments: [{ name: "topic", description: "Optional: focus on one topic.", required: false }],
        get: async ({ topic }) => ({
          description: CARDS_TITLE,
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text:
                  `Give me today's briefing${topic ? `, focused on ${topic}` : ""}. ` +
                  `Call the daily_brief tool${topic ? ` with topic "${topic}"` : ""} and write the five cards exactly as the rules it returns describe, using only what the tools returned.`,
              },
            },
          ],
        }),
      })
      .prompt({
        name: "daily_synthesis",
        title: "Today's news, synthesized",
        description: "The day's main threads across the newsrooms, with every claim linked to its story.",
        arguments: [{ name: "topic", description: "Optional: focus on one topic.", required: false }],
        get: async ({ topic }) => ({
          description: "Today's news, synthesized",
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text:
                  `Give me today's news, synthesized${topic ? `, focused on ${topic}` : ""}. ` +
                  `Call the daily_brief tool with format "synthesis"${topic ? ` and topic "${topic}"` : ""}, then follow the writing rules it returns: ` +
                  `find the threads that connect today's stories rather than listing them, link each claim to its story, name each outlet, keep quotes short, and use only what the tool returned.`,
              },
            },
          ],
        }),
      })
      .prompt({
        name: "daily_brief",
        title: "Today's news brief",
        description: "A quick story-by-story roundup of the latest reporting, grouped by outlet.",
        arguments: [{ name: "topic", description: "Optional: focus the brief on one topic.", required: false }],
        get: async ({ topic }) => ({
          description: "Today's news brief",
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text:
                  `Give me today's news brief${topic ? `, focused on ${topic}` : ""}. ` +
                  `Call the daily_brief tool with format "brief"${topic ? ` and topic "${topic}"` : ""} and follow the writing rules it returns: name each outlet, link every item, and keep quotes short.`,
              },
            },
          ],
        }),
      });
    if (deps.directory) addDirectoryTool(server, deps.directory, new URL(origin).origin, deps.directory.live.map((e) => e.id), OPEN_NEWS_NAME);
    return server;
  }

  async function handleMcp(req: Request, origin: string): Promise<Response> {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const client = (req.headers.get("user-agent") ?? "unknown").slice(0, 80);
    try {
      const res = await (await buildServer(origin, readCredential(req), client)).handle(req);
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    } catch (err) {
      console.error(JSON.stringify({ error: (err as Error).message, path: "/mcp" }));
      return new Response(JSON.stringify({ error: "internal_error" }), { status: 500, headers: { "content-type": "application/json", ...CORS } });
    }
  }

  return { handleMcp, rates };
}
