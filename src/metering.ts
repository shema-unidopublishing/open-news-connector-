/**
 * Usage metering: what the assistant asked for, what it was given, and what
 * readers clicked through to. This is the record a publisher would use to
 * reconcile usage with an AI platform, or to see whether the connector sends
 * readers back to them.
 */

export type MeterEvent =
  | { type: "search"; at: string; reader: string; tier: string; results: number; client?: string }
  | { type: "article"; at: string; reader: string; tier: string; articleId: string; body: string; words: number; client?: string }
  | { type: "paywall"; at: string; reader: string; tier: string; articleId: string; client?: string }
  | { type: "click"; at: string; articleId: string; target: "article" | "subscribe" }
  | { type: "brief"; at: string; reader: string; tier: string; stories: number; topical?: boolean; format?: string; client?: string };

export interface MeterSink {
  record(e: MeterEvent): Promise<void>;
  stats(): Promise<Stats>;
}

export interface Stats {
  since: string;
  totals: Record<MeterEvent["type"], number>;
  wordsServed: number;
  byTier: Record<string, number>;
  topArticles: Array<{ articleId: string; views: number; clicks: number }>;
  recent: MeterEvent[];
}

const emptyTotals = () => ({ search: 0, article: 0, paywall: 0, click: 0, brief: 0 });

/** Keeps counts in memory and writes each event to the log as one JSON line. */
export class MemorySink implements MeterSink {
  private readonly since = new Date().toISOString();
  private totals = emptyTotals();
  private words = 0;
  private tiers: Record<string, number> = {};
  private articles = new Map<string, { views: number; clicks: number }>();
  private recentEvents: MeterEvent[] = [];

  constructor(private readonly log: (line: string) => void = (l) => console.log(l)) {}

  async record(e: MeterEvent): Promise<void> {
    this.totals[e.type]++;
    if ("tier" in e) this.tiers[e.tier] = (this.tiers[e.tier] ?? 0) + 1;
    if (e.type === "article") this.words += e.words;
    if (e.type === "article" || e.type === "click") {
      const row = this.articles.get(e.articleId) ?? { views: 0, clicks: 0 };
      if (e.type === "article") row.views++;
      else row.clicks++;
      this.articles.set(e.articleId, row);
    }
    this.recentEvents.unshift(e);
    this.recentEvents.length = Math.min(this.recentEvents.length, 50);
    this.log(JSON.stringify({ meter: e }));
  }

  async stats(): Promise<Stats> {
    return {
      since: this.since,
      totals: { ...this.totals },
      wordsServed: this.words,
      byTier: { ...this.tiers },
      topArticles: [...this.articles.entries()]
        .map(([articleId, v]) => ({ articleId, ...v }))
        .sort((a, b) => b.views + b.clicks - (a.views + a.clicks))
        .slice(0, 10),
      recent: this.recentEvents.slice(0, 20),
    };
  }
}

/** Minimal D1 surface, so this file needs no Cloudflare types. */
export interface D1Like {
  prepare(sql: string): { bind(...v: unknown[]): { run(): Promise<unknown>; all<T>(): Promise<{ results: T[] }> }; all<T>(): Promise<{ results: T[] }> };
}

/** How long usage records are kept. The privacy page states this. */
export const RETENTION_DAYS = 90;

export const D1_SCHEMA = `CREATE TABLE IF NOT EXISTS meter_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  reader TEXT,
  tier TEXT,
  article_id TEXT,
  words INTEGER,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS meter_events_type_at ON meter_events(type, at);`;

/** Durable metering in Cloudflare D1. Counts survive restarts and are shared across instances. */
export class D1Sink implements MeterSink {
  private ready?: Promise<unknown>;
  constructor(private readonly db: D1Like) {}

  private init() {
    this.ready ??= (async () => {
      for (const stmt of D1_SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) await this.db.prepare(stmt).all();
    })();
    return this.ready;
  }

  private prunedAt = 0;

  async record(e: MeterEvent): Promise<void> {
    await this.init();
    // Usage records are kept for 90 days, then deleted.
    const t = Date.parse(e.at);
    if (Number.isFinite(t) && t - this.prunedAt > 3_600_000) {
      this.prunedAt = t;
      await this.db.prepare("DELETE FROM meter_events WHERE at < ?").bind(new Date(t - RETENTION_DAYS * 86_400_000).toISOString()).run();
    }
    const reader = "reader" in e ? e.reader : null;
    const tier = "tier" in e ? e.tier : null;
    const words = e.type === "article" ? e.words : null;
    const detail = JSON.stringify(e);
    await this.db
      .prepare("INSERT INTO meter_events (at, type, reader, tier, article_id, words, detail) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(e.at, e.type, reader, tier, "articleId" in e ? e.articleId : null, words, detail)
      .run();
    console.log(JSON.stringify({ meter: e }));
  }

  async stats(): Promise<Stats> {
    await this.init();
    const totals = emptyTotals();
    const byType = await this.db.prepare("SELECT type, COUNT(*) AS n, COALESCE(SUM(words),0) AS w, MIN(at) AS since FROM meter_events GROUP BY type").all<{ type: keyof typeof totals; n: number; w: number; since: string }>();
    let words = 0;
    let since = new Date().toISOString();
    for (const r of byType.results) {
      totals[r.type] = r.n;
      words += r.w;
      if (r.since < since) since = r.since;
    }
    const tiers = await this.db.prepare("SELECT tier, COUNT(*) AS n FROM meter_events WHERE tier IS NOT NULL GROUP BY tier").all<{ tier: string; n: number }>();
    const top = await this.db
      .prepare(
        "SELECT article_id AS articleId, SUM(type='article') AS views, SUM(type='click') AS clicks FROM meter_events WHERE article_id IS NOT NULL GROUP BY article_id ORDER BY views + clicks DESC LIMIT 10",
      )
      .all<{ articleId: string; views: number; clicks: number }>();
    const recent = await this.db.prepare("SELECT detail FROM meter_events ORDER BY id DESC LIMIT 20").all<{ detail: string }>();
    return {
      since,
      totals,
      wordsServed: words,
      byTier: Object.fromEntries(tiers.results.map((r) => [r.tier, r.n])),
      topArticles: top.results,
      recent: recent.results.map((r) => JSON.parse(r.detail) as MeterEvent),
    };
  }
}
