/**
 * Small, dependency-free helpers for turning publisher HTML into plain text.
 * They never rewrite wording: they only drop markup, decode entities and
 * split the body into paragraphs, so excerpts stay verbatim.
 */

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–",
  hellip: "…", eacute: "é", copy: "©", reg: "®", trade: "™", middot: "·",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[code.toLowerCase()] ?? m;
  });
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

/**
 * Split article HTML into paragraphs of plain text. Figures, captions,
 * scripts, styles and asides are dropped because they are not body text
 * (and images usually carry separate rights).
 */
export function htmlToParagraphs(html: string): string[] {
  const cleaned = html
    .replace(/<(script|style|figure|figcaption|aside|iframe|noscript|form|button)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const blocks = cleaned.split(/<\/(?:p|h[1-6]|li|blockquote)>|<br\s*\/?>\s*<br\s*\/?>/i);
  const out: string[] = [];
  for (const block of blocks) {
    const text = stripTags(block);
    if (text.length > 0) out.push(text);
  }
  return out;
}

export function htmlToText(html: string): string {
  return stripTags(html);
}

export function countWords(s: string): number {
  const m = s.trim().match(/\S+/g);
  return m ? m.length : 0;
}

/**
 * Take paragraphs from the top until the word budget runs out. A paragraph
 * that does not fit is cut at a word boundary and marked with an ellipsis,
 * so the reader can tell the excerpt stops early.
 */
export function takeWords(paragraphs: string[], maxWords: number): { paragraphs: string[]; words: number; truncated: boolean } {
  const out: string[] = [];
  let words = 0;
  for (const p of paragraphs) {
    const w = countWords(p);
    if (words + w <= maxWords) {
      out.push(p);
      words += w;
      continue;
    }
    const room = maxWords - words;
    if (room >= 12) {
      out.push(p.split(/\s+/).slice(0, room).join(" ") + "…");
      words += room;
    }
    return { paragraphs: out, words, truncated: true };
  }
  return { paragraphs: out, words, truncated: false };
}

/** Short stable id from a string (FNV-1a, 64-bit, base36). */
export function stableId(input: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (const ch of new TextEncoder().encode(input)) {
    h ^= BigInt(ch);
    h = (h * prime) & 0xffffffffffffffffn;
  }
  return h.toString(36);
}
