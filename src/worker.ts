/**
 * Cloudflare Workers entry point.
 *
 * The publisher config is validated and inlined at build time (see
 * scripts/build.ts), so the Worker ships no schema library. Secrets
 * (LINK_SIGNING_SECRET, STATS_TOKEN, webhook secrets) come from Worker
 * secrets. If a D1 database is bound as METER_DB, the main publisher's usage
 * is stored there; otherwise it is kept in memory and written to the log.
 *
 * The same Worker also serves the ready sources listed in sources/catalog.json,
 * each as its own connector at /s/<id>/mcp, with a directory at /sources.
 * Each source keeps its own rules; nothing is blended across publishers.
 *
 * Hosted setup (src/setup) lets a publisher make a connector from a web form
 * at /setup and serves it at /c/<slug>/mcp. It needs the METER_DB binding and
 * a SETUP_MASTER_KEY secret; without them the form says setup is off.
 */
import config from "virtual:publisher-config";
import catalog from "virtual:source-catalog";
import { createApp } from "./app.js";
import { D1Sink, MemorySink, type D1Like } from "./metering.js";
import { createSetupService } from "./setup/handler.js";
import type { SetupDb } from "./setup/store.js";
import { VENDOR_SITES, logoSources, serveLogo } from "./logos.js";
import { BASE_CSS, COPY_SCRIPT, LOGO_SCRIPT, esc, logo, nav } from "./ui/theme.js";
import { WAITLIST, publishersPage, type LivePublisher } from "./ui/publishers.js";
import { AskCounter, handleAsks } from "./asks.js";
import type { Directory } from "./directory.js";
import { docsPage, previewPage, privacyPage, supportPage } from "./ui/legal.js";
import { OPEN_NEWS_NAME, createCombined } from "./combined.js";
import { VERSION } from "./app.js";
import { RatesService, type RatesShare, type RatesSnapshot } from "./rates.js";

type Env = Record<string, unknown> & { METER_DB?: D1Like };
type App = ReturnType<typeof createApp>;

let app: App | undefined;
let proApp: App | undefined;
let combined: ReturnType<typeof createCombined> | undefined;
/** Shares the last full rates snapshot across copies of the Worker through the Cache API, so a cold copy answers at once. */
const RATES_SHARE_KEY = "https://news.unidopublishing.com/__internal/rates-snapshot";
const ratesShare: RatesShare = {
  async get() {
    const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    const hit = await cache?.match(RATES_SHARE_KEY);
    return hit ? ((await hit.json()) as RatesSnapshot) : undefined;
  },
  async put(snap) {
    const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    await cache?.put(RATES_SHARE_KEY, new Response(JSON.stringify(snap), { headers: { "content-type": "application/json", "cache-control": "max-age=3600" } }));
  },
};
const RATES = new RatesService({}, 3600_000, ratesShare);

/** The main publisher on its own (ProPublica: /s/propublica/mcp), now that /mcp covers every live source. */
const MAIN_ID = config.publisher.id.replace(/-demo$/, "");
const PROPUBLICA_PATH = `/s/${MAIN_ID}`;
let setup: ReturnType<typeof createSetupService> | undefined;
let asks: AskCounter | undefined;
const sourceApps = new Map<string, App>();

function mainApp(env: Env): App {
  app ??= createApp(config, {
    env: strings(env),
    meter: env.METER_DB ? new D1Sink(env.METER_DB) : new MemorySink(),
    sourcesUrl: catalog.entries.length ? "/sources" : undefined,
    directory: DIRECTORY,
  });
  return app;
}

function sourceApp(id: string, env: Env): App {
  let a = sourceApps.get(id);
  if (!a) {
    // Usage for ready sources is kept in memory and written to the log.
    a = createApp(catalog.configs[id]!, { env: strings(env), meter: new MemorySink(), basePath: `/s/${id}`, sourcesUrl: `/sources`, directory: DIRECTORY });
    sourceApps.set(id, a);
  }
  return a;
}

function strings(env: Env): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === "string")) as Record<string, string>;
}

const CORS = { "access-control-allow-origin": "*" };

/** Sources whose terms do not allow their logo to be shown; the pages show initials instead. */
const NO_LOGO = new Set<string>([]);

const SITES = new Map<string, string>([
  [config.publisher.id, config.publisher.homepage],
  ...catalog.entries.map((e) => [e.id, catalog.configs[e.id]?.publisher.homepage] as [string, string | undefined]).filter((x): x is [string, string] => !!x[1] && !NO_LOGO.has(x[0])),
  ...VENDOR_SITES.map((v) => [v.id, v.homepage] as [string, string]),
  ...WAITLIST.filter((w) => !!w.homepage).map((w) => [w.id, w.homepage] as [string, string]),
]);

const KIND_LABEL: Record<string, string> = { news: "Newsroom", "public-markets": "Public source" };

/** The same publisher list the picker shows, for find_publishers in chat. */
const DIRECTORY: Directory = {
  live: [
    { id: config.publisher.id, name: config.publisher.name, kind: "news", signIn: config.entitlements.type === "signin" },
    ...catalog.entries.map((e) => ({ id: e.id, name: e.name, kind: e.kind })),
  ],
  notYet: WAITLIST.map((w) => ({ id: w.id, name: w.name, kind: w.kind, blurb: w.blurb, email: w.email, contactUrl: w.contactUrl })),
};

const DOCS_SOURCES = {
  news: DIRECTORY.live.filter((e) => e.kind === "news").map((e) => e.name),
  public: DIRECTORY.live.filter((e) => e.kind !== "news").map((e) => e.name),
};

function readersPage(origin: string): Response {
  const lic = config.attribution.license?.name;
  const live: LivePublisher[] = [
    {
      id: config.publisher.id,
      name: config.publisher.name,
      kind: "news",
      limits: "Demo. Signed out you get headlines, short summaries and quotes up to 25 words. Signed in as a subscriber you get the opening 250 words of each story and quotes up to 75 words",
      license: lic ? `its republishing license (${lic})` : "its republishing license",
      mcp: `${origin}${PROPUBLICA_PATH}/mcp`,
      subscriberMcp: `${origin}${PROPUBLICA_PATH}/mcp?key=demo-subscriber-7f3a9c`,
    },
    ...catalog.entries.map((e) => ({ id: e.id, name: e.name, kind: e.kind, limits: e.limits, license: e.license, mcp: `${origin}/s/${e.id}/mcp` })),
  ];
  return new Response(publishersPage(origin, live), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}

function sourcesDirectory(req: Request, origin: string): Response {
  const list = catalog.entries.map((e) => ({ ...e, mcp: `${origin}/s/${e.id}/mcp` }));
  if (!(req.headers.get("accept") ?? "").includes("text/html")) {
    return new Response(JSON.stringify({ main: { name: OPEN_NEWS_NAME, mcp: `${origin}/mcp` }, propublica: { name: config.publisher.name, mcp: `${origin}${PROPUBLICA_PATH}/mcp` }, sources: list }, null, 2), {
      headers: { "content-type": "application/json", ...CORS },
    });
  }
  const copy = (id: string, value: string) =>
    `<div class="copy"><input id="u-${esc(id)}" value="${esc(value)}" readonly aria-label="Connector link"><button type="button" data-copy="u-${esc(id)}">Copy</button></div>`;
  const tile = (e: (typeof list)[number]) => `<article class="tile">
<div class="head">${logo(e.id, e.name)}<div><div class="name">${esc(e.name)}</div><div class="sub">${esc(KIND_LABEL[e.kind] ?? e.kind)}</div></div></div>
<div class="badges"><span class="badge${/\bNC\b/.test(e.license) ? " nc" : ""}">${esc(e.license)}</span></div>
<p>${esc(e.limits)}.</p>
<details><summary>Conditions</summary><ul>${e.conditions.map((c) => `<li>${esc(c)}</li>`).join("")}</ul><p><a href="${esc(e.termsUrl)}">Terms page</a>, checked ${esc(e.checked)}</p></details>
${copy(e.id, e.mcp)}
</article>`;
  const group = (kind: string, title: string, blurb: string) => {
    const rows = list.filter((e) => e.kind === kind);
    if (!rows.length) return "";
    return `<h2>${esc(title)}</h2><p class="muted">${esc(blurb)}</p><div class="grid">${rows.map(tile).join("")}</div>`;
  };
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>News sources for Claude and ChatGPT</title>
<style>${BASE_CSS}</style></head><body><div class="wrap">
${nav("sources")}
<section class="hero"><h1>Trusted news, inside Claude and ChatGPT</h1>
<p>Every source here allows this kind of reuse under its own license. Copy a link and add it as a connector. Each one serves only that source, under its own credit and quote rules.</p>
<a class="btn" href="/setup">Set up your own publication</a> <a class="btn ghost" href="#how">How to add one</a></section>
<h2>Every source in one link</h2>
<div class="grid"><article class="tile feature"><div class="body"><div class="name">${esc(OPEN_NEWS_NAME)}</div><p>Searches all ${catalog.entries.length + 1} sources below at once. Each story keeps its own outlet's credit, license and quote rules.</p></div><div style="flex:1;min-width:260px">${copy("main", `${origin}/mcp`)}</div></article></div>
<h2>Main demo</h2>
<div class="grid"><article class="tile feature">${logo(config.publisher.id, config.publisher.name, "lg")}<div class="body"><div class="name">${esc(config.publisher.name)}</div><p>${esc(config.publisher.description)}</p></div><div style="flex:1;min-width:260px">${copy("propublica", `${origin}${PROPUBLICA_PATH}/mcp`)}</div></article></div>
${group("news", "Newsrooms", "Nonprofit newsrooms whose Creative Commons licenses allow republishing.")}
${group("public-markets", "Public markets and economic sources", "Central banks, regulators and statistics agencies. Official releases only, no commercial financial news.")}
<h2 id="how">How to add one</h2>
<div class="grid">
<article class="tile"><div class="name">1. Copy a link</div><p>Press Copy on any source above.</p></article>
<article class="tile"><div class="name">2. In Claude</div><p>Customize, Connectors, Add custom connector, then paste the link.</p></article>
<article class="tile"><div class="name">3. In ChatGPT</div><p>Plugins, +, Add custom MCP server, then paste the link and install it.</p></article>
</div>
<div class="foot muted">None of these publishers or agencies is affiliated with or endorses this connector. Logos are each organization's own icon, taken from its website to identify it. Licenses marked NC are for non-commercial use only. The same list is available as JSON at this address.</div>
</div><script>${LOGO_SCRIPT}${COPY_SCRIPT}</script></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", ...CORS } });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    setup ??= createSetupService({ db: env.METER_DB as unknown as SetupDb | undefined, master: typeof env.SETUP_MASTER_KEY === "string" ? env.SETUP_MASTER_KEY : undefined });
    const hosted = await setup.handle(request);
    if (hosted) return hosted;
    if (request.method === "GET" || request.method === "HEAD") {
      const lg = await serveLogo(request, SITES);
      if (lg) return lg;
      if (url.pathname === "/logos.json") {
        return new Response(JSON.stringify(await logoSources(SITES), null, 2), { headers: { "content-type": "application/json", "cache-control": "public, max-age=3600", ...CORS } });
      }
    }
    if (url.pathname === PROPUBLICA_PATH || url.pathname.startsWith(PROPUBLICA_PATH + "/")) {
      proApp ??= createApp(config, {
        env: strings(env),
        meter: env.METER_DB ? new D1Sink(env.METER_DB) : new MemorySink(),
        basePath: PROPUBLICA_PATH,
        sourcesUrl: "/sources",
        directory: DIRECTORY,
      });
      return proApp.handle(request);
    }
    const m = /^\/s\/([a-z0-9-]+)(?:\/|$)/.exec(url.pathname);
    if (m) {
      const cfg = catalog.configs[m[1]];
      if (!cfg) return new Response(JSON.stringify({ error: "unknown_source", sources: `${url.origin}/sources` }), { status: 404, headers: { "content-type": "application/json", ...CORS } });
      return sourceApp(m[1], env).handle(request);
    }
    if (url.pathname === "/asks" || url.pathname === "/asks.json") {
      if (!asks && env.METER_DB && typeof env.LINK_SIGNING_SECRET === "string") asks = new AskCounter(env.METER_DB, env.LINK_SIGNING_SECRET, new Set(WAITLIST.map((w) => w.id)));
      const r = await handleAsks(request, asks);
      if (r) return r;
    }
    if (request.method === "GET" || request.method === "HEAD") {
      const p = url.pathname.replace(/\/+$/, "");
      if (p === "/docs") return docsPage(url.origin, DOCS_SOURCES);
      if (p === "/privacy") return privacyPage();
      if (p === "/support") return supportPage();
      if (p === "/preview") return previewPage(url);
    }
    if (/^\/publishers\/?$/.test(url.pathname) && (request.method === "GET" || request.method === "HEAD")) {
      return readersPage(url.origin);
    }
    if (catalog.entries.length && /^\/sources\/?$/.test(url.pathname) && (request.method === "GET" || request.method === "HEAD")) {
      return sourcesDirectory(request, url.origin);
    }
    if (/^\/rates(\.json)?\/?$/.test(url.pathname) && (request.method === "GET" || request.method === "HEAD")) {
      try {
        return new Response(JSON.stringify(await RATES.get(), null, 2), { headers: { "content-type": "application/json", "cache-control": "public, max-age=300", ...CORS } });
      } catch (e) {
        console.error(JSON.stringify({ error: (e as Error).message, path: "/rates" }));
        return new Response(JSON.stringify({ error: "rates_unavailable" }), { status: 502, headers: { "content-type": "application/json", ...CORS } });
      }
    }
    const root = mainApp(env);
    if (url.pathname.replace(/\/+$/, "") === "/mcp") {
      combined ??= createCombined({
        members: [
          { id: MAIN_ID, kind: "news", cfg: config, adapter: root.adapter, basePath: "" },
          ...catalog.entries.filter((e) => catalog.configs[e.id]).map((e) => ({ id: e.id, kind: e.kind, cfg: catalog.configs[e.id]!, adapter: sourceApp(e.id, env).adapter, basePath: `/s/${e.id}` })),
        ],
        meter: root.meter,
        directory: DIRECTORY,
        env: strings(env),
        version: VERSION,
        rates: RATES,
      });
      return combined.handleMcp(request, url.origin);
    }
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
      if ((request.headers.get("accept") ?? "").includes("text/html")) return docsPage(url.origin, DOCS_SOURCES);
      return new Response(
        JSON.stringify({ name: OPEN_NEWS_NAME, mcp: `${url.origin}/mcp`, docs: `${url.origin}/docs`, sources: `${url.origin}/sources`, tools: ["search_articles", "get_article", "daily_brief", "policy_rates", "find_publishers"], rates: `${url.origin}/rates` }, null, 2),
        { headers: { "content-type": "application/json", ...CORS } },
      );
    }
    return root.handle(request);
  },
};
