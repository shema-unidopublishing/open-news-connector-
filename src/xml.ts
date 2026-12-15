/**
 * A deliberately small reader for RSS 2.0 and Atom feeds.
 *
 * Feeds are flat and well formed, so this reads only what the adapter needs
 * (elements by name, their attributes and text, with CDATA handled) instead
 * of shipping a general XML parser to the edge. CDATA sections are lifted
 * out first, so markup inside article HTML can never be mistaken for feed
 * structure.
 */
import { decodeEntities } from "./text.js";

export interface XmlElement {
  attrs: Record<string, string>;
  /** Raw inner XML with CDATA placeholders still in place. Use text() to read it. */
  inner: string;
}

export class FeedDocument {
  private readonly cdata: string[] = [];
  readonly xml: string;

  constructor(source: string) {
    this.xml = source
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, body: string) => `\u0000${this.cdata.push(body) - 1}\u0000`);
  }

  /** All elements with this exact name inside `scope` (default: the whole document), in order. */
  elements(tag: string, scope: string = this.xml): XmlElement[] {
    const name = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`<${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${name}\\s*>)`, "g");
    const out: XmlElement[] = [];
    for (const m of scope.matchAll(re)) out.push({ attrs: parseAttrs(m[1] ?? ""), inner: m[2] ?? "" });
    return out;
  }

  first(tag: string, scope?: string): XmlElement | undefined {
    return this.elements(tag, scope)[0];
  }

  /** Text content: CDATA verbatim, everything else entity-decoded. Child tags are kept as-is. */
  text(el: XmlElement | undefined): string {
    if (!el) return "";
    return el.inner
      .split(/(\u0000\d+\u0000)/)
      .map((part) => {
        const m = /^\u0000(\d+)\u0000$/.exec(part);
        return m ? this.cdata[Number(m[1])] : decodeEntities(part);
      })
      .join("")
      .trim();
  }
}

function parseAttrs(s: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[m[1]] = decodeEntities(m[2] ?? m[3] ?? "");
  return attrs;
}
