/**
 * Where hosted setups live: one D1 row each.
 *
 * - The config (feed, rules, vendor settings) is stored as plain JSON. It holds no keys.
 * - The publisher's keys are sealed with AES-GCM under a key derived from the
 *   Worker secret SETUP_MASTER_KEY and bound to the setup's slug. They are
 *   opened only in memory to serve that setup, and never logged or shown back.
 * - A Substack subscriber list is stored as keyed hashes of the emails, not the emails.
 * - The manage token is random; only its SHA-256 is stored.
 */
import type { PublisherConfig } from "../config-schema.js";
import type { OnceStore } from "../signin/oauth.js";
import { b64url, deriveKey, hmac, open, randomToken, seal, sha256 } from "../signin/crypto.js";

export interface D1Stmt {
  bind(...v: unknown[]): D1Stmt;
  run(): Promise<unknown>;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
}
export interface SetupDb {
  prepare(sql: string): D1Stmt;
}

export const SETUP_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS setups (slug TEXT PRIMARY KEY, vendor TEXT NOT NULL, config TEXT NOT NULL, secrets TEXT NOT NULL, list TEXT, manage_hash TEXT NOT NULL, ip_hash TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS setups_created ON setups(created_at)`,
  `CREATE TABLE IF NOT EXISTS signin_once (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER NOT NULL)`,
];

export const SETUP_TTL_DAYS = 14;
export const MAX_ACTIVE = 200;
export const MAX_PER_IP_HOUR = 10;

export interface StoredSetup {
  slug: string;
  vendor: string;
  config: PublisherConfig;
  secrets: Record<string, string>;
  /** Hashed subscriber emails, for list checks. */
  list?: Set<string>;
  expiresAt: number;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export class SetupStore {
  private ready?: Promise<void>;
  constructor(private readonly db: SetupDb, private readonly master: string, private readonly now: () => number = Date.now) {}

  init(): Promise<void> {
    this.ready ??= (async () => {
      for (const s of SETUP_SCHEMA) await this.db.prepare(s).run();
    })();
    return this.ready;
  }

  private secretsKey() {
    return deriveKey(this.master, "setup-secrets");
  }

  /** Per-setup secrets the hosted connector needs for its own tokens and links. */
  async derivedEnv(slug: string): Promise<Record<string, string>> {
    return {
      SIGNIN_SECRET: b64url(await deriveKey(this.master, `signin:${slug}`)),
      LINK_SIGNING_SECRET: b64url(await deriveKey(this.master, `links:${slug}`)),
    };
  }

  async emailHash(slug: string, email: string): Promise<string> {
    const k = await deriveKey(this.master, `list:${slug}`);
    return hex((await hmac(k, email.trim().toLowerCase())).slice(0, 16));
  }

  async ipHash(ip: string): Promise<string> {
    const k = await deriveKey(this.master, "ip");
    return hex((await hmac(k, ip)).slice(0, 12));
  }

  /** Throws a plain message when the demo is full or this address has made too many setups. */
  async checkCapacity(ipHash: string): Promise<string | undefined> {
    await this.init();
    const now = this.now();
    await this.db.prepare(`DELETE FROM setups WHERE expires_at < ?`).bind(now).run();
    await this.db.prepare(`DELETE FROM signin_once WHERE exp < ?`).bind(Math.floor(now / 1000)).run();
    const active = await this.db.prepare(`SELECT COUNT(*) AS n FROM setups`).first<{ n: number }>();
    if ((active?.n ?? 0) >= MAX_ACTIVE) return "The demo is full right now. Please try again in a few days.";
    const recent = await this.db.prepare(`SELECT COUNT(*) AS n FROM setups WHERE ip_hash = ? AND created_at > ?`).bind(ipHash, now - 3600_000).first<{ n: number }>();
    if ((recent?.n ?? 0) >= MAX_PER_IP_HOUR) return "You've made several setups in the last hour. Please wait a while and try again.";
    return undefined;
  }

  async create(input: { slug: string; vendor: string; config: PublisherConfig; secrets: Record<string, string>; subscriberEmails?: string[]; ipHash: string }): Promise<{ manageToken: string; expiresAt: number }> {
    await this.init();
    const now = this.now();
    const expiresAt = now + SETUP_TTL_DAYS * 86400_000;
    const sealed = await seal(await this.secretsKey(), `secrets:${input.slug}`, input.secrets);
    let list: string | null = null;
    if (input.subscriberEmails) {
      const hashes = await Promise.all(input.subscriberEmails.map((e) => this.emailHash(input.slug, e)));
      list = hashes.sort().join("\n");
    }
    const manageToken = randomToken(24);
    await this.db
      .prepare(`INSERT INTO setups (slug, vendor, config, secrets, list, manage_hash, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(input.slug, input.vendor, JSON.stringify(input.config), sealed, list, hex(await sha256(manageToken)), input.ipHash, now, expiresAt)
      .run();
    return { manageToken, expiresAt };
  }

  async get(slug: string): Promise<StoredSetup | undefined> {
    await this.init();
    const row = await this.db.prepare(`SELECT slug, vendor, config, secrets, list, expires_at FROM setups WHERE slug = ?`).bind(slug).first<{
      slug: string; vendor: string; config: string; secrets: string; list: string | null; expires_at: number;
    }>();
    if (!row) return undefined;
    if (row.expires_at < this.now()) {
      await this.db.prepare(`DELETE FROM setups WHERE slug = ?`).bind(slug).run();
      return undefined;
    }
    const secrets = await open<Record<string, string>>(await this.secretsKey(), `secrets:${slug}`, row.secrets);
    if (!secrets) throw new Error("A stored setup could not be opened");
    return {
      slug: row.slug,
      vendor: row.vendor,
      config: JSON.parse(row.config) as PublisherConfig,
      secrets,
      list: row.list ? new Set(row.list.split("\n")) : undefined,
      expiresAt: row.expires_at,
    };
  }

  /** Deletes a setup if the manage token matches. */
  async delete(slug: string, manageToken: string): Promise<boolean> {
    await this.init();
    const h = hex(await sha256(manageToken));
    const row = await this.db.prepare(`SELECT manage_hash FROM setups WHERE slug = ?`).bind(slug).first<{ manage_hash: string }>();
    if (!row || row.manage_hash !== h) return false;
    await this.db.prepare(`DELETE FROM setups WHERE slug = ?`).bind(slug).run();
    return true;
  }

  /** Replaces a Substack setup's hashed list if the manage token matches. Returns false otherwise. */
  async replaceList(slug: string, manageToken: string, emails: string[]): Promise<boolean> {
    await this.init();
    const h = hex(await sha256(manageToken));
    const row = await this.db.prepare(`SELECT vendor, manage_hash, expires_at FROM setups WHERE slug = ?`).bind(slug).first<{ vendor: string; manage_hash: string; expires_at: number }>();
    if (!row || row.manage_hash !== h || row.expires_at < this.now() || row.vendor !== "substack") return false;
    const hashes = await Promise.all(emails.map((e) => this.emailHash(slug, e)));
    await this.db.prepare(`UPDATE setups SET list = ? WHERE slug = ?`).bind(hashes.sort().join("\n"), slug).run();
    return true;
  }

  async info(slug: string, manageToken: string): Promise<{ vendor: string; name: string; expiresAt: number } | undefined> {
    await this.init();
    const h = hex(await sha256(manageToken));
    const row = await this.db.prepare(`SELECT vendor, config, manage_hash, expires_at FROM setups WHERE slug = ?`).bind(slug).first<{ vendor: string; config: string; manage_hash: string; expires_at: number }>();
    if (!row || row.manage_hash !== h || row.expires_at < this.now()) return undefined;
    return { vendor: row.vendor, name: (JSON.parse(row.config) as PublisherConfig).publisher.name, expiresAt: row.expires_at };
  }
}

/** Single-use and try counters for sign-in, shared across Worker instances. */
export class D1OnceStore implements OnceStore {
  constructor(private readonly db: SetupDb, private readonly prefix: string, private readonly store: SetupStore) {}
  async use(key: string, ttl: number): Promise<number> {
    await this.store.init();
    const k = hex(await sha256(`${this.prefix}:${key}`));
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const row = await this.db
      .prepare(`INSERT INTO signin_once (k, n, exp) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n`)
      .bind(k, exp)
      .first<{ n: number }>();
    return row?.n ?? 1;
  }
}
