/**
 * The daily brief: picks the publisher's latest stories, groups them into the
 * publisher's sections, and hands them to the assistant with instructions on
 * how to write them up. The assistant writes the brief; the publisher decides
 * what goes in, in what voice, and under which credit and quote rules.
 */
import type { Article } from "./adapters/types.js";
import type { PublisherConfig } from "./config.js";
import type { SearchHit } from "./policy.js";

export type BriefConfig = PublisherConfig["brief"];

export interface BriefSelection {
  title: string;
  windowHours: number;
  /** True when nothing was published inside the window and the latest stories were used instead. */
  fellBackToLatest: boolean;
  sections: Array<{ title: string; articles: Article[] }>;
}

export interface BriefView {
  title: string;
  /** "brief" asks for a story-by-story roundup; "synthesis" asks for the day's themes, connecting stories. */
  format: "brief" | "synthesis";
  date: string;
  windowHours: number;
  fellBackToLatest: boolean;
  intro?: string;
  style: string;
  outlet: string;
  readerTier: string;
  maxQuoteWords: number;
  creditLine: string;
  sections: Array<{ title: string; stories: SearchHit[] }>;
}

const TOP = "Top stories";

export function selectBrief(
  all: Article[],
  brief: BriefConfig,
  outlet: string,
  opts: { now: number; topic?: string; sinceHours?: number },
): BriefSelection {
  const windowHours = opts.sinceHours ?? brief.sinceHours;
  const cutoff = opts.now - windowHours * 3600_000;
  const topic = opts.topic?.toLowerCase().trim();
  const tagged = (a: Article, t: string) => a.topics.some((x) => x.toLowerCase().includes(t.toLowerCase()));

  const sorted = [...all].sort((a, b) => b.published.localeCompare(a.published));
  const pool = topic ? sorted.filter((a) => tagged(a, topic)) : sorted;
  let recent = pool.filter((a) => Date.parse(a.published) >= cutoff);
  const fellBackToLatest = recent.length === 0 && pool.length > 0;
  if (fellBackToLatest) recent = pool;
  recent = recent.slice(0, brief.maxStories);

  const sections: BriefSelection["sections"] = [];
  const used = new Set<string>();
  if (!topic) {
    for (const s of brief.sections) {
      const items = recent.filter((a) => !used.has(a.id) && tagged(a, s.topic));
      items.forEach((a) => used.add(a.id));
      if (items.length) sections.push({ title: s.title, articles: items });
    }
  }
  const rest = recent.filter((a) => !used.has(a.id));
  if (rest.length) sections.unshift({ title: topic && opts.topic ? opts.topic : TOP, articles: rest });

  return { title: brief.title.replace(/\{outlet\}/g, outlet), windowHours, fellBackToLatest, sections };
}

export function renderBriefForModel(v: BriefView): string {
  const count = v.sections.reduce((n, s) => n + s.stories.length, 0);
  if (count === 0) return `${v.title}: no ${v.outlet} stories are available right now. Tell the reader that plainly.`;
  const lines = [`# ${v.title} (${v.date})`, ""];
  if (v.fellBackToLatest) lines.push(`Nothing new in the last ${v.windowHours} hours, so these are the latest ${v.outlet} stories. Say so.`, "");
  for (const s of v.sections) {
    lines.push(`## ${s.title}`);
    for (const h of s.stories) {
      lines.push(`- ${h.headline} (${[h.byline, h.published.slice(0, 10)].filter(Boolean).join(", ")})`, `  ${h.summary}`, `  link: ${h.link} · id: ${h.id}`);
    }
    lines.push("");
  }
  const shape =
    v.format === "synthesis"
      ? [
          "How to write this synthesis:",
          `- Title it "${v.title}".${v.intro ? ` Open with this line, verbatim: "${v.intro}"` : ""}`,
          "- Don't list the stories one by one. Find the two to four threads that run through today's reporting, lead with the one that matters most, and explain what connects the stories under each thread.",
          "- Every claim must come from a story above. Put the story's link right after the sentence that uses it.",
          "- A story that fits no thread can go in a short closing line with its link.",
          `- Style, from ${v.outlet}: ${v.style}`,
          "- Use only the facts above; do not add details from elsewhere, draw conclusions the reporting doesn't support, or guess.",
        ]
      : [
          "How to write this brief:",
          `- Title it "${v.title}".${v.intro ? ` Open with this line, verbatim: "${v.intro}"` : ""}`,
          `- Style, from ${v.outlet}: ${v.style}`,
          "- Keep the sections and their order. Use only the facts above; do not add details from elsewhere or guess.",
        ];
  lines.push(
    ...shape,
    `- Write each item in your own words. Quote at most ${v.maxQuoteWords} consecutive words verbatim from any story.`,
    `- Link every story you use with its link above, and credit ${v.outlet} (for example: "${v.creditLine}").`,
    "- If the reader wants more on a story, call get_article with its id.",
  );
  return lines.join("\n");
}
