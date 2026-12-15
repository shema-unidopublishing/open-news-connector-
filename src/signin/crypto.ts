/**
 * Small crypto helpers for reader sign-in and hosted setups, built only on
 * Web Crypto so they run unchanged on Workers and Node.
 *
 * - seal/open: AES-256-GCM, for anything that leaves the server and must come
 *   back untouched and unread (OAuth codes, refresh tokens, client ids, stored
 *   publisher keys).
 * - signJwt/verifyJwt: HS256 access tokens that this connector issues itself.
 * - deriveKey: one master secret becomes a separate key per setup and purpose.
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 2 ? "==" : s.length % 4 === 3 ? "=" : "";
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256(input: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(input)));
}

/** A 32-byte key for one purpose, derived with HKDF from a master secret. */
export async function deriveKey(master: string, purpose: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!master || master.length < 16) throw new Error("A master secret of at least 16 characters is required");
  const base = await crypto.subtle.importKey("raw", enc.encode(master), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("publisher-news-connector"), info: enc.encode(purpose) },
    base,
    256,
  );
  return new Uint8Array(bits);
}

export async function hmac(key: Uint8Array<ArrayBuffer>, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Encrypt a JSON value. `purpose` is bound in, so a value sealed for one use can't be replayed as another. */
export async function seal(key: Uint8Array<ArrayBuffer>, purpose: string, value: unknown): Promise<string> {
  const k = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(purpose) }, k, enc.encode(JSON.stringify(value))),
  );
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64url(out);
}

/** Decrypt a sealed value, or return undefined if it was tampered with, is for another purpose, or isn't ours. */
export async function open<T>(key: Uint8Array<ArrayBuffer>, purpose: string, sealed: string): Promise<T | undefined> {
  try {
    const raw = fromB64url(sealed);
    if (raw.length < 29) return undefined;
    const k = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12), additionalData: enc.encode(purpose) }, k, raw.slice(12));
    return JSON.parse(dec.decode(pt)) as T;
  } catch {
    return undefined;
  }
}

export async function signJwt(key: Uint8Array<ArrayBuffer>, claims: Record<string, unknown>): Promise<string> {
  const head = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify(claims)));
  return `${head}.${body}.${b64url(await hmac(key, `${head}.${body}`))}`;
}

export async function verifyJwt(key: Uint8Array<ArrayBuffer>, token: string, nowSec: number): Promise<Record<string, unknown> | undefined> {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) return undefined;
  try {
    const header = JSON.parse(dec.decode(fromB64url(h))) as { alg?: string };
    if (header.alg !== "HS256") return undefined;
    if (!timingSafeEqual(b64url(await hmac(key, `${h}.${p}`)), s)) return undefined;
    const claims = JSON.parse(dec.decode(fromB64url(p))) as Record<string, unknown>;
    if (typeof claims.exp !== "number" || claims.exp < nowSec) return undefined;
    return claims;
  } catch {
    return undefined;
  }
}

/** Read a JWT's payload without checking its signature. Only for tokens received directly from a provider's token endpoint over TLS. */
export function jwtPayload(token: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(dec.decode(fromB64url(token.split(".")[1] ?? ""))) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(await sha256(verifier));
}

export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
