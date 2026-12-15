/** Reader sign-in plug-ins and the connector's own OAuth server. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config-schema.js";
import { ghostAdminToken, isSubscriber, type PluginContext } from "../src/signin/plugins.js";
import type { SigninConfig } from "../src/config-schema.js";
import { fakeFetch, testConfig } from "./helpers.js";
import { exchange, fakeJwt, hiddenValue, mcpCall, REDIRECT, startAuth } from "./signin-helpers.js";

const GHOST_KEY = "0123456789abcdef01234567:" + "ab".repeat(32);
const NOW = Date.parse("2026-12-12T12:00:00Z");

function signinCfg(identity: unknown, check: unknown, extra: Record<string, unknown> = {}) {
  return testConfig({ entitlements: { type: "signin", identity, check, ...extra } });
}
const sc = (cfg: ReturnType<typeof testConfig>) => cfg.entitlements as SigninConfig;
const ctx = (fetchImpl: typeof fetch, env: Record<string, string> = {}): PluginContext => ({ env, fetch: fetchImpl, now: () => NOW });
const email = { type: "email-code", provider: "resend", from: "Example Gazette <signin@example-gazette.org>" };

test("Ghost admin token has the shape Ghost documents and a valid signature", async () => {
  const token = await ghostAdminToken(GHOST_KEY, NOW);
  const [h, p, s] = token.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url").toString()), { alg: "HS256", kid: "0123456789abcdef01234567", typ: "JWT" });
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  assert.equal(payload.aud, "/admin/");
  assert.equal(payload.exp - payload.iat, 300);
  const expected = createHmac("sha256", Buffer.from("ab".repeat(32), "hex")).update(`${h}.${p}`).digest("base64url");
  assert.equal(s, expected);
});

test("Ghost check counts paid, comped and gift members only", async () => {
  const cfg = sc(signinCfg(email, { type: "ghost", adminUrl: "https://example.ghost.io/" }));
  for (const [status, want] of [["paid", true], ["comped", true], ["gift", true], ["free", false]] as const) {
    let seen = "";
    const f = (async (url: string, init?: RequestInit) => {
      seen = url;
      assert.match(String((init?.headers as Record<string, string>).authorization), /^Ghost ey/);
      return Response.json({ members: [{ status }] });
    }) as unknown as typeof fetch;
    assert.equal(await isSubscriber(cfg, ctx(f, { GHOST_ADMIN_KEY: GHOST_KEY }), { sub: "email:a@b.co", email: "a@b.co" }), want);
    assert.match(seen, /^https:\/\/example\.ghost\.io\/ghost\/api\/admin\/members\/\?filter=email%3A%22a%40b\.co%22/);
  }
});

test("beehiiv check needs an active premium subscription, and tier names when given", async () => {
  const cfg = sc(signinCfg(email, { type: "beehiiv", publicationId: "pub_123", tiers: ["Gold"] }));
  const reply = (data: unknown, status = 200) => (async () => (status === 404 ? new Response("", { status }) : Response.json({ data }))) as unknown as typeof fetch;
  const who = { sub: "email:a@b.co", email: "a@b.co" };
  const env = { BEEHIIV_API_KEY: "k" };
  assert.equal(await isSubscriber(cfg, ctx(reply({ status: "active", subscription_tier: "premium", subscription_premium_tier_names: ["Gold"] }), env), who), true);
  assert.equal(await isSubscriber(cfg, ctx(reply({ status: "active", subscription_tier: "premium", subscription_premium_tier_names: ["Silver"] }), env), who), false);
  assert.equal(await isSubscriber(cfg, ctx(reply({ status: "active", subscription_tier: "free" }), env), who), false);
  assert.equal(await isSubscriber(cfg, ctx(reply({ status: "inactive", subscription_tier: "premium" }), env), who), false);
  assert.equal(await isSubscriber(cfg, ctx(reply(null, 404), env), who), false);
});

test("Piano check posts the API token in the body, not the URL, and reads access.granted", async () => {
  const cfg = sc(signinCfg({ type: "piano", aid: "AID12345" }, { type: "piano", rid: "RPREMIUM" }));
  let url = "";
  let body = "";
  const f = (async (u: string, init?: RequestInit) => {
    url = u;
    body = String(init?.body);
    return Response.json({ access: { granted: true } });
  }) as unknown as typeof fetch;
  assert.equal(await isSubscriber(cfg, ctx(f, { PIANO_API_TOKEN: "secret-token" }), { sub: "piano:UID9" }), true);
  assert.equal(url, "https://api.piano.io/api/v3/publisher/user/access/check");
  assert.doesNotMatch(url, /secret-token/);
  assert.match(body, /aid=AID12345/);
  assert.match(body, /rid=RPREMIUM/);
  assert.match(body, /uid=UID9/);
});

test("claim check handles booleans, strings and Okta group lists", async () => {
  const f = fetch;
  const auth0 = sc(signinCfg({ type: "oidc", vendor: "auth0", issuer: "https://x.us.auth0.com/", clientId: "c" }, { type: "claim", claim: "https://x.com/sub" }));
  assert.equal(await isSubscriber(auth0, ctx(f), { sub: "s", claim: true }), true);
  assert.equal(await isSubscriber(auth0, ctx(f), { sub: "s", claim: "true" }), false);
  const okta = sc(signinCfg({ type: "oidc", vendor: "okta", issuer: "https://x.okta.com", clientId: "c" }, { type: "claim", claim: "groups", value: "Subscribers" }));
  assert.equal(await isSubscriber(okta, ctx(f), { sub: "s", claim: ["Everyone", "Subscribers"] }), true);
  assert.equal(await isSubscriber(okta, ctx(f), { sub: "s", claim: ["Everyone"] }), false);
  assert.equal(await isSubscriber(okta, ctx(f), { sub: "s" }), false);
});

test("checks fail closed when the vendor can't be reached", async () => {
  const cfg = sc(signinCfg(email, { type: "ghost", adminUrl: "https://example.ghost.io" }));
  const boom = (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;
  const orig = console.error;
  console.error = () => {};
  try {
    assert.equal(await isSubscriber(cfg, ctx(boom, { GHOST_ADMIN_KEY: GHOST_KEY }), { sub: "e", email: "a@b.co" }), false);
  } finally {
    console.error = orig;
  }
});

test("config rules: a claim check needs an OIDC login, a Piano check needs Piano", () => {
  assert.throws(() => signinCfg(email, { type: "claim", claim: "x" }), /claim/i);
  assert.throws(() => signinCfg(email, { type: "piano", rid: "R" }), /piano/i);
  assert.throws(() => signinCfg({ type: "piano", aid: "AID12345" }, { type: "ghost", adminUrl: "https://x.ghost.io" }), /piano/i);
  assert.ok(parseConfig);
});

/** A Ghost-backed connector with email codes sent through Resend. */
function ghostApp(memberStatus: { value: string }, required = true) {
  const sent: Array<{ to: string; text: string }> = [];
  const { fetch: f } = fakeFetch((url, init) => {
    if (url === "https://api.resend.com/emails") {
      const b = JSON.parse(String(init?.body));
      sent.push({ to: b.to[0] ?? b.to, text: b.text });
      return Promise.resolve(Response.json({ id: "email_1" }));
    }
    if (url.startsWith("https://example.ghost.io/ghost/api/admin/members/")) return Promise.resolve(Response.json({ members: [{ status: memberStatus.value }] }));
    return undefined;
  });
  const cfg = signinCfg(email, { type: "ghost", adminUrl: "https://example.ghost.io" }, { signInRequired: required });
  const app = createApp(cfg, { env: { LINK_SIGNING_SECRET: "links", SIGNIN_SECRET: "a-long-test-signin-secret", RESEND_API_KEY: "re_test", GHOST_ADMIN_KEY: GHOST_KEY }, fetch: f });
  return { app, sent };
}

async function emailSignIn(app: ReturnType<typeof createApp>, sent: Array<{ to: string; text: string }>, base: string, who = "reader@example.com") {
  const { client_id, verifier, res } = await startAuth(app.handle, base);
  assert.equal(res.status, 200);
  const f = hiddenValue(await res.text(), "f");
  const step1 = await app.handle(new Request(`${base}/signin/email`, { method: "POST", body: new URLSearchParams({ f, email: who }) }));
  const page = await step1.text();
  assert.match(page, /6-digit code/);
  const p = hiddenValue(page, "p");
  const code = /(\d{6})/.exec(sent.at(-1)!.text)![1];
  return { client_id, verifier, p, code };
}

test("email-code sign-in: subscriber gets the subscriber tier, codes are single use, refresh re-checks", async () => {
  const status = { value: "paid" };
  const { app, sent } = ghostApp(status);
  const base = "https://news.example";

  const unauth = await mcpCall(app.handle, `${base}/mcp`, "search_articles", {});
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get("www-authenticate") ?? "", /resource_metadata="https:\/\/news\.example\/\.well-known\/oauth-protected-resource"/);
  const meta = await (await app.handle(new Request(`${base}/.well-known/oauth-authorization-server`))).json();
  assert.equal((meta as { issuer: string }).issuer, base);

  const { client_id, verifier, p, code } = await emailSignIn(app, sent, base);
  assert.equal(sent.at(-1)!.to, "reader@example.com");
  const done = await app.handle(new Request(`${base}/signin/email`, { method: "POST", body: new URLSearchParams({ p, code }) }));
  assert.equal(done.status, 302);
  const back = new URL(done.headers.get("location")!);
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get("state"), "st123");
  const authCode = back.searchParams.get("code")!;

  const bad = await exchange(app.handle, base, { grant_type: "authorization_code", code: authCode, code_verifier: "wrong-verifier-wrong-verifier-wrong-verifier", client_id });
  assert.equal(bad.status, 400);
  const tok = await exchange(app.handle, base, { grant_type: "authorization_code", code: authCode, code_verifier: verifier, client_id, redirect_uri: REDIRECT });
  assert.equal(tok.status, 200, JSON.stringify(tok.json));
  const replay = await exchange(app.handle, base, { grant_type: "authorization_code", code: authCode, code_verifier: verifier, client_id });
  assert.equal(replay.status, 400);

  const found = await mcpCall(app.handle, `${base}/mcp`, "search_articles", { query: "water rates" }, tok.json.access_token);
  const id = ((found.body as { result: { structuredContent: { results: Array<{ id: string }> } } }).result.structuredContent.results[0]).id;
  const art = await mcpCall(app.handle, `${base}/mcp`, "get_article", { id }, tok.json.access_token);
  assert.equal(art.status, 200);
  const view = (art.body as { result: { structuredContent: { body: { access: string } } } }).result.structuredContent;
  // The test feed's license caps reuse at an excerpt, so a subscriber gets the capped excerpt; a signed-out reader gets none.
  assert.equal(view.body.access, "excerpt");

  status.value = "free";
  const ref = await exchange(app.handle, base, { grant_type: "refresh_token", refresh_token: tok.json.refresh_token });
  assert.equal(ref.status, 200);
  const art2 = await mcpCall(app.handle, `${base}/mcp`, "get_article", { id }, ref.json.access_token);
  assert.equal((art2.body as { result: { structuredContent: { body: { access: string } } } }).result.structuredContent.body.access, "none");

  const forged = await mcpCall(app.handle, `${base}/mcp`, "search_articles", {}, tok.json.access_token + "x");
  assert.equal(forged.status, 401);
  assert.match(forged.headers.get("www-authenticate") ?? "", /invalid_token/);
});

test("email-code sign-in stops after five wrong codes", async () => {
  const { app, sent } = ghostApp({ value: "paid" });
  const base = "https://news.example";
  const { p } = await emailSignIn(app, sent, base);
  let last = 0;
  for (let i = 0; i < 6; i++) {
    const r = await app.handle(new Request(`${base}/signin/email`, { method: "POST", body: new URLSearchParams({ p, code: "000000" }) }));
    last = r.status;
  }
  assert.equal(last, 429);
});

test("OIDC sign-in (Okta): redirects with PKCE, reads the groups claim, rejects a wrong issuer", async () => {
  const issuer = "https://example.okta.com";
  let tokenBody = "";
  let idClaims: Record<string, unknown> = {};
  const { fetch: f } = fakeFetch((url, init) => {
    if (url === `${issuer}/.well-known/openid-configuration`) return Promise.resolve(Response.json({ issuer, authorization_endpoint: `${issuer}/oauth2/v1/authorize`, token_endpoint: `${issuer}/oauth2/v1/token` }));
    if (url === `${issuer}/oauth2/v1/token`) {
      tokenBody = String(init?.body);
      return Promise.resolve(Response.json({ id_token: fakeJwt(idClaims), access_token: "at" }));
    }
    return undefined;
  });
  const cfg = signinCfg({ type: "oidc", vendor: "okta", issuer, clientId: "okta-client" }, { type: "claim", claim: "groups", value: "Subscribers" });
  const app = createApp(cfg, { env: { LINK_SIGNING_SECRET: "l", SIGNIN_SECRET: "a-long-test-signin-secret", SIGNIN_CLIENT_SECRET: "okta-secret" }, fetch: f, now: () => NOW, basePath: "/c/x" });
  const base = "https://news.example/c/x";

  const run = async (claims: Record<string, unknown>) => {
    idClaims = claims;
    const { client_id, verifier, res } = await startAuth(app.handle, base);
    assert.equal(res.status, 302);
    const up = new URL(res.headers.get("location")!);
    assert.equal(up.origin + up.pathname, `${issuer}/oauth2/v1/authorize`);
    assert.equal(up.searchParams.get("redirect_uri"), `${base}/callback`);
    assert.equal(up.searchParams.get("code_challenge_method"), "S256");
    const cb = await app.handle(new Request(`${base}/callback?code=upstream-code&state=${encodeURIComponent(up.searchParams.get("state")!)}`));
    return { cb, client_id, verifier };
  };

  const good = await run({ iss: issuer, aud: "okta-client", sub: "00u1", exp: NOW / 1000 + 600, groups: ["Everyone", "Subscribers"] });
  assert.equal(good.cb.status, 302);
  assert.match(tokenBody, /client_secret=okta-secret/);
  assert.match(tokenBody, /code_verifier=/);
  const code = new URL(good.cb.headers.get("location")!).searchParams.get("code")!;
  const tok = await exchange(app.handle, base, { grant_type: "authorization_code", code, code_verifier: good.verifier, client_id: good.client_id });
  const payload = JSON.parse(Buffer.from(tok.json.access_token.split(".")[1], "base64url").toString());
  assert.equal(payload.tier, "subscriber");
  assert.equal(payload.iss, base);

  const orig = console.error;
  console.error = () => {};
  try {
    const wrong = await run({ iss: "https://evil.example", aud: "okta-client", sub: "00u1", groups: ["Subscribers"] });
    assert.equal(wrong.cb.status, 502);
  } finally {
    console.error = orig;
  }
});

test("Piano sign-in: reader id comes from the token, access check decides the tier", async () => {
  const { fetch: f } = fakeFetch((url) => {
    if (url === "https://api.piano.io/id/api/v1/identity/token") return Promise.resolve(Response.json({ access_token: fakeJwt({ sub: "PNIUID1", email: "r@x.co" }) }));
    if (url === "https://api.piano.io/api/v3/publisher/user/access/check") return Promise.resolve(Response.json({ access: { granted: true } }));
    return undefined;
  });
  const cfg = signinCfg({ type: "piano", aid: "AID12345" }, { type: "piano", rid: "RPREMIUM" });
  const app = createApp(cfg, { env: { LINK_SIGNING_SECRET: "l", SIGNIN_SECRET: "a-long-test-signin-secret", PIANO_CLIENT_SECRET: "pcs", PIANO_API_TOKEN: "pat" }, fetch: f, now: () => NOW });
  const base = "https://news.example";
  const { client_id, verifier, res } = await startAuth(app.handle, base);
  const up = new URL(res.headers.get("location")!);
  assert.equal(up.origin + up.pathname, "https://api.piano.io/id/api/v1/identity/authorize");
  assert.equal(up.searchParams.get("client_id"), "AID12345");
  const cb = await app.handle(new Request(`${base}/callback?code=c&state=${encodeURIComponent(up.searchParams.get("state")!)}`));
  const code = new URL(cb.headers.get("location")!).searchParams.get("code")!;
  const tok = await exchange(app.handle, base, { grant_type: "authorization_code", code, code_verifier: verifier, client_id });
  assert.equal(JSON.parse(Buffer.from(tok.json.access_token.split(".")[1], "base64url").toString()).tier, "subscriber");
});

test("register refuses non-https redirect addresses", async () => {
  const { app } = ghostApp({ value: "paid" });
  const r = await app.handle(new Request("https://news.example/register", { method: "POST", body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }) }));
  assert.equal(r.status, 400);
});

test("published-identity (CIMD) client ids: fetched, must name themselves, return addresses enforced", async () => {
  const CID = "https://assistant.example/oauth/client.json";
  const BAD = "https://assistant.example/oauth/liar.json";
  const sent: Array<{ to: string; text: string }> = [];
  const { fetch: f } = fakeFetch((url, init) => {
    if (url === CID) return Promise.resolve(Response.json({ client_id: CID, client_name: "Assistant", redirect_uris: [REDIRECT] }));
    if (url === BAD) return Promise.resolve(Response.json({ client_id: "https://someone-else.example/x", redirect_uris: [REDIRECT] }));
    if (url === "https://api.resend.com/emails") {
      const b = JSON.parse(String(init?.body));
      sent.push({ to: b.to[0] ?? b.to, text: b.text });
      return Promise.resolve(Response.json({ id: "email_1" }));
    }
    if (url.startsWith("https://example.ghost.io/ghost/api/admin/members/")) return Promise.resolve(Response.json({ members: [{ status: "paid" }] }));
    return undefined;
  });
  const cfg = signinCfg(email, { type: "ghost", adminUrl: "https://example.ghost.io" }, { signInRequired: true });
  const app = createApp(cfg, { env: { LINK_SIGNING_SECRET: "links", SIGNIN_SECRET: "a-long-test-signin-secret", RESEND_API_KEY: "re_test", GHOST_ADMIN_KEY: GHOST_KEY }, fetch: f });
  const base = "https://news.example";
  const meta = (await (await app.handle(new Request(`${base}/.well-known/oauth-authorization-server`))).json()) as Record<string, unknown>;
  assert.equal(meta.client_id_metadata_document_supported, true);

  const { pkceChallenge } = await import("../src/signin/crypto.js");
  const verifier = "v".repeat(50);
  const authUrl = (cid: string, ru = REDIRECT) => {
    const u = new URL(`${base}/authorize`);
    u.search = new URLSearchParams({ response_type: "code", client_id: cid, redirect_uri: ru, state: "st123", code_challenge: "", code_challenge_method: "S256" }).toString();
    return u;
  };
  const cc = await pkceChallenge(verifier);
  const mk = (cid: string, ru = REDIRECT) => { const u = authUrl(cid, ru); u.searchParams.set("code_challenge", cc); return new Request(u); };

  assert.equal((await app.handle(mk(BAD))).status, 400, "a document that names another client is refused");
  assert.equal((await app.handle(mk(CID, "https://evil.example/cb"))).status, 400, "an unlisted return address is refused");
  const res = await app.handle(mk(CID));
  assert.equal(res.status, 200);
  const fv = hiddenValue(await res.text(), "f");
  const step1 = await app.handle(new Request(`${base}/signin/email`, { method: "POST", body: new URLSearchParams({ f: fv, email: "reader@example.com" }) }));
  const p = hiddenValue(await step1.text(), "p");
  const code = /(\d{6})/.exec(sent.at(-1)!.text)![1];
  const done = await app.handle(new Request(`${base}/signin/email`, { method: "POST", body: new URLSearchParams({ p, code }) }));
  assert.equal(done.status, 302);
  const authCode = new URL(done.headers.get("location")!).searchParams.get("code")!;
  const tok = await exchange(app.handle, base, { grant_type: "authorization_code", code: authCode, code_verifier: verifier, client_id: CID });
  assert.equal(tok.status, 200, JSON.stringify(tok.json));
  const found = await mcpCall(app.handle, `${base}/mcp`, "search_articles", { query: "water rates" }, tok.json.access_token);
  assert.equal(found.status, 200);
});
