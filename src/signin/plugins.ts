/**
 * Login plug-ins: who the reader is, and whether they pay.
 *
 * Identity comes from the publisher's own login (OIDC providers such as Auth0
 * and Okta, or Piano ID) or from a one-time code emailed to the reader.
 * Subscriber status comes from the publisher's subscription system: a claim
 * in the ID token, Piano's access check, Ghost members, beehiiv premium
 * subscriptions, or a list of paying readers' emails.
 *
 * Every check fails closed: if the publisher's system can't be reached or
 * answers oddly, the reader is treated as signed out, never as a subscriber.
 * Errors are logged without keys, tokens or reader emails.
 */
import type { SigninConfig } from "../config-schema.js";
import { b64url, fromB64url, hmac, jwtPayload } from "./crypto.js";

export interface Identity {
  /** Stable reader id from the login, e.g. "oidc:auth0|123", "piano:UID", "email:a@b.org". */
  sub: string;
  /** Verified email, when the login provides one. */
  email?: string;
  /** For claim checks: the claim's value at sign-in. */
  claim?: unknown;
}

export type SubscriberLookup = (email: string) => Promise<boolean>;

export interface PluginContext {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  now: () => number;
  /** For "list" checks on hosted setups, where the list lives in the database rather than an environment variable. */
  subscriberLookup?: SubscriberLookup;
}

function secret(ctx: PluginContext, name: string): string {
  const v = ctx.env[name];
  if (!v) throw new Error(`missing secret ${name}`);
  return v;
}

function logError(step: string, detail: string) {
  console.error(JSON.stringify({ signin_error: step, detail: detail.slice(0, 120) }));
}

// ---------------------------------------------------------------- identity

interface Endpoints {
  authorize: string;
  token: string;
}

const discoveryCache = new Map<string, { until: number; ep: Endpoints }>();

export function normalizeIssuer(s: string): string {
  return s.replace(/\/+$/, "");
}

async function oidcEndpoints(issuer: string, ctx: PluginContext): Promise<Endpoints> {
  const key = normalizeIssuer(issuer);
  const hit = discoveryCache.get(key);
  if (hit && hit.until > ctx.now()) return hit.ep;
  const res = await ctx.fetch(`${key}/.well-known/openid-configuration`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`discovery HTTP ${res.status}`);
  const doc = (await res.json()) as { authorization_endpoint?: string; token_endpoint?: string; issuer?: string };
  if (!doc.authorization_endpoint || !doc.token_endpoint) throw new Error("discovery document has no endpoints");
  if (doc.issuer && normalizeIssuer(doc.issuer) !== key) throw new Error("discovery issuer does not match");
  const ep = { authorize: doc.authorization_endpoint, token: doc.token_endpoint };
  discoveryCache.set(key, { until: ctx.now() + 3600_000, ep });
  return ep;
}

function pianoEndpoints(apiBase: string): Endpoints {
  const b = normalizeIssuer(apiBase);
  return { authorize: `${b}/id/api/v1/identity/authorize`, token: `${b}/id/api/v1/identity/token` };
}

/** Where to send the reader to sign in with the publisher's login. Undefined for email-code sign-in. */
export async function upstreamAuthorizeUrl(
  cfg: SigninConfig,
  ctx: PluginContext,
  p: { redirectUri: string; state: string; codeChallenge: string },
): Promise<string | undefined> {
  const id = cfg.identity;
  if (id.type === "email-code") return undefined;
  const ep = id.type === "oidc" ? await oidcEndpoints(id.issuer, ctx) : pianoEndpoints(id.apiBase);
  const u = new URL(ep.authorize);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", id.type === "oidc" ? id.clientId : id.aid);
  u.searchParams.set("redirect_uri", p.redirectUri);
  u.searchParams.set("state", p.state);
  u.searchParams.set("code_challenge", p.codeChallenge);
  u.searchParams.set("code_challenge_method", "S256");
  if (id.type === "oidc") u.searchParams.set("scope", id.scope);
  return u.toString();
}

/**
 * Trade the login's authorization code for the reader's identity. Tokens come
 * straight from the provider's token endpoint over TLS, authenticated with the
 * publisher's client secret, so their contents can be read as issued.
 */
export async function upstreamExchange(
  cfg: SigninConfig,
  ctx: PluginContext,
  p: { code: string; redirectUri: string; codeVerifier: string },
): Promise<Identity> {
  const id = cfg.identity;
  if (id.type === "email-code") throw new Error("email-code sign-in has no upstream login");
  const ep = id.type === "oidc" ? await oidcEndpoints(id.issuer, ctx) : pianoEndpoints(id.apiBase);
  const clientId = id.type === "oidc" ? id.clientId : id.aid;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: p.code,
    redirect_uri: p.redirectUri,
    client_id: clientId,
    client_secret: secret(ctx, id.clientSecretEnv),
    code_verifier: p.codeVerifier,
  });
  const res = await ctx.fetch(ep.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body });
  if (!res.ok) throw new Error(`token HTTP ${res.status}`);
  const tok = (await res.json()) as { id_token?: string; access_token?: string };

  if (id.type === "piano") {
    // Piano ID access tokens are JWTs whose "sub" is the reader's Piano UID.
    const claims = tok.access_token ? jwtPayload(tok.access_token) : undefined;
    const uid = typeof claims?.sub === "string" ? claims.sub : undefined;
    if (!uid) throw new Error("Piano token has no reader id");
    return { sub: `piano:${uid}`, email: typeof claims?.email === "string" ? claims.email : undefined };
  }

  const claims = tok.id_token ? jwtPayload(tok.id_token) : undefined;
  if (!claims) throw new Error("no ID token");
  if (normalizeIssuer(String(claims.iss ?? "")) !== normalizeIssuer(id.issuer)) throw new Error("ID token issuer does not match");
  const aud = claims.aud;
  if (!(Array.isArray(aud) ? aud.includes(clientId) : aud === clientId)) throw new Error("ID token audience does not match");
  if (typeof claims.exp === "number" && claims.exp < ctx.now() / 1000 - 60) throw new Error("ID token expired");
  if (typeof claims.sub !== "string") throw new Error("ID token has no subject");
  const check = cfg.check;
  return {
    sub: `oidc:${claims.sub}`,
    email: claims.email_verified === true && typeof claims.email === "string" ? claims.email.toLowerCase() : undefined,
    claim: check.type === "claim" ? claims[check.claim] : undefined,
  };
}

/** Email a one-time sign-in code. */
export async function sendCode(cfg: SigninConfig, ctx: PluginContext, p: { to: string; code: string; outlet: string }): Promise<boolean> {
  if (cfg.identity.type !== "email-code") return false;
  try {
    const res = await ctx.fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${secret(ctx, cfg.identity.apiKeyEnv)}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: cfg.identity.from,
        to: [p.to],
        subject: `Your ${p.outlet} sign-in code: ${p.code}`,
        text: `Your code to connect ${p.outlet} to your AI assistant is ${p.code}. It works for 10 minutes. If you didn't ask for it, you can ignore this email.`,
      }),
    });
    if (!res.ok) logError("send-code", `HTTP ${res.status}`);
    return res.ok;
  } catch (e) {
    logError("send-code", (e as Error).message);
    return false;
  }
}

// ---------------------------------------------------------------- checks

/** A short-lived Ghost Admin API token: HS256, kid = key id, aud "/admin/", signed with the hex-decoded secret. */
export async function ghostAdminToken(adminKey: string, nowMs: number): Promise<string> {
  const [kid, hex] = adminKey.split(":");
  if (!kid || !hex || !/^[0-9a-f]+$/i.test(hex) || hex.length % 2) throw new Error("Ghost Admin API keys look like id:secret");
  const key = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < key.length; i++) key[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const iat = Math.floor(nowMs / 1000);
  const enc = new TextEncoder();
  const head = b64url(enc.encode(JSON.stringify({ alg: "HS256", kid, typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify({ iat, exp: iat + 300, aud: "/admin/" })));
  return `${head}.${body}.${b64url(await hmac(key, `${head}.${body}`))}`;
}

export function ghostBase(adminUrl: string): string {
  return normalizeIssuer(adminUrl).replace(/\/ghost$/, "");
}

/** Whether this reader is a paying subscriber. Never throws: errors count as "no". */
export async function isSubscriber(cfg: SigninConfig, ctx: PluginContext, who: Identity): Promise<boolean> {
  const check = cfg.check;
  try {
    switch (check.type) {
      case "claim": {
        const v = who.claim;
        if (check.value === undefined) return v === true;
        return Array.isArray(v) ? v.map(String).includes(check.value) : v !== undefined && v !== null && String(v) === check.value;
      }
      case "piano": {
        if (cfg.identity.type !== "piano" || !who.sub.startsWith("piano:")) return false;
        // POST keeps the API token out of URLs and logs.
        const res = await ctx.fetch(`${normalizeIssuer(cfg.identity.apiBase)}/api/v3/publisher/user/access/check`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
          body: new URLSearchParams({ aid: cfg.identity.aid, rid: check.rid, uid: who.sub.slice(6), api_token: secret(ctx, check.apiTokenEnv) }),
        });
        if (!res.ok) throw new Error(`Piano HTTP ${res.status}`);
        const data = (await res.json()) as { access?: { granted?: unknown } };
        return data.access?.granted === true;
      }
      case "ghost": {
        if (!who.email) return false;
        const base = ghostBase(check.adminUrl);
        const filter = `email:"${who.email.replace(/["\\]/g, "")}"`;
        const res = await ctx.fetch(`${base}/ghost/api/admin/members/?filter=${encodeURIComponent(filter)}&limit=1&fields=status`, {
          headers: { authorization: `Ghost ${await ghostAdminToken(secret(ctx, check.adminKeyEnv), ctx.now())}`, "accept-version": "v5.0", accept: "application/json" },
        });
        if (!res.ok) throw new Error(`Ghost HTTP ${res.status}`);
        const data = (await res.json()) as { members?: Array<{ status?: string }> };
        return ["paid", "comped", "gift"].includes(data.members?.[0]?.status ?? "");
      }
      case "beehiiv": {
        if (!who.email) return false;
        const res = await ctx.fetch(
          `https://api.beehiiv.com/v2/publications/${encodeURIComponent(check.publicationId)}/subscriptions/by_email/${encodeURIComponent(who.email)}`,
          { headers: { authorization: `Bearer ${secret(ctx, check.apiKeyEnv)}`, accept: "application/json" } },
        );
        if (res.status === 404) return false;
        if (!res.ok) throw new Error(`beehiiv HTTP ${res.status}`);
        const { data } = (await res.json()) as { data?: { status?: string; subscription_tier?: string; subscription_premium_tier_names?: string[] } };
        if (data?.status !== "active" || data.subscription_tier !== "premium") return false;
        return !check.tiers.length || (data.subscription_premium_tier_names ?? []).some((t) => check.tiers.includes(t));
      }
      case "list": {
        if (!who.email) return false;
        if (ctx.subscriberLookup) return await ctx.subscriberLookup(who.email);
        const list = (ctx.env[check.emailsEnv] ?? "").toLowerCase().split(/[\s,;]+/);
        return list.includes(who.email.toLowerCase());
      }
    }
  } catch (e) {
    logError(`check-${check.type}`, (e as Error).message);
    return false;
  }
}

/** Pull email addresses out of a CSV or plain list, such as a Substack subscriber export. */
export function emailsFromList(text: string): string[] {
  const found = text.toLowerCase().match(/[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? [];
  return [...new Set(found)];
}

export { fromB64url };
