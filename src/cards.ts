/**
 * The five-card daily briefing: the default way Open News Connector writes a
 * brief. The connector hands the assistant the day's stories from every live
 * source plus these rules; the assistant writes five synthesized storylines,
 * each with Key People, Key Numbers, related questions and its sources.
 *
 * The same rules ship as a Claude skill in skills/daily-briefing-synthesis.
 */
import type { CombinedHit } from "./combined.js";

export const CARDS_TITLE = "Today's briefing";

export const CARDS_RULES = `How to write this briefing (five cards):

You are the editor of a daily briefing. Your job is synthesis: build storylines that connect threads across the stories above, which a reader wouldn't reach on their own. The stories come from several independent outlets. A card can draw on more than one outlet, but every claim stays attributed to the outlet that reported it.

Who it's for: readers preparing for high-stakes conversations (customers, investors, direct reports, boards, the press) and for good conversations with friends and family. Every card must give the reader something to say in their next conversation and something to use in their work.

Choosing the five storylines, in this order:
1. Synthesis potential: cross-sector implications, contrasts between stories, second-order effects, or a through-line no single story names.
2. Coverage volume, as a tiebreaker.
3. Recency: prefer today's stories. Use anything older than two days only for context.
4. A story its outlet marks as breaking or exclusive earns a look even with thin coverage.
If the stories can't support five real storylines, write fewer and say so. Never pad.

Weak (summary): "Apple Q3 earnings beat expectations." Strong (synthesis): "Big Tech's Q3 beats are masking a split on AI spend." Name the tension, contrast or connection the stories only imply.

Each card: a headline, then 60 to 80 words in four or five sentences:
1. Lede: the news or the shift, with a named actor. Bold this sentence.
2. Nut graf: what it means or what's at stake, a line the reader could repeat.
3. Threads: one or two sentences connecting the source stories, with the numbers, names and dates that carry them.
4. Forward look, if a source names an event happening today: name it and bold it.

Voice: brisk, confident, concrete, conversational without being casual. Named actors as subjects. Specific numbers, places, companies and dates over abstractions. Attribution inside the sentence ("ProPublica reported", "the Fed said on Wednesday"). Quote directly only when the quote is the story, and keep within each outlet's quote limit. Vary sentence length. Don't write "leverage", "underscore", "reflect" or "utilize", filler like "really" or "truly", hedges like "may potentially indicate", or passive voice when an actor is named. Bold only the lede sentence and today's event.

Under each card:
- Key People: up to three named individuals central to the storyline, as "Name, role, organization", most important first. Take names and roles only from the stories, as of the story; leave out anyone whose role the stories don't give, and the outlets' own reporters. People only, no organizations.
- Key Numbers: up to three figures that carry the storyline, as a compact value with its unit ("$1.1B", "~8%", "214%") and a two to five word label naming what and whose it measures. Use figures exactly as a story states them; don't calculate or convert. Skip dates and incidental counts.
- Ask next: two to four specific questions (three is typical), each under 80 characters, ending in "?", each opening a different angle (impact, context, what's next). Nothing the card already answers, no predictions, no investment advice, no loaded premises.
- Sources: each story the card uses, as outlet, headline and its link, with its id.

Every person and number must come from a story linked on that card. An empty list beats a weak entry. Use only what the tools returned: if you need more than a summary to find people or numbers, call get_article for that story and follow its usage rules. Don't add facts from memory.`;

export function renderCardsForModel(opts: {
  date: string;
  windowHours: number;
  fellBackToLatest: boolean;
  sections: Array<{ title: string; stories: CombinedHit[] }>;
  maxQuoteWords: number;
}): string {
  const count = opts.sections.reduce((n, s) => n + s.stories.length, 0);
  if (count === 0) return `${CARDS_TITLE}: no stories are available right now. Tell the reader that plainly.`;
  const lines = [`# ${CARDS_TITLE} (${opts.date})`, "", `${count} stories from ${opts.sections.length} outlets.`, ""];
  if (opts.fellBackToLatest) lines.push(`Nothing new in the last ${opts.windowHours} hours, so these are the latest stories. Say so.`, "");
  for (const s of opts.sections) {
    lines.push(`## ${s.title}`);
    for (const h of s.stories) {
      lines.push(`- ${h.headline} (${[h.byline, h.published.slice(0, 10)].filter(Boolean).join(", ")})`, `  ${h.summary}`, `  link: ${h.link} · id: ${h.id}`);
    }
    lines.push("");
  }
  lines.push(CARDS_RULES, "", `Quote at most ${opts.maxQuoteWords} consecutive words verbatim from any story. Link every story you use with the link above.`);
  return lines.join("\n");
}
