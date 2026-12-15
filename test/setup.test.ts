/** Hosted setup: the form, stored keys, the per-publisher connector, and deleting it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "../src/config-schema.js";
import { buildSetup, paidEmailsFromExport, SetupError } from "../src/setup/build.js";
import { createSetupService } from "../src/setup/handler.js";
import { fakeFetch } from "./helpers.js";
import { exchange, hiddenValue, mcpCall, sqliteD1, startAuth } from "./signin-helpers.js";

const MASTER = "test-master-key-that-is-long-enough-1234567890";
const GHOST_KEY = "0123456789abcdef01234567:" + "cd".repeat(32);

function base(extra: Record<string, string> = {}): Record<string, string> {
  return {
    confirm: "yes",
    name: "Example Gazette",
    homepage: "https://www.example-gazette.org/",
    feed: "https://www.example-gazette.org/feed",
    description: "A fictional local newsroom used in tests.",
    ...extra,
  };
}
const asForm = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

test("the form builds a valid config for every login option", () => {
  const cases: Record<string, Record<string, string>> = {
    none: {},
    open: {},
    auth0: { idpDomain: "example.us.auth0.com", clientId: "cid", clientSecret: "auth0-secret-value-xyz", claim: "https://example.com/subscriber" },
    okta: { idpDomain: "https://example.okta.com/", clientId: "cid", clientSecret: "auth0-secret-value-xyz", claimValue: "Subscribers" },
    piano: { pianoRegion: "eu", pianoAid: "AID12345", pianoClientSecret: "piano-client-secret-xyz", pianoApiToken: "piano-api-token-xyz", pianoRid: "RPREM" },
    ghost: { ghostUrl: "https://example.ghost.io", ghostKey: GHOST_KEY, resendKey: "re_123456789", fromEmail: "Gazette <signin@example-gazette.org>" },
    beehiiv: { beehiivPub: "pub_abc-123", beehiivKey: "beehiiv-key-value-xyz", beehiivTiers: "Gold, Silver", resendKey: "re_123456789", fromEmail: "signin@example-gazette.org" },
    substack: { resendKey: "re_123456789", fromEmail: "signin@example-gazette.org" },
  };
  for (const [vendor, extra] of Object.entries(cases)) {
    const d = buildSetup(asForm(base({ vendor, signInRequired: "yes", ...extra })), "example-gazette-abc12", vendor === "substack" ? "email\na@b.co\nB@B.co\n" : undefined);
    const parsed = parseConfig(JSON.parse(JSON.stringify(d.config)));
    assert.equal(parsed.publisher.id, "example-gazette-abc12", vendor);
    assert.deepEqual(parsed.source.allowedHosts, ["example-gazette.org"]);
    // Keys go to the secrets bag, never into the config.
    for (const v of Object.values(d.secrets)) assert.ok(!JSON.stringify(d.config).includes(v), `${vendor} leaked a key into config`);
  }
  const okta = buildSetup(asForm(base({ vendor: "okta", ...cases.okta })), "s", undefined).config.entitlements as { identity: { issuer: string } };
  assert.equal(okta.identity.issuer, "https://example.okta.com");
  const piano = buildSetup(asForm(base({ vendor: "piano", ...cases.piano })), "s").config.entitlements as { identity: { apiBase: string } };
  assert.equal(piano.identity.apiBase, "https://api-eu.piano.io");
  const sub = buildSetup(asForm(base({ vendor: "substack", ...cases.substack })), "s", "Email,Plan\na@b.co,paid\nB@B.co,paid\n");
  assert.deepEqual(sub.subscriberEmails, ["a@b.co", "b@b.co"]);
});

test("the form catches common mistakes with plain messages", () => {
  const bad = (o: Record<string, string>, field: string) => {
    try {
      buildSetup(asForm(o), "s");
      assert.fail("expected an error");
    } catch (e) {
      assert.ok(e instanceof SetupError);
      assert.equal(e.field, field);
    }
  };
  bad({ ...base(), confirm: "" }, "confirm");
  bad(base({ feed: "http://example.com/feed" }), "feed");
  bad(base({ homepage: "https://news.unidopublishing.com/" }), "homepage");
  bad(base({ vendor: "ghost", ghostUrl: "https://x.ghost.io", ghostKey: "not-a-key", resendKey: "re_123456789", fromEmail: "a@b.co" }), "ghostKey");
  bad(base({ vendor: "beehiiv", beehiivPub: "123", beehiivKey: "k", resendKey: "re_123456789", fromEmail: "a@b.co" }), "beehiivPub");
  bad(base({ vendor: "substack", resendKey: "re_123456789", fromEmail: "a@b.co" }), "subscriberFile");
  bad(base({ brandColor: "red" }), "brandColor");
  bad(base({ vendor: "magic" }), "vendor");
});

function service(extraFetch?: Parameters<typeof fakeFetch>[0]) {
  const db = sqliteD1();
  const { fetch: f } = fakeFetch(extraFetch);
  return { db, svc: createSetupService({ db, master: MASTER, fetch: f }) };
}
const post = (svc: ReturnType<typeof createSetupService>, form: FormData) => svc.handle(new Request("https://news.example/setup", { method: "POST", body: form, headers: { "cf-connecting-ip": "203.0.113.9" } }));

test("making a setup gives a working connector link, and keys stay encrypted and unseen", async () => {
  const { db, svc } = service();
  const form = await (await svc.handle(new Request("https://news.example/setup")))!.text();
  assert.match(form, /This is a demo/);
  assert.match(form, /Make my connector/);

  const res = (await post(svc, asForm(base({ vendor: "ghost", ghostUrl: "https://example.ghost.io", ghostKey: GHOST_KEY, resendKey: "re_supersecret99", fromEmail: "signin@example-gazette.org" }))))!;
  const page = await res.text();
  assert.equal(res.status, 200, page);
  const slug = /\/c\/([a-z0-9-]+)\/mcp/.exec(page)![1];
  assert.match(slug, /^example-gazette-/);
  assert.doesNotMatch(page, /supersecret99/);
  assert.doesNotMatch(page, /cdcdcdcd/);
  assert.match(page, /Saved and encrypted: Ghost Admin API key, Resend API key/);

  const row = db.raw.prepare("SELECT * FROM setups").get() as Record<string, string>;
  assert.doesNotMatch(JSON.stringify(row), /supersecret99|cdcdcdcd/);

  const meta = await (await svc.handle(new Request(`https://news.example/.well-known/oauth-authorization-server/c/${slug}`)))!.json();
  assert.equal((meta as { issuer: string }).issuer, `https://news.example/c/${slug}`);
  const prm = await (await svc.handle(new Request(`https://news.example/.well-known/oauth-protected-resource/c/${slug}/mcp`)))!.json();
  assert.equal((prm as { resource: string }).resource, `https://news.example/c/${slug}/mcp`);

  const search = await mcpCall(async (r) => (await svc.handle(r))!, `https://news.example/c/${slug}/mcp`, "search_articles", { query: "water" });
  assert.equal(search.status, 200);
  const results = (search.body as { result: { structuredContent: { results: unknown[] } } }).result.structuredContent.results;
  assert.ok(results.length > 0);

  const manage = /setup\/manage#([a-z0-9-]+)\.([A-Za-z0-9_-]+)/.exec(page)!;
  const wrong = (await svc.handle(new Request("https://news.example/setup/delete", { method: "POST", body: new URLSearchParams({ slug, token: "nope" }) })))!;
  assert.equal(wrong.status, 400);
  const del = (await svc.handle(new Request("https://news.example/setup/delete", { method: "POST", body: new URLSearchParams({ slug: manage[1], token: manage[2] }) })))!;
  assert.equal(del.status, 200);
  const gone = (await svc.handle(new Request(`https://news.example/c/${slug}/`)))!;
  assert.equal(gone.status, 404);
});

test("a Substack setup signs in paying readers from the uploaded list", async () => {
  const sent: string[] = [];
  const { db, svc } = service((url, init) => {
    if (url === "https://api.resend.com/emails") {
      sent.push(JSON.parse(String(init?.body)).text);
      return Promise.resolve(Response.json({ id: "e" }));
    }
    return undefined;
  });
  const form = asForm(base({ vendor: "substack", resendKey: "re_123456789", fromEmail: "signin@example-gazette.org" }));
  form.set("subscriberFile", new File(["Email,Plan\npaying@reader.com,paid\n"], "export.csv", { type: "text/csv" }));
  const page = await (await post(svc, form))!.text();
  const slug = /\/c\/([a-z0-9-]+)\/mcp/.exec(page)![1];
  assert.match(page, /1 subscriber emails, as hashes/);
  assert.doesNotMatch(JSON.stringify(db.raw.prepare("SELECT list FROM setups").get()), /paying@reader/);

  const handle = async (r: Request) => (await svc.handle(r))!;
  const b = `https://news.example/c/${slug}`;
  for (const [who, tier] of [["paying@reader.com", "subscriber"], ["someone@else.com", "anonymous"]]) {
    const { client_id, verifier, res } = await startAuth(handle, b);
    const f = hiddenValue(await res.text(), "f");
    const step = await (await handle(new Request(`${b}/signin/email`, { method: "POST", body: new URLSearchParams({ f, email: who }) }))).text();
    const code = /(\d{6})/.exec(sent.at(-1)!)![1];
    const done = await handle(new Request(`${b}/signin/email`, { method: "POST", body: new URLSearchParams({ p: hiddenValue(step, "p"), code }) }));
    const c = new URL(done.headers.get("location")!).searchParams.get("code")!;
    const tok = await exchange(handle, b, { grant_type: "authorization_code", code: c, code_verifier: verifier, client_id });
    assert.equal(JSON.parse(Buffer.from(tok.json.access_token.split(".")[1], "base64url").toString()).tier, tier, who);
  }
});

test("a Substack export keeps paid rows and drops free, cancelled and expired ones", () => {
  const csv = '\uFEFFEmail,Name,Plan,Created\n"a@b.co","A, Reader",paid,2025\nfree@b.co,F,free,2025\ncomp@b.co,C,comp,2025\ngone@b.co,G,Cancelled,2025\nA@B.co,A,paid,2025\n';
  assert.deepEqual(paidEmailsFromExport(csv), { emails: ["a@b.co", "comp@b.co"], skipped: 2 });
  // No status column: every email counts, as with an export already filtered to paid.
  assert.deepEqual(paidEmailsFromExport("x@y.co\nz@y.co, w@y.co").emails, ["x@y.co", "z@y.co", "w@y.co"]);
  assert.deepEqual(paidEmailsFromExport("email,active_subscription\np@y.co,true\nq@y.co,false\n").emails, ["p@y.co"]);
});

test("a Substack writer can replace the paid list from the manage link, and the link stays the same", async () => {
  const sent: string[] = [];
  const { db, svc } = service((url, init) => {
    if (url === "https://api.resend.com/emails") {
      sent.push(JSON.parse(String(init?.body)).text);
      return Promise.resolve(Response.json({ id: "e" }));
    }
    return undefined;
  });
  const form = asForm(base({ vendor: "substack", resendKey: "re_123456789", fromEmail: "signin@example-gazette.org" }));
  form.set("subscriberFile", new File(["Email,Plan\nold@reader.com,paid\n"], "export.csv", { type: "text/csv" }));
  const page = await (await post(svc, form))!.text();
  const slug = /\/c\/([a-z0-9-]+)\/mcp/.exec(page)![1];
  const [, mslug, token] = /setup\/manage#([a-z0-9-]+)\.([A-Za-z0-9_-]+)/.exec(page)!;
  assert.equal(mslug, slug);

  const manage = await (await svc.handle(new Request("https://news.example/setup/manage")))!.text();
  assert.match(manage, /action="\/setup\/subscribers"/);
  assert.match(manage, /enctype="multipart\/form-data"/);

  const upload = (token2: string, body: string) => {
    const f = new FormData();
    f.set("slug", slug);
    f.set("token", token2);
    f.set("subscriberFile", new File([body], "export.csv", { type: "text/csv" }));
    return svc.handle(new Request("https://news.example/setup/subscribers", { method: "POST", body: f }));
  };
  assert.equal((await upload("nope", "Email,Plan\nnew@reader.com,paid\n"))!.status, 400);
  assert.equal((await upload(token, "Email,Plan\nfree@reader.com,free\n"))!.status, 400);
  const ok = (await upload(token, "Email,Plan\nnew@reader.com,paid\nold@reader.com,cancelled\n"))!;
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /now lets in 1 paid subscriber\b/);
  assert.doesNotMatch(JSON.stringify(db.raw.prepare("SELECT list FROM setups").get()), /reader\.com/);

  const handle = async (r: Request) => (await svc.handle(r))!;
  const b = `https://news.example/c/${slug}`;
  for (const [who, tier] of [["new@reader.com", "subscriber"], ["old@reader.com", "anonymous"]]) {
    const { client_id, verifier, res } = await startAuth(handle, b);
    const f = hiddenValue(await res.text(), "f");
    const step = await (await handle(new Request(`${b}/signin/email`, { method: "POST", body: new URLSearchParams({ f, email: who }) }))).text();
    const code = /(\d{6})/.exec(sent.at(-1)!)![1];
    const done = await handle(new Request(`${b}/signin/email`, { method: "POST", body: new URLSearchParams({ p: hiddenValue(step, "p"), code }) }));
    const c = new URL(done.headers.get("location")!).searchParams.get("code")!;
    const tok = await exchange(handle, b, { grant_type: "authorization_code", code: c, code_verifier: verifier, client_id });
    assert.equal(JSON.parse(Buffer.from(tok.json.access_token.split(".")[1], "base64url").toString()).tier, tier, who);
  }
});

test("only a Substack setup takes a list upload", async () => {
  const { svc } = service();
  const page = await (await post(svc, asForm(base())))!.text();
  const [, slug, token] = /setup\/manage#([a-z0-9-]+)\.([A-Za-z0-9_-]+)/.exec(page)!;
  const f = new FormData();
  f.set("slug", slug);
  f.set("token", token);
  f.set("subscriberFile", new File(["a@b.co"], "x.csv"));
  assert.equal((await svc.handle(new Request("https://news.example/setup/subscribers", { method: "POST", body: f })))!.status, 400);
});

test("a feed with no usable stories is refused before anything is saved", async () => {
  const { db, svc } = service();
  const res = (await post(svc, asForm(base({ homepage: "https://other.example/", feed: "https://www.example-gazette.org/feed" }))))!;
  assert.equal(res.status, 200);
  // The feed host is allowed too, so this one works; a feed that 404s does not.
  const bad = (await post(svc, asForm(base({ feed: "https://www.example-gazette.org/missing" }))))!;
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /couldn&#39;t read that feed/);
  assert.equal((db.raw.prepare("SELECT COUNT(*) AS n FROM setups").get() as { n: number }).n, 1);
});

test("one address can't make more than ten setups an hour", async () => {
  const { svc } = service();
  let last = 0;
  for (let i = 0; i < 11; i++) last = (await post(svc, asForm(base())))!.status;
  assert.equal(last, 429);
});

test("without a master key, setup is off and says so", async () => {
  const svc = createSetupService({ db: sqliteD1(), master: undefined });
  const r = (await svc.handle(new Request("https://news.example/setup")))!;
  assert.match(await r.text(), /isn('|&#39;)t switched on/);
  assert.equal(await svc.handle(new Request("https://news.example/mcp")), undefined);
});
