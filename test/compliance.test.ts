import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { checkAnswer, longestCommonRun } from "../src/compliance.js";
import { parseConfig } from "../src/config-schema.js";
import type { ArticleView } from "../src/policy.js";

const view: ArticleView = {
  id: "a1",
  headline: "City council approves new budget",
  byline: "By Ana Ruiz",
  published: "2026-12-01T00:00:00Z",
  topics: ["Local"],
  summary: "The council voted 7 to 2 on Tuesday night to approve a budget that raises spending on parks.",
  link: "https://connector.example.com/r?a=a1",
  canonicalUrl: "https://www.example.com/budget",
  readerTier: "subscriber",
  body: {
    access: "excerpt",
    paragraphs: ["The council voted 7 to 2 on Tuesday night to approve a budget that raises spending on parks and cuts the road repair fund by a third."],
    words: 28,
    truncated: true,
  },
  attribution: { outlet: "The Example Gazette", creditLine: "By Ana Ruiz, The Example Gazette", link: "https://connector.example.com/r?a=a1", maxQuoteWords: 10, rules: [] },
  publisher: { name: "The Example Gazette", homepage: "https://www.example.com/", brandColor: "#111111" },
};

test("longestCommonRun counts consecutive shared words", () => {
  assert.equal(longestCommonRun("the cat sat on the mat", "a cat sat on a mat"), 3);
  assert.equal(longestCommonRun("nothing shared", "at all here"), 0);
});

test("a credited, linked paraphrase passes", () => {
  const r = checkAnswer(
    "According to The Example Gazette, the council passed a budget that boosts parks money and trims road repairs (https://www.example.com/budget).",
    view,
  );
  assert.equal(r.passed, true);
});

test("a long verbatim copy without a link fails", () => {
  const r = checkAnswer(
    "The Example Gazette reports: the council voted 7 to 2 on Tuesday night to approve a budget that raises spending on parks.",
    view,
  );
  assert.equal(r.withinQuoteLimit, false);
  assert.equal(r.linksBack, false);
  assert.equal(r.passed, false);
});

test("every example config is valid", () => {
  for (const f of ["publisher.config.json", ...readdirSync("examples").map((n) => `examples/${n}`)]) {
    assert.doesNotThrow(() => parseConfig(JSON.parse(readFileSync(f, "utf8"))), f);
  }
});

test("every ready source is valid, listed once, and carries its license terms", () => {
  const catalog = JSON.parse(readFileSync("sources/catalog.json", "utf8")) as {
    sources: Array<{ id: string; kind: string; license: string; licenseUrl: string; termsUrl: string; conditions: string[]; limits: string; checked: string; config: string }>;
  };
  const files = readdirSync("sources").filter((n) => n.endsWith(".config.json"));
  assert.deepEqual(catalog.sources.map((s) => s.config).sort(), files.sort(), "each config file has exactly one catalog entry");
  const ids = new Set<string>();
  for (const s of catalog.sources) {
    assert.ok(!ids.has(s.id), `duplicate id ${s.id}`);
    ids.add(s.id);
    const cfg = parseConfig(JSON.parse(readFileSync(`sources/${s.config}`, "utf8")));
    assert.equal(cfg.publisher.id, s.id);
    assert.ok(["news", "public-markets"].includes(s.kind), `${s.id} kind`);
    assert.match(s.termsUrl, /^https:\/\//, `${s.id} terms page`);
    assert.ok(s.conditions.length > 0 && s.limits && s.checked, `${s.id} conditions`);
    assert.equal(cfg.attribution.license?.name, s.license, `${s.id} license in config matches catalog`);
    assert.equal(cfg.attribution.requireLink, true, `${s.id} must link back`);
    // Sources whose terms forbid paywalls get the same access for every reader.
    assert.equal(cfg.entitlements.type, "open", `${s.id} is open to every reader`);
    for (const url of cfg.source.type === "rss" ? cfg.source.feeds : []) assert.match(url, /^https:\/\//, `${s.id} feed`);
  }
});

test("license limits are enforced where the terms set them", () => {
  const load = (id: string) => parseConfig(JSON.parse(readFileSync(`sources/${id}.config.json`, "utf8")));
  // KFF Health News: no shortening without permission, so no body text at all.
  assert.equal(load("kff-health-news").access.licenseCap?.body, "none");
  // BIS: extracts only, never more than 400 words.
  const bis = load("bis").access.licenseCap!;
  assert.equal(bis.body, "excerpt");
  assert.ok(bis.maxWords <= 400);
  // ECB: headlines only (interviews and authored papers need separate permission).
  assert.equal(load("ecb").access.licenseCap?.body, "none");
  // No-derivatives licenses carry a no-edit rule unless the publisher allows edits (Stateline does).
  for (const id of ["mongabay", "kff-health-news", "chalkbeat"]) {
    assert.ok(load(id).attribution.rules.some((r) => /Do not edit/.test(r)), `${id} no-edit rule`);
  }
});

test("Texas Tribune: full text only for its own staff stories, not partners or unsigned items", async () => {
  const { RssAdapter } = await import("../src/adapters/rss.js");
  const cfg = parseConfig(JSON.parse(readFileSync("sources/texas-tribune.config.json", "utf8")));
  assert.equal(cfg.source.type, "rss");
  const src = cfg.source as Extract<typeof cfg.source, { type: "rss" }>;
  // Like the real feed: bylines and summaries only, no full text.
  const item = (author: string, n: number) =>
    `<item><title>T${n}</title><link>https://feeds.texastribune.org/link/1/${n}/x</link>${author ? `<dc:creator><![CDATA[${author}]]></dc:creator>` : ""}<pubDate>Mon, 14 Dec 2026 1${n}:00:00 +0000</pubDate><description><![CDATA[<p>Summary ${n}</p>]]></description><guid isPermaLink="false">https://www.texastribune.org/?p=${n}</guid></item>`;
  const xml = `<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>${[
    item("Jayme Lozano Carver", 1),
    item("By Martha Pskowski, Inside Climate News", 2),
    item("By Sam Shaw The Waco Bridge", 3),
    item("", 4),
    item("Joshua Fechter", 5),
  ].join("")}</channel></rss>`;
  const body =
    '<p><em><a href="https://www.texastribune.org/newsletters/">Subscribe to The Y\u2019all</a> a weekly dispatch.</em></p><hr>' +
    '<div class="wp-block-custom-everlit-iframe-embed"><iframe src="https://everlit.audio/x"></iframe></div><style>.x{}</style>' +
    '<div class="everlit-disclaimer"><div>Audio recording is automated for accessibility.</div></div>' +
    '<p class="wp-block-paragraph">LUBBOCK \u2014 Lede.</p><p></p><h2 class="wp-block-heading">Section</h2><p>Second.</p><p><!-- /wp:post-content --></p>';
  const asked: string[] = [];
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    if (url.startsWith("https://feeds.texastribune.org/")) return new Response(xml);
    if (url.includes("/posts/1?")) return Response.json({ content: { rendered: body } });
    return new Response("nope", { status: 500 });
  }) as typeof fetch;
  const adapter = new RssAdapter({ ...src, fetch: fakeFetch });
  const byId = Object.fromEntries((await adapter.list()).map((a) => [a.headline, a]));
  assert.deepEqual(byId.T1.paragraphs, ["LUBBOCK \u2014 Lede.", "Section", "Second."], "staff story gets the full text, without the promo or the audio player");
  assert.equal(byId.T5.paragraphs.length, 0, "a staff story whose text can't be fetched gets no body");
  for (const h of ["T2", "T3", "T4"]) {
    assert.equal(byId[h].paragraphs.length, 0, `${h} has no body`);
    assert.ok(byId[h].summary.startsWith("Summary"), `${h} keeps its summary`);
  }
  assert.ok(!asked.some((u) => /\/posts\/(2|3|4)\?/.test(u)), "partner and unsigned stories are never fetched");
  assert.deepEqual(byId.T2.authors, ["Martha Pskowski, Inside Climate News"], "leading By is dropped");
  assert.equal(cfg.access.licenseCap?.body, "full");
});
