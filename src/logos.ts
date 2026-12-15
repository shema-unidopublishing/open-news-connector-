/**
 * Logos for the public pages, taken from each organization's own website.
 *
 * The Worker reads the site's home page, picks the icon the site itself
 * declares (apple-touch-icon first, then the largest icon), falls back to
 * /favicon.ico, and serves it from this origin at /logo/<id>. Visitors' browsers
 * never contact the other sites, and only icons hosted on the organization's
 * own domain are used. If nothing suitable is found the page shows initials.
 * The URL each logo came from is sent in the x-logo-source header and listed
 * at /logos.json.
 */

export type LogoSite = { id: string; name: string; homepage: string };

/** The login providers shown on the setup page. */
export const VENDOR_SITES: LogoSite[] = [
  { id: "auth0", name: "Auth0", homepage: "https://auth0.com/" },
  { id: "okta", name: "Okta", homepage: "https://www.okta.com/" },
  { id: "piano", name: "Piano", homepage: "https://piano.io/" },
  { id: "ghost", name: "Ghost", homepage: "https://ghost.org/" },
  { id: "beehiiv", name: "beehiiv", homepage: "https://www.beehiiv.com/" },
  { id: "substack", name: "Substack", homepage: "https://substack.com/" },
];

const MAX_HTML = 600_000;
const MAX_IMAGE = 300_000;
const TTL = 7 * 24 * 3600;
const UA = "news-connector-logo/1.0 (+https://news.unidopublishing.com/sources)";

/** The organization's own domain: www.bls.gov -> bls.gov, www.rba.gov.au -> rba.gov.au, news.mongabay.com -> mongabay.com. */
export function baseDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, "").split(".");
  if (parts.length <= 2) return parts.join(".");
  const second = parts[parts.length - 2];
  const n = ["gov", "co", "com", "org", "net", "ac", "europa"].includes(second) && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-n).join(".");
}

function onDomain(u: URL, base: string): boolean {
  const h = u.hostname.toLowerCase();
  return u.protocol === "https:" && (h === base || h.endsWith(`.${base}`));
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? (m[2] ?? m[3] ?? m[4]) : undefined;
}

function decode(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&#47;/g, "/");
}

/** Icon candidates a page declares, best first. */
export function iconCandidates(html: string, pageUrl: string): string[] {
  const found: { url: string; score: number }[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = (attr(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    const href = attr(tag, "href");
    if (!href || !rel.some((r) => r === "icon" || r === "apple-touch-icon" || r === "apple-touch-icon-precomposed")) continue;
    let url: string;
    try {
      url = new URL(decode(href), pageUrl).toString();
    } catch {
      continue;
    }
    const size = Math.max(0, ...(attr(tag, "sizes") ?? "").split(/\s+/).map((s) => parseInt(s, 10) || 0));
    const type = (attr(tag, "type") ?? "").toLowerCase();
    const svg = type.includes("svg") || /\.svg(\?|$)/i.test(url);
    const ico = type.includes("icon") || /\.ico(\?|$)/i.test(url);
    let score = size || (svg ? 256 : ico ? 32 : 64);
    if (rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed")) score = Math.max(score, 180) + 1000;
    if (score > 1000 + 512) score = 1000 + 512;
    found.push({ url, score });
  }
  found.sort((a, b) => b.score - a.score);
  const out = [...new Set(found.map((f) => f.url))];
  out.push(new URL("/favicon.ico", pageUrl).toString());
  return out;
}

async function readCapped(res: Response, cap: number): Promise<Uint8Array | undefined> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > cap) return undefined;
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

export type Logo = { body: Uint8Array; type: string; source: string };

/** Finds and downloads a site's own logo. Returns undefined if none is usable. */
export async function fetchLogo(homepage: string, fetcher: typeof fetch = fetch): Promise<Logo | undefined> {
  const home = new URL(homepage);
  const base = baseDomain(home.hostname);
  let candidates = [new URL("/favicon.ico", home).toString()];
  let pageUrl = home.toString();
  try {
    const res = await fetcher(home.toString(), { headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      pageUrl = res.url || pageUrl;
      const bytes = await readCapped(res, MAX_HTML);
      if (bytes) candidates = iconCandidates(new TextDecoder().decode(bytes), pageUrl);
    }
  } catch {
    // fall through to /favicon.ico
  }
  for (const c of candidates.slice(0, 5)) {
    let u: URL;
    try {
      u = new URL(c);
    } catch {
      continue;
    }
    if (!onDomain(u, base)) continue;
    try {
      const res = await fetcher(u.toString(), { headers: { "user-agent": UA, accept: "image/*" }, redirect: "follow", signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      if (res.url && !onDomain(new URL(res.url), base)) continue;
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (!type.startsWith("image/")) continue;
      const body = await readCapped(res, MAX_IMAGE);
      if (!body || body.byteLength < 16) continue;
      return { body, type, source: u.toString() };
    } catch {
      continue;
    }
  }
  return undefined;
}

const memo = new Map<string, Promise<Logo | undefined>>();

/** Serves /logo/<id> for the given sites, cached at the edge for a week. */
export async function serveLogo(req: Request, sites: Map<string, string>, fetcher: typeof fetch = fetch): Promise<Response | undefined> {
  const url = new URL(req.url);
  const m = /^\/logo\/([a-z0-9-]+)$/.exec(url.pathname);
  if (!m) return undefined;
  const homepage = sites.get(m[1]);
  if (!homepage) return new Response("Not found", { status: 404 });
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(`${url.origin}/logo/${m[1]}`);
  const hit = await cache?.match(key);
  if (hit) return hit;
  let p = memo.get(m[1]);
  if (!p) {
    p = fetchLogo(homepage, fetcher);
    memo.set(m[1], p);
  }
  const logo = await p;
  if (!logo) {
    memo.delete(m[1]);
    return new Response("No logo", { status: 404, headers: { "cache-control": "public, max-age=3600" } });
  }
  const res = new Response(logo.body as unknown as BodyInit, {
    headers: {
      "content-type": logo.type,
      "cache-control": `public, max-age=${TTL}`,
      "x-logo-source": logo.source,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
  await cache?.put(key, res.clone());
  return res;
}

/** Where each logo comes from, for /logos.json. */
export async function logoSources(sites: Map<string, string>, fetcher: typeof fetch = fetch): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  await Promise.all(
    [...sites].map(async ([id, homepage]) => {
      let p = memo.get(id);
      if (!p) {
        p = fetchLogo(homepage, fetcher);
        memo.set(id, p);
      }
      const logo = await p;
      if (!logo) memo.delete(id);
      out[id] = logo?.source ?? null;
    }),
  );
  return Object.fromEntries(Object.entries(out).sort());
}

/** Initials for the fallback tile: "Federal Reserve Board" -> "FR", "beehiiv" -> "B". */
export function initials(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !/^(of|the|and|for)$/i.test(w));
  if (words.length === 1 && words[0].length <= 4 && words[0] === words[0].toUpperCase()) return words[0];
  return words.slice(0, 2).map((w) => w[0].toUpperCase()).join("");
}
