# Two-minute demo

## 1. Add the connector

In Claude: Settings → Connectors → Add custom connector. Name it "ProPublica (demo)" and paste:

```
https://news.unidopublishing.com/mcp
```

(In ChatGPT: Settings → Apps → Advanced → Developer mode → Create app, same URL.)

## 2. Ask as a signed-out reader

> What has ProPublica reported recently about nursing homes?

Claude calls `search_articles`, then `get_article`. Because this reader isn't signed in, it gets headlines and summaries only, plus a note that signing in unlocks more and a subscribe link. Every story is credited to ProPublica with a link back.

## 3. Ask as a subscriber

Remove the connector and add it again with the demo subscriber key:

```
https://news.unidopublishing.com/mcp?key=demo-subscriber-7f3a9c
```

Ask the same question. Now `get_article` returns a verbatim excerpt (capped at 250 words by ProPublica's license), and Claude shows the article card with "Read on ProPublica".

## 4. Get today's synthesis

Pick **daily_synthesis** from Claude's prompt menu, or ask:

> What's the big picture in ProPublica's reporting today?

Claude calls `daily_brief` with `format: "synthesis"`, gets the latest stories with ProPublica's writing rules, and writes up the threads that connect them, with a link right after every claim. For a quick story-by-story list instead, pick **daily_brief**. For the best results, also add the skill in `skills/publisher-daily-brief/` (Claude: Settings → Capabilities → Skills → upload the folder).

## 5. See what it was worth

Open `https://news.unidopublishing.com/stats`. You'll see the searches, briefs, articles read by tier, paywall hits and clicks back to ProPublica that the last two minutes produced.

## 6. Check the answer followed the rules

Save the `get_article` result as `view.json` and Claude's reply as `answer.txt`, then:

```bash
npx tsx scripts/check-answer.ts view.json answer.txt
```

It reports whether the answer named ProPublica, linked back and stayed under the quote limit.

## Swap in another publisher

```bash
CONFIG=examples/paywalled-webhook.config.json npm run deploy
```

Same code, different rules.

## Try a ready source

Open `https://news.unidopublishing.com/sources` and pick one, for example the Federal Reserve Board at `https://news.unidopublishing.com/s/federal-reserve/mcp`. Add it as a second connector and ask *"What did the Fed announce this week?"* Each source answers under its own license limits, listed in [SOURCES.md](SOURCES.md).
