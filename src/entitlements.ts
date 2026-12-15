/**
 * Decides whether the reader behind a request is a subscriber.
 *
 * The connector never stores reader identities. It looks at the credential
 * on the request (an OAuth bearer token, or a demo key), asks the configured
 * provider, and keeps only a one-way hash of the reader id for metering.
 */
import type { EntitlementConfig } from "./config.js";

export type Tier = "anonymous" | "subscriber";

export interface Entitlement {
  tier: Tier;
  /** Hash of the reader id, or "anonymous". Safe to log. */
  readerHash: string;
  /** Which check produced this answer, for logs and debugging. */
  via: string;
}

export interface EntitlementContext {
  env: Record<string, string | undefined>;
  fetch?: typeof fetch;
  now?: () => number;
}

const ANON: Entitlement = { tier: "anonymous", readerHash: "anonymous", via: "no-credential" };

/** Pull a reader credential from the request: an Authorization bearer token, or ?key= for demo links. */
export function readCredential(req: Request): string | undefined {
  const auth = req.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim() || undefined;
  const key = new URL(req.url).searchParams.get("key");
  return key || undefined;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function readerHash(id: string): Promise<string> {
  return "r_" + (await sha256Hex("reader:" + id)).slice(0, 16);
}

function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 2 ? "==" : s.length % 4 === 3 ? "=" : "";
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class EntitlementService {
  private webhookCache = new Map<string, { until: number; value: Entitlement }>();
  private jwks?: { until: number; keys: JsonWebKey[] };

  constructor(
    private readonly cfg: EntitlementConfig,
    private readonly ctx: EntitlementContext,
  ) {}

  private now() {
    return (this.ctx.now ?? Date.now)();
  }

  async check(credential: string | undefined): Promise<Entitlement> {
    switch (this.cfg.type) {
      case "none":
        return { ...ANON, via: "none" };
      case "open":
        return { tier: "subscriber", readerHash: "anonymous", via: "open" };
      case "demo-keys": {
        if (!credential) return ANON;
        const tier = this.cfg.keys[credential];
        if (!tier) return { ...ANON, via: "demo-key-unknown" };
        return { tier, readerHash: await readerHash("demo:" + credential), via: "demo-key" };
      }
      case "webhook":
        return credential ? this.checkWebhook(credential) : ANON;
      case "jwt":
        return credential ? this.checkJwt(credential) : ANON;
      case "signin":
        // Sign-in tokens are checked by the connector's own OAuth server (src/signin/oauth.ts).
        return ANON;
    }
  }

  private async checkWebhook(token: string): Promise<Entitlement> {
    if (this.cfg.type !== "webhook") throw new Error("unreachable");
    const cacheKey = await sha256Hex(token);
    const hit = this.webhookCache.get(cacheKey);
    if (hit && hit.until > this.now()) return hit.value;

    const secret = this.ctx.env[this.cfg.secretEnv];
    if (!secret) throw new Error(`Missing secret ${this.cfg.secretEnv} for the entitlement webhook`);
    const body = JSON.stringify({ token });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
    let value: Entitlement;
    try {
      const res = await (this.ctx.fetch ?? fetch)(this.cfg.url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-signature": await hmacHex(secret, body) },
        body,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { entitled?: unknown; readerId?: unknown };
      value = {
        tier: data.entitled === true ? "subscriber" : "anonymous",
        readerHash: await readerHash(typeof data.readerId === "string" ? data.readerId : token),
        via: "webhook",
      };
    } catch {
      // Fail closed: if the publisher's system can't answer, treat the reader as anonymous.
      return { ...ANON, via: "webhook-error" };
    } finally {
      clearTimeout(timer);
    }
    this.webhookCache.set(cacheKey, { until: this.now() + this.cfg.cacheSeconds * 1000, value });
    return value;
  }

  private async keys(): Promise<JsonWebKey[]> {
    if (this.cfg.type !== "jwt") throw new Error("unreachable");
    if (this.jwks && this.jwks.until > this.now()) return this.jwks.keys;
    const res = await (this.ctx.fetch ?? fetch)(this.cfg.jwksUrl);
    if (!res.ok) throw new Error(`JWKS HTTP ${res.status}`);
    const { keys } = (await res.json()) as { keys: JsonWebKey[] };
    this.jwks = { until: this.now() + 3600_000, keys };
    return keys;
  }

  private async checkJwt(token: string): Promise<Entitlement> {
    if (this.cfg.type !== "jwt") throw new Error("unreachable");
    try {
      const [h, p, s] = token.split(".");
      if (!h || !p || !s) return { ...ANON, via: "jwt-malformed" };
      const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h))) as { alg?: string; kid?: string };
      const algs: Record<string, { import: RsaHashedImportParams | EcKeyImportParams; verify: AlgorithmIdentifier | EcdsaParams }> = {
        RS256: { import: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, verify: { name: "RSASSA-PKCS1-v1_5" } },
        ES256: { import: { name: "ECDSA", namedCurve: "P-256" }, verify: { name: "ECDSA", hash: "SHA-256" } },
      };
      const alg = header.alg ? algs[header.alg] : undefined;
      if (!alg) return { ...ANON, via: "jwt-bad-alg" };
      const jwk = (await this.keys()).find((k) => (k as { kid?: string }).kid === header.kid) ?? (header.kid ? undefined : (await this.keys())[0]);
      if (!jwk) return { ...ANON, via: "jwt-unknown-key" };
      const key = await crypto.subtle.importKey("jwk", jwk, alg.import, false, ["verify"]);
      const ok = await crypto.subtle.verify(alg.verify, key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
      if (!ok) return { ...ANON, via: "jwt-bad-signature" };

      const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(p))) as Record<string, unknown>;
      const nowSec = this.now() / 1000;
      const aud = claims.aud;
      const audOk = Array.isArray(aud) ? aud.includes(this.cfg.audience) : aud === this.cfg.audience;
      if (claims.iss !== this.cfg.issuer || !audOk) return { ...ANON, via: "jwt-wrong-issuer-or-audience" };
      if (typeof claims.exp !== "number" || claims.exp < nowSec - 30) return { ...ANON, via: "jwt-expired" };
      if (typeof claims.nbf === "number" && claims.nbf > nowSec + 30) return { ...ANON, via: "jwt-not-yet-valid" };

      const value = claims[this.cfg.claim];
      const entitled = this.cfg.claimValue
        ? Array.isArray(value)
          ? value.includes(this.cfg.claimValue)
          : value === this.cfg.claimValue
        : value === true;
      return {
        tier: entitled ? "subscriber" : "anonymous",
        readerHash: await readerHash(String(claims.sub ?? token)),
        via: "jwt",
      };
    } catch {
      return { ...ANON, via: "jwt-error" };
    }
  }
}
