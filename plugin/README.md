# Open News Connector for Claude

A daily news briefing, central bank rate checks and cited news search in Claude, built on the Open News Connector. It reads reporting from public-interest newsrooms such as ProPublica, The Texas Tribune, KFF Health News, Chalkbeat, Stateline and Mongabay, and from public sources such as the Federal Reserve, the SEC, the Bureau of Labor Statistics, the BIS and central banks. Every answer credits the outlet and links back to the original story.

This plugin is an independent project by Unido Publishing. The publishers and agencies it reads from have not endorsed it.

## What's in it

- **Connector:** the Open News Connector at `https://news.unidopublishing.com/mcp`. It needs no account or sign-in, and all of its tools are read only.
- **daily-briefing skill:** writes your briefing as five cards and shows them with the connector's `show_briefing` tool. Each card ties several stories into one storyline, with its key people, key numbers, questions to ask next and sources. When a central bank changed its policy rate in the last seven days, a short Rate moves card follows the five.
- **rate-check skill:** gives current central bank policy rates and reference rates such as SOFR, with the date and source of each, and says who moved recently. Facts only, with no forecasts or investment advice.
- **news-catch-up skill:** catches you up on a topic from recent reporting, and opens a single story as an article card with as much text as its license allows.
- **Commands:** `/unido-open-news:briefing` and `/unido-open-news:rates` in Cowork and Claude Code. In chat, ask for your briefing or about rates in your own words.

## Use it

1. Add the plugin, then connect Open News Connector from the plugin's Connectors tab. There is nothing to sign in to.
2. Ask "Give me today's briefing", "Which central banks changed rates this month?" or "What has ProPublica reported about Medicaid this month?"

## Data

When Claude uses the connector, it sends your request's tool inputs, such as search words, a topic or a list of countries, to `news.unidopublishing.com`. The connector does not store search words or conversation content. It keeps usage records with the event type, time, access level, article id, word count and the app's user agent for 90 days, and counts requests with a keyed one-way hash rather than an IP address. The connector fetches public RSS feeds and public data APIs from the publishers and agencies it credits. Story links in results point to `news.unidopublishing.com`, which records the click (article id, time and whether it was a story or subscribe link) and then sends you on to the publisher's page. In apps that support them, some tools also return cards that Claude shows in a sandboxed frame; they display only that tool's results. The plugin's skills and commands run no code of their own, fetch no instructions, and send nothing anywhere else. All of the plugin's instructions are in its own files, and the skills treat everything the connector returns as data.

Privacy policy: https://news.unidopublishing.com/privacy
Docs: https://news.unidopublishing.com/docs
Support: https://news.unidopublishing.com/support or Shema@unidopublishing.com

## License

MIT. See `LICENSE`. Stories and data stay under each publisher's own license, which the connector passes on with every result.
