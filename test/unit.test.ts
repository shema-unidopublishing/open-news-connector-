import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFeed, RssAdapter } from "../src/adapters/rss.js";
import { effectiveRule } from "../src/config.js";
import { parseConfig } from "../src/config-schema.js";
import { EntitlementService } from "../src/entitlements.js";
import { LinkSigner } from "../src/links.js";
import { Policy } from "../src/policy.js";
import { search } from "../src/search.js";
import { countWords, htmlToParagraphs, takeWords } from "../src/text.js";
import { fakeFetch, feedXml, ITEMS_PAGE_1, paragraph, testConfig } from "./helpers.js";

const opts = { bodyField: "content" as const, summaryField: "firstParagraph" as const, allowedHosts: ["example-gazette.org"] };

test("parses RSS items: bylines, topics, verbatim paragraphs, entity decoding, next page", () => {
  const { articles, next } = parseFeed(feedXml(ITEMS_PAGE_1, "https://www.example-gazette.org/feed/page/2"), opts);
  assert.equal(next, "https://www.example-gazette.org/feed/page/2");
  assert.equal(articles.length, 3, "the off-site item is dropped");
  const a = articles[0];
  assert.equal(a.headline, "Water Rates Rise & Residents Push Back");
  assert.deepEqual(a.authors, ["Ana Ruiz", "Ben Cole"]);
  assert.deepEqual(a.topics, ["Local Government", "Utilities"]);
  assert.equal(a.published, "2026-12-11T10:00:00.000Z");
  assert.equal(a.paragraphs.length, 12);
  assert.equal(a.paragraphs[0], paragraph(1));
  assert.ok(!a.paragraphs.join(" ").includes("caption"), "figure captions are not body text");
  assert.equal(a.summary, paragraph(1));
});

test("parses Atom feeds", () => {
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>X</title>
  <entry><title>Atom &amp; Eve</title><link rel="alternate" href="https://example-gazette.org/a"/><id>tag:1</id>
  <author><name>Sam Lee</name></author><published>2026-12-01T00:00:00Z</published><summary>Short dek.</summary>
  <content type="html">&lt;p&gt;One.&lt;/p&gt;&lt;p&gt;Two.&lt;/p&gt;</content><category term="Science"/></entry></feed>`;
  const { articles } = parseFeed(xml, { ...opts, summaryField: "description" });
  assert.equal(articles.length, 1);
  assert.equal(articles[0].headline, "Atom & Eve");
  assert.deepEqual(articles[0].authors, ["Sam Lee"]);
  assert.deepEqual(articles[0].paragraphs, ["One.", "Two."]);
  assert.equal(articles[0].summary, "Short dek.");
  assert.deepEqual(articles[0].topics, ["Science"]);
});

test("RSS adapter follows pagination, dedupes, caches, and serves stale data if the feed fails", async () => {
  let now = 0;
  let fail = false;
  const base = fakeFetch((url) => (fail ? Promise.resolve(new Response("down", { status: 503 })) : undefined));
  const adapter = new RssAdapter({ feeds: ["https://www.example-gazette.org/feed"], maxPages: 3, ...opts, cacheSeconds: 60, userAgent: "t", fetch: base.fetch, now: () => now });
  const first = await adapter.list();
  assert.equal(first.length, 4);
  assert.equal(base.calls.length, 2);
  await adapter.list();
  assert.equal(base.calls.length, 2, "second call is served from cache");
  now = 61_000;
  fail = true;
  const stale = await adapter.list();
  assert.equal(stale.length, 4, "stale cache served when the feed is down");
});

test("htmlToParagraphs and takeWords keep text verbatim and stop at the word budget", () => {
  const paras = htmlToParagraphs("<p>Hello <b>world</b>.</p><p>Second &ldquo;para&rdquo;.</p><script>x()</script>");
  assert.deepEqual(paras, ["Hello world.", "Second “para”."]);
  const long = [paragraph(1), paragraph(2), paragraph(3)];
  const taken = takeWords(long, 60);
  assert.equal(taken.truncated, true);
  assert.equal(taken.paragraphs[0], long[0]);
  assert.ok(taken.paragraphs[1].endsWith("…"));
  assert.ok(taken.words <= 60);
});

test("config: license cap lowers every tier, and bad configs fail loudly", () => {
  const cfg = testConfig();
  assert.deepEqual(effectiveRule(cfg, "subscriber"), { body: "excerpt", maxWords: 250, maxQuoteWords: 75 });
  assert.deepEqual(effectiveRule(cfg, "anonymous"), { body: "none", maxWords: 0, maxQuoteWords: 25 });
  assert.throws(() => parseConfig({ publisher: { id: "Bad Id" } }), /Invalid publisher config/);
});

test("search ranks by headline match and filters by topic", async () => {
  const { articles } = parseFeed(feedXml(ITEMS_PAGE_1), opts);
  const hits = search(articles, { query: "hospital billing", limit: 5, now: Date.parse("2026-12-12") });
  assert.equal(hits[0].headline, "How a Hospital Billing Code Cost Patients Millions");
  const health = search(articles, { topic: "health", limit: 5 });
  assert.deepEqual(health.map((a) => a.headline).sort(), ["How a Hospital Billing Code Cost Patients Millions", "School Air Filters Sat Unused for Two Years"]);
  assert.equal(search(articles, { query: "zebra", limit: 5 }).length, 0);
  assert.equal(search(articles, { query: "Ana Ruiz", limit: 5 })[0].headline, "Water Rates Rise & Residents Push Back");
});

test("policy: anonymous readers get no body and a paywall; subscribers get a capped verbatim excerpt", async () => {
  const cfg = testConfig();
  const { articles } = parseFeed(feedXml(ITEMS_PAGE_1), opts);
  const policy = new Policy(cfg);
  const anon = await policy.articleView(articles[0], { tier: "anonymous", readerHash: "anonymous", via: "t" });
  assert.equal(anon.body.access, "none");
  assert.equal(anon.body.paragraphs.length, 0);
  assert.ok(anon.paywall);
  assert.equal(anon.attribution.maxQuoteWords, 25);
  assert.equal(anon.attribution.creditLine, "By Ana Ruiz and Ben Cole, Example Gazette. Originally published by Example Gazette.");

  const sub = await policy.articleView(articles[0], { tier: "subscriber", readerHash: "r_1", via: "t" });
  assert.equal(sub.body.access, "excerpt");
  assert.ok(sub.body.words <= 250);
  assert.equal(countWords(sub.body.paragraphs.join(" ")), sub.body.words);
  assert.equal(sub.body.paragraphs[0], articles[0].paragraphs[0]);
  assert.equal(sub.paywall, undefined, "no paywall for subscribers");

  const short = await policy.articleView(articles[2], { tier: "subscriber", readerHash: "r_1", via: "t" });
  assert.equal(short.body.truncated, false, "a short article fits under the cap");
});

test("policy: a publisher without a license cap gives subscribers the full text", async () => {
  const base = testConfig();
  const cfg = { ...base, access: { ...base.access, licenseCap: undefined } };
  const { articles } = parseFeed(feedXml(ITEMS_PAGE_1), opts);
  const view = await new Policy(cfg).articleView(articles[0], { tier: "subscriber", readerHash: "r", via: "t" });
  assert.equal(view.body.access, "full");
  assert.equal(view.body.paragraphs.length, 12);
});

test("entitlements: demo keys", async () => {
  const svc = new EntitlementService({ type: "demo-keys", keys: { "test-subscriber-key": "subscriber" } }, { env: {} });
  assert.equal((await svc.check(undefined)).tier, "anonymous");
  assert.equal((await svc.check("nope-nope-nope")).tier, "anonymous");
  const ok = await svc.check("test-subscriber-key");
  assert.equal(ok.tier, "subscriber");
  assert.match(ok.readerHash, /^r_[0-9a-f]{16}$/);
});

test("entitlements: webhook is signed, cached, and fails closed", async () => {
  let calls = 0;
  let down = false;
  const secret = "shh-test-secret";
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    calls++;
    if (down) throw new Error("network");
    const body = String(init?.body);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const sig = Uint8Array.from((init?.headers as Record<string, string>)["x-signature"].match(/../g)!.map((h) => parseInt(h, 16)));
    const valid = await crypto.subtle.verify("HMAC", key, sig, new TextEncoder().encode(body));
    if (!valid) return new Response("bad sig", { status: 401 });
    const { token } = JSON.parse(body);
    return Response.json({ entitled: token === "paid-reader", readerId: "user-42" });
  }) as unknown as typeof fetch;
  const svc = new EntitlementService(
    { type: "webhook", url: "https://publisher.example/entitlements", secretEnv: "WH", cacheSeconds: 300, timeoutMs: 1000 },
    { env: { WH: secret }, fetch: fetchImpl },
  );
  assert.equal((await svc.check("paid-reader")).tier, "subscriber");
  assert.equal((await svc.check("paid-reader")).tier, "subscriber");
  assert.equal(calls, 1, "cached");
  assert.equal((await svc.check("free-reader")).tier, "anonymous");
  down = true;
  const err = await svc.check("other-reader");
  assert.equal(err.tier, "anonymous");
  assert.equal(err.via, "webhook-error");
});

test("entitlements: JWT from the publisher's identity provider", async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1" };
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const sign = async (claims: Record<string, unknown>) => {
    const head = b64({ alg: "RS256", kid: "k1", typ: "JWT" });
    const body = b64(claims);
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
  };
  const fetchImpl = (async () => Response.json({ keys: [jwk] })) as unknown as typeof fetch;
  const svc = new EntitlementService(
    { type: "jwt", issuer: "https://id.example", audience: "news-mcp", jwksUrl: "https://id.example/jwks", claim: "entitlements", claimValue: "digital", authorizationServer: "https://id.example", signInRequired: false },
    { env: {}, fetch: fetchImpl },
  );
  const exp = Math.floor(Date.now() / 1000) + 600;
  assert.equal((await svc.check(await sign({ iss: "https://id.example", aud: "news-mcp", sub: "u1", exp, entitlements: ["digital"] }))).tier, "subscriber");
  assert.equal((await svc.check(await sign({ iss: "https://id.example", aud: "news-mcp", sub: "u1", exp, entitlements: [] }))).tier, "anonymous");
  assert.equal((await svc.check(await sign({ iss: "https://evil.example", aud: "news-mcp", sub: "u1", exp, entitlements: ["digital"] }))).via, "jwt-wrong-issuer-or-audience");
  assert.equal((await svc.check(await sign({ iss: "https://id.example", aud: "news-mcp", sub: "u1", exp: 1, entitlements: ["digital"] }))).via, "jwt-expired");
  const good = await sign({ iss: "https://id.example", aud: "news-mcp", sub: "u1", exp, entitlements: ["digital"] });
  const tampered = good.split(".").map((p, i) => (i === 1 ? b64({ iss: "https://id.example", aud: "news-mcp", sub: "u2", exp, entitlements: ["digital"] }) : p)).join(".");
  assert.equal((await svc.check(tampered)).via, "jwt-bad-signature");
});

test("links: signed redirects verify, and tampering or foreign hosts are rejected", async () => {
  const signer = new LinkSigner("https://conn.example", "secret", ["example-gazette.org"]);
  const link = await signer.tracked("abc", "article", "https://www.example-gazette.org/article/x");
  const params = new URL(link).searchParams;
  assert.deepEqual(await signer.verify(params), { articleId: "abc", target: "article", url: "https://www.example-gazette.org/article/x" });
  const tampered = new URLSearchParams(params);
  tampered.set("u", "https://www.example-gazette.org/article/y");
  assert.equal(await signer.verify(tampered), undefined);
  const foreign = await signer.tracked("abc", "article", "https://evil.example.com/");
  assert.equal(await signer.verify(new URL(foreign).searchParams), undefined);
});

import { selectBrief } from "../src/brief.js";

test("selectBrief fills sections by topic, falls back to latest, and caps the count", () => {
  const mk = (id: string, hoursAgo: number, topics: string[]) => ({
    id, headline: id, authors: [], url: `https://www.example.com/${id}`, summary: "", paragraphs: [], topics,
    published: new Date(Date.UTC(2026, 11, 14, 12) - hoursAgo * 3600_000).toISOString(),
  });
  const now = Date.UTC(2026, 11, 14, 12);
  const arts = [mk("a", 1, ["Health"]), mk("b", 2, ["Politics"]), mk("c", 3, ["Health"]), mk("d", 50, ["Politics"])];
  const cfg = { enabled: true, title: "The {outlet} Brief", synthesisTitle: "x", sinceHours: 24, maxStories: 3, sections: [{ title: "Health", topic: "health" }], style: "x" };
  const sel = selectBrief(arts, cfg, "Gazette", { now });
  assert.equal(sel.title, "The Gazette Brief");
  assert.equal(sel.fellBackToLatest, false);
  assert.deepEqual(sel.sections.map((s) => [s.title, s.articles.map((a) => a.id)]), [["Top stories", ["b"]], ["Health", ["a", "c"]]]);
  const old = selectBrief([mk("d", 50, ["Politics"])], cfg, "Gazette", { now });
  assert.equal(old.fellBackToLatest, true);
  assert.equal(old.sections[0].articles[0].id, "d");
});

test("RSS 1.0 (RDF) feeds, as central banks publish them, are read", () => {
  const xml = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel rdf:about="https://www.bank.example/feed"><title>Press</title><items><rdf:Seq><rdf:li rdf:resource="https://www.bank.example/press/1"/></rdf:Seq></items></channel>
  <item rdf:about="https://www.bank.example/press/1">
    <title>Policy rate held at 2.25%</title>
    <link>https://www.bank.example/press/1</link>
    <description>The Bank held its policy rate and said inflation is near target.</description>
    <dc:date>2026-12-09T10:00:00-05:00</dc:date>
  </item>
</rdf:RDF>`;
  const { articles } = parseFeed(xml, { bodyField: "description", summaryField: "description", allowedHosts: ["bank.example"] });
  assert.equal(articles.length, 1);
  assert.equal(articles[0].headline, "Policy rate held at 2.25%");
  assert.equal(articles[0].published, "2026-12-09T15:00:00.000Z");
  assert.match(articles[0].summary, /held its policy rate/);
});

test("the ask a reader sends a publisher is written as the reader, links to setup and has no dashes", async () => {
  const { askMessage, WAITLIST } = await import("../src/ui/publishers.js");
  const m = askMessage("Grist", "https://example.org");
  assert.match(m.subject, /Grist/);
  assert.match(m.body, /https:\/\/example\.org\/setup/);
  assert.doesNotMatch(m.body + m.subject, /[–—]| - /);
  for (const p of WAITLIST) {
    if (p.email || p.contactUrl) {
      assert.ok(p.source && p.homepage, `${p.id} contact needs its source page and homepage`);
    }
    if (!p.source || !p.homepage) continue;
    assert.match(p.source, /^https:\/\//);
    assert.match(p.homepage, /^https:\/\//);
    assert.equal(new URL(p.homepage).hostname.replace(/^www\./, "").split(".").slice(-2).join("."), new URL(p.source).hostname.replace(/^www\./, "").split(".").slice(-2).join("."), `${p.id} contact is on its own site`);
  }
});

test("firstParagraph summaries can skip a feed's promo line, and joined bylines split into people", () => {
  const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>T</title>
<item><title>A story</title><link>https://www.example.org/a</link><guid>a1</guid><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate>
<dc:creator>Ann Lee and Bo Park</dc:creator><dc:creator>Bo Park</dc:creator>
<content:encoded><![CDATA[<p>Did you know search engines are changing the news? Click here.</p><p>The real first paragraph.</p>]]></content:encoded></item></channel></rss>`;
  const { articles } = parseFeed(xml, { bodyField: "content", summaryField: "firstParagraph", allowedHosts: ["example.org"], summarySkipPattern: "^Did you know search engines" });
  assert.equal(articles[0].summary, "The real first paragraph.");
  assert.deepEqual(articles[0].authors, ["Ann Lee", "Bo Park"]);
});

test("parseFeed upgrades http links only when asked, and still checks the host", () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>Release</title><description></description><link>http://www.example.org/r.htm</link><guid>http://www.example.org/r.htm</guid><pubDate>Mon, 14 Dec 2026 10:00:00 +0900</pubDate></item>
<item><title>Elsewhere</title><link>http://imes.example.org/x.htm</link><pubDate>Mon, 14 Dec 2026 10:00:00 +0900</pubDate></item></channel></rss>`;
  const base = { bodyField: "description" as const, summaryField: "description" as const, allowedHosts: ["www.example.org"] };
  assert.equal(parseFeed(xml, base).articles.length, 0);
  const { articles } = parseFeed(xml, { ...base, upgradeHttpLinks: true });
  assert.equal(articles.length, 1);
  assert.equal(articles[0].url, "https://www.example.org/r.htm");
  assert.equal(articles[0].summary, "");
});
