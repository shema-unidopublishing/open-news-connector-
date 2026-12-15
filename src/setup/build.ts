/**
 * Turns the hosted setup form into a publisher config plus the keys it needs.
 *
 * The Worker doesn't ship the zod schema, so this checks every field itself
 * and fills in every default explicitly. The test suite runs each result
 * through the real schema (parseConfig) to keep the two in step.
 */
import type { PublisherConfig } from "../config-schema.js";

export type Vendor = "none" | "open" | "auth0" | "okta" | "piano" | "ghost" | "beehiiv" | "substack";
export const VENDORS: Vendor[] = ["none", "open", "auth0", "okta", "piano", "ghost", "beehiiv", "substack"];

export const PIANO_REGIONS: Record<string, string> = {
  us: "https://api.piano.io",
  eu: "https://api-eu.piano.io",
  ap: "https://api-ap.piano.io",
  au: "https://api-au.piano.io",
};

export interface SetupDraft {
  config: PublisherConfig;
  /** Secrets by environment variable name. Stored encrypted, never shown again. */
  secrets: Record<string, string>;
  /** Paying readers' emails, for the Substack list check. */
  subscriberEmails?: string[];
  vendor: Vendor;
}

export class SetupError extends Error {
  constructor(public readonly field: string, message: string) {
    super(message);
  }
}

type Form = { get(name: string): unknown };

function str(f: Form, name: string, label: string, opts: { required?: boolean; max?: number } = {}): string {
  const v = f.get(name);
  const s = typeof v === "string" ? v.trim() : "";
  if (opts.required !== false && !s) throw new SetupError(name, `${label} is required.`);
  if (s.length > (opts.max ?? 300)) throw new SetupError(name, `${label} is too long.`);
  return s;
}

function httpsUrl(f: Form, name: string, label: string, required = true): string {
  const s = str(f, name, label, { required, max: 500 });
  if (!s) return s;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" || u.username || u.password) throw new Error();
    if (/(^|\.)unidopublishing\.com$/i.test(u.hostname)) throw new SetupError(name, `${label} must be your own site.`);
    return u.toString();
  } catch (e) {
    if (e instanceof SetupError) throw e;
    throw new SetupError(name, `${label} must be a full https:// address.`);
  }
}

function int(f: Form, name: string, label: string, min: number, max: number, dflt: number): number {
  const s = str(f, name, label, { required: false, max: 6 });
  if (!s) return dflt;
  const n = Number(s);
  if (!Number.isInteger(n) || n < min || n > max) throw new SetupError(name, `${label} must be a whole number from ${min} to ${max}.`);
  return n;
}

function hostname(s: string): string {
  return new URL(s).hostname.replace(/^www\./, "").toLowerCase();
}

function domainInput(f: Form, name: string, label: string, pattern: RegExp, example: string): string {
  const s = str(f, name, label, { max: 120 }).replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  if (!pattern.test(s)) throw new SetupError(name, `${label} should look like ${example}.`);
  return s;
}

export const MAX_LIST = 25000;
const EMAIL = /[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/** Splits one CSV line, allowing quoted fields. */
function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/** Values that plainly say a row is not a paying reader. */
const NOT_PAID = /^(free|unpaid|none|no|false|0|cancell?ed|expired|lapsed|inactive)$|\bfree\b/i;
/** Column names that can say whether a row is paid. */
const STATUS_COL = /^(plan|type|status|tier|subscription|subscription[ _]?(type|plan|status|tier)|active[ _]?subscription|paid|is[ _]?paid|membership)$/i;

/**
 * Emails of paying readers in a subscriber export.
 * When the file has a header with an email column and a plan or status column,
 * rows marked free, cancelled or expired are left out. Otherwise every email counts,
 * so a plain list, or an export already filtered to paid, works as it is.
 */
export function paidEmailsFromExport(text: string): { emails: string[]; skipped: number } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = lines.length ? csvCells(lines[0]).map((h) => h.toLowerCase()) : [];
  const emailCol = head.findIndex((h) => /^(e-?mail|email[ _]?address)$/.test(h));
  const statusCol = head.findIndex((h) => STATUS_COL.test(h));
  const seen = new Set<string>();
  let skipped = 0;
  if (emailCol >= 0 && statusCol >= 0) {
    for (const line of lines.slice(1)) {
      const cells = csvCells(line);
      const email = (cells[emailCol] ?? "").toLowerCase().match(EMAIL)?.[0];
      if (!email) continue;
      if (NOT_PAID.test(cells[statusCol] ?? "")) { skipped++; continue; }
      seen.add(email);
    }
  } else {
    for (const e of text.match(EMAIL) ?? []) seen.add(e.toLowerCase());
  }
  return { emails: [...seen], skipped };
}

/** The paid list from an upload, or a plain message for the subscriberFile field. */
export function checkedPaidList(text: string): string[] {
  const { emails } = paidEmailsFromExport(text);
  if (!emails.length) throw new SetupError("subscriberFile", "That file has no paid subscriber emails in it.");
  if (emails.length > MAX_LIST) throw new SetupError("subscriberFile", "This demo takes up to 25,000 subscribers.");
  return emails;
}

export function slugFor(name: string, suffix: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "publisher";
  return `${base}-${suffix}`;
}

/** Build a config from the form. `subscriberFile` is the text of an uploaded subscriber export, if any. */
export function buildSetup(f: Form, slug: string, subscriberFile?: string): SetupDraft {
  if (f.get("confirm") !== "yes") throw new SetupError("confirm", "Please confirm you publish this feed or have permission to share it this way.");

  const name = str(f, "name", "Publication name", { max: 80 });
  const homepage = httpsUrl(f, "homepage", "Homepage");
  const feed = httpsUrl(f, "feed", "Feed address");
  const description = str(f, "description", "Description", { max: 300 });
  const brandColor = str(f, "brandColor", "Brand color", { required: false, max: 7 }) || "#111111";
  if (!/^#[0-9a-fA-F]{6}$/.test(brandColor)) throw new SetupError("brandColor", "Brand color should look like #1a2b3c.");
  const subscribeUrl = httpsUrl(f, "subscribeUrl", "Subscribe page", false) || homepage;
  const creditLine = str(f, "creditLine", "Credit line", { required: false, max: 200 }) || "From {outlet}: {url}";
  const rules = str(f, "rules", "Extra rules", { required: false, max: 1200 })
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 8);

  const anonBody = str(f, "anonBody", "What signed-out readers get", { required: false, max: 10 }) || "none";
  const subBody = str(f, "subBody", "What subscribers get", { required: false, max: 10 }) || "full";
  if (!["none", "excerpt"].includes(anonBody)) throw new SetupError("anonBody", "Pick what signed-out readers get.");
  if (!["excerpt", "full"].includes(subBody)) throw new SetupError("subBody", "Pick what subscribers get.");
  const anonWords = int(f, "anonWords", "Signed-out excerpt length", 0, 400, 120);
  const subWords = int(f, "subWords", "Subscriber word limit", 50, 12000, 6000);
  const quoteWords = int(f, "quoteWords", "Quote limit", 0, 200, 50);

  const vendor = (str(f, "vendor", "Login", { required: false, max: 12 }) || "none") as Vendor;
  if (!VENDORS.includes(vendor)) throw new SetupError("vendor", "Pick a login option.");
  const signInRequired = f.get("signInRequired") === "yes";

  const secrets: Record<string, string> = {};
  let subscriberEmails: string[] | undefined;
  const secretField = (field: string, label: string, env: string, pattern?: RegExp, hint?: string) => {
    const v = str(f, field, label, { max: 400 });
    if (pattern && !pattern.test(v)) throw new SetupError(field, `${label} doesn't look right${hint ? `: ${hint}` : ""}.`);
    secrets[env] = v;
  };
  const emailSender = () => {
    secretField("resendKey", "Resend API key", "RESEND_API_KEY", /^re_[A-Za-z0-9_]{8,}$/, "Resend keys start with re_");
    const from = str(f, "fromEmail", "Sender address", { max: 120 });
    if (!/^[^<>\r\n]*<?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(from)) throw new SetupError("fromEmail", "Sender should look like Example News <signin@example.com>.");
    return { type: "email-code" as const, provider: "resend" as const, apiKeyEnv: "RESEND_API_KEY", from };
  };

  let entitlements: PublisherConfig["entitlements"];
  switch (vendor) {
    case "none":
      entitlements = { type: "none" };
      break;
    case "open":
      entitlements = { type: "open" };
      break;
    case "auth0":
    case "okta": {
      const domain =
        vendor === "auth0"
          ? domainInput(f, "idpDomain", "Auth0 domain", /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "example.us.auth0.com")
          : domainInput(f, "idpDomain", "Okta domain", /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "example.okta.com");
      const clientId = str(f, "clientId", "Client ID", { max: 200 });
      secretField("clientSecret", "Client secret", "SIGNIN_CLIENT_SECRET");
      const claim = vendor === "okta" ? "groups" : str(f, "claim", "Subscriber claim", { max: 200 });
      const value = vendor === "okta" ? str(f, "claimValue", "Subscriber group", { max: 200 }) : str(f, "claimValue", "Claim value", { required: false, max: 200 }) || undefined;
      entitlements = {
        type: "signin",
        identity: { type: "oidc", vendor, issuer: vendor === "auth0" ? `https://${domain}/` : `https://${domain}`, clientId, clientSecretEnv: "SIGNIN_CLIENT_SECRET", scope: "openid email profile" },
        check: { type: "claim", claim, value },
        signInRequired,
        secretEnv: "SIGNIN_SECRET",
      };
      break;
    }
    case "piano": {
      const region = str(f, "pianoRegion", "Piano region", { required: false, max: 4 }) || "us";
      const apiBase = PIANO_REGIONS[region];
      if (!apiBase) throw new SetupError("pianoRegion", "Pick your Piano region.");
      const aid = str(f, "pianoAid", "Piano application ID (AID)", { max: 40 });
      if (!/^[A-Za-z0-9]{6,20}$/.test(aid)) throw new SetupError("pianoAid", "Piano AIDs are letters and numbers, like 'ABCDE12345'.");
      secretField("pianoClientSecret", "Piano OAuth client secret", "PIANO_CLIENT_SECRET");
      secretField("pianoApiToken", "Piano API token", "PIANO_API_TOKEN");
      const rid = str(f, "pianoRid", "Piano resource ID (RID)", { max: 80 });
      entitlements = {
        type: "signin",
        identity: { type: "piano", apiBase, aid, clientSecretEnv: "PIANO_CLIENT_SECRET" },
        check: { type: "piano", rid, apiTokenEnv: "PIANO_API_TOKEN" },
        signInRequired,
        secretEnv: "SIGNIN_SECRET",
      };
      break;
    }
    case "ghost": {
      const adminUrl = httpsUrl(f, "ghostUrl", "Ghost site address");
      secretField("ghostKey", "Ghost Admin API key", "GHOST_ADMIN_KEY", /^[0-9a-f]{24}:[0-9a-f]{64}$/i, "it looks like 24 characters, a colon, then 64 more");
      entitlements = { type: "signin", identity: emailSender(), check: { type: "ghost", adminUrl, adminKeyEnv: "GHOST_ADMIN_KEY" }, signInRequired, secretEnv: "SIGNIN_SECRET" };
      break;
    }
    case "beehiiv": {
      const publicationId = str(f, "beehiivPub", "beehiiv publication ID", { max: 80 });
      if (!/^pub_[A-Za-z0-9-]+$/.test(publicationId)) throw new SetupError("beehiivPub", "beehiiv publication IDs start with pub_.");
      secretField("beehiivKey", "beehiiv API key", "BEEHIIV_API_KEY");
      const tiers = str(f, "beehiivTiers", "Premium tiers", { required: false, max: 300 }).split(",").map((t) => t.trim()).filter(Boolean).slice(0, 10);
      entitlements = { type: "signin", identity: emailSender(), check: { type: "beehiiv", publicationId, apiKeyEnv: "BEEHIIV_API_KEY", tiers }, signInRequired, secretEnv: "SIGNIN_SECRET" };
      break;
    }
    case "substack": {
      if (!subscriberFile) throw new SetupError("subscriberFile", "Upload your paid subscriber export.");
      subscriberEmails = checkedPaidList(subscriberFile);
      entitlements = { type: "signin", identity: emailSender(), check: { type: "list", emailsEnv: "SUBSCRIBER_EMAILS" }, signInRequired, secretEnv: "SIGNIN_SECRET" };
      break;
    }
  }

  const allowedHosts = [...new Set([hostname(homepage), hostname(feed)])];
  const config: PublisherConfig = {
    publisher: { id: slug, name, homepage, description, brandColor },
    source: {
      type: "rss",
      feeds: [feed],
      maxPages: 1,
      bodyField: "content",
      summaryField: "description",
      allowedHosts,
      cacheSeconds: 900,
      userAgent: "PublisherNewsConnector/0.1 (+https://news.unidopublishing.com/setup; hosted demo; links back to every item)",
    },
    attribution: { creditLine, requireLink: true, rules },
    access: {
      anonymous: { body: anonBody as "none" | "excerpt", maxWords: anonBody === "none" ? 0 : anonWords, maxQuoteWords: anonBody === "none" ? 0 : Math.min(quoteWords, anonWords) },
      subscriber: { body: subBody as "excerpt" | "full", maxWords: subWords, maxQuoteWords: Math.min(quoteWords, subWords) },
      subscribeUrl,
      paywallMessage: "This story is for {outlet} subscribers. Subscribe to read it in full.",
    },
    entitlements,
    brief: {
      enabled: true,
      title: "The {outlet} Daily Brief",
      synthesisTitle: "Today in {outlet}: the big picture",
      sinceHours: 24,
      maxStories: 6,
      sections: [],
      style: "A short, neutral briefing. One or two sentences per story in your own words, most important first.",
    },
    metering: { publicStats: false, trackClicks: true },
  };
  return { config, secrets, subscriberEmails, vendor };
}
