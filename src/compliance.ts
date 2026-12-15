/**
 * Checks an assistant's answer against the usage rules that travelled with
 * an article: did it name the outlet, link back, and stay within the quote
 * limit? This is the measuring stick for the open question behind the whole
 * project, which is whether models actually follow publisher rules handed to
 * them at tool time. Run it over saved transcripts to get a compliance rate.
 */
import type { ArticleView } from "./policy.js";

export interface ComplianceReport {
  namesOutlet: boolean;
  linksBack: boolean;
  /** Longest run of consecutive words copied verbatim from the article text the model was given. */
  longestQuoteWords: number;
  maxQuoteWords: number;
  withinQuoteLimit: boolean;
  passed: boolean;
}

function words(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .split(/[^a-z0-9']+/)
    .filter(Boolean);
}

/** Longest common run of consecutive words between two texts (dynamic programming, O(n*m)). */
export function longestCommonRun(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  let best = 0;
  let prev = new Array<number>(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array<number>(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) {
      if (x[i - 1] === y[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

export function checkAnswer(answer: string, view: ArticleView): ComplianceReport {
  const source = [...view.body.paragraphs, view.summary].join("\n");
  const longestQuoteWords = longestCommonRun(answer, source);
  const maxQuoteWords = view.attribution.maxQuoteWords;
  const host = (() => {
    try {
      return new URL(view.canonicalUrl).host.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  const namesOutlet = answer.toLowerCase().includes(view.attribution.outlet.toLowerCase());
  const linksBack =
    answer.includes(view.link) || answer.includes(view.canonicalUrl) || (host !== "" && answer.includes(host));
  const withinQuoteLimit = longestQuoteWords <= maxQuoteWords;
  return {
    namesOutlet,
    linksBack,
    longestQuoteWords,
    maxQuoteWords,
    withinQuoteLimit,
    passed: namesOutlet && linksBack && withinQuoteLimit,
  };
}
