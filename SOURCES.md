# Ready sources

Every source here was added only after reading its own license or terms page
(checked 14 and 15 December 2026). A source whose terms were silent or unclear about
this kind of reuse was left out, even if it is widely republished. The
machine-readable list is `sources/catalog.json`; each source's rules are in
`sources/<id>.config.json`, and the tests check that the two agree.

Each source runs as its own connector at `/s/<id>/mcp` on the same deployment,
and `/sources` lists them. Nothing is blended across publishers: one connector,
one publisher, one set of rules.

The connector serves text only. Photos, illustrations and wire copy are never
passed on, because none of these licenses cover third-party media.

## Newsrooms

| Source | License | What the connector serves | Conditions |
|---|---|---|---|
| ProPublica (main demo, `/mcp`) | CC BY-NC-ND 3.0 | Opening 250 words for signed-in readers; quotes up to 75 words | Credit and link; no edits; non-commercial |
| Mongabay | CC BY-ND 4.0 | Full text, unedited; quotes up to 100 words | Credit author and Mongabay with a link; no changes; no paywall in front; not sold on its own |
| Stateline (States Newsroom) | CC BY-NC-ND 4.0 | Full text; quotes up to 100 words | Credit Stateline and author with a link; style and length edits allowed; no paywall; non-commercial |
| KFF Health News | CC BY-NC-ND 4.0 | Headline, the publisher's summary and a link only | Shortening needs permission, so no body text; credit reporter and KFF Health News; non-commercial |
| Chalkbeat | CC BY-NC-ND 4.0 | Full text, unedited; quotes up to 100 words | "by Name, Chalkbeat" with a link; no edits; non-commercial |
| The Texas Tribune | Republishing guidelines (free republishing of its own stories) | Full text of the Tribune's own staff stories, read from its public article API since the feed carries summaries only; partner stories get the headline, summary and link; quotes up to 100 words | "by Name, The Texas Tribune" with a link; not sold; partner stories are not covered |

Terms pages: [Mongabay](https://news.mongabay.com/copyright/creative-commons/),
[Stateline](https://stateline.org/republishing-guidelines/),
[KFF Health News](https://kffhealthnews.org/Syndication.aspx),
[Chalkbeat](https://www.chalkbeat.org/pages/republishing/),
[The Texas Tribune](https://www.texastribune.org/republishing-guidelines/).

## Public markets and economic sources

Only official public sources: central banks, regulators and statistics
agencies. No commercial financial news.

| Source | License | What the feed gives | Conditions |
|---|---|---|---|
| Federal Reserve Board | Public domain | Headlines and links | Cite the Board; seals, logos and third-party items excluded |
| U.S. SEC | Free to reuse (government content) | Short summaries | Stock photos excluded |
| U.S. Bureau of Labor Statistics | Public domain | Short summaries (often one item) | Cite BLS; previously copyrighted photos excluded |
| CFTC | Public domain | Headlines and links | Credit asked |
| European Central Bank | Free reuse with credit | Headlines and links only | Cite the ECB, keep it accurate, say when changed; authored papers and outside interviews need permission, so no text is served |
| Bank of Canada | Free reuse with credit | Short summaries | Attribute, keep accurate, say when changed, no endorsement; logos and banknotes excluded |
| Reserve Bank of Australia | CC BY 4.0 | Short summaries (often one item) | "Source: Reserve Bank of Australia" with the year; data tables, logo and most media excluded |
| Bank for International Settlements | Non-commercial extracts with credit | 40-word extracts | Extracts of at most 400 words and 10% of a publication; commercial use needs permission |
| Bank of Japan | Non-commercial reproduction with credit | Headlines and links only | Credit the Bank; no changes; commercial use, images and marked materials need permission |
| Swiss National Bank | Non-commercial use with the source credited | Headlines and links only | Reference the source; no suggestion of a business connection |
| Reserve Bank of New Zealand | Reproduction allowed with credit | Headlines and links only | Acknowledge the Bank as source and copyright owner; reproduce accurately; at most 120 automated reads an hour |
| Norges Bank | Copies allowed with credit, no changes | Headlines and links only | Quote Norges Bank as the source; no changes; no framing |
| Sveriges Riksbank | Open data, free to reuse | Headlines and links only | State the Riksbank as the source, with the date; no suggestion of partnership |
| Reserve Bank of India | Reproduction allowed with credit | Headlines and links only | Reproduce accurately and unchanged; acknowledge the RBI; no endorsement implied |

Terms pages: [Federal Reserve](https://www.federalreserve.gov/disclaimer.htm),
[SEC](https://www.sec.gov/files/about/webmaster-faq.htm),
[BLS](https://www.bls.gov/opub/copyright-information.htm),
[CFTC](https://www.cftc.gov/WebPolicy/index.htm),
[ECB](https://www.ecb.europa.eu/home/disclaimer/html/index.en.html),
[Bank of Canada](https://www.bankofcanada.ca/terms/),
[RBA](https://www.rba.gov.au/copyright/),
[BIS](https://www.bis.org/terms_conditions.htm),
[Bank of Japan](https://www.boj.or.jp/en/about/copyright.htm),
[Swiss National Bank](https://www.snb.ch/en/srv/disclaimer_copyright),
[RBNZ](https://www.rbnz.govt.nz/copyright),
[Norges Bank](https://www.norges-bank.no/en/disclaimer/),
[Riksbank](https://www.riksbank.se/en-gb/about-the-riksbank/about-the-website/open-data--information-available-for-re-use/),
[RBI](https://rbi.org.in/Scripts/Disclaimer.aspx).

Every public source also tells the assistant not to imply endorsement and not
to give investment advice or predict market moves from the releases.

## Rates data (policy_rates)

The policy_rates tool gives current central bank policy rates, when each last
changed, and a few reference rates. Figures only, no investment advice.

| Data | Source | Terms |
|---|---|---|
| Policy rates for about forty central banks (base, updated weekly) | BIS, Central bank policy rates | [BIS terms](https://data.bis.org/help/legal): free use with BIS cited, no endorsement implied |
| United States target range, SOFR, EFFR, OBFR, TGCR, BGCR (same day) | Federal Reserve Bank of New York | [Terms of use](https://www.newyorkfed.org/privacy/termsofuse): reference rate notice and no-affiliation disclaimer required, plus the DTCC notice for SOFR and BGCR |
| Euro area deposit facility, main refinancing and marginal lending rates (same day) | ECB Data Portal | [ECB reuse policy](https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html): "Source: ECB statistics.", data unmodified |
| Canada target for the overnight rate (same day) | Bank of Canada Valet | [Terms](https://www.bankofcanada.ca/terms/): attribution, no endorsement, data is free |
| Norway policy rate (same day) | Norges Bank data | [Disclaimer](https://www.norges-bank.no/en/disclaimer/): Norges Bank quoted as source, no changes |
| Sweden policy rate (same day) | Sveriges Riksbank SWEA | [Open data](https://www.riksbank.se/en-gb/about-the-riksbank/about-the-website/open-data--information-available-for-re-use/): "Source: Sveriges Riksbank", no partnership implied |
| Mexico target rate, TIIE 28, CETES 28, bank funding rate (same day) | Banco de México data feeds | [Usage policy](https://www.banxico.org.mx/footer-en/disclaimer-usage-policies-ban.html): source stated with a link to banxico.org.mx |

Every answer carries the notices these terms ask for. A source that can't be
reached is skipped and named, and the BIS figure stands in.

## Allowed, but not added yet

Their terms allow this use, but there was no feed the connector could read.

- **The Conversation** (CC BY-ND, opening paragraphs with a link): its robots.txt turns away automated readers.
- **U.S. Bureau of Economic Analysis** (public domain): its feed host turns away automated readers.
- **Eurostat** (CC BY 4.0): news feeds exist only as long search URLs; not yet tested.
- **UK Office for National Statistics** (Open Government Licence 3.0): the release feed could not be read as a feed.
- **Federal Reserve Bank of New York** (press releases may be reused; Liberty Street Economics needs a separate license): no press feed found.
- **Banco Central do Brasil** (reproduction allowed with the source cited; logo not allowed): its site refuses requests from the connector's host (HTTP 403), though the feeds are public.
- **Banco de México** (reuse allowed with credit): its feeds cover data series only, with no news or press release feed. Its rate feeds are used by policy_rates.
- **Central Bank of the Republic of Türkiye** (non-commercial use allowed): its feed uses a date and link format the connector can't read yet.

## Skipped, and why


- **Inside Climate News**: prior permission needed; no automatic republishing.
- **Center for Public Integrity**: closed.
- **Hechinger Report**: license version not named; no third-party platforms.
- **CalMatters, The 74, Rest of World**: no license named, or silent on this use (Rest of World charges for-profits).
- **NPR**: its robots.txt turns away AI assistants' crawlers (ClaudeBot, ChatGPT-User, GPTBot and others), and its terms pages refuse automated readers.
- **Grist**: RSS terms are private and non-commercial only.
- **The New Humanitarian, The 19th**: no third-party platforms or apps; no scraping.
- **The Marshall Project**: needs a signed agreement.
- **Tech Policy Press**: excludes AI retrieval systems in its license terms.
- **Voice of America**: mixed with wire copy; mostly shut down.
- **Wikinews**: shut down.
- **Bank of England, FCA, World Bank**: permission needed for reuse.
- **IMF**: automated download and use by AI models are prohibited.
- **South African Reserve Bank, Bank of Korea**: prior written permission needed.
- **Bank Indonesia**: no reuse terms found.
- **Gulf central banks (Kuwait, Bahrain, Oman) and Danmarks Nationalbank**: waiting on permission or a feed.
- **U.S. Treasury, FDIC**: terms page silent or could not be read.

## Adding another source

Copy the closest config in `sources/`, read the publisher's own license page,
and set `attribution`, `access.licenseCap` and `entitlements` to match it. Add
an entry to `sources/catalog.json` with the license, terms page, conditions and
the date you checked. `npm test` fails if the two disagree. If the terms are
silent, leave the source out.
