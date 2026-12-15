/**
 * Central bank policy rates for the policy_rates tool.
 *
 * The base is the BIS "Central bank policy rates" dataset (WS_CBPOL), which
 * covers about forty central banks but is updated weekly. Same-day top-ups come
 * from the banks' own data feeds where their terms allow reuse: the New York
 * Fed, the ECB, the Bank of Canada, Norges Bank, Sveriges Riksbank and Banco de
 * México. Every row names its source, and the notices each source requires are
 * returned with every answer.
 *
 * Any feed that fails is skipped and listed as unavailable, so one outage never
 * sinks the answer.
 */

const UA = "news-connector-rates/1.0 (+https://news.unidopublishing.com/sources)";
const DAY = 86_400_000;
/** Series whose last value is older than this are retired (euro legacy currencies and the like). */
const STALE_DAYS = 120;
const HISTORY_DAYS = 400;

export interface Point {
  date: string;
  value: number;
}

export interface PolicyRow {
  country: string;
  code: string;
  bank: string;
  /** Percent. For the United States this is the midpoint of the target range, as the BIS reports it. */
  rate: number;
  /** How to show the rate, such as "3.75 to 4.00 (target range)". */
  display: string;
  asOf: string;
  /** Date the rate last changed, when the history we hold shows one. */
  lastChange?: string;
  previous?: number;
  /** When no change shows in the history we hold, the rate has been unchanged since at least this date. */
  unchangedSince?: string;
  sources: string[];
}

export interface OtherRow {
  name: string;
  country: string;
  rate: number;
  asOf: string;
  source: string;
}

export interface RatesSnapshot {
  rows: PolicyRow[];
  other: OtherRow[];
  unavailable: string[];
  notices: string[];
  fetchedAt: string;
}

type Fetch = typeof fetch;

// ---------- parsers ----------

/** Splits CSV text into rows, honoring quoted fields. Detects ";" or "," from the header. */
export function parseCsv(text: string): string[][] {
  const firstLine = text.slice(0, text.indexOf("\n") >= 0 ? text.indexOf("\n") : text.length);
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** CSV rows as objects keyed by the header row. */
export function csvRecords(text: string): Array<Record<string, string>> {
  const [head, ...rest] = parseCsv(text.replace(/^﻿/, ""));
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return rest.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

/** The latest value and date from a BIS RSS-CB feed (as Banco de México publishes). */
export function parseRssCb(xml: string): Point | undefined {
  const item = /<item\b[\s\S]*?<\/item>/i.exec(xml)?.[0] ?? xml;
  const v = /<cb:value\b[^>]*>\s*(-?[\d.]+)\s*<\/cb:value>/i.exec(item)?.[1];
  const d = /<dc:date>\s*([^<]+?)\s*<\/dc:date>/i.exec(item)?.[1] ?? /<cb:observationPeriod\b[^>]*>\s*([^<]+?)\s*</i.exec(item)?.[1];
  if (!v || !d) return undefined;
  const value = Number(v);
  if (!Number.isFinite(value)) return undefined;
  return { date: d.slice(0, 10), value };
}

/**
 * The latest rate and when it last changed, from a date-ordered series.
 * Walks back from the newest point to the first one with a different value.
 */
export function lastChange(series: Point[]): { rate: number; asOf: string; lastChange?: string; previous?: number; unchangedSince?: string } | undefined {
  const s = series.filter((p) => Number.isFinite(p.value)).sort((a, b) => a.date.localeCompare(b.date));
  if (!s.length) return undefined;
  const last = s[s.length - 1];
  let i = s.length - 1;
  while (i > 0 && s[i - 1].value === last.value) i--;
  if (i === 0) return { rate: last.value, asOf: last.date, unchangedSince: s[0].date };
  return { rate: last.value, asOf: last.date, lastChange: s[i].date, previous: s[i - 1].value };
}

/** Joins a long base history with a short, newer top-up: the top-up wins from its first date on. */
export function mergeSeries(base: Point[], topUp: Point[]): Point[] {
  if (!topUp.length) return base;
  const from = topUp.reduce((m, p) => (p.date < m ? p.date : m), topUp[0].date);
  return [...base.filter((p) => p.date < from), ...topUp];
}

function fmt(n: number): string {
  return Math.abs(n * 100 - Math.round(n * 100)) < 1e-9 ? n.toFixed(2) : String(Number(n.toFixed(4)));
}

function isoDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

// ---------- sources ----------

const COUNTRY_FIX: Record<string, string> = { XM: "Euro area" };
const BANK_FIX: Record<string, string> = { XM: "European Central Bank", US: "Federal Reserve" };

interface BisMeta {
  country: string;
  bank: string;
}

async function getText(f: Fetch, url: string, accept: string): Promise<string> {
  const res = await f(url, { headers: { "user-agent": UA, accept }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} returned HTTP ${res.status}`);
  return res.text();
}

export async function fetchBis(f: Fetch, now: number): Promise<{ meta: Map<string, BisMeta>; history: Map<string, Point[]> }> {
  const base = "https://stats.bis.org/api/v1/data/WS_CBPOL/D./all";
  const start = isoDate(now - HISTORY_DAYS * DAY);
  const [full, data] = await Promise.all([
    getText(f, `${base}?lastNObservations=1&format=csv`, "text/csv"),
    getText(f, `${base}?startPeriod=${start}&detail=dataonly&format=csv`, "text/csv"),
  ]);
  const meta = new Map<string, BisMeta>();
  for (const r of csvRecords(full)) {
    const code = r.REF_AREA;
    if (!code || !r.OBS_VALUE || r.OBS_VALUE === "NaN") continue;
    if (now - Date.parse(r.TIME_PERIOD) > STALE_DAYS * DAY) continue;
    const country = COUNTRY_FIX[code] ?? /Central bank policy rates - (.+?) - Daily/.exec(r.TITLE)?.[1] ?? code;
    const bank = BANK_FIX[code] ?? r.SOURCE_REF.split(",")[0].trim();
    meta.set(code, { country, bank });
  }
  const history = new Map<string, Point[]>();
  for (const r of csvRecords(data)) {
    if (!meta.has(r.REF_AREA)) continue;
    const value = Number(r.OBS_VALUE);
    if (!r.TIME_PERIOD || !Number.isFinite(value) || r.OBS_VALUE === "") continue;
    const list = history.get(r.REF_AREA) ?? [];
    list.push({ date: r.TIME_PERIOD, value });
    history.set(r.REF_AREA, list);
  }
  return { meta, history };
}

interface NyFedRate {
  effectiveDate: string;
  type: string;
  percentRate: number;
  targetRateFrom?: number;
  targetRateTo?: number;
}

export async function fetchNyFed(f: Fetch): Promise<{ target: Point[]; range?: [number, number]; other: OtherRow[] }> {
  const [all, effr] = await Promise.all([
    getText(f, "https://markets.newyorkfed.org/api/rates/all/latest.json", "application/json"),
    getText(f, "https://markets.newyorkfed.org/api/rates/unsecured/effr/last/15.json", "application/json"),
  ]);
  const names: Record<string, string> = { SOFR: "SOFR", EFFR: "Effective federal funds rate (EFFR)", OBFR: "Overnight bank funding rate (OBFR)", TGCR: "Tri-party general collateral rate (TGCR)", BGCR: "Broad general collateral rate (BGCR)" };
  const other: OtherRow[] = ((JSON.parse(all).refRates ?? []) as NyFedRate[])
    .filter((r) => names[r.type] && Number.isFinite(r.percentRate))
    .map((r) => ({ name: names[r.type], country: "United States", rate: r.percentRate, asOf: r.effectiveDate, source: "Federal Reserve Bank of New York" }));
  const hist = ((JSON.parse(effr).refRates ?? []) as NyFedRate[]).filter((r) => typeof r.targetRateFrom === "number" && typeof r.targetRateTo === "number");
  const target = hist.map((r) => ({ date: r.effectiveDate, value: (r.targetRateFrom! + r.targetRateTo!) / 2 }));
  const newest = [...hist].sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0];
  return { target, range: newest ? [newest.targetRateFrom!, newest.targetRateTo!] : undefined, other };
}

export async function fetchEcb(f: Fetch): Promise<{ dfr: Point[]; other: OtherRow[] }> {
  const csv = await getText(f, "https://data-api.ecb.europa.eu/service/data/FM/D.U2.EUR.4F.KR.DFR+MRR_FR+MLFR.LEV?lastNObservations=15&detail=dataonly&format=csvdata", "text/csv");
  const by = new Map<string, Point[]>();
  for (const r of csvRecords(csv)) {
    const key = r.PROVIDER_FM_ID || r.KEY?.split(".")[4] || "";
    const value = Number(r.OBS_VALUE);
    if (!key || !r.TIME_PERIOD || !Number.isFinite(value) || r.OBS_VALUE === "") continue;
    by.set(key, [...(by.get(key) ?? []), { date: r.TIME_PERIOD, value }]);
  }
  const latest = (k: string) => [...(by.get(k) ?? [])].sort((a, b) => b.date.localeCompare(a.date))[0];
  const other: OtherRow[] = [];
  const mro = latest("MRR_FR");
  const mlf = latest("MLFR");
  if (mro) other.push({ name: "ECB main refinancing operations rate", country: "Euro area", rate: mro.value, asOf: mro.date, source: "European Central Bank" });
  if (mlf) other.push({ name: "ECB marginal lending facility rate", country: "Euro area", rate: mlf.value, asOf: mlf.date, source: "European Central Bank" });
  return { dfr: by.get("DFR") ?? [], other };
}

export async function fetchBankOfCanada(f: Fetch): Promise<Point[]> {
  const j = JSON.parse(await getText(f, "https://www.bankofcanada.ca/valet/observations/V39079/json?recent=15", "application/json")) as {
    observations?: Array<{ d: string; V39079?: { v: string } }>;
  };
  return (j.observations ?? []).map((o) => ({ date: o.d, value: Number(o.V39079?.v) })).filter((p) => Number.isFinite(p.value));
}

export async function fetchNorgesBank(f: Fetch): Promise<Point[]> {
  const csv = await getText(f, "https://data.norges-bank.no/api/data/IR/B.KPRA.SD.R?lastNObservations=15&format=csv", "text/csv");
  return csvRecords(csv)
    .map((r) => ({ date: r.TIME_PERIOD, value: Number(r.OBS_VALUE) }))
    .filter((p) => p.date && Number.isFinite(p.value));
}

export async function fetchRiksbank(f: Fetch, now: number): Promise<Point[]> {
  const j = JSON.parse(await getText(f, `https://api.riksbank.se/swea/v1/Observations/SECBREPOEFF/${isoDate(now - 21 * DAY)}/${isoDate(now)}`, "application/json")) as Array<{
    date: string;
    value: number;
  }>;
  return (Array.isArray(j) ? j : []).map((o) => ({ date: o.date, value: Number(o.value) })).filter((p) => Number.isFinite(p.value));
}

const BANXICO = "https://www.banxico.org.mx/rsscb/rss?BMXC_idioma=en&BMXC_canal=";

export async function fetchBanxico(f: Fetch): Promise<{ target?: Point; other: OtherRow[] }> {
  const get = async (canal: string) => parseRssCb(await getText(f, BANXICO + canal, "application/rss+xml, application/xml"));
  const [target, tiie, cetes, fondeo] = await Promise.allSettled([get("tasObj"), get("tiie"), get("cetes"), get("fondeo")]);
  const v = (s: PromiseSettledResult<Point | undefined>) => (s.status === "fulfilled" ? s.value : undefined);
  if (!v(target) && !v(tiie) && !v(cetes) && !v(fondeo)) throw new Error("Banco de México feeds returned nothing");
  const other: OtherRow[] = [];
  const add = (p: Point | undefined, name: string) => p && other.push({ name, country: "Mexico", rate: p.value, asOf: p.date, source: "Banco de México" });
  add(v(tiie), "TIIE 28-day interbank rate");
  add(v(cetes), "CETES 28-day Treasury bill yield");
  add(v(fondeo), "Bank funding rate (overnight interbank)");
  return { target: v(target), other };
}

// ---------- notices ----------

export const RATE_NOTICES = {
  bis: "Source: Bank for International Settlements (BIS), Central bank policy rates (data.bis.org). Use of this data does not imply BIS endorsement.",
  nyfed: (names: string[]) =>
    `The ${names.join(", ")} ${names.length > 1 ? "are" : "is"} subject to the Terms of Use posted at newyorkfed.org. The New York Fed is not responsible for publication of the ${names.join(", ")} by Open News Connector (Unido Publishing), does not sanction or endorse any particular republication, and has no liability for your use. Open News Connector is not affiliated with the New York Fed. The New York Fed does not sanction, endorse, or recommend any products or services offered by Open News Connector.`,
  sofr:
    'The Secured Overnight Financing Rate (SOFR) Data and Broad General Collateral Rate (BGCR) Data are calculated using data provided under a license granted to the New York Fed by DTCC Solutions LLC ("Solutions"), an affiliate of The Depository Trust & Clearing Corporation. Solutions, its affiliates, and third parties from which they obtained data have no liability for the content of this material.',
  ecb: "Source: ECB statistics.",
  boc: "Source: Bank of Canada. Bank of Canada data is free; the Bank does not endorse this service.",
  norges: "Source: Norges Bank.",
  riksbank: "Source: Sveriges Riksbank. This is not a partnership with the Riksbank.",
  banxico: "Source: Banco de México, https://www.banxico.org.mx",
};

// ---------- assembly ----------

export interface RatesDeps {
  fetch?: Fetch;
  now?: () => number;
}

/** A store shared by every copy of the Worker (the Cache API in production), so a fresh copy can skip the slow fetch. */
export interface RatesShare {
  get(): Promise<RatesSnapshot | undefined>;
  put(snap: RatesSnapshot): Promise<void>;
}

export async function buildRates(deps: RatesDeps = {}): Promise<RatesSnapshot> {
  const f = deps.fetch ?? fetch;
  const t = (deps.now ?? Date.now)();
  const [bis, ny, ecb, boc, nb, rb, mx] = await Promise.allSettled([
    fetchBis(f, t),
    fetchNyFed(f),
    fetchEcb(f),
    fetchBankOfCanada(f),
    fetchNorgesBank(f),
    fetchRiksbank(f, t),
    fetchBanxico(f),
  ]);
  const unavailable: string[] = [];
  const val = <T>(s: PromiseSettledResult<T>, name: string): T | undefined => {
    if (s.status === "fulfilled") return s.value;
    unavailable.push(name);
    console.error(JSON.stringify({ rates_error: name, detail: String((s.reason as Error)?.message ?? s.reason).slice(0, 160) }));
    return undefined;
  };
  const b = val(bis, "BIS");
  const n = val(ny, "New York Fed");
  const e = val(ecb, "ECB");
  const c = val(boc, "Bank of Canada");
  const no = val(nb, "Norges Bank");
  const r = val(rb, "Sveriges Riksbank");
  const m = val(mx, "Banco de México");

  const meta = new Map(b?.meta ?? []);
  const history = new Map(b?.history ?? []);
  const topUps = new Map<string, { points: Point[]; source: string }>();
  const ensure = (code: string, country: string, bank: string) => meta.has(code) || meta.set(code, { country, bank });
  if (n?.target.length) {
    ensure("US", "United States", BANK_FIX.US);
    topUps.set("US", { points: n.target, source: "New York Fed" });
  }
  if (e?.dfr.length) {
    ensure("XM", "Euro area", BANK_FIX.XM);
    topUps.set("XM", { points: e.dfr, source: "ECB" });
  }
  if (c?.length) {
    ensure("CA", "Canada", "Bank of Canada");
    topUps.set("CA", { points: c, source: "Bank of Canada" });
  }
  if (no?.length) {
    ensure("NO", "Norway", "Norges Bank");
    topUps.set("NO", { points: no, source: "Norges Bank" });
  }
  if (r?.length) {
    ensure("SE", "Sweden", "Sveriges Riksbank");
    topUps.set("SE", { points: r, source: "Sveriges Riksbank" });
  }
  if (m?.target) {
    ensure("MX", "Mexico", "Bank of Mexico");
    topUps.set("MX", { points: [m.target], source: "Banco de México" });
  }

  const rows: PolicyRow[] = [];
  for (const [code, info] of meta) {
    const base = history.get(code) ?? [];
    const top = topUps.get(code);
    // A top-up with a single point (Banco de México) only replaces the latest value.
    const merged = top ? (top.points.length === 1 ? [...base.filter((p) => p.date < top.points[0].date), top.points[0]] : mergeSeries(base, top.points)) : base;
    const lc = lastChange(merged);
    if (!lc) continue;
    const sources = [...(base.length ? ["BIS"] : []), ...(top ? [top.source] : [])];
    const display =
      code === "US" && n?.range && lc.rate === (n.range[0] + n.range[1]) / 2 ? `${fmt(n.range[0])} to ${fmt(n.range[1])} (target range)` : fmt(lc.rate);
    rows.push({ country: info.country, code, bank: info.bank, display, sources, ...lc });
  }
  rows.sort((x, y) => x.country.localeCompare(y.country));

  const other = [...(n?.other ?? []), ...(e?.other ?? []), ...(m?.other ?? [])];
  const used = new Set(rows.flatMap((x) => x.sources));
  const notices: string[] = [];
  if (used.has("BIS")) notices.push(RATE_NOTICES.bis);
  const nyNames = [...(used.has("New York Fed") || n ? ["EFFR"] : []), ...(n?.other ?? []).map((o) => /\((\w+)\)$/.exec(o.name)?.[1] ?? o.name).filter((x) => x !== "EFFR")];
  if (n) notices.push(RATE_NOTICES.nyfed([...new Set(nyNames)]));
  if (n?.other.some((o) => o.name === "SOFR" || o.name.includes("BGCR"))) notices.push(RATE_NOTICES.sofr);
  if (e) notices.push(RATE_NOTICES.ecb);
  if (c) notices.push(RATE_NOTICES.boc);
  if (no) notices.push(RATE_NOTICES.norges);
  if (r) notices.push(RATE_NOTICES.riksbank);
  if (m) notices.push(RATE_NOTICES.banxico);
  return { rows, other, unavailable, notices, fetchedAt: new Date(t).toISOString() };
}

/** Caches a snapshot in memory for an hour, and shares one fetch among callers that arrive together. */
export class RatesService {
  private cached?: { at: number; snap: RatesSnapshot };
  private pending?: Promise<RatesSnapshot>;
  constructor(private deps: RatesDeps = {}, private ttlMs = 3600_000, private share?: RatesShare) {}

  async get(): Promise<RatesSnapshot> {
    const t = (this.deps.now ?? Date.now)();
    if (this.cached && t - this.cached.at < this.ttlMs) return this.cached.snap;
    this.pending ??= this.load(t).finally(() => (this.pending = undefined));
    return this.pending;
  }

  private async load(t: number): Promise<RatesSnapshot> {
    const shared = await this.share?.get().catch(() => undefined);
    if (shared && t - Date.parse(shared.fetchedAt) < this.ttlMs) {
      this.cached = { at: Date.parse(shared.fetchedAt), snap: shared };
      return shared;
    }
    const snap = await buildRates(this.deps);
    // Keep a snapshot with gaps for only five minutes so a brief outage heals quickly.
    this.cached = { at: snap.unavailable.length ? t - this.ttlMs + 300_000 : t, snap };
    if (!snap.unavailable.length) await this.share?.put(snap).catch(() => undefined);
    return snap;
  }
}

// ---------- filtering and rendering ----------

const ALIASES: Record<string, string> = {
  eurozone: "XM", euroarea: "XM", euro: "XM", eu: "XM", ecb: "XM", europe: "XM",
  usa: "US", us: "US", america: "US", fed: "US", unitedstates: "US",
  uk: "GB", britain: "GB", greatbritain: "GB", england: "GB", unitedkingdom: "GB",
  korea: "KR", southkorea: "KR", turkey: "TR", turkiye: "TR", russia: "RU", czechrepublic: "CZ",
};

function key(s: string): string {
  return s.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z]/g, "");
}

export function filterRows(rows: PolicyRow[], countries: string[] | undefined, changedWithinDays: number | undefined, now: number): { rows: PolicyRow[]; unknown: string[] } {
  let out = rows;
  const unknown: string[] = [];
  if (countries?.length) {
    const want = new Set<string>();
    for (const c of countries) {
      const k = key(c);
      const hit = rows.find((r) => r.code.toLowerCase() === c.trim().toLowerCase() || key(r.country) === k || key(r.bank) === k || r.code === ALIASES[k]);
      if (hit) want.add(hit.code);
      else unknown.push(c);
    }
    out = out.filter((r) => want.has(r.code));
  }
  if (changedWithinDays !== undefined) {
    const cutoff = isoDate(now - changedWithinDays * DAY);
    out = out.filter((r) => r.lastChange && r.lastChange >= cutoff);
  }
  return { rows: out, unknown };
}

function change(r: PolicyRow): string {
  if (r.lastChange && r.previous !== undefined) {
    const bp = Math.round((r.rate - r.previous) * 100);
    return `${r.lastChange} (${bp > 0 ? "up" : "down"} ${Math.abs(bp)} bp from ${fmt(r.previous)})`;
  }
  return r.unchangedSince ? `no change since at least ${r.unchangedSince}` : "";
}

export function renderRatesForModel(snap: RatesSnapshot, rows: PolicyRow[], other: OtherRow[], unknown: string[]): string {
  const lines: string[] = [];
  lines.push(`Central bank policy rates, as of ${snap.fetchedAt.slice(0, 10)}. Rates are percent per year.`);
  lines.push("");
  if (rows.length) {
    lines.push("| Country | Central bank | Policy rate | Last change | As of | Source |", "|---|---|---|---|---|---|");
    for (const r of rows) lines.push(`| ${r.country} | ${r.bank} | ${r.display} | ${change(r)} | ${r.asOf} | ${r.sources.join(", ")} |`);
  } else lines.push("No policy rate matches this request.");
  if (other.length) {
    lines.push("", "Other reference rates:", "", "| Rate | Country | Value | As of | Source |", "|---|---|---|---|---|");
    for (const o of other) lines.push(`| ${o.name} | ${o.country} | ${fmt(o.rate)} | ${o.asOf} | ${o.source} |`);
  }
  if (unknown.length) lines.push("", `No policy rate found for ${unknown.join(", ")}. The BIS dataset covers about forty central banks.`);
  if (snap.unavailable.length) lines.push("", `Couldn't reach ${snap.unavailable.join(", ")} just now, so those figures may be older or missing. Say so.`);
  lines.push(
    "",
    "How to use this: give each rate with its as-of date and name its source as the table shows. " +
      "The BIS updates weekly, so a row without a same-day source can trail a decision announced in the last few days. " +
      "Report the figures only: no investment advice and no predictions of future rate moves.",
    "",
    "Credits and notices (include the ones for the sources you use):",
    ...snap.notices.map((x) => `- ${x}`),
  );
  return lines.join("\n");
}

/** Policy rate moves in the last few days, for the daily briefing. */
export function recentMoves(snap: RatesSnapshot, days: number, now: number): PolicyRow[] {
  return filterRows(snap.rows, undefined, days, now).rows;
}

/** The credit notices that apply to these rate moves' sources. */
export function movesNotices(moves: PolicyRow[], snap: RatesSnapshot): string[] {
  return snap.notices.filter((n) => moves.some((r) => (r.sources.includes("BIS") && n === RATE_NOTICES.bis) || (r.sources.includes("ECB") && n === RATE_NOTICES.ecb) || (r.sources.includes("Bank of Canada") && n === RATE_NOTICES.boc) || (r.sources.includes("Norges Bank") && n === RATE_NOTICES.norges) || (r.sources.includes("Sveriges Riksbank") && n === RATE_NOTICES.riksbank) || (r.sources.includes("Banco de México") && n === RATE_NOTICES.banxico) || (r.sources.includes("New York Fed") && n.startsWith("The EFFR"))));
}

export function renderMovesForBrief(moves: PolicyRow[], snap: RatesSnapshot): string {
  if (!moves.length) return "";
  const list = moves.map((r) => `- ${r.country} (${r.bank}): ${r.display}, changed ${change(r)}. Source: ${r.sources.join(", ")}.`).join("\n");
  const notes = movesNotices(moves, snap);
  return (
    `\n\nCentral bank policy rate moves in the last 7 days:\n${list}\n\n` +
    `show_briefing adds these as a "Rate moves" card with their credits. If you write the briefing as text instead, ` +
    `after the five cards add one short extra card titled "Rate moves" that lists these changes with their dates and sources. ` +
    `Facts only, no market predictions. Credit:\n${notes.map((x) => `- ${x}`).join("\n")}`
  );
}
