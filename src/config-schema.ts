/**
 * Publisher configuration schema (validation only).
 *
 * Everything a publisher needs to change lives in one JSON file
 * (see publisher.config.json and examples/). This module defines its shape,
 * fills in defaults and rejects anything that would make the connector
 * misbehave, so mistakes surface at startup rather than in front of a reader.
 */
import { z } from "zod";
// Validation runs at startup on Node and at build time for Workers, so zod
// never ships inside the deployed Worker.

const BodyAccess = z.enum(["none", "excerpt", "full"]);

const TierRule = z.object({
  /** What part of an article body this tier may receive. */
  body: BodyAccess,
  /** Hard cap on words of article text returned in one response. */
  maxWords: z.number().int().nonnegative(),
  /** Longest verbatim quote the assistant is told it may reproduce. */
  maxQuoteWords: z.number().int().nonnegative(),
});
export type TierRule = z.infer<typeof TierRule>;

const RssSource = z.object({
  type: z.literal("rss"),
  /** RSS 2.0, RSS 1.0 (RDF) or Atom feed URLs. Each may contain {page} for pagination. */
  feeds: z.array(z.string().url()).min(1),
  /** How many pages of each feed to read when building the search index. */
  maxPages: z.number().int().min(1).max(20).default(3),
  /** Where the article body comes from in each item. */
  bodyField: z.enum(["content", "description"]).default("content"),
  /** Where the one-line summary comes from. */
  summaryField: z.enum(["description", "firstParagraph"]).default("description"),
  /** Case-insensitive pattern; with firstParagraph, the summary skips paragraphs that match it (a feed's own promo line). */
  summarySkipPattern: z.string().max(500).optional(),
  /** Hostnames the article links must belong to. Links elsewhere are dropped. */
  allowedHosts: z.array(z.string()).min(1),
  /** Rewrite http:// item links to https:// (the host must still be in allowedHosts). */
  upgradeHttpLinks: z.boolean().optional(),
  /** Seconds to cache the feed. */
  cacheSeconds: z.number().int().min(30).default(600),
  userAgent: z.string().default("PublisherNewsConnector/0.1"),
  /**
   * Serve body text only for some items, such as a publisher's own staff
   * stories when its feed also carries partner stories its license doesn't
   * cover. Items that don't qualify keep their headline, summary and link.
   */
  bodyOnlyFor: z
    .object({
      /** Items with no byline get no body text. */
      requireAuthor: z.boolean().default(true),
      /** Case-insensitive pattern; an item whose byline matches gets no body text. */
      excludeAuthorPattern: z.string().max(500).optional(),
    })
    .optional(),
  /**
   * Fetch each qualifying item's full text from the publisher's own JSON API
   * (for example the WordPress REST API) when its feed carries only summaries.
   * The id comes from the item's guid via idPattern; the URL's host must be in
   * allowedHosts. If the fetch fails the item keeps its headline, summary and link.
   */
  bodyFrom: z
    .object({
      /** URL with {id}, such as https://example.org/wp-json/wp/v2/posts/{id}?_fields=content */
      urlTemplate: z.string().url().max(500),
      /** Pattern run on the item's guid; its first group is the id. */
      idPattern: z.string().max(200),
      /** Dotted path to the HTML in the JSON response. */
      htmlPath: z.string().max(100).default("content.rendered"),
      /** Case-insensitive pattern; paragraphs that match are dropped (newsletter prompts and the like). */
      dropParagraphPattern: z.string().max(500).optional(),
      /** Most items to fetch per feed refresh. */
      maxItems: z.number().int().min(1).max(40).default(20),
    })
    .optional(),
});

const FixtureSource = z.object({
  type: z.literal("fixture"),
  /** Path (Node) or inlined JSON array of articles, used for tests and offline demos. */
  articles: z.array(z.any()).default([]),
  allowedHosts: z.array(z.string()).min(1),
});

const SourceConfig = z.discriminatedUnion("type", [RssSource, FixtureSource]);
export type SourceConfig = z.infer<typeof SourceConfig>;

const BaseEntitlementConfig = z.discriminatedUnion("type", [
  /** Nobody is a subscriber: everyone gets the anonymous tier. */
  z.object({ type: z.literal("none") }),
  /** Everyone gets the subscriber tier (for free or open-access publishers). */
  z.object({ type: z.literal("open") }),
  /** Fixed reader keys, for demos and internal testing only. */
  z.object({
    type: z.literal("demo-keys"),
    keys: z.record(z.string().min(8), z.enum(["anonymous", "subscriber"])),
  }),
  /**
   * Ask the publisher's own system. The connector POSTs {"token": "..."} to
   * `url`, signed with an HMAC of the body in X-Signature, and expects
   * {"entitled": boolean, "readerId"?: string}.
   */
  z.object({
    type: z.literal("webhook"),
    url: z.string().url(),
    /** Name of the environment variable holding the shared HMAC secret. */
    secretEnv: z.string().default("ENTITLEMENT_WEBHOOK_SECRET"),
    cacheSeconds: z.number().int().min(0).default(300),
    timeoutMs: z.number().int().min(100).max(10000).default(2500),
  }),
  /**
   * Verify an OAuth access token (JWT) issued by the publisher's identity
   * provider, and read subscriber status from one of its claims.
   */
  z.object({
    type: z.literal("jwt"),
    issuer: z.string(),
    audience: z.string(),
    jwksUrl: z.string().url(),
    /** Claim that marks a subscriber, e.g. "subscriber" or "entitlements". */
    claim: z.string(),
    /** If the claim is an array, the value that grants access. If omitted, the claim must be true. */
    claimValue: z.string().optional(),
    /** Authorization server (issuer URL) advertised to MCP clients in protected-resource metadata. */
    authorizationServer: z.string().url(),
    /**
     * If true, requests without a token get HTTP 401 so that Claude and
     * ChatGPT start the publisher's sign-in flow. If false, signed-out
     * readers are served as anonymous.
     */
    signInRequired: z.boolean().default(false),
  }),
]);
export type BaseEntitlementConfig = z.infer<typeof BaseEntitlementConfig>;
/**
 * Ready-made login plug-ins. The connector runs its own OAuth sign-in for
 * Claude and ChatGPT, identifies the reader with the publisher's existing
 * login (or a one-time email code), then asks the publisher's subscription
 * system whether that reader pays. Publishers paste keys; they write no code.
 * Secrets are named here by environment variable, never stored in the config.
 */
const SigninIdentity = z.discriminatedUnion("type", [
  /** The publisher's own OpenID Connect login: Auth0, Okta, or any other OIDC provider. */
  z.object({
    type: z.literal("oidc"),
    vendor: z.enum(["auth0", "okta", "generic"]).default("generic"),
    /** Issuer URL, e.g. https://example.us.auth0.com/ or https://example.okta.com */
    issuer: z.string().url(),
    clientId: z.string().min(1),
    clientSecretEnv: z.string().default("SIGNIN_CLIENT_SECRET"),
    scope: z.string().default("openid email profile"),
  }),
  /** Piano ID, through Piano's OAuth 2.0 authorization code flow. */
  z.object({
    type: z.literal("piano"),
    /** https://api.piano.io (US), https://api-eu.piano.io, https://api-ap.piano.io or https://api-au.piano.io */
    apiBase: z.string().url().default("https://api.piano.io"),
    /** Piano application id (AID), which is also the OAuth client id. */
    aid: z.string().min(1),
    clientSecretEnv: z.string().default("PIANO_CLIENT_SECRET"),
  }),
  /** A one-time code emailed to the reader, for platforms with no login of their own to borrow (Ghost, beehiiv, Substack). */
  z.object({
    type: z.literal("email-code"),
    provider: z.literal("resend").default("resend"),
    apiKeyEnv: z.string().default("RESEND_API_KEY"),
    /** Sender, e.g. "Example Gazette <signin@example.com>", on a domain verified with the email provider. */
    from: z.string().min(3),
  }),
]);

const SigninCheck = z.discriminatedUnion("type", [
  /** Subscriber status is a claim in the login's ID token, e.g. Okta "groups" containing "subscribers". */
  z.object({ type: z.literal("claim"), claim: z.string().min(1), value: z.string().optional() }),
  /** Piano's access check for one resource (RID). Needs Piano sign-in. */
  z.object({ type: z.literal("piano"), rid: z.string().min(1), apiTokenEnv: z.string().default("PIANO_API_TOKEN") }),
  /** Ghost members: paid, comped and gift members count as subscribers. */
  z.object({ type: z.literal("ghost"), adminUrl: z.string().url(), adminKeyEnv: z.string().default("GHOST_ADMIN_KEY") }),
  /** beehiiv: active premium subscriptions count. Optionally only these premium tier names. */
  z.object({
    type: z.literal("beehiiv"),
    publicationId: z.string().regex(/^pub_[A-Za-z0-9-]+$/, "beehiiv publication ids start with pub_"),
    apiKeyEnv: z.string().default("BEEHIIV_API_KEY"),
    tiers: z.array(z.string()).default([]),
  }),
  /** A list of paying readers' emails, such as a Substack export filtered to paid subscribers. */
  z.object({ type: z.literal("list"), emailsEnv: z.string().default("SUBSCRIBER_EMAILS") }),
]);

export const SigninConfig = z.object({
  type: z.literal("signin"),
  identity: SigninIdentity,
  check: SigninCheck,
  /** If true, Claude and ChatGPT ask readers to sign in when they add the connector. If false, signed-out readers are served as anonymous. */
  signInRequired: z.boolean().default(true),
  /** Secret used to sign this connector's own tokens. */
  secretEnv: z.string().default("SIGNIN_SECRET"),
});
export type SigninConfig = z.infer<typeof SigninConfig>;

const EntitlementConfig = z.union([BaseEntitlementConfig, SigninConfig]);
export type EntitlementConfig = z.infer<typeof EntitlementConfig>;


export const PublisherConfig = z.object({
  publisher: z.object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string(),
    homepage: z.string().url(),
    logoUrl: z.string().url().optional(),
    /** Shown to the model so it knows what the connector covers. */
    description: z.string(),
    /** Accent color for the article card. */
    brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#111111"),
  }),
  source: SourceConfig,
  attribution: z.object({
    /** Template for the credit line. {outlet}, {byline}, {url} are filled in. */
    creditLine: z.string(),
    /** Whether the assistant must include a link back to the article. */
    requireLink: z.boolean().default(true),
    license: z
      .object({ name: z.string(), url: z.string().url() })
      .optional(),
    /** Extra rules passed verbatim to the model, e.g. "Do not edit quoted text." */
    rules: z.array(z.string()).default([]),
  }),
  access: z.object({
    anonymous: TierRule,
    subscriber: TierRule,
    /**
     * A ceiling imposed by the content's license that no tier can exceed.
     * For example, a Creative Commons source that forbids automated full
     * republishing caps every tier at an excerpt.
     */
    licenseCap: TierRule.optional(),
    subscribeUrl: z.string().url(),
    /** Message shown when a reader hits the paywall. {outlet} is filled in. */
    paywallMessage: z.string(),
  }),
  entitlements: EntitlementConfig,
  /** The daily brief: a roundup of the latest stories that the assistant writes up under the publisher's rules. */
  brief: z
    .object({
      enabled: z.boolean().default(true),
      /** Name of the brief. {outlet} is filled in. */
      title: z.string().default("The {outlet} Daily Brief"),
      /** Name of the daily synthesis (the day's main threads). {outlet} is filled in. */
      synthesisTitle: z.string().default("Today in {outlet}: the big picture"),
      /** How far back to look for stories. */
      sinceHours: z.number().int().min(1).max(168).default(24),
      /** Most stories in one brief. */
      maxStories: z.number().int().min(1).max(15).default(6),
      /** Optional sections, each filled with stories tagged with a topic. Untagged stories go under "Top stories". */
      sections: z.array(z.object({ title: z.string(), topic: z.string() })).max(6).default([]),
      /** Voice and format the assistant should use, in the publisher's words. */
      style: z
        .string()
        .default("A short, neutral briefing. One or two sentences per story in your own words, most important first."),
      /** Optional line to open the brief with, verbatim. */
      intro: z.string().optional(),
    })
    .default({}),
  metering: z
    .object({
      /** Expose aggregate counts at /stats without a token. */
      publicStats: z.boolean().default(false),
      /** Track clicks through a signed redirect on this server. */
      trackClicks: z.boolean().default(true),
    })
    .default({}),
});
export type PublisherConfig = z.infer<typeof PublisherConfig>;

export function parseConfig(raw: unknown): PublisherConfig {
  const result = PublisherConfig.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid publisher config:\n${issues}`);
  }
  const cfg = result.data;
  const problem = signinProblem(cfg.entitlements);
  if (problem) throw new Error(`Invalid publisher config:\n  - entitlements: ${problem}`);
  for (const tier of ["anonymous", "subscriber"] as const) {
    const t = cfg.access[tier];
    if (t.maxQuoteWords > t.maxWords && t.body !== "none") {
      throw new Error(`Invalid publisher config:\n  - access.${tier}: maxQuoteWords cannot exceed maxWords`);
    }
  }
  return cfg;
}

/** Login and check combinations that can't work together. */
export function signinProblem(e: EntitlementConfig): string | undefined {
  if (e.type !== "signin") return undefined;
  if (e.check.type === "claim" && e.identity.type !== "oidc") return "a claim check needs an OIDC login (Auth0, Okta or another provider)";
  if (e.check.type === "piano" && e.identity.type !== "piano") return "the Piano access check needs Piano sign-in";
  if (e.identity.type === "piano" && e.check.type !== "piano") return "Piano sign-in is paired with the Piano access check";
  return undefined;
}
