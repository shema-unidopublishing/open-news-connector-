# Product notes

Why this exists, what it is betting on, and what I would test next.

## The thesis

Two recent capabilities change what a publisher can do in an AI assistant:

1. **Tool results are read as instructions.** When a model calls a tool, it reads what comes back as context it should act on. That means a publisher can ship its rules (credit, link, quote limit, license) with the content, at the moment the model uses it, instead of hoping a robots.txt or a terms page is respected later.
2. **Tools can render UI.** MCP Apps and the ChatGPT Apps SDK let a connector show a branded card with real buttons. The publisher gets a surface inside the answer, not just a footnote.

Put together, a news connector stops being "an API for scrapers" and becomes a distribution channel the publisher controls: who sees what, how it is credited, and a measurable path back to the site or to a subscription.

## What has to be true

| Assumption | How this repo tests it |
|---|---|
| Models follow rules delivered in tool results | `src/compliance.ts` scores answers for credit, link and quote length |
| Readers click through from an answer | Signed `/r` redirects count clicks per article and per target (story vs subscribe) |
| Paywalls inside an assistant convert, or at least don't annoy | Paywall hits are metered next to subscribe clicks |
| Any publisher can set this up without engineering help | One JSON file, validated at build time, three example setups |

## Experiments I would run next

1. **Rule-following eval.** 200 news questions across Claude and ChatGPT, with and without the usage rules in the tool result, and with two wordings of the rules. Measure credit rate, link rate and quote-limit violations. My guess is that rules in the tool result beat rules in the server instructions by a wide margin, and that "Quote at most N words" is followed far more reliably than license names.
2. **Card versus text.** Same questions, card on and off. Does the card raise clicks to the story? Does it change how much the model quotes?
3. **Excerpt length and click-through.** Vary the subscriber excerpt (50, 150, 250 words). Find the point where the answer satisfies the reader and the click rate falls off. That curve is what a publisher would want before signing a licensing deal.
4. **The brief as a habit.** Do readers who start with `daily_brief` come back the next day, and do they click through more or less than readers who search? Does the publisher's style line actually change the voice of the brief?
5. **Multiple publishers in one conversation.** With two news connectors installed, does the model pick the right one, and does credit stay accurate when it blends them?

## Where this could go

- A hosted version: a publisher pastes a feed URL and a subscribe link and gets a connector URL and a dashboard.
- A shared rules format so any content source (news, recipes, reference) can attach machine-readable usage terms to a tool result.
- Directory listings in Claude and ChatGPT for a real publisher partner, with OAuth sign-in for its subscribers.
