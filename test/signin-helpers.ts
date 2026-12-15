/** Shared bits for the sign-in and hosted setup tests. */
import { DatabaseSync } from "node:sqlite";
import { pkceChallenge } from "../src/signin/crypto.js";
import type { D1Stmt, SetupDb } from "../src/setup/store.js";

export const REDIRECT = "https://claude.example/api/mcp/auth_callback";

export async function mcpCall(handle: (r: Request) => Promise<Response>, url: string, name: string, args: Record<string, unknown>, token?: string) {
  const res = await handle(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  return { status: res.status, headers: res.headers, body: res.status === 200 ? ((await res.json()) as { result?: { structuredContent?: Record<string, unknown> } }) : await res.text() };
}

/** Runs the OAuth dance up to the point where the connector shows its own sign-in page or redirects upstream. */
export async function startAuth(handle: (r: Request) => Promise<Response>, base: string) {
  const reg = await handle(new Request(`${base}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Test assistant" }) }));
  if (reg.status !== 201) throw new Error(`register ${reg.status}: ${await reg.text()}`);
  const { client_id } = (await reg.json()) as { client_id: string };
  const verifier = "v".repeat(20) + Math.random().toString(36).slice(2) + "x".repeat(30);
  const u = new URL(`${base}/authorize`);
  u.search = new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, state: "st123", code_challenge: await pkceChallenge(verifier), code_challenge_method: "S256" }).toString();
  const res = await handle(new Request(u));
  return { client_id, verifier, res };
}

export function hiddenValue(html: string, name: string): string {
  const m = new RegExp(`name="${name}" value="([^"]+)"`).exec(html);
  if (!m) throw new Error(`no ${name} in page`);
  return m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

export async function exchange(handle: (r: Request) => Promise<Response>, base: string, body: Record<string, string>) {
  const res = await handle(new Request(`${base}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) }));
  return { status: res.status, json: (await res.json()) as Record<string, string> };
}

/** An unsigned JWT, standing in for tokens an identity provider returns over TLS. */
export function fakeJwt(claims: Record<string, unknown>): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "RS256", typ: "JWT" })}.${b(claims)}.c2ln`;
}

/** A stand-in for Cloudflare D1, on Node's built-in SQLite. */
export function sqliteD1(): SetupDb & { raw: DatabaseSync } {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql: string, params: unknown[]): D1Stmt => ({
    bind: (...v: unknown[]) => stmt(sql, v),
    run: async () => db.prepare(sql).run(...(params as never[])),
    all: async <T>() => ({ results: db.prepare(sql).all(...(params as never[])) as T[] }),
    first: async <T>() => (db.prepare(sql).get(...(params as never[])) as T) ?? null,
  });
  return { prepare: (sql: string) => stmt(sql, []), raw: db };
}

