import { test } from "node:test";
import assert from "node:assert/strict";
import { baseDomain, fetchLogo, iconCandidates, initials, serveLogo } from "../src/logos.js";
import { formPage } from "../src/setup/pages.js";

test("baseDomain keeps the organization's own domain", () => {
  assert.equal(baseDomain("www.bls.gov"), "bls.gov");
  assert.equal(baseDomain("news.mongabay.com"), "mongabay.com");
  assert.equal(baseDomain("www.rba.gov.au"), "rba.gov.au");
  assert.equal(baseDomain("www.ecb.europa.eu"), "ecb.europa.eu");
  assert.equal(baseDomain("substack.com"), "substack.com");
});

test("iconCandidates prefers apple-touch-icon, then larger icons, then /favicon.ico", () => {
  const html = `<link rel="icon" href="/f16.png" sizes="16x16"><link rel='apple-touch-icon' href="https://cdn.example.com/a.png"><link href="/f192.png" rel="icon" sizes="192x192"><link rel="stylesheet" href="/x.css">`;
  assert.deepEqual(iconCandidates(html, "https://www.example.com/"), [
    "https://cdn.example.com/a.png",
    "https://www.example.com/f192.png",
    "https://www.example.com/f16.png",
    "https://www.example.com/favicon.ico",
  ]);
});

function fakeFetch(routes: Record<string, { status?: number; type: string; body: string }>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const u = String(input instanceof Request ? input.url : input);
    const r = routes[u];
    if (!r) return new Response("nope", { status: 404 });
    return new Response(r.body, { status: r.status ?? 200, headers: { "content-type": r.type } });
  }) as typeof fetch;
}

const PNG = "\x89PNG\r\n\x1a\n" + "x".repeat(64);

test("fetchLogo uses only icons on the organization's own domain and only images", async () => {
  const f = fakeFetch({
    "https://www.example.org/": { type: "text/html", body: `<link rel="apple-touch-icon" href="https://evil.test/a.png"><link rel="icon" href="https://img.example.org/notimage" sizes="64x64"><link rel="icon" href="/ok.png" sizes="32x32">` },
    "https://evil.test/a.png": { type: "image/png", body: PNG },
    "https://img.example.org/notimage": { type: "text/html", body: "<html>" },
    "https://www.example.org/ok.png": { type: "image/png", body: PNG },
  });
  const logo = await fetchLogo("https://www.example.org/", f);
  assert.equal(logo?.source, "https://www.example.org/ok.png");
  assert.equal(logo?.type, "image/png");
  assert.equal(await fetchLogo("https://nothing.example.net/", fakeFetch({})), undefined);
});

test("serveLogo serves known ids with a safe content policy and 404s the rest", async () => {
  const f = fakeFetch({
    "https://www.example.org/": { type: "text/html", body: `<link rel="icon" href="/i.svg" type="image/svg+xml">` },
    "https://www.example.org/i.svg": { type: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>` },
  });
  const sites = new Map([["ex", "https://www.example.org/"]]);
  const res = (await serveLogo(new Request("https://h.test/logo/ex"), sites, f))!;
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-logo-source"), "https://www.example.org/i.svg");
  assert.match(res.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.equal((await serveLogo(new Request("https://h.test/logo/unknown"), sites, f))!.status, 404);
  assert.equal(await serveLogo(new Request("https://h.test/other"), sites, f), undefined);
});

test("initials", () => {
  assert.equal(initials("Federal Reserve Board"), "FR");
  assert.equal(initials("Bank of Canada"), "BC");
  assert.equal(initials("SEC"), "SEC");
  assert.equal(initials("beehiiv"), "B");
});

test("setup form offers login providers as tiles with logos", () => {
  const html = formPage({ vendor: "ghost" });
  for (const v of ["none", "open", "auth0", "okta", "piano", "ghost", "beehiiv", "substack"]) assert.match(html, new RegExp(`name="vendor" value="${v}"`));
  assert.match(html, /value="ghost" checked/);
  assert.match(html, /src="\/logo\/okta"/);
  assert.doesNotMatch(html, /<select id="vendor"/);
});
