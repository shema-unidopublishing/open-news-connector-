/**
 * The connector's own OAuth 2.1 server for Claude and ChatGPT.
 *
 * MCP clients register (dynamic client registration), send the reader here to
 * sign in, and get back short-lived access tokens. Behind it, the reader signs
 * in with the publisher's login plug-in and the subscription check runs. The
 * publisher's login only ever sees this connector as an ordinary web app, so
 * no special support for AI clients is needed on their side.
 *
 * It keeps almost no state: client ids, codes and refresh tokens are sealed
 * (encrypted and authenticated) values. The only stored state is a tiny
 * "used once" table so codes can't be replayed and email codes can't be
 * guessed.
 */
import type { SigninConfig } from "../config-schema.js";
import type { Entitlement } from "../entitlements.js";
import { b64url, deriveKey, hmac, open, pkceChallenge, randomToken, seal, sha256, signJwt, timingSafeEqual, verifyJwt } from "./crypto.js";
import { isSubscriber, sendCode, upstreamAuthorizeUrl, upstreamExchange, type Identity, type PluginContext, type SubscriberLookup } from "./plugins.js";

/** Counts uses of a key until it expires. Returns the count after this use. */
export interface OnceStore {
  use(key: string, ttlSeconds: number): Promise<number>;
}

export class MemoryOnceStore implements OnceStore {
  private m = new Map<string, { n: number; exp: number }>();
  async use(key: string, ttl: number): Promise<number> {
    const now = Date.now();
    for (const [k, v] of this.m) if (v.exp < now) this.m.delete(k);
    const row = this.m.get(key) ?? { n: 0, exp: now + ttl * 1000 };
    row.n++;
    this.m.set(key, row);
    return row.n;
  }
}

export interface SigninDeps {
  env: Record<string, string | undefined>;
  fetch?: typeof fetch;
  now?: () => number;
  once?: OnceStore;
  subscriberLookup?: SubscriberLookup;
  outlet: string;
  brandColor: string;
}

const ACCESS_TTL = 3600;
const REFRESH_TTL = 7 * 24 * 3600;
const CODE_TTL = 120;
const FLOW_TTL = 900;
const EMAIL_CODE_TTL = 600;
const MAX_CODE_TRIES = 5;
const MAX_SENDS = 3;

interface Flow {
  cid: string;
  ru: string;
  st?: string;
  cc: string;
  v: string;
  exp: number;
}
interface CodeGrant {
  cid: string;
  ru: string;
  cc: string;
  id: Identity;
  tier: Entitlement["tier"];
  jti: string;
  exp: number;
}
interface Refresh {
  cid: string;
  id: Identity;
  exp: number;
}
interface Pending {
  f: Flow;
  e: string;
  h: string;
  n: string;
  exp: number;
}

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type, mcp-protocol-version" };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...NO_STORE, ...CORS } });
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function okRedirectUri(u: string): boolean {
  try {
    const url = new URL(u);
    if (url.hash) return false;
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

const cimdCache = new Map<string, { r: string[]; exp: number }>();

export function createSignin(cfg: SigninConfig, deps: SigninDeps) {
  const now = deps.now ?? Date.now;
  const nowSec = () => Math.floor(now() / 1000);
  const once = deps.once ?? new MemoryOnceStore();
  const ctx: PluginContext = { env: deps.env, fetch: deps.fetch ?? fetch, now, subscriberLookup: deps.subscriberLookup };
  const master = deps.env[cfg.secretEnv];
  let keys: Promise<{ seal: Uint8Array<ArrayBuffer>; sign: Uint8Array<ArrayBuffer>; code: Uint8Array<ArrayBuffer> }> | undefined;
  const k = () =>
    (keys ??= (async () => {
      if (!master) throw new Error(`Set ${cfg.secretEnv} (any long random string) to use reader sign-in.`);
      return { seal: await deriveKey(master, "signin-seal"), sign: await deriveKey(master, "signin-sign"), code: await deriveKey(master, "signin-email-code") };
    })());

  async function readerHash(sub: string): Promise<string> {
    return "r_" + b64url((await sha256("reader:" + sub)).slice(0, 12));
  }

  function page(title: string, body: string, status = 200): Response {
    const color = /^#[0-9a-f]{6}$/i.test(deps.brandColor) ? deps.brandColor : "#111111";
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:420px;margin:48px auto;padding:0 20px;color:#1a1a1a}h1{font-size:21px}input{font:inherit;width:100%;box-sizing:border-box;padding:10px;margin:6px 0 14px;border:1px solid #bbb;border-radius:6px}button{font:inherit;background:${color};color:#fff;border:0;border-radius:6px;padding:10px 18px;cursor:pointer}.muted{color:#666;font-size:14px}.err{color:#a00}</style></head><body>${body}</body></html>`;
    return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-frame-options": "DENY", "referrer-policy": "no-referrer" } });
  }

  function metadata(base: string) {
    return {
      issuer: base,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      registration_endpoint: `${base}/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["read"],
      client_id_metadata_document_supported: true,
    };
  }

  function protectedResource(base: string) {
    return { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"], scopes_supported: ["read"], resource_name: `${deps.outlet} News` };
  }

  async function register(req: Request): Promise<Response> {
    let body: { redirect_uris?: unknown; client_name?: unknown };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return json({ error: "invalid_client_metadata", error_description: "Send JSON." }, 400);
    }
    const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
    if (!uris.length || uris.length > 5 || !uris.every(okRedirectUri)) {
      return json({ error: "invalid_redirect_uri", error_description: "redirect_uris must be https (or http on localhost)." }, 400);
    }
    const name = typeof body.client_name === "string" ? body.client_name.slice(0, 80) : "AI assistant";
    const client_id = await seal((await k()).seal, "client", { r: uris, n: name });
    return json(
      { client_id, client_id_issued_at: nowSec(), redirect_uris: uris, client_name: name, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
      201,
    );
  }

  async function clientUris(cid: string | null): Promise<string[] | undefined> {
    if (!cid) return undefined;
    if (cid.startsWith("https://")) return metadataDocUris(cid);
    return (await open<{ r: string[] }>((await k()).seal, "client", cid))?.r;
  }

  /**
   * Client ID Metadata Documents: the app's client_id is an https URL that
   * serves its own registration (Claude's "published identity", and ChatGPT's
   * CIMD option). We fetch it, check it names itself, and use its return
   * addresses. Nothing is stored beyond a short in-memory cache.
   */
  async function metadataDocUris(cid: string): Promise<string[] | undefined> {
    const hit = cimdCache.get(cid);
    if (hit && hit.exp > now()) return hit.r;
    let u: URL;
    try {
      u = new URL(cid);
    } catch {
      return undefined;
    }
    if (u.protocol !== "https:" || u.pathname === "/" || u.username || u.password || u.hash || cid.length > 300) return undefined;
    try {
      const res = await ctx.fetch(cid, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(5000) });
      if (!res.ok) return undefined;
      const text = await res.text();
      if (text.length > 16384) return undefined;
      const doc = JSON.parse(text) as { client_id?: unknown; redirect_uris?: unknown };
      if (doc.client_id !== cid) return undefined;
      const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter((x): x is string => typeof x === "string") : [];
      if (!uris.length || uris.length > 10 || !uris.every(okRedirectUri)) return undefined;
      if (cimdCache.size > 200) cimdCache.clear();
      cimdCache.set(cid, { r: uris, exp: now() + 10 * 60 * 1000 });
      return uris;
    } catch {
      return undefined;
    }
  }

  async function authorize(url: URL, base: string): Promise<Response> {
    const p = url.searchParams;
    const cid = p.get("client_id");
    const ru = p.get("redirect_uri") ?? "";
    const uris = await clientUris(cid);
    if (!uris) return page("Sign-in problem", `<h1>Sign-in problem</h1><p>This app isn't registered with ${esc(deps.outlet)}. Remove the connector and add it again.</p>`, 400);
    if (!uris.includes(ru)) return page("Sign-in problem", `<h1>Sign-in problem</h1><p>The app sent a return address it didn't register.</p>`, 400);
    const back = (err: string) => {
      const u = new URL(ru);
      u.searchParams.set("error", err);
      if (p.get("state")) u.searchParams.set("state", p.get("state")!);
      return Response.redirect(u.toString(), 302);
    };
    if (p.get("response_type") !== "code") return back("unsupported_response_type");
    const cc = p.get("code_challenge");
    if (!cc || p.get("code_challenge_method") !== "S256") return back("invalid_request");
    const flow: Flow = { cid: cid!, ru, st: p.get("state") ?? undefined, cc, v: randomToken(32), exp: nowSec() + FLOW_TTL };
    const sealed = await seal((await k()).seal, "flow", flow);
    if (cfg.identity.type === "email-code") return emailForm(sealed);
    try {
      const to = await upstreamAuthorizeUrl(cfg, ctx, { redirectUri: `${base}/callback`, state: sealed, codeChallenge: await pkceChallenge(flow.v) });
      return Response.redirect(to!, 302);
    } catch (e) {
      console.error(JSON.stringify({ signin_error: "upstream-authorize", detail: (e as Error).message.slice(0, 120) }));
      return page("Sign-in unavailable", `<h1>Sign-in is unavailable</h1><p>${esc(deps.outlet)}'s login didn't respond. Try again in a few minutes.</p>`, 502);
    }
  }

  async function finish(flow: Flow, id: Identity): Promise<Response> {
    const tier = (await isSubscriber(cfg, ctx, id)) ? "subscriber" : "anonymous";
    const grant: CodeGrant = { cid: flow.cid, ru: flow.ru, cc: flow.cc, id, tier, jti: randomToken(16), exp: nowSec() + CODE_TTL };
    const u = new URL(flow.ru);
    u.searchParams.set("code", await seal((await k()).seal, "code", grant));
    if (flow.st) u.searchParams.set("state", flow.st);
    return Response.redirect(u.toString(), 302);
  }

  async function callback(url: URL, base: string): Promise<Response> {
    const flow = await open<Flow>((await k()).seal, "flow", url.searchParams.get("state") ?? "");
    if (!flow || flow.exp < nowSec()) return page("Sign-in expired", `<h1>That sign-in expired</h1><p>Go back to your assistant and connect ${esc(deps.outlet)} again.</p>`, 400);
    const code = url.searchParams.get("code");
    if (!code) {
      const u = new URL(flow.ru);
      u.searchParams.set("error", "access_denied");
      if (flow.st) u.searchParams.set("state", flow.st);
      return Response.redirect(u.toString(), 302);
    }
    let id: Identity;
    try {
      id = await upstreamExchange(cfg, ctx, { code, redirectUri: `${base}/callback`, codeVerifier: flow.v });
    } catch (e) {
      console.error(JSON.stringify({ signin_error: "upstream-exchange", detail: (e as Error).message.slice(0, 120) }));
      return page("Sign-in problem", `<h1>Sign-in didn't finish</h1><p>${esc(deps.outlet)}'s login didn't confirm who you are. Try connecting again.</p>`, 502);
    }
    return finish(flow, id);
  }

  function emailForm(f: string, error?: string): Response {
    return page(
      `Sign in to ${deps.outlet}`,
      `<h1>Connect ${esc(deps.outlet)}</h1><p>Enter the email you use for your ${esc(deps.outlet)} subscription. We'll send you a code.</p>
${error ? `<p class="err">${esc(error)}</p>` : ""}<form method="post" action="signin/email"><input type="hidden" name="f" value="${esc(f)}"><label>Email<input type="email" name="email" required autocomplete="email" maxlength="200"></label><button>Send code</button></form>
<p class="muted">Signing in tells your assistant whether you subscribe. ${esc(deps.outlet)} doesn't share your email with it.</p>`,
    );
  }

  async function emailStep(req: Request): Promise<Response> {
    const form = await req.formData();
    const kk = await k();
    const pendingRaw = form.get("p");
    if (typeof pendingRaw === "string") {
      const pending = await open<Pending>(kk.seal, "pending", pendingRaw);
      if (!pending || pending.exp < nowSec()) return page("Code expired", `<h1>That code expired</h1><p>Go back to your assistant and connect ${esc(deps.outlet)} again.</p>`, 400);
      const tries = await once.use(`try:${pending.n}`, EMAIL_CODE_TTL);
      const code = String(form.get("code") ?? "").replace(/\D/g, "");
      const h = b64url(await hmac(kk.code, `${pending.n}:${pending.e}:${code}`));
      if (tries > MAX_CODE_TRIES) return page("Too many tries", `<h1>Too many tries</h1><p>Go back to your assistant and connect ${esc(deps.outlet)} again to get a new code.</p>`, 429);
      if (!timingSafeEqual(h, pending.h)) return codeForm(pendingRaw, pending.e, "That code didn't match. Check the email and try again.");
      return finish(pending.f, { sub: `email:${pending.e}`, email: pending.e });
    }
    const f = String(form.get("f") ?? "");
    const flow = await open<Flow>(kk.seal, "flow", f);
    if (!flow || flow.exp < nowSec()) return page("Sign-in expired", `<h1>That sign-in expired</h1><p>Go back to your assistant and connect ${esc(deps.outlet)} again.</p>`, 400);
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) return emailForm(f, "That doesn't look like an email address.");
    // Limits how often one address can be sent codes, so the form can't be used to flood an inbox.
    if ((await once.use(`send:${email}`, EMAIL_CODE_TTL)) > MAX_SENDS) return emailForm(f, "We've sent several codes to that address. Check your inbox, or try again in 10 minutes.");
    const n = randomToken(12);
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    const pending: Pending = { f: flow, e: email, h: b64url(await hmac(kk.code, `${n}:${email}:${code}`)), n, exp: nowSec() + EMAIL_CODE_TTL };
    if (!(await sendCode(cfg, ctx, { to: email, code, outlet: deps.outlet }))) return emailForm(f, "We couldn't send the code just now. Try again in a minute.");
    return codeForm(await seal(kk.seal, "pending", pending), email);
  }

  function codeForm(p: string, email: string, error?: string): Response {
    return page(
      `Enter your code`,
      `<h1>Check your email</h1><p>We sent a 6-digit code to ${esc(email)}.</p>${error ? `<p class="err">${esc(error)}</p>` : ""}
<form method="post" action="email"><input type="hidden" name="p" value="${esc(p)}"><label>Code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" required></label><button>Continue</button></form>`,
    );
  }

  async function issue(base: string, cid: string, id: Identity, tier: Entitlement["tier"]) {
    const kk = await k();
    const t = nowSec();
    const access_token = await signJwt(kk.sign, { iss: base, aud: `${base}/mcp`, sub: await readerHash(id.sub), tier, iat: t, exp: t + ACCESS_TTL });
    const refresh_token = await seal(kk.seal, "refresh", { cid, id, exp: t + REFRESH_TTL } satisfies Refresh);
    return { access_token, token_type: "Bearer", expires_in: ACCESS_TTL, refresh_token, scope: "read" };
  }

  async function token(req: Request, base: string): Promise<Response> {
    let form: URLSearchParams;
    try {
      form = new URLSearchParams(await req.text());
    } catch {
      return json({ error: "invalid_request" }, 400);
    }
    const kk = await k();
    const grantType = form.get("grant_type");
    if (grantType === "authorization_code") {
      const g = await open<CodeGrant>(kk.seal, "code", form.get("code") ?? "");
      if (!g || g.exp < nowSec()) return json({ error: "invalid_grant" }, 400);
      if (form.get("client_id") && form.get("client_id") !== g.cid) return json({ error: "invalid_grant" }, 400);
      if (form.get("redirect_uri") && form.get("redirect_uri") !== g.ru) return json({ error: "invalid_grant" }, 400);
      const verifier = form.get("code_verifier") ?? "";
      if (!verifier || (await pkceChallenge(verifier)) !== g.cc) return json({ error: "invalid_grant", error_description: "PKCE check failed" }, 400);
      if ((await once.use(`code:${g.jti}`, CODE_TTL + 60)) > 1) return json({ error: "invalid_grant", error_description: "code already used" }, 400);
      return json(await issue(base, g.cid, g.id, g.tier));
    }
    if (grantType === "refresh_token") {
      const r = await open<Refresh>(kk.seal, "refresh", form.get("refresh_token") ?? "");
      if (!r || r.exp < nowSec()) return json({ error: "invalid_grant" }, 400);
      if (form.get("client_id") && form.get("client_id") !== r.cid) return json({ error: "invalid_grant" }, 400);
      // Subscriptions change, so the check runs again at every refresh.
      const tier = (await isSubscriber(cfg, ctx, r.id)) ? "subscriber" : "anonymous";
      return json(await issue(base, r.cid, r.id, tier));
    }
    return json({ error: "unsupported_grant_type" }, 400);
  }

  return {
    metadata,
    protectedResource,
    /** Handles sign-in routes. Returns undefined for paths it doesn't own. */
    async handle(req: Request, path: string, base: string): Promise<Response | undefined> {
      const url = new URL(req.url);
      if (req.method === "OPTIONS" && ["/register", "/token"].includes(path)) return new Response(null, { status: 204, headers: { ...CORS, "access-control-allow-methods": "POST, OPTIONS" } });
      switch (path) {
        case "/.well-known/oauth-authorization-server":
        case "/.well-known/openid-configuration":
          return json(metadata(base));
        case "/.well-known/oauth-protected-resource":
        case "/.well-known/oauth-protected-resource/mcp":
          return json(protectedResource(base));
        case "/register":
          return req.method === "POST" ? register(req) : json({ error: "method_not_allowed" }, 405);
        case "/authorize":
          return authorize(url, base);
        case "/callback":
          return callback(url, base);
        case "/signin/email":
          return req.method === "POST" ? emailStep(req) : json({ error: "method_not_allowed" }, 405);
        case "/token":
          return req.method === "POST" ? token(req, base) : json({ error: "method_not_allowed" }, 405);
        default:
          return undefined;
      }
    },
    /** Read this connector's own access token. */
    async verify(tokenStr: string, base: string): Promise<Entitlement> {
      const claims = await verifyJwt((await k()).sign, tokenStr, nowSec());
      if (!claims || claims.iss !== base || claims.aud !== `${base}/mcp`) return { tier: "anonymous", readerHash: "anonymous", via: "signin-invalid-token" };
      return { tier: claims.tier === "subscriber" ? "subscriber" : "anonymous", readerHash: String(claims.sub), via: "signin" };
    },
  };
}
export type Signin = ReturnType<typeof createSignin>;
