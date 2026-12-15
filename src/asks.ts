/**
 * Honest "readers asked" counts for publishers that aren't on yet.
 *
 * When a reader presses a button that sends or copies an ask (on the picker,
 * or the one-tap link from inside Claude or ChatGPT), the page posts the
 * publisher ids here. Each publisher is counted at most once per reader:
 * the reader is a keyed hash of their network address, so we can't tell who
 * they are, only that this address already counted. Nothing else about the
 * reader or their note is stored. Counts start at zero; none are seeded.
 */
import type { D1Like } from "./metering.js";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ask_counts (publisher TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS ask_seen (k TEXT PRIMARY KEY, at TEXT NOT NULL)",
];

export class AskCounter {
  private ready?: Promise<void>;
  constructor(
    private readonly db: D1Like,
    private readonly secret: string,
    private readonly known: Set<string>,
  ) {}

  private init(): Promise<void> {
    return (this.ready ??= (async () => {
      for (const s of SCHEMA) await this.db.prepare(s).all();
    })().catch((e) => {
      this.ready = undefined;
      throw e;
    }));
  }

  private async key(who: string, id: string): Promise<string> {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(this.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`ask|${who}|${id}`)));
    return Array.from(mac.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** Counts each known id once for this reader. Returns how many were new. */
  async record(who: string, ids: string[], at: string): Promise<number> {
    await this.init();
    // The one-way keys that stop double counting are deleted after 90 days; only the totals stay.
    const t = Date.parse(at);
    if (Number.isFinite(t)) await this.db.prepare("DELETE FROM ask_seen WHERE at < ?").bind(new Date(t - 90 * 86_400_000).toISOString()).run();
    let added = 0;
    for (const id of [...new Set(ids)].filter((x) => this.known.has(x)).slice(0, 60)) {
      const k = await this.key(who, id);
      const r = await this.db.prepare("INSERT INTO ask_seen (k, at) VALUES (?, ?) ON CONFLICT(k) DO NOTHING RETURNING k").bind(k, at).all<{ k: string }>();
      if (!r.results.length) continue;
      await this.db.prepare("INSERT INTO ask_counts (publisher, n) VALUES (?, 1) ON CONFLICT(publisher) DO UPDATE SET n = n + 1").bind(id).run();
      added++;
    }
    return added;
  }

  async counts(): Promise<Record<string, number>> {
    await this.init();
    const r = await this.db.prepare("SELECT publisher, n FROM ask_counts WHERE n > 0").all<{ publisher: string; n: number }>();
    return Object.fromEntries(r.results.filter((x) => this.known.has(x.publisher)).map((x) => [x.publisher, x.n]));
  }
}

/** Handles GET /asks.json and POST /asks. Returns undefined for other paths. */
export async function handleAsks(req: Request, counter: AskCounter | undefined, now: () => number = Date.now): Promise<Response | undefined> {
  const url = new URL(req.url);
  if (url.pathname === "/asks.json" && (req.method === "GET" || req.method === "HEAD")) {
    const counts = counter ? await counter.counts() : {};
    return new Response(JSON.stringify({ counts }), { headers: { "content-type": "application/json", "cache-control": "public, max-age=60" } });
  }
  if (url.pathname === "/asks" && req.method === "POST") {
    if (!counter) return new Response(null, { status: 204 });
    // Only the picker on this site may post, so other sites can't inflate counts through a reader's browser.
    const origin = req.headers.get("origin");
    if (origin && origin !== url.origin) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
    const text = await req.text();
    if (text.length > 4000) return new Response(JSON.stringify({ error: "too_large" }), { status: 413, headers: { "content-type": "application/json" } });
    let ids: unknown;
    try {
      ids = (JSON.parse(text) as { ids?: unknown }).ids;
    } catch {
      return new Response(JSON.stringify({ error: "bad_json" }), { status: 400, headers: { "content-type": "application/json" } });
    }
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) return new Response(JSON.stringify({ error: "bad_ids" }), { status: 400, headers: { "content-type": "application/json" } });
    const who = req.headers.get("cf-connecting-ip") ?? "unknown";
    const added = await counter.record(who, ids as string[], new Date(now()).toISOString());
    return new Response(JSON.stringify({ added }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
  return undefined;
}
