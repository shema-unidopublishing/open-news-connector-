/**
 * Builds the real Worker bundle (for a test publisher) and drives it with
 * the official MCP client, plus raw protocol checks that Claude's and
 * ChatGPT's clients rely on.
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fakeFetch, testConfig } from "./helpers.js";
import { mcpCall, sqliteD1 } from "./signin-helpers.js";

type Worker = { fetch(req: Request, env: Record<string, unknown>): Promise<Response> };
let worker: Worker;
let workerFile = "";
const env = { LINK_SIGNING_SECRET: "worker-test-secret" };
const BASE = "https://connector.test";

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), "nc-"));
  const cfgPath = join(dir, "config.json");
  writeFileSync(cfgPath, JSON.stringify(testConfig()));
  const out = join(dir, "worker.js");
  execFileSync(process.execPath, ["--import", "tsx", "scripts/build.ts"], { env: { ...process.env, CONFIG: cfgPath, OUTFILE: out }, stdio: "pipe" });
  // The bundle reads feeds with the global fetch; serve the test feed.
  const feed = fakeFetch();
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return url.startsWith("https://www.example-gazette.org/") ? feed.fetch(input, init) : realFetch(input, init);
  }) as typeof fetch;
  workerFile = pathToFileURL(out).href;
  worker = (await import(workerFile)).default as Worker;
});

const call = (body: unknown, headers: Record<string, string> = {}) =>
  worker.fetch(
    new Request(`${BASE}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    }),
    env,
  );

test("the built Worker works with the official MCP client", async () => {
  const client = new Client({ name: "worker-e2e", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/s/example-gazette/mcp?key=test-subscriber-key`), {
      fetch: (input, init) => worker.fetch(new Request(input, init), env),
    }),
  );
  const { tools } = await client.listTools();
  assert.equal(tools.length, 4);
  assert.ok(tools.some((t) => t.name === "find_publishers"));
  const dir = await client.callTool({ name: "find_publishers", arguments: { subscribedTo: ["Grist", "the Guardian", "Mongabay", "Nowhere Weekly"] } });
  const ds = dir.structuredContent as { askUrl: string; unknown: string[]; live: Array<{ id: string; added: boolean }> };
  assert.equal(ds.askUrl, `${BASE}/publishers?ask=grist,the-guardian`);
  assert.deepEqual(ds.unknown, ["Nowhere Weekly"]);
  assert.ok(ds.live.some((e) => e.id === "mongabay" && !e.added));
  const dtext = (dir.content as Array<{ text: string }>)[0].text;
  assert.match(dtext, /never say an ask was sent/);
  assert.match(dtext, /Already live: Mongabay/);
  const res = await client.callTool({ name: "search_articles", arguments: { query: "school air" } });
  const hit = (res.structuredContent as { results: Array<{ id: string; headline: string }> }).results[0];
  assert.equal(hit.headline, "School Air Filters Sat Unused for Two Years");
  const art = await client.callTool({ name: "get_article", arguments: { id: hit.id } });
  assert.equal((art.structuredContent as { body: { access: string } }).body.access, "excerpt");
  await client.close();
});

test("/mcp is Open News Connector: one link over every live source, ids carry the source, briefing defaults to five cards", async () => {
  const client = new Client({ name: "worker-open", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp?key=test-subscriber-key`), {
      fetch: (input, init) => worker.fetch(new Request(input, init), env),
    }),
  );
  assert.equal(client.getServerVersion()?.title, "Open News Connector");
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["daily_brief", "find_publishers", "get_article", "policy_rates", "search_articles", "show_briefing"]);
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true);
  const cardTool = (n: string) => (tools.find((t) => t.name === n)?._meta as Record<string, unknown> | undefined)?.["ui/resourceUri"];
  assert.equal(cardTool("search_articles"), "ui://news-connector/search.html");
  assert.equal(cardTool("policy_rates"), "ui://news-connector/rates.html");
  assert.equal(cardTool("show_briefing"), "ui://news-connector/briefing.html");
  const { resources } = await client.listResources();
  for (const u of ["search.html", "article-card.html", "briefing.html", "rates.html"]) {
    const r = await client.readResource({ uri: `ui://news-connector/${u}` });
    const c = r.contents[0] as { mimeType: string; text: string };
    assert.equal(c.mimeType, "text/html;profile=mcp-app");
    assert.match(c.text, /ui\/initialize/);
    assert.ok(resources.some((x) => x.uri === `ui://news-connector/${u}`));
  }
  const { prompts } = await client.listPrompts();
  assert.ok(prompts.some((p) => p.name === "daily_briefing"));
  const rates = await client.callTool({ name: "policy_rates", arguments: { countries: ["euro area"] } });
  assert.notEqual(rates.isError, true);
  assert.match((rates.content as Array<{ text: string }>)[0].text, /Central bank policy rates, as of/);
  const res = await client.callTool({ name: "search_articles", arguments: { query: "school air", sources: ["Example Gazette"] } });
  const hit = (res.structuredContent as { results: Array<{ id: string; headline: string; outlet: string }> }).results[0];
  assert.equal(hit.headline, "School Air Filters Sat Unused for Two Years");
  assert.match(hit.id, /^example-gazette:/);
  assert.equal(hit.outlet, "Example Gazette");
  const art = await client.callTool({ name: "get_article", arguments: { id: hit.id } });
  assert.equal((art.structuredContent as { body: { access: string }; id: string }).body.access, "excerpt");
  const bad = await client.callTool({ name: "get_article", arguments: { id: "nowhere:123" } });
  assert.equal(bad.isError, true);
  const unknownSource = await client.callTool({ name: "search_articles", arguments: { sources: ["Nowhere Weekly"] } });
  assert.equal(unknownSource.isError, true);
  const brief = await client.callTool({ name: "daily_brief", arguments: { sources: ["example-gazette"], sinceHours: 168 } });
  const btext = (brief.content as Array<{ text: string }>)[0].text;
  assert.match(btext, /five cards/);
  assert.match(btext, /Key People/);
  assert.match(btext, /Key Numbers/);
  assert.equal((brief.structuredContent as { format: string }).format, "cards");
  assert.match(btext, /show_briefing/);
  const shown = await client.callTool({
    name: "show_briefing",
    arguments: {
      cards: [{ headline: "Schools sat on air filters", lede: "Filters went unused for two years.", body: "Districts bought them and left them boxed.", people: [{ name: "A. Reporter", role: "Wrote the story" }], numbers: [{ value: "2", label: "years unused" }], ask: ["Which districts?"], sources: [hit.id, "nowhere:1"] }],
      stories: 3,
      outlets: 1,
    },
  });
  assert.notEqual(shown.isError, true);
  const sc = shown.structuredContent as { cards: Array<{ sources: Array<{ link: string; outlet: string; brandColor: string }> }> };
  assert.equal(sc.cards[0].sources.length, 1);
  assert.equal(sc.cards[0].sources[0].outlet, "Example Gazette");
  assert.match(sc.cards[0].sources[0].link, /^https:/);
  assert.match((shown.content as Array<{ text: string }>)[0].text, /nowhere:1/);
  const noSrc = await client.callTool({ name: "show_briefing", arguments: { cards: [{ headline: "x", lede: "y", body: "z", sources: ["nowhere:1"] }] } });
  assert.equal(noSrc.isError, true);
  const dir = await client.callTool({ name: "find_publishers", arguments: {} });
  assert.ok((dir.structuredContent as { live: Array<{ id: string; added: boolean }> }).live.every((e) => e.added));
  await client.close();
});

test("protocol: version negotiation, notifications, GET, bad versions, bad arguments", async () => {
  const init = await (await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "old", version: "1" } } })).json();
  assert.equal(init.result.protocolVersion, "2025-03-26");
  const future = await (await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2099-01-01", capabilities: {}, clientInfo: { name: "new", version: "1" } } })).json();
  assert.equal(future.result.protocolVersion, "2025-11-25");

  const note = await call({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(note.status, 202);
  assert.equal(await note.text(), "");

  const get = await worker.fetch(new Request(`${BASE}/mcp`, { headers: { accept: "text/event-stream" } }), env);
  assert.equal(get.status, 405);

  const badVersion = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-protocol-version": "1999-01-01" });
  assert.equal(badVersion.status, 400);

  const ping = await (await call({ jsonrpc: "2.0", id: 3, method: "ping" })).json();
  assert.deepEqual(ping.result, {});

  const unknown = await (await call({ jsonrpc: "2.0", id: 4, method: "completion/complete" })).json();
  assert.equal(unknown.error.code, -32601);

  const badArgs = await (await call({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "search_articles", arguments: { limit: 99 } } })).json();
  assert.equal(badArgs.result.isError, true);

  const parse = await worker.fetch(new Request(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" }), env);
  assert.equal(parse.status, 400);
});

test("ready sources are listed at /sources and each is its own connector under /s/<id>", async () => {
  const dir = await (await worker.fetch(new Request(`${BASE}/sources`), env)).json();
  const ids = dir.sources.map((s: { id: string }) => s.id);
  assert.ok(ids.includes("mongabay") && !ids.includes("global-voices") && ids.includes("federal-reserve"));
  const fed = dir.sources.find((s: { id: string }) => s.id === "federal-reserve");
  assert.equal(fed.mcp, `${BASE}/s/federal-reserve/mcp`);
  assert.equal(fed.kind, "public-markets");

  const html = await (await worker.fetch(new Request(`${BASE}/sources`, { headers: { accept: "text/html" } }), env)).text();
  assert.match(html, /Public markets and economic sources/);
  assert.match(html, /class="tile"/);
  assert.match(html, /src="\/logo\/federal-reserve"/);
  assert.match(html, /data-copy=/);
  const unknown = await worker.fetch(new Request(`${BASE}/logo/not-a-source`), env);
  assert.equal(unknown.status, 404);

  const init = await worker.fetch(
    new Request(`${BASE}/s/mongabay/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }),
    }),
    env,
  );
  const body = await init.json();
  assert.match(body.result.instructions, /Mongabay/);

  const root = await (await worker.fetch(new Request(`${BASE}/s/mongabay/`), env)).json();
  assert.equal(root.mcp, `${BASE}/s/mongabay/mcp`);
  assert.equal((await worker.fetch(new Request(`${BASE}/s/nope/mcp`), env)).status, 404);
  // The main connector is unchanged and points readers to the directory.
  const main = await (await worker.fetch(new Request(`${BASE}/`), env)).json();
  assert.equal(main.mcp, `${BASE}/mcp`);
  assert.equal(main.sources, `${BASE}/sources`);
});

test("the built Worker serves hosted setup: form, new connector, and its MCP endpoint", async () => {
  // A fresh copy of the module, since the Worker keeps its setup service per instance.
  const copy = fileURLToPath(workerFile).replace(/\.js$/, "-hosted.js");
  copyFileSync(fileURLToPath(workerFile), copy);
  const w = (await import(pathToFileURL(copy).href)).default as Worker;
  const henv = { ...env, METER_DB: sqliteD1(), SETUP_MASTER_KEY: "worker-test-master-key-0123456789abcdef" };
  const formPage = await (await w.fetch(new Request(`${BASE}/setup`), henv)).text();
  assert.match(formPage, /This is a demo/);
  const f = new FormData();
  for (const [k, v] of Object.entries({ confirm: "yes", name: "Example Gazette", homepage: "https://www.example-gazette.org/", feed: "https://www.example-gazette.org/feed", description: "Test feed", vendor: "none" })) f.set(k, v);
  const made = await w.fetch(new Request(`${BASE}/setup`, { method: "POST", body: f }), henv);
  const page = await made.text();
  assert.equal(made.status, 200, page);
  const slug = /\/c\/([a-z0-9-]+)\/mcp/.exec(page)![1];
  const r = await mcpCall((req) => w.fetch(req, henv), `${BASE}/c/${slug}/mcp`, "search_articles", { query: "water" });
  assert.equal(r.status, 200);
  assert.ok((r.body as { result: { structuredContent: { results: unknown[] } } }).result.structuredContent.results.length > 0);
  // The main connector is unaffected.
  const main = await w.fetch(new Request(`${BASE}/health`), henv);
  assert.equal(main.status, 200);
});

test("readers get a publisher picker at /publishers: live ones to add, others to ask, none implied as partners", async () => {
  const res = await worker.fetch(new Request(`${BASE}/publishers`), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/html/);
  const html = await res.text();
  // Live sources, with their connector links.
  assert.match(html, /Live now/);
  assert.ok(html.includes(`${BASE}/s/example-gazette/mcp`));
  assert.match(html, /Open News Connector/);
  assert.ok(html.includes(`${BASE}/s/federal-reserve/mcp`));
  assert.ok(html.includes(`${BASE}/s/mongabay/mcp`));
  // Publishers that aren't on: labeled Not available yet on every tile, with a request the reader sends.
  assert.match(html, /<h2>Activate your subscription<\/h2>/);
  assert.match(html, /not a partner/);
  assert.match(html, /mailto:syndication@grist\.org\?subject=/);
  assert.match(html, /Open their contact page/);
  assert.match(html, /Nothing is sent from this site/);
  assert.ok(html.includes('src="/logo/grist"'), "not-yet publishers show their own site icon");
  const tiles = (html.match(/class="st soon">Not available yet</g) ?? []).length;
  assert.ok(tiles >= 27, "every not-yet tile says Not available yet");
  assert.equal((html.match(/class="ds ask"[^>]*>Activate your subscription<span/g) ?? []).length, tiles, "every not-yet tile offers the subscription ask");
  assert.doesNotMatch(html, /Not a partner</);
  // One tap copies the link and opens each app's real add page; no retired developer-mode steps, no footer.
  assert.ok(html.includes('href="https://claude.ai/customize/connectors"'));
  assert.ok(html.includes('href="https://chatgpt.com/plugins"'));
  assert.match(html, />Activate in Claude</);
  // Every inline script on the page must parse, or no sheet opens.
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(m[1]), "inline script parses");
  assert.match(html, /Add custom MCP server/);
  assert.doesNotMatch(html, /developer mode/i);
  assert.doesNotMatch(html, /class="foot/);
  // Several at once: a select mode, a tray and the publisher list for the batch note.
  assert.match(html, /Select the ones you subscribe to/);
  assert.match(html, /id="tray"/);
  const wl = JSON.parse(/<script type="application\/json" id="wl">([\s\S]*?)<\/script>/.exec(html)![1]) as Array<{ id: string; email: string | null }>;
  assert.equal(wl.length, tiles);
  assert.equal(wl.find((w) => w.id === "grist")!.email, "syndication@grist.org");
  assert.equal(wl.find((w) => w.id === "the-guardian")!.email, null);
  // No guessed address: a publisher with no contact gets a copy-only note and no icon request.
  assert.match(html, /We don't have a contact for The Guardian yet, so we won't guess one/);
  assert.ok(!html.includes('src="/logo/the-guardian"'));
  assert.ok(html.includes('src="/logo/semafor"'));
  // Each ask points publishers to setup, and the note has no dashes.
  assert.ok(html.includes(encodeURIComponent(`${BASE}/setup`)));
  const trailing = await worker.fetch(new Request(`${BASE}/publishers/`), env);
  assert.equal(trailing.status, 200);
});

test("ask counts: once per reader per publisher, known publishers only, this site only", async () => {
  const db = sqliteD1();
  const henv = { ...env, METER_DB: db };
  const post = (ids: unknown, ip: string, origin = BASE) =>
    worker.fetch(new Request(`${BASE}/asks`, { method: "POST", headers: { "content-type": "application/json", origin, "cf-connecting-ip": ip }, body: JSON.stringify({ ids }) }), henv);
  const counts = async () => ((await (await worker.fetch(new Request(`${BASE}/asks.json`), henv)).json()) as { counts: Record<string, number> }).counts;
  assert.deepEqual(await counts(), {});
  assert.deepEqual(await (await post(["grist", "patch", "made-up"], "1.1.1.1")).json(), { added: 2 });
  assert.deepEqual(await (await post(["grist"], "1.1.1.1")).json(), { added: 0 });
  assert.deepEqual(await (await post(["grist"], "2.2.2.2")).json(), { added: 1 });
  assert.deepEqual(await counts(), { grist: 2, patch: 1 });
  assert.equal((await post(["grist"], "3.3.3.3", "https://elsewhere.example")).status, 403);
  assert.equal((await post("grist", "3.3.3.3")).status, 400);
  // Only keyed hashes are stored, never the address.
  const seen = db.raw.prepare("SELECT k FROM ask_seen").all() as Array<{ k: string }>;
  assert.ok(seen.length === 3 && seen.every((r) => /^[0-9a-f]{32}$/.test(r.k)));
});

test("directory listing pages: docs, privacy, support, and the app preview host", async () => {
  const docs = await (await worker.fetch(new Request(`${BASE}/docs`), env)).text();
  assert.match(docs, /search_articles/);
  assert.match(docs, /find_publishers/);
  assert.match(docs, /All tools are read-only/);
  assert.doesNotMatch(docs, /\$\{/, "no unfilled placeholders");
  assert.match(docs, /from \d+ sources/);
  const privacy = await (await worker.fetch(new Request(`${BASE}/privacy`), env)).text();
  for (const h of ["What we collect", "Who we share it with", "How long we keep it", "Contact"]) assert.ok(privacy.includes(h), h);
  assert.match(privacy, /90 days/);
  const support = await worker.fetch(new Request(`${BASE}/support/`), env);
  assert.equal(support.status, 200);
  const preview = await worker.fetch(new Request(`${BASE}/preview?tool=find_publishers&server=/mcp`), env);
  const html = await preview.text();
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(m[1]), "preview script parses");
  assert.equal((await worker.fetch(new Request(`${BASE}/preview?server=https://evil.example/mcp`), env)).status, 400);
});

test("every tool carries a title and a read-only flag", async () => {
  for (const path of ["/mcp", "/s/texas-tribune/mcp"]) {
    const res = await worker.fetch(new Request(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }), env);
    const { result } = (await res.json()) as { result: { tools: Array<{ name: string; title?: string; annotations?: { title?: string; readOnlyHint?: boolean } }> } };
    assert.ok(result.tools.length >= 4);
    for (const t of result.tools) {
      assert.ok(t.title && t.annotations?.title, `${t.name} has a title`);
      assert.equal(t.annotations?.readOnlyHint, true, `${t.name} is read-only`);
    }
  }
});
