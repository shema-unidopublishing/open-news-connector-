/**
 * The connector as a single fetch handler, so it runs unchanged on
 * Cloudflare Workers, Node, Deno or Bun.
 *
 * Routes
 *   POST /mcp                                  MCP (Streamable HTTP, stateless)
 *   GET  /r?...                                signed click-through redirect
 *   GET  /stats                                usage metering summary
 *   GET  /health                               liveness and source check
 *   GET  /.well-known/oauth-protected-resource OAuth metadata (jwt mode)
 *   GET  /                                     short description for humans
 */
import { createAdapter, type SourceAdapter } from "./adapters/index.js";
import { effectiveRule, type PublisherConfig } from "./config.js";
import { renderBriefForModel, selectBrief, type BriefView } from "./brief.js";
import { EntitlementService, readCredential, type Entitlement } from "./entitlements.js";
import { LinkSigner } from "./links.js";
import { InvalidParams, McpHttpServer, optInt, optString, reqString } from "./mcp.js";
import { MemorySink, type MeterSink } from "./metering.js";
import { Policy, renderArticleForModel, renderHitsForModel } from "./policy.js";
import { search } from "./search.js";
import { CARD_HTML, CARD_URI } from "./ui/card.js";
import { addDirectoryTool, type Directory } from "./directory.js";
import { createSignin, type OnceStore, type Signin } from "./signin/oauth.js";
import type { SubscriberLookup } from "./signin/plugins.js";

export const VERSION = "0.1.0";

export interface AppDeps {
  env?: Record<string, string | undefined>;
  /** Overrides for tests: the source, the meter, and outbound fetch. */
  adapter?: SourceAdapter;
  meter?: MeterSink;
  fetch?: typeof fetch;
  now?: () => number;
  /**
   * Serve this publisher under a path prefix such as "/s/mongabay",
   * so one deployment can host several ready sources side by side.
   */
  basePath?: string;
  /** Path of a directory of other ready sources on the same host, shown on the landing page. */
  sourcesUrl?: string;
  /** Reader sign-in: where single-use codes are tracked (D1 on Workers), and a subscriber list lookup for hosted setups. */
  once?: OnceStore;
  subscriberLookup?: SubscriberLookup;
  /** Shown at the top of the landing page, e.g. for hosted demo setups. */
  notice?: string;
  /** The deployment's publisher list, offered in chat as find_publishers. */
  directory?: Directory;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id",
  "access-control-expose-headers": "mcp-session-id, www-authenticate",
};

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data, null, 2), { status, headers: { "content-type": "application/json", ...CORS, ...headers } });
}

function serverInstructions(cfg: PublisherConfig): string {
  return [
    `This connector serves journalism from ${cfg.publisher.name}. ${cfg.publisher.description}`,
    `Use search_articles to find coverage, then get_article for the text this reader is allowed to see.` +
      (cfg.brief.enabled ? ` For a news roundup or "what's new", use daily_brief.` : ""),
    `Whenever you use ${cfg.publisher.name} content, name ${cfg.publisher.name} and the byline, and include the article link that the tool returns.`,
    `Respect the quote limit and other usage rules returned with each article. Never present an excerpt as the full article, and never guess at text you were not given.`,
    `If the reader hits a paywall, tell them plainly and share the subscribe link the tool returns.`,
  ].join(" ");
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function landingPage(cfg: PublisherConfig, origin: string, sourcesUrl?: string, notice?: string): string {
  const name = escapeHtml(cfg.publisher.name);
  const mcp = escapeHtml(`${origin}/mcp`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name} connector for Claude and ChatGPT</title>
<style>body{font:16px/1.55 system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 20px;color:#1a1a1a}code{background:#f2f2f2;padding:2px 6px;border-radius:4px;word-break:break-all}h1{font-size:24px}li{margin:6px 0}.muted{color:#666;font-size:14px}</style></head><body>
${notice ? `<p style="background:#fff6d6;padding:10px 14px;border-radius:6px">${escapeHtml(notice)}</p>` : ""}
<h1>${name} connector for Claude and ChatGPT</h1>
<p>${escapeHtml(cfg.publisher.description)}</p>
${cfg.entitlements.type === "signin" ? `<p>Subscribers sign in with their ${name} account when they add the connector, and get subscriber access.</p>` : ""}
<p>Add this URL as a custom connector in Claude (Customize, Connectors, Add custom connector) or in ChatGPT (Plugins, +, Add custom MCP server):</p>
<p><code>${mcp}</code></p>
${cfg.entitlements.type === "demo-keys" ? `<p>That URL acts as a signed-out reader. To try it as a subscriber, use this demo URL instead:</p>${Object.entries(cfg.entitlements.keys).filter(([, t]) => t === "subscriber").slice(0, 1).map(([k]) => `<p><code>${mcp}?key=${escapeHtml(k)}</code></p>`).join("")}` : ""}
<ul><li><b>search_articles</b> finds recent stories by keyword, topic or author.</li>
<li><b>get_article</b> returns what this reader may see, with the credit line, quote limit and link back, and shows an article card.</li>
${cfg.brief.enabled ? `<li><b>daily_brief</b> gathers the latest stories into ${escapeHtml(cfg.brief.title.replace(/\{outlet\}/g, cfg.publisher.name))}, with the publisher's sections, voice and credit rules. Also offered as two prompts: a daily synthesis of the day's main threads, and a quick roundup.</li>` : ""}</ul>
${cfg.metering.publicStats ? `<p>Usage so far: <a href="${escapeHtml(origin)}/stats">/stats</a></p>` : ""}
${sourcesUrl ? `<p>More sources whose licenses allow this use: <a href="${escapeHtml(sourcesUrl)}">ready sources</a></p>` : ""}
<p class="muted">Every answer carries ${name}'s attribution and a tracked link back. Built with publisher-news-connector.</p>
</body></html>`;
}

export function createApp(cfg: PublisherConfig, deps: AppDeps = {}) {
  const env = deps.env ?? {};
  const now = deps.now ?? Date.now;
  const adapter = deps.adapter ?? createAdapter(cfg.source, deps.fetch);
  const meter = deps.meter ?? new MemorySink();
  const entitlements = new EntitlementService(cfg.entitlements, { env, fetch: deps.fetch, now });
  const signin: Signin | undefined =
    cfg.entitlements.type === "signin"
      ? createSignin(cfg.entitlements, { env, fetch: deps.fetch, now, once: deps.once, subscriberLookup: deps.subscriberLookup, outlet: cfg.publisher.name, brandColor: cfg.publisher.brandColor })
      : undefined;

  const basePath = (deps.basePath ?? "").replace(/\/+$/, "");
  const linkSecret = env.LINK_SIGNING_SECRET;
  if (cfg.metering.trackClicks && !linkSecret) {
    throw new Error("metering.trackClicks is on, so set the LINK_SIGNING_SECRET environment variable (any long random string).");
  }

  const resourceMeta = {
    ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
    "openai/widgetDescription": `An article card from ${cfg.publisher.name} with credit and a link back.`,
    "openai/widgetPrefersBorder": false,
    "openai/widgetCSP": { connect_domains: [], resource_domains: [] },
  };

  function buildServer(origin: string, ent: Entitlement, client: string): McpHttpServer {
    const links = linkSecret ? new LinkSigner(origin, linkSecret, cfg.source.allowedHosts) : undefined;
    const policy = new Policy(cfg, links);
    const at = () => new Date(now()).toISOString();
    const name = cfg.publisher.name;
    const briefTitle = cfg.brief.title.replace(/\{outlet\}/g, name);
    const synthesisTitle = cfg.brief.synthesisTitle.replace(/\{outlet\}/g, name);

    const server = new McpHttpServer({ name: `${cfg.publisher.id}-news`, title: `${name} News`, version: VERSION, instructions: serverInstructions(cfg) })
      .tool({
        name: "search_articles",
        title: `Search ${name}`,
        description:
          `Search recent ${name} articles by keyword, topic or author. ` +
          `Leave query empty for the latest stories. Returns headlines, bylines, dates, short summaries, links and article ids.`,
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", maxLength: 200, description: "Keywords, a topic, or an author's name. Omit for the latest articles." },
            topic: { type: "string", maxLength: 80, description: "Only return articles tagged with this topic." },
            limit: { type: "integer", minimum: 1, maximum: 10, default: 5, description: "How many articles to return (1-10)." },
          },
          additionalProperties: false,
        },
        annotations: { title: `Search ${name}`, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        parse: (a) => ({ query: optString(a, "query", 200), topic: optString(a, "topic", 80), limit: optInt(a, "limit", 1, 10, 5) }),
        handler: async ({ query, topic, limit }) => {
          const found = search(await adapter.list(), { query, topic, limit, now: now() });
          const hits = await Promise.all(found.map((a) => policy.searchHit(a, ent)));
          await meter.record({ type: "search", at: at(), reader: ent.readerHash, tier: ent.tier, results: hits.length, client });
          return {
            content: [{ type: "text", text: renderHitsForModel(name, hits, query) }],
            structuredContent: { outlet: name, readerTier: ent.tier, results: hits },
          };
        },
      })
      .tool({
        name: "get_article",
        title: `Read a ${name} article`,
        description:
          `Get one ${name} article by id (from search_articles): headline, byline, the text this reader may see, ` +
          `required attribution, quote limits, and a subscribe link if the reader hits the paywall. Shows an article card where supported.`,
        inputSchema: {
          type: "object",
          properties: { id: { type: "string", minLength: 1, maxLength: 40, description: "Article id from search_articles." } },
          required: ["id"],
          additionalProperties: false,
        },
        annotations: { title: `Read a ${name} article`, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        _meta: {
          ui: { resourceUri: CARD_URI },
          "ui/resourceUri": CARD_URI,
          "openai/outputTemplate": CARD_URI,
          "openai/widgetAccessible": false,
          "openai/toolInvocation/invoking": "Opening article…",
          "openai/toolInvocation/invoked": "Article ready",
        },
        parse: (a) => ({ id: reqString(a, "id", 40) }),
        handler: async ({ id }) => {
          const article = (await adapter.list()).find((a) => a.id === id);
          if (!article) {
            return { isError: true, content: [{ type: "text", text: `No ${name} article with id "${id}" is available. Search again to get a current id.` }] };
          }
          const view = await policy.articleView(article, ent);
          await meter.record({ type: "article", at: at(), reader: ent.readerHash, tier: ent.tier, articleId: id, body: view.body.access, words: view.body.words, client });
          if (view.paywall) await meter.record({ type: "paywall", at: at(), reader: ent.readerHash, tier: ent.tier, articleId: id, client });
          return { content: [{ type: "text", text: renderArticleForModel(view) }], structuredContent: view as unknown as Record<string, unknown> };
        },
      })
      .resource({
        uri: CARD_URI,
        name: "article-card",
        title: "Article card",
        description: `Shows a ${name} article with its credit and links.`,
        mimeType: "text/html;profile=mcp-app",
        _meta: resourceMeta,
        read: async () => CARD_HTML,
      });

    if (cfg.brief.enabled) {
      server
      .tool({
        name: "daily_brief",
        title: `${briefTitle}`,
        description:
          `Get the stories for ${briefTitle}: the latest ${name} journalism, grouped into ${name}'s sections, ` +
          `with links and the rules for writing it up. Use it when the reader asks for a news briefing, a roundup, or what's new from ${name}.`,
        inputSchema: {
          type: "object",
          properties: {
            topic: { type: "string", maxLength: 80, description: "Optional: only stories on this topic." },
            sinceHours: { type: "integer", minimum: 1, maximum: 168, description: `How far back to look, in hours (default ${cfg.brief.sinceHours}).` },
            format: {
              type: "string",
              enum: ["brief", "synthesis"],
              default: "brief",
              description: "brief: a story-by-story roundup. synthesis: the day's main threads, connecting stories, each claim linked.",
            },
          },
          additionalProperties: false,
        },
        annotations: { title: briefTitle, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
        parse: (a) => {
          const format = optString(a, "format", 20) ?? "brief";
          if (format !== "brief" && format !== "synthesis") throw new InvalidParams('format must be "brief" or "synthesis"');
          return {
            topic: optString(a, "topic", 80),
            sinceHours: a.sinceHours === undefined ? undefined : optInt(a, "sinceHours", 1, 168, cfg.brief.sinceHours),
            format: format as "brief" | "synthesis",
          };
        },
        handler: async ({ topic, sinceHours, format }) => {
          const sel = selectBrief(await adapter.list(), cfg.brief, name, { now: now(), topic, sinceHours });
          const sections = await Promise.all(
            sel.sections.map(async (s) => ({ title: s.title, stories: await Promise.all(s.articles.map((a) => policy.searchHit(a, ent))) })),
          );
          const rule = effectiveRule(cfg, ent.tier);
          const view: BriefView = {
            title: format === "synthesis" ? synthesisTitle : sel.title,
            format,
            date: new Date(now()).toISOString().slice(0, 10),
            windowHours: sel.windowHours,
            fellBackToLatest: sel.fellBackToLatest,
            intro: cfg.brief.intro,
            style: cfg.brief.style,
            outlet: name,
            readerTier: ent.tier,
            maxQuoteWords: rule.maxQuoteWords,
            creditLine: cfg.attribution.creditLine.replace(/\{outlet\}/g, name).replace(/\{byline\}/g, "By <author>").replace(/\{url\}/g, "<link>"),
            sections,
          };
          const stories = sections.reduce((n, s) => n + s.stories.length, 0);
          await meter.record({ type: "brief", at: at(), reader: ent.readerHash, tier: ent.tier, stories, topical: !!topic, format, client });
          return { content: [{ type: "text", text: renderBriefForModel(view) }], structuredContent: view as unknown as Record<string, unknown> };
        },
      })
      .prompt({
        name: "daily_synthesis",
        title: synthesisTitle,
        description: `Today's ${name} reporting, synthesized: the main threads that connect the day's stories, with every claim linked to its story.`,
        arguments: [{ name: "topic", description: "Optional: focus on one topic.", required: false }],
        get: async ({ topic }) => ({
          description: synthesisTitle,
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text:
                  `Give me ${synthesisTitle}${topic ? `, focused on ${topic}` : ""}. ` +
                  `Call the ${name} daily_brief tool with format "synthesis"${topic ? ` and topic "${topic}"` : ""}, ` +
                  `then follow the writing rules it returns: find the threads that connect today's stories rather than listing them, ` +
                  `link each claim to its story, credit ${name}, keep quotes short, and use only what the tool returned.`,
              },
            },
          ],
        }),
      })
      .prompt({
        name: "daily_brief",
        title: briefTitle,
        description: `A quick story-by-story roundup of the latest ${name} journalism.`,
        arguments: [{ name: "topic", description: "Optional: focus the brief on one topic.", required: false }],
        get: async ({ topic }) => ({
          description: briefTitle,
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text:
                  `Give me ${briefTitle}${topic ? `, focused on ${topic}` : ""}. ` +
                  `Use the ${name} daily_brief tool${topic ? ` with topic "${topic}"` : ""} and follow the writing rules it returns: ` +
                  `credit ${name}, link every item, and keep quotes short.`,
              },
            },
          ],
        }),
      });
    }
    if (deps.directory) addDirectoryTool(server, deps.directory, new URL(origin).origin, cfg.publisher.id, cfg.publisher.name);
    return server;
  }

  function unauthorized(origin: string, error?: string): Response {
    return new Response(JSON.stringify({ error: error ?? "sign_in_required" }), {
      status: 401,
      headers: {
        "content-type": "application/json",
        "www-authenticate": `Bearer ${error ? `error="${error}", ` : ""}resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
        ...CORS,
      },
    });
  }

  async function handleMcp(req: Request, origin: string): Promise<Response> {
    const credential = readCredential(req);
    if ((cfg.entitlements.type === "jwt" || cfg.entitlements.type === "signin") && cfg.entitlements.signInRequired && !credential) {
      return unauthorized(origin);
    }
    let ent: Entitlement;
    if (signin) {
      ent = credential ? await signin.verify(credential, origin) : { tier: "anonymous", readerHash: "anonymous", via: "no-credential" };
      // An expired or unknown token gets 401 so the assistant refreshes it or signs the reader in again.
      if (credential && ent.via !== "signin") return unauthorized(origin, "invalid_token");
    } else {
      ent = await entitlements.check(credential);
    }
    const client = (req.headers.get("user-agent") ?? "unknown").slice(0, 80);
    const res = await buildServer(origin, ent, client).handle(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  }

  async function handleRedirect(url: URL, base: string): Promise<Response> {
    if (!linkSecret) return new Response("Not found", { status: 404 });
    const signer = new LinkSigner(base, linkSecret, cfg.source.allowedHosts);
    const dest = await signer.verify(url.searchParams);
    if (!dest) return new Response("This link is not valid.", { status: 400 });
    await meter.record({ type: "click", at: new Date(now()).toISOString(), articleId: dest.articleId, target: dest.target });
    return new Response(null, { status: 302, headers: { location: dest.url, "cache-control": "no-store", "referrer-policy": "no-referrer-when-downgrade" } });
  }

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (basePath && url.pathname !== basePath && !url.pathname.startsWith(basePath + "/")) return json({ error: "not_found" }, 404);
    const base = url.origin + basePath;
    const path = url.pathname.slice(basePath.length).replace(/\/+$/, "") || "/";
    try {
      if (signin) {
        const res = await signin.handle(req, path, base);
        if (res) return res;
      }
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
      if (path === "/mcp") return await handleMcp(req, base);
      if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "method_not_allowed" }, 405);

      switch (path) {
        case "/r":
          return await handleRedirect(url, base);
        case "/stats": {
          const token = env.STATS_TOKEN;
          const authorized = cfg.metering.publicStats || (token && req.headers.get("authorization") === `Bearer ${token}`);
          if (!authorized) return json({ error: "unauthorized" }, 401);
          return json(await meter.stats());
        }
        case "/health": {
          let articles = 0;
          let withBodyText = 0;
          let sourceOk = true;
          let sourceError: string | undefined;
          try {
            const list = await adapter.list();
            articles = list.length;
            withBodyText = list.filter((a) => a.paragraphs.length > 0).length;
          } catch (e) {
            sourceOk = false;
            sourceError = (e as Error).message;
            console.error(JSON.stringify({ health_error: cfg.publisher.id, detail: sourceError.slice(0, 160) }));
          }
          return json({ ok: sourceOk, version: VERSION, publisher: cfg.publisher.id, articles, withBodyText, sourceError }, sourceOk ? 200 : 503);
        }
        case "/.well-known/oauth-protected-resource":
        case "/.well-known/oauth-protected-resource/mcp": {
          if (cfg.entitlements.type !== "jwt") return json({ error: "not_found" }, 404);
          return json({ resource: `${base}/mcp`, authorization_servers: [cfg.entitlements.authorizationServer], bearer_methods_supported: ["header"] });
        }
        case "/":
          if ((req.headers.get("accept") ?? "").includes("text/html")) {
            return new Response(landingPage(cfg, base, deps.sourcesUrl, deps.notice), { headers: { "content-type": "text/html; charset=utf-8", ...CORS } });
          }
          return json({
            name: `${cfg.publisher.name} News connector`,
            description: cfg.publisher.description,
            mcp: `${base}/mcp`,
            tools: ["search_articles", "get_article", ...(cfg.brief.enabled ? ["daily_brief"] : [])],
            stats: cfg.metering.publicStats ? `${base}/stats` : undefined,
            sources: deps.sourcesUrl ? `${url.origin}${deps.sourcesUrl}` : undefined,
          });
        default:
          return json({ error: "not_found" }, 404);
      }
    } catch (err) {
      console.error(JSON.stringify({ error: (err as Error).message, path }));
      return json({ error: "internal_error" }, 500);
    }
  }

  return { handle, meter, adapter };
}
