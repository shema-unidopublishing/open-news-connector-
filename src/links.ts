/**
 * Signed click-through links. Links handed to the assistant point at this
 * server's /r endpoint, which records the click and redirects to the
 * publisher. The signature stops the endpoint from being used as an open
 * redirect, and the host allow-list is checked again on the way out.
 */
import { hostAllowed } from "./adapters/rss.js";

export type LinkTarget = "article" | "subscribe";

async function sign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class LinkSigner {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
    private readonly allowedHosts: string[],
  ) {}

  async tracked(articleId: string, target: LinkTarget, url: string): Promise<string> {
    const sig = await sign(this.secret, `${articleId}|${target}|${url}`);
    const q = new URLSearchParams({ a: articleId, t: target, u: url, s: sig });
    return `${this.baseUrl}/r?${q}`;
  }

  /** Returns the destination if the link is genuine, otherwise undefined. */
  async verify(params: URLSearchParams): Promise<{ articleId: string; target: LinkTarget; url: string } | undefined> {
    const articleId = params.get("a") ?? "";
    const target = params.get("t");
    const url = params.get("u") ?? "";
    const s = params.get("s") ?? "";
    if (target !== "article" && target !== "subscribe") return undefined;
    if (!hostAllowed(url, this.allowedHosts)) return undefined;
    const expected = await sign(this.secret, `${articleId}|${target}|${url}`);
    return timingSafeEqual(expected, s) ? { articleId, target, url } : undefined;
  }
}
