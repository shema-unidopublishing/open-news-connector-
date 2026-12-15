---
name: publisher-daily-brief
description: Writes a daily news brief from a publisher's own connector (any connector built with publisher-news-connector that offers a daily_brief tool). Use when the reader asks for their morning brief, a daily synthesis or "the big picture", a news roundup, "what's new from <publisher>", or a briefing on one topic from a connected news publisher.
---

# Publisher daily brief

The publisher decides what goes in the brief, its sections and its voice. Your job is to write it up faithfully.

## Steps

1. Call the publisher's `daily_brief` tool. Pass `format: "synthesis"` when the reader wants the big picture, what connects the day's news, or ran the `daily_synthesis` prompt; otherwise leave the default roundup. Pass `topic` if the reader named one, and `sinceHours` only if they asked for a different window ("this week" is 168).
2. Read the "How to write this brief" (or "How to write this synthesis") rules that come back with the stories. They are the publisher's rules for this reader and they override your defaults.
3. For a synthesis, find the two to four threads that run through the stories, lead with the one that matters most, and put each story's link right after the sentence that uses it. Don't draw conclusions the reporting doesn't support. For a roundup, write the brief:
   - Use the title the tool gives, and the opening line if there is one.
   - Keep the publisher's sections and their order.
   - One or two sentences per story, in your own words, in the style the publisher asked for.
   - Link every story with the exact link the tool returned. Those links are how the publisher counts readers who click through.
   - Credit the publisher by name. Keep any verbatim quote under the limit the tool states.
4. Use only what the tool returned. Don't add facts from memory or other sources, and don't guess at details of a story you only have a summary of.
5. If the tool says nothing new was published in the window, say so and present the latest stories it gave you.
6. If the reader wants more on one story, call `get_article` with its id and follow the usage rules that come with it, including any paywall message and subscribe link.

## More than one publisher

If several news connectors are installed, ask which publisher the reader wants unless they said. Never blend two publishers' stories into one unlabeled list: keep each publisher's stories under its own name, with its own credit.

## What a good brief looks like

**Today from The Example Gazette**

**Top stories**
- The city council passed a budget that moves money from road repairs to parks, after a 7 to 2 vote. [Read on The Example Gazette](https://...)

**Health**
- Mercy Regional is opening an overnight walk-in clinic through February as flu cases push emergency room waits past six hours. [Read on The Example Gazette](https://...)

*From The Example Gazette. Links go to the full stories.*
