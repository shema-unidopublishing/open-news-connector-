---
name: news-catch-up
description: Catches the reader up on a topic, person, place or outlet from recent reporting through the Open News Connector, crediting and linking every story. Use when the reader asks what has been reported about something, wants recent coverage, asks what a newsroom found, or wants to open or read a specific story.
---

# News catch-up

## Steps

1. Call the Open News Connector's `search_articles` tool with the reader's topic in plain words as `query`. Pass `sources` if they named outlets.
2. Pick the stories that answer the question. If none do, say so and name what you searched for.
3. When the reader wants one story, or a summary isn't enough to answer, call `get_article` with its id. It shows the article card with as much text as the publisher's license allows.
4. Answer in a few sentences, putting each story's link right after the sentence that uses it.
5. If the reader asks which publishers they can use, call `find_publishers`.

## Rules that always hold

- Name the outlet for every claim, and use the exact links the tool returned.
- Keep any verbatim quote under the limit the tool states, and follow each story's usage rules, including any paywall message and subscribe link.
- Use only what the tools returned. Don't add facts from memory or guess at details of a story you only have a summary of.
- Never blend outlets into one unlabeled list. Each story keeps its own credit.
