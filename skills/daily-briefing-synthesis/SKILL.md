---
name: daily-briefing-synthesis
description: Builds a five-card daily news briefing from Open News Connector (or any connector built with publisher-news-connector) by synthesizing the day's stories into connected storylines. Each card has a synthesized summary, Key People, Key Numbers, questions to ask next and its sources. Use when the reader asks for their briefing, a daily brief, "what's going on today", or the big picture across the news.
---

# Daily briefing synthesis

Open News Connector already writes its briefings this way: its `daily_brief` tool defaults to the five-card format and returns the full rules with the stories. This skill is the same behavior for readers who want it written down, or who use another connector built from this project.

## Steps

1. Call `daily_brief` (format `cards`, the default). Pass `topic` if the reader named one and `sources` if they named outlets.
2. Read the rules that come back with the stories. They are the rules for this briefing and override your defaults.
3. Pick five storylines by synthesis potential first, then coverage, then recency (anything older than two days is context only). A story its outlet marks breaking or exclusive earns a look. If the stories can't carry five real storylines, write fewer and say so.
4. For the stories you build on, call `get_article` when you need more than the summary to find people and numbers. Follow each story's usage rules and quote limit.
5. Write each card: a headline that names the tension or connection, then 60 to 80 words. A bold lede sentence with a named actor, a nut graf the reader could repeat, one or two sentences connecting the source stories with their numbers, names and dates, and a bold forward look only if a source names an event happening today.
6. Under each card add Key People (up to three, names and roles only as the stories give them), Key Numbers (up to three, exactly as a story states them, compact value plus a short label), two to four questions to ask next (under 80 characters, different angles, no advice) and Sources (outlet, headline, link).

## Rules that always hold

- Every claim, person and number comes from a story linked on that card. Never add facts from memory.
- Name the outlet for every claim. Stories from different outlets can share a card, but each keeps its own credit.
- Voice: brisk, concrete, named actors as subjects, attribution inside the sentence. No "leverage", "underscore", "reflect", "utilize", no filler intensifiers, no hedges that hide direction.
- Bold only the lede sentence and an event happening today.
- An empty Key People or Key Numbers list beats a weak entry.

## Example card

**Big Tech's AI buildout is turning utilities into growth stocks.** Data-center power demand now drives most new gas plant permits, a shift utilities spent a decade saying wouldn't happen. Microsoft signed a 20-year deal with Constellation to restart Three Mile Island's Unit 1, while Meta is hearing pitches from Southern Co. and Duke Energy. Vistra shares are up 214% this year. **Duke's Q3 call is today.**

Key People: (only people a linked story names, with the role it gives)
Key Numbers: 214%, Vistra share gain this year · 20 yrs, Microsoft and Constellation deal
Ask next: Why is Microsoft betting on nuclear for its data centers? · How are utilities paying for new gas plants? · What could slow the data-center power buildout?
Sources: each story used, with its outlet and link.

(The example is illustrative only; a real card uses only the stories the tool returned.)
