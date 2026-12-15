# Publisher News Connector

**Let any news publisher serve its journalism inside Claude and ChatGPT, on its own terms, with one config file.**

AI assistants are becoming the place where people ask about the news. Today publishers mostly experience that as lost traffic and unlicensed scraping. This project is a prototype of the other path: the publisher runs its own [MCP](https://modelcontextprotocol.io) server, and the assistant gets the journalism through it, together with the publisher's rules.

What travels with every article:

- **Who can see what.** Signed-out readers get a headline and summary, subscribers get more. The connector checks the reader against the publisher's own subscription system (webhook or OAuth).
- **How to use it.** The credit line, the link back, the license and the longest verbatim quote allowed are returned to the model in the tool result, as instructions it reads at the moment it uses the text.
- **What it was worth.** Every search, brief, article read, paywall hit and click back to the site is metered, so a publisher can see what AI distribution actually delivers.
- **A daily synthesis in the publisher's voice.** A `daily_synthesis` prompt has the assistant pull the day's stories through the connector and write up the threads that connect them, with every claim linked back to its story under the same credit, link and quote rules. A `daily_brief` prompt gives a quicker story-by-story roundup, and a companion Claude skill tells the assistant how to write either one.
- **What it looks like.** An article card with the publisher's brand, a "Read on" button and a subscribe button, rendered inside Claude and ChatGPT through MCP Apps.

The demo runs on [ProPublica](https://www.propublica.org/) stories under their republishing license. It is not affiliated with or endorsed by ProPublica.

**Twelve more ready sources** sit beside it, each chosen because its own license or terms page allows this use: four nonprofit newsrooms (Mongabay, Stateline, KFF Health News, Chalkbeat) and eight public markets and economic sources (Federal Reserve Board, SEC, BLS, CFTC, ECB, Bank of Canada, Reserve Bank of Australia, BIS). Each is its own connector with limits set to fit its license. See [SOURCES.md](SOURCES.md) for the license, conditions and limits of each, and for the sources that were left out and why.

## Try it

| | |
|---|---|
| Connector URL (signed-out reader) | `https://news.unidopublishing.com/mcp` |
| Connector URL (demo subscriber) | `https://news.unidopublishing.com/mcp?key=demo-subscriber-7f3a9c` |
| Live usage | `https://news.unidopublishing.com/stats` |
| All ready sources | `https://news.unidopublishing.com/sources` (each at `/s/<id>/mcp`) |

**Claude:** Customize → Connectors → Add custom connector → paste a URL (claude.ai/customize/connectors).
**ChatGPT:** Plugins → + → Add custom MCP server → paste a URL → Create → Install (chatgpt.com/plugins, on the web).

Then ask something like *"What has ProPublica reported recently about nursing homes?"* See [DEMO.md](DEMO.md) for a two-minute walkthrough.

## How a publisher sets it up

There are two ways. The setup page needs no code and no deploy. The config file gives full control.

### With no code: the setup page (a demo)

1. Open `https://news.unidopublishing.com/setup`.
2. Enter the publication's name, homepage and RSS or Atom feed, and set how much signed-out readers and subscribers can see.
3. Pick a login: none, Auth0, Okta, Piano, Ghost, beehiiv, or a Substack paid-subscriber export. Paste the keys that login needs.
4. Tick that the feed is yours or its terms allow this use, and press **Make my connector**. The page checks that the feed has stories before it saves anything.
5. Copy the connector link (`/c/<name>/mcp`) and the private manage link. Register the callback URL the page shows with your login provider, if it asks you to.
6. Paste the connector link into Claude or ChatGPT. Subscribers sign in with your login and get the subscriber tier.

The setup page is a **demo**: setups are deleted after 14 days, and it is not a supported product. Keys are encrypted at rest (AES-GCM, with a key derived from the Worker secret `SETUP_MASTER_KEY`), are never logged and are never shown again. Use test or restricted keys you can revoke. The manage link, which deletes a setup or replaces a Substack list, is shown once and only its hash is stored. A Substack list is kept as keyed hashes of the emails, never the emails themselves. One address can make 10 setups an hour and 200 can be live at once.

### With the config file

Everything a publisher changes lives in one JSON file. Copy [`publisher.config.json`](publisher.config.json) or one of the [examples](examples/), then edit:

```jsonc
{
  "publisher":   { "id": "example-gazette", "name": "The Example Gazette", "homepage": "...", "description": "...", "brandColor": "#0b4f8a" },
  "source":      { "type": "rss", "feeds": ["https://www.example.com/feeds/all.xml?page={page}"], "allowedHosts": ["example.com"] },
  "attribution": { "creditLine": "{byline}, The Example Gazette", "license": { "name": "...", "url": "..." }, "rules": ["..."] },
  "access": {
    "anonymous":  { "body": "excerpt", "maxWords": 80,   "maxQuoteWords": 25 },
    "subscriber": { "body": "full",    "maxWords": 3000, "maxQuoteWords": 100 },
    "subscribeUrl": "https://www.example.com/subscribe",
    "paywallMessage": "This story is for {outlet} subscribers."
  },
  "entitlements": { "type": "webhook", "url": "https://accounts.example.com/api/ai-entitlement" },
  "metering":     { "publicStats": false, "trackClicks": true }
}
```

The config is validated at build time, so a mistake fails the deploy with a plain message instead of misbehaving in front of a reader.

### Content source

`source.type: "rss"` reads any RSS 2.0, RSS 1.0 (RDF) or Atom feed with full text (`content:encoded`) or summaries, follows `{page}` templates or `rel="next"` links, caches, and serves stale content if the feed is briefly down. Links outside `allowedHosts` are dropped. Adding a CMS or search API is one class implementing `SourceAdapter.list()` in [`src/adapters/`](src/adapters/).

### Access tiers

Each tier sets `body` (`none`, `excerpt` or `full`), `maxWords` and `maxQuoteWords`. An optional `licenseCap` puts a ceiling on every tier, which is how the demo stays inside ProPublica's terms even for "subscribers".

### Subscriber checks (`entitlements.type`)

| Type | Use it when | How it works |
|---|---|---|
| `none` | Everyone is a signed-out reader | No check |
| `open` | Everything is free to read | Everyone gets the subscriber tier |
| `demo-keys` | Demos and internal testing | `?key=` or `Authorization: Bearer` matched against fixed keys |
| `webhook` | You have an accounts API | POSTs `{"token"}` signed with HMAC-SHA256 (`X-Signature`), expects `{"entitled": true, "readerId": "..."}`, caches answers, fails closed |
| `jwt` | You have an OAuth provider | Verifies RS256/ES256 tokens against your JWKS, checks issuer, audience and expiry, reads a claim. With `signInRequired`, Claude and ChatGPT start your sign-in flow |
| `signin` | You want a ready-made login plug-in | The connector runs the OAuth sign-in for Claude and ChatGPT itself, identifies the reader with your login, then asks your subscription system. See below |

Reader ids are never stored. Metering keeps a one-way hash.

### Ready-made login plug-ins (`entitlements.type: "signin"`)

Paste keys instead of writing code. The connector is its own OAuth 2.1 server for Claude and ChatGPT (dynamic client registration and PKCE). It hands the reader to the publisher's login, asks the publisher's subscription system whether the reader pays, and issues its own short-lived token (1 hour). Every refresh asks again, so a cancelled subscription stops within the hour. Any error counts as not a subscriber.

| Plug-in | Who the reader is | Whether they pay | Keys to paste |
|---|---|---|---|
| Auth0 | Your Auth0 login (OIDC) | A claim you add with an Auth0 Action, e.g. `https://example.com/subscriber: true` | Domain, client id and secret |
| Okta | Your Okta login (OIDC) | Membership of a group in the `groups` claim | Domain, client id and secret |
| Any other OIDC login | Your login | A claim and value you name | Issuer, client id and secret |
| Piano | Piano ID (OAuth code flow) | Piano's access check for one resource (RID) | Region, application id, client secret, API token, RID |
| Ghost | A one-time code sent by email | Ghost Admin API: paid, comped and gift members count | Admin API key, plus a Resend key and sender |
| beehiiv | A one-time code sent by email | beehiiv API: an active premium subscription, optionally only named tiers | API key and publication id, plus Resend |
| Substack | A one-time code sent by email | Your paid-subscriber export (CSV) | The file, plus Resend |

```jsonc
"entitlements": {
  "type": "signin",
  "identity": { "type": "oidc", "vendor": "okta", "issuer": "https://example.okta.com", "clientId": "0oa..." },
  "check": { "type": "claim", "claim": "groups", "value": "subscribers" }
}
```

Secrets are named by environment variable (`SIGNIN_SECRET`, `SIGNIN_CLIENT_SECRET`, `PIANO_CLIENT_SECRET`, `PIANO_API_TOKEN`, `GHOST_ADMIN_KEY`, `BEEHIIV_API_KEY`, `RESEND_API_KEY`, `SUBSCRIBER_EMAILS`), never written in the config.

Things to know:

- **Piano:** Piano Support has to turn on the authorization code flow for the application. The reader id is read from Piano's access token without a signature check, so treat this plug-in as a pilot until Piano confirms the token format for your account.
- **OIDC:** ID tokens are taken straight from the provider's token endpoint over TLS and not signature-checked, which OpenID Connect Core 3.1.3.7 allows for this flow. The issuer must match.
- **Email codes:** codes last 10 minutes, a code works once, five wrong tries end it, and at most three codes go to one address in 10 minutes. The sender domain must be verified with Resend.
- **Substack** has no subscriber API and no scheduled export, so the list is a snapshot. To bring it up to date, the writer opens their manage link and uploads a fresh export; the connector link stays the same. When the export has a plan or status column, rows marked free, cancelled or expired are left out, so the writer doesn't have to filter first.
- **Not built:** Memberful, Patreon, Steady, Zuora, Poool, Laterpay and in-house paywalls. These can use the `webhook` or `jwt` types, or a new plug-in in [`src/signin/plugins.ts`](src/signin/plugins.ts).

### Daily brief

```jsonc
"brief": {
  "title": "The {outlet} Morning Brief",
  "synthesisTitle": "Today in {outlet}: the big picture",
  "sinceHours": 24,
  "maxStories": 8,
  "sections": [{ "title": "Politics", "topic": "politics" }, { "title": "Business", "topic": "business" }],
  "style": "Brisk and friendly, like a colleague catching you up over coffee. One sentence per story.",
  "intro": "Optional opening line, used verbatim."
}
```

The connector offers it three ways:

- **`daily_synthesis` prompt.** Shows up in Claude's prompt menu as "Today in {outlet}: the big picture". It has the assistant call `daily_brief` with `format: "synthesis"` and write the two to four threads that run through the day's reporting, linking each claim right after the sentence that uses it and adding nothing the stories don't support.
- **`daily_brief` prompt.** A one-click story-by-story roundup in the publisher's sections.
- **`daily_brief` tool.** What both prompts call. Returns the stories grouped into sections, each with a tracked link, plus writing rules for the model: title, voice, the shape (`format: "brief"` keeps the sections, `"synthesis"` asks for connecting threads), quote limit, credit, and "use only these facts". It falls back to the latest stories, and says so, when nothing is new in the window. Readers can ask for one topic.
- **Claude skill.** [`skills/publisher-daily-brief/SKILL.md`](skills/publisher-daily-brief/SKILL.md) teaches Claude to write the brief faithfully, and to keep publishers apart when several news connectors are installed. Upload the folder in Claude under Settings, Capabilities, Skills.

Brief and synthesis requests are metered, with their format, so a publisher can see whether a daily habit forms and whether brief readers click through. Set `"enabled": false` to turn it off.

### Metering

Events go to the Worker logs, and to a Cloudflare D1 table when `METER_DB` is bound (for the main publisher; ready sources keep their counts in memory and the logs). `/stats` shows totals, words served by tier, paywall hits and top articles (public, or behind `STATS_TOKEN`). Links handed to the model go through a signed `/r` redirect, so clicks back to the site are counted without trusting the client.

## Deploy your own

```bash
npm install
npm test                                   # 53 tests, including a real MCP client over HTTP
CONFIG=examples/fixture.config.json LINK_SIGNING_SECRET=dev npm run dev   # offline, made-up stories
npx wrangler secret put LINK_SIGNING_SECRET
CONFIG=path/to/your.config.json npm run deploy
```

The build also bundles the ready sources in `sources/catalog.json` at `/s/<id>/mcp`. Set `SOURCES=none` to build a Worker for one publisher only.

See [`wrangler.toml`](wrangler.toml) for the optional D1 binding and other secrets. The setup page needs the D1 binding and a `SETUP_MASTER_KEY` secret of at least 32 characters; without them it says setup is off. The Worker bundle is about 130 KB with no runtime dependencies. The same app runs on Node (`src/node.ts`) for other hosts.

## Measuring whether models follow the rules

The bet in this design is that a model will honor usage rules handed to it inside a tool result. That is testable. [`src/compliance.ts`](src/compliance.ts) scores an answer against the article it was given: did it name the outlet, link back, and stay under the quote limit (longest verbatim run of words)?

```bash
npx tsx scripts/check-answer.ts article-view.json answer.txt
```

Run it over a set of transcripts to get a compliance rate per model, per prompt style or per rule wording. [NOTES.md](NOTES.md) lays out the experiments this enables.

## Why ProPublica for the demo

I wanted a source that is reputable, free, and whose terms clearly allow this use.

- **ProPublica (picked):** its "Steal Our Stories" policy allows republishing under CC BY-NC-ND 3.0 with credit and a link, its robots.txt allows AI agents, and its feed carries full text and bylines. To stay well inside the license (no edits, no wholesale republishing, no photos), the demo serves headlines, summaries and at most 250 words of verbatim excerpt, always with the credit line and link.
- **The Conversation:** also Creative Commons, but its robots.txt blocks Claude's fetcher, so it was ruled out.
- **The Guardian Open Platform:** good API, but needs a developer key. It would be a one-file adapter.
- **AP, Reuters, NPR, BBC:** licensing does not allow this use without an agreement.

## Architecture

```
src/
  config-schema.ts   the publisher config, validated (build time only)
  adapters/          where articles come from (RSS/Atom, fixtures)
  entitlements.ts    who the reader is and what tier they get
  policy.ts          applies tiers, quote limits and attribution to every result
  app.ts             MCP tools, the article card, /r, /stats, /health
  mcp.ts             a small MCP Streamable HTTP server (stateless, JSON responses)
  metering.ts        usage events, in memory or D1
  compliance.ts      scores an assistant answer against the rules
  brief.ts           picks and groups stories for the daily brief
  ui/card.ts         the MCP Apps / ChatGPT Apps article card
  signin/            ready-made login plug-ins: the OAuth server, vendor calls, crypto
  setup/             the hosted setup page: form, validation, encrypted store, /c/<slug>/
  worker.ts          Cloudflare entry; routes /setup, /c/<slug>/ and /s/<id>/, serves /sources
sources/
  catalog.json       ready sources with license, terms page, conditions and date checked
  <id>.config.json   one config per source, limits set to its license
skills/
  publisher-daily-brief/   a Claude skill for writing the brief
```

`mcp.ts` is a dependency-free implementation of the parts of MCP this server needs. The tests drive it with the official `@modelcontextprotocol/sdk` client, so protocol compliance is checked against the reference implementation rather than assumed.

## License

Code: MIT. Article content belongs to its publishers and is served under their terms.
