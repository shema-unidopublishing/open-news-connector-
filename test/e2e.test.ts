/**
 * End to end: a real HTTP server and the official MCP TypeScript client,
 * which speaks Streamable HTTP the same way Claude's and ChatGPT's remote
 * connector clients do.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp } from "../src/app.js";
import { startNodeServer } from "../src/node.js";
import { CARD_URI } from "../src/ui/card.js";
import { fakeFetch, testConfig } from "./helpers.js";

let server: Server;
let base: string;
const app = createApp(testConfig(), { env: { LINK_SIGNING_SECRET: "e2e-secret" }, fetch: fakeFetch().fetch, meter: undefined });

before(async () => {
  server = await startNodeServer(app.handle, 0);
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});
after(() => server.close());

async function connect(query = "", headers: Record<string, string> = {}) {
  const client = new Client({ name: "e2e-client", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp${query}`), { requestInit: { headers } }));
  return client;
}

type Hit = { id: string; headline: string; link: string; access: string };
type View = {
  headline: string;
  link: string;
  body: { access: string; words: number; paragraphs: string[] };
  paywall?: { subscribeUrl: string };
  attribution: { creditLine: string; maxQuoteWords: number };
};

test("initialize advertises tools, instructions and the article card", async () => {
  const client = await connect();
  assert.match(client.getInstructions() ?? "", /Example Gazette/);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["daily_brief", "get_article", "search_articles"]);
  const get = tools.find((t) => t.name === "get_article")!;
  assert.equal((get._meta as { ui: { resourceUri: string } }).ui.resourceUri, CARD_URI);
  assert.equal(get.annotations?.readOnlyHint, true);
  const card = await client.readResource({ uri: CARD_URI });
  assert.equal(card.contents[0].mimeType, "text/html;profile=mcp-app");
  assert.match(String((card.contents[0] as { text: string }).text), /ui\/initialize/);
  await client.close();
});

test("anonymous reader: search works, the article is behind the paywall, credit and link come back", async () => {
  const client = await connect();
  const res = await client.callTool({ name: "search_articles", arguments: { query: "water rates" } });
  const hits = (res.structuredContent as { results: Hit[] }).results;
  assert.equal(hits[0].headline, "Water Rates Rise & Residents Push Back");
  assert.equal(hits[0].access, "headline-and-summary");
  assert.ok(hits[0].link.startsWith(`${base}/r?`), "links go through the click tracker");

  const art = await client.callTool({ name: "get_article", arguments: { id: hits[0].id } });
  const view = art.structuredContent as View;
  assert.equal(view.body.access, "none");
  assert.ok(view.paywall);
  assert.equal(view.attribution.maxQuoteWords, 25);
  const text = (art.content as Array<{ text: string }>)[0].text;
  assert.match(text, /Paywall: Subscribe to Example Gazette/);
  assert.match(text, /Credit it as: "By Ana Ruiz and Ben Cole, Example Gazette/);
  await client.close();
});

test("subscriber (demo key in the URL, as a Claude custom connector would use) gets the licensed excerpt", async () => {
  const client = await connect("?key=test-subscriber-key");
  const res = await client.callTool({ name: "search_articles", arguments: { query: "hospital" } });
  const hit = (res.structuredContent as { results: Hit[] }).results[0];
  assert.equal(hit.access, "excerpt");
  const view = (await client.callTool({ name: "get_article", arguments: { id: hit.id } })).structuredContent as View;
  assert.equal(view.body.access, "excerpt");
  assert.ok(view.body.words > 0 && view.body.words <= 250);
  assert.equal(view.paywall, undefined);
  assert.equal(view.attribution.maxQuoteWords, 75);
  await client.close();
});

test("subscriber via OAuth-style bearer header works too", async () => {
  const client = await connect("", { authorization: "Bearer test-subscriber-key" });
  const res = await client.callTool({ name: "search_articles", arguments: {} });
  assert.equal((res.structuredContent as { readerTier: string }).readerTier, "subscriber");
  await client.close();
});

test("unknown article ids return a tool error, not a crash", async () => {
  const client = await connect();
  const res = await client.callTool({ name: "get_article", arguments: { id: "does-not-exist" } });
  assert.equal(res.isError, true);
  await client.close();
});

test("click-through redirect records the click; forged links are refused; stats add up", async () => {
  const client = await connect();
  const hits = (await client.callTool({ name: "search_articles", arguments: { query: "wildfire" } })).structuredContent as { results: Hit[] };
  const view = (await client.callTool({ name: "get_article", arguments: { id: hits.results[0].id } })).structuredContent as View;
  await client.close();

  const go = await fetch(view.link, { redirect: "manual" });
  assert.equal(go.status, 302);
  assert.equal(go.headers.get("location"), "https://www.example-gazette.org/article/wildfire-insurance");
  const sub = await fetch(view.paywall!.subscribeUrl, { redirect: "manual" });
  assert.equal(sub.headers.get("location"), "https://www.example-gazette.org/subscribe");

  const forged = new URL(view.link);
  forged.searchParams.set("u", "https://www.example-gazette.org.evil.com/");
  assert.equal((await fetch(forged, { redirect: "manual" })).status, 400);

  const stats = (await (await fetch(`${base}/stats`)).json()) as { totals: Record<string, number>; byTier: Record<string, number> };
  assert.ok(stats.totals.search >= 4);
  assert.ok(stats.totals.article >= 3);
  assert.ok(stats.totals.paywall >= 2);
  assert.equal(stats.totals.click, 2);
  assert.ok(stats.byTier.subscriber >= 2);
});

test("health and CORS preflight", async () => {
  const health = (await (await fetch(`${base}/health`)).json()) as { ok: boolean; articles: number };
  assert.deepEqual([health.ok, health.articles], [true, 4]);
  const pre = await fetch(`${base}/mcp`, { method: "OPTIONS", headers: { origin: "https://claude.ai", "access-control-request-method": "POST" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "*");
});

type BriefOut = { title: string; fellBackToLatest: boolean; maxQuoteWords: number; sections: Array<{ title: string; stories: Hit[] }> };

test("daily_brief groups the latest stories with links and writing rules", async () => {
  const client = await connect();
  const res = await client.callTool({ name: "daily_brief", arguments: { sinceHours: 168 } });
  const brief = res.structuredContent as unknown as BriefOut;
  assert.equal(brief.title, "The Example Gazette Daily Brief");
  const all = brief.sections.flatMap((s) => s.stories);
  assert.ok(all.length >= 3);
  for (const h of all) assert.match(h.link, /\/r\?/);
  const text = (res.content as Array<{ text: string }>)[0].text;
  assert.match(text, /How to write this brief/);
  assert.match(text, /Quote at most \d+ consecutive words/);
});

test("daily_brief with format synthesis asks for threads, not a list", async () => {
  const client = await connect();
  const res = await client.callTool({ name: "daily_brief", arguments: { sinceHours: 168, format: "synthesis" } });
  const brief = res.structuredContent as unknown as BriefOut;
  assert.equal(brief.title, "Today in Example Gazette: the big picture");
  const text = (res.content as Array<{ text: string }>)[0].text;
  assert.match(text, /How to write this synthesis/);
  assert.match(text, /Don't list the stories one by one/);
  assert.match(text, /Quote at most \d+ consecutive words/);
  const bad = await client.callTool({ name: "daily_brief", arguments: { format: "essay" } }).catch((e: Error) => e);
  assert.ok(bad instanceof Error || (bad as { isError?: boolean }).isError);
});

test("daily synthesis and daily brief are offered as prompts the reader can pick", async () => {
  const client = await connect();
  const { prompts } = await client.listPrompts();
  assert.deepEqual(prompts.map((p) => p.name), ["daily_synthesis", "daily_brief"]);
  const syn = await client.getPrompt({ name: "daily_synthesis", arguments: {} });
  const synText = (syn.messages[0].content as { text: string }).text;
  assert.match(synText, /daily_brief tool with format "synthesis"/);
  assert.match(synText, /threads that connect/);
  const got = await client.getPrompt({ name: "daily_brief", arguments: { topic: "Health Care" } });
  const msg = got.messages[0].content as { type: string; text: string };
  assert.match(msg.text, /daily_brief tool with topic "Health Care"/);
});
