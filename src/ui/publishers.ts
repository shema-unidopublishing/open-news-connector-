/**
 * The reader-facing picker at /publishers.
 *
 * Readers scroll a list of publishers. A live one opens a sheet that walks them
 * through adding it to Claude or ChatGPT (and signing in, where the publisher
 * has subscriptions). One that isn't on yet opens a sheet with a short note the
 * reader can send the publisher themselves, from their own mail app. This site
 * sends nothing and keeps no copy.
 *
 * Publishers on the "not on yet" list are not partners. Their logo is their
 * own site icon, served the same way as the live sources' and used only to
 * identify them. Every tile and sheet says "Not available yet", and the
 * action asks the publisher to let the reader use their subscription here, and each publisher's sheet says plainly that it has not endorsed this.
 * A publisher with no contact we could use gets a note the reader copies and
 * sends however they like; no address is ever guessed. Each contact address or page below was taken from that
 * publisher's own website, on the page named in `source` (checked 2026-12-15).
 */
import { BASE_CSS, LOGO_SCRIPT, esc, logo, nav } from "./theme.js";

export type LivePublisher = {
  id: string;
  name: string;
  kind: string;
  limits: string;
  license: string;
  mcp: string;
  /** A second link that shows the subscriber view, for the demo. */
  subscriberMcp?: string;
  /** True when readers sign in with the publisher's account (OAuth) after adding it. */
  signIn?: boolean;
};

export type WaitlistPublisher = {
  id: string;
  name: string;
  kind: "news" | "public-markets";
  blurb: string;
  /** Address the publisher lists for partnership or republishing questions. */
  email?: string;
  /** Used when the publisher lists a form or page instead of an address. */
  contactUrl?: string;
  /** The publisher's own page where the address or form was found. */
  source?: string;
  /** The publisher's home page, where its logo is read from. Left out where we could not open the site, so the tile shows initials. */
  homepage?: string;
};

export const WAITLIST: WaitlistPublisher[] = [
  { id: "axios", name: "Axios", kind: "news", blurb: "Smart brevity on politics, business and tech.", email: "support@axios.com", source: "https://help.axios.com/hc/en-us/articles/36222754865819-Do-you-have-an-API-or-developer-tools", homepage: "https://www.axios.com/" },
  { id: "npr", name: "NPR", kind: "news", blurb: "National and world news from public radio.", contactUrl: "https://help.npr.org/contact/s/contact?request=Other", source: "https://www.npr.org/about-npr/185546105/media-relations-contacts", homepage: "https://www.npr.org/" },
  { id: "washington-post", name: "The Washington Post", kind: "news", blurb: "National politics, investigations and the world.", contactUrl: "https://helpcenter.washingtonpost.com/hc/en-us/sections/207384087-Contact-the-Newsroom", source: "https://helpcenter.washingtonpost.com/hc/en-us/sections/207384087-Contact-the-Newsroom", homepage: "https://www.washingtonpost.com/" },
  { id: "grist", name: "Grist", kind: "news", blurb: "Climate, justice and solutions.", email: "syndication@grist.org", source: "https://grist.org/about/contact/", homepage: "https://grist.org/" },
  { id: "calmatters", name: "CalMatters", kind: "news", blurb: "Nonprofit news on California policy and politics.", email: "republish@calmatters.org", source: "https://calmatters.org/about/republish/", homepage: "https://calmatters.org/" },
  { id: "the-19th", name: "The 19th", kind: "news", blurb: "Gender, politics and policy.", contactUrl: "https://19thnews.org/contact-us", source: "https://19thnews.org/contact-us", homepage: "https://19thnews.org/" },
  { id: "inside-climate-news", name: "Inside Climate News", kind: "news", blurb: "Award-winning climate and energy reporting.", contactUrl: "https://insideclimatenews.org/republishing-guidelines/", source: "https://insideclimatenews.org/republishing-guidelines/", homepage: "https://insideclimatenews.org/" },
  { id: "the-conversation", name: "The Conversation", kind: "news", blurb: "Analysis written by academic experts.", email: "new-membership@theconversation.com", source: "https://theconversation.com/uk/contact-us", homepage: "https://theconversation.com/" },
  { id: "bloomberg", name: "Bloomberg", kind: "public-markets", blurb: "Business, markets and economic news.", contactUrl: "https://www.bloomberg.com/distribution/products/permissions-reprints/", source: "https://www.bloomberg.com/distribution/products/permissions-reprints/", homepage: "https://www.bloomberg.com/" },
  { id: "mother-jones", name: "Mother Jones", kind: "news", blurb: "Investigative reporting on politics and power.", contactUrl: "https://www.motherjones.com/customer-service/permissions/", source: "https://www.motherjones.com/customer-service/permissions/", homepage: "https://www.motherjones.com/" },
  { id: "marshall-project", name: "The Marshall Project", kind: "news", blurb: "Nonprofit news on the U.S. criminal justice system.", email: "support@themarshallproject.org", source: "https://www.themarshallproject.org/2025/12/17/some-of-our-best-work-of-2025/republication", homepage: "https://www.themarshallproject.org/" },
  { id: "rest-of-world", name: "Rest of World", kind: "news", blurb: "How technology is changing lives around the world.", email: "hello@restofworld.org", source: "https://restofworld.org/about/contact-us/", homepage: "https://restofworld.org/" },
  { id: "high-country-news", name: "High Country News", kind: "news", blurb: "Land, water and people of the American West.", email: "syndication@hcn.org", source: "https://www.hcn.org/syndication", homepage: "https://www.hcn.org/" },
  { id: "hechinger-report", name: "The Hechinger Report", kind: "news", blurb: "Nonprofit news on education and inequality.", email: "editor@hechingerreport.org", source: "https://hechingerreport.org/use-our-stories/", homepage: "https://hechingerreport.org/" },
  { id: "undark", name: "Undark", kind: "news", blurb: "Science journalism on where science meets society.", email: "editorial@undark.org", source: "https://undark.org/republishing-guidelines", homepage: "https://undark.org/" },
  { id: "public-integrity", name: "Center for Public Integrity", kind: "news", blurb: "Investigations into inequality and power.", email: "media@publicintegrity.org", source: "https://publicintegrity.org/about/republishing-our-stories/", homepage: "https://publicintegrity.org/" },
  { id: "votebeat", name: "Votebeat", kind: "news", blurb: "Nonprofit news on how elections are run.", email: "contact@votebeat.org", source: "https://www.votebeat.org/pages/republishing/", homepage: "https://www.votebeat.org/" },
  { id: "the-city", name: "THE CITY", kind: "news", blurb: "Nonprofit local news for New York City.", email: "info@thecity.nyc", source: "https://www.thecity.nyc/contact/", homepage: "https://www.thecity.nyc/" },
  { id: "nieman-lab", name: "Nieman Lab", kind: "news", blurb: "The future of news, from Harvard's Nieman Foundation.", email: "staff@niemanlab.org", source: "https://niemanlab.org/contact", homepage: "https://www.niemanlab.org/" },
  { id: "tech-policy-press", name: "Tech Policy Press", kind: "news", blurb: "Ideas and debate on technology and democracy.", email: "contributions@techpolicy.press", source: "https://www.techpolicy.press/republish", homepage: "https://www.techpolicy.press/" },
  // No contact or icon taken for these: we could not open their sites, so the reader copies the note and sends it their own way.
  { id: "the-guardian", name: "The Guardian", kind: "news", blurb: "Independent news from the UK, US and around the world." },
  { id: "the-atlantic", name: "The Atlantic", kind: "news", blurb: "Ideas, culture and politics in long form." },
  { id: "politico", name: "Politico", kind: "news", blurb: "Politics and policy news from Washington and beyond." },
  { id: "vox", name: "Vox", kind: "news", blurb: "Explanatory journalism on news, politics and culture." },
  { id: "the-economist", name: "The Economist", kind: "public-markets", blurb: "Global news, business and economics." },
  // Semafor's own site lists no general contact page or address (checked its footer and About page), so the note is copied, not emailed.
  // Patch: its own contact page sends general questions to its help team.
  { id: "patch", name: "Patch", kind: "news", blurb: "Local news for towns across the US.", contactUrl: "https://patch.com/contact-us", source: "https://patch.com/contact-us", homepage: "https://patch.com/" },
  { id: "semafor", name: "Semafor", kind: "news", blurb: "Global news with the reporter's view set apart.", homepage: "https://www.semafor.com/" },
];

/** Where each app adds a connector by link (checked 2026-12-15 in Anthropic's and OpenAI's own docs). Neither app takes a prefilled link yet. */
export const CLAUDE_CONNECTORS_URL = "https://claude.ai/customize/connectors";
export const CHATGPT_PLUGINS_URL = "https://chatgpt.com/plugins";

const KIND: Record<string, string> = { news: "Newsroom", "public-markets": "Markets and economy" };

function host(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
}

/** The note a reader sends a publisher that isn't on yet. Written as the reader. */
export function askMessage(name: string, origin: string): { subject: string; body: string } {
  return {
    subject: `Please let me use my ${name} subscription in Claude and ChatGPT`,
    body: `Hi ${name} team,

I read ${name} and I'd love to use my ${name} subscription inside Claude and ChatGPT: sign in once with my ${name} account and get the stories it already includes, with credit and a link back to every one.

There's an open news connector that lets a publisher do this for its own readers and subscribers, under its own rules for quotes and paywalls. Setup takes a few minutes: ${origin}/setup

Would you consider adding ${name}?

Thanks,
`,
  };
}

/** The note for several publishers at once, also written as the reader. */
export function batchAskMessage(names: string[], origin: string): { subject: string; body: string } {
  if (names.length === 1) return askMessage(names[0], origin);
  const list = names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return {
    subject: "Please let me use my subscription in Claude and ChatGPT",
    body: `Hi,

I read ${list}, and I'd love to use my subscriptions inside Claude and ChatGPT: sign in once with my account and get the stories it already includes, with credit and a link back to every one.

There's an open news connector that lets a publisher do this for its own readers and subscribers, under its own rules for quotes and paywalls. Setup takes a few minutes: ${origin}/setup

Would you consider turning it on for your readers?

Thanks,
`,
  };
}

const PAGE_CSS = `
.hero{padding:8px 0 4px}
.hero .kicker{display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--accent);background:var(--soft);padding:6px 10px;border-radius:999px;margin-bottom:14px}
.bar{position:sticky;top:0;z-index:5;background:var(--bg);padding:14px 0 12px;margin:18px 0 6px;border-bottom:1px solid var(--line)}
.search{width:100%;font:inherit;font-size:16px;padding:12px 14px 12px 40px;border-radius:12px;border:1px solid var(--line);background:var(--card) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18' fill='none' stroke='%238a93a3' stroke-width='2'%3E%3Ccircle cx='8' cy='8' r='6'/%3E%3Cpath d='m13 13 4 4'/%3E%3C/svg%3E") 13px 50%/18px no-repeat;color:var(--ink)}
.chips{display:flex;gap:8px;overflow-x:auto;padding-top:10px;scrollbar-width:none}.chips::-webkit-scrollbar{display:none}
.chip{font:inherit;font-size:14px;font-weight:600;padding:7px 12px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer;white-space:nowrap}
.chip[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.pubs{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));margin-top:16px}
[hidden]{display:none!important}
.pub{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:14px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 16px;box-shadow:var(--shadow);transition:transform .12s ease,box-shadow .12s ease}
.pub:hover{transform:translateY(-1px);box-shadow:0 6px 18px rgba(16,24,40,.08)}.pub:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.pub .meta{flex:1;min-width:0}.pub .nm{font-weight:650;font-size:16px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pub .ds{color:var(--muted);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.st{flex:none;font-size:12px;font-weight:650;padding:5px 9px;border-radius:999px;display:inline-flex;align-items:center;gap:6px}
.st.live{background:#e5f6ec;color:#0d5a2b}.st.live:before{content:"";width:7px;height:7px;border-radius:50%;background:#18a957}
.pub .ds.ask{color:var(--accent);font-weight:600;white-space:normal;overflow:visible;line-height:1.25}
.st.soon{background:#fff4e5;color:#8a4b00;border:1px solid #f3d3a6}@media (prefers-color-scheme:dark){.st.soon{background:#3a2a14;color:#ffcf8f;border-color:#5a4020}}
@media (prefers-color-scheme:dark){.st.live{background:#123222;color:#9be3b8}}
.logo.mono{background:var(--soft);color:var(--muted);border-style:dashed}
.empty{display:none;text-align:center;color:var(--muted);padding:40px 0}
.cta{margin-top:36px;display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px 22px}
.cta h3{margin:0 0 4px;font-size:18px}.cta p{margin:0;color:var(--muted);font-size:14px}
dialog{border:none;padding:0;background:transparent;max-width:none;max-height:none;width:100%;height:100%;margin:0}
dialog::backdrop{background:rgba(10,12,16,.45);backdrop-filter:blur(2px)}
.sheet{position:fixed;left:50%;bottom:0;transform:translateX(-50%);width:min(560px,100%);max-height:92vh;overflow:auto;background:var(--card);color:var(--ink);border-radius:22px 22px 0 0;padding:10px 22px 26px;box-shadow:0 -10px 40px rgba(0,0,0,.2);animation:up .22s ease}
@media (min-width:700px){.sheet{bottom:auto;top:50%;transform:translate(-50%,-50%);border-radius:22px;animation:pop .18s ease}}
@keyframes up{from{transform:translate(-50%,40px);opacity:.4}to{transform:translate(-50%,0);opacity:1}}
@keyframes pop{from{transform:translate(-50%,-48%);opacity:.4}to{transform:translate(-50%,-50%);opacity:1}}
.grab{width:40px;height:5px;border-radius:3px;background:var(--line);margin:4px auto 14px}
@media (min-width:700px){.grab{display:none}}
.sh-head{display:flex;align-items:center;gap:14px;margin-bottom:6px}.sh-head h2{margin:0;font-size:22px}
.x{all:unset;cursor:pointer;margin-left:auto;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:var(--soft);color:var(--ink);font-size:18px}
.seg{display:grid;grid-template-columns:1fr 1fr;gap:4px;background:var(--soft);border-radius:12px;padding:4px;margin:16px 0 14px}
.seg button{background:transparent;color:var(--muted);border:none;border-radius:9px;padding:9px}.seg button[aria-pressed=true]{background:var(--card);color:var(--ink);box-shadow:var(--shadow)}
.steps{list-style:none;margin:0;padding:0;counter-reset:s}
.steps li{counter-increment:s;position:relative;padding:0 0 14px 40px;font-size:15px}
.steps li:before{content:counter(s);position:absolute;left:0;top:-1px;width:26px;height:26px;border-radius:50%;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-size:13px;font-weight:700}
.steps .copy{margin-top:8px}
.big{display:block;width:100%;text-align:center;padding:13px 16px;font-size:16px;border-radius:12px;margin-top:6px}
.preview{margin:18px 0 4px;border:1px solid var(--line);border-radius:14px;overflow:hidden}
.preview .tabs{display:flex;font-size:13px;border-bottom:1px solid var(--line)}
.preview .tabs button{flex:1;background:transparent;color:var(--muted);border:none;border-radius:0;padding:9px}.preview .tabs button[aria-pressed=true]{color:var(--ink);box-shadow:inset 0 -2px 0 var(--ink)}
.chat{padding:14px;display:flex;flex-direction:column;gap:10px;background:var(--bg)}
.bubble{max-width:86%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.45}
.bubble.me{align-self:flex-end;background:var(--accent);color:var(--accent-ink);border-bottom-right-radius:4px}
.bubble.ai{align-self:flex-start;background:var(--card);border:1px solid var(--line);border-bottom-left-radius:4px}
.card{align-self:flex-start;width:86%;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;font-size:13px}
.card .out{font-weight:700;font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.card .hl{font-weight:650;font-size:15px;margin:4px 0}.card .bars i{display:block;height:7px;border-radius:4px;background:var(--line);margin:6px 0}
.card .pw{margin-top:8px;padding:8px;border-radius:8px;background:var(--soft);font-size:12px}
.card .btns{display:flex;gap:6px;margin-top:10px}.card .btns span{font-size:12px;font-weight:600;padding:6px 9px;border-radius:7px;background:var(--ink);color:var(--bg)}.card .btns span.g{background:transparent;color:var(--ink);border:1px solid var(--line)}
textarea{width:100%;min-height:190px;font-size:14px;line-height:1.5;font-family:inherit;box-sizing:border-box;padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--bg);color:var(--ink);resize:vertical;margin-top:12px}
.row{display:flex;gap:8px;margin-top:10px}.row>*{flex:1;text-align:center}
.fine{font-size:12px;color:var(--muted);margin-top:14px;line-height:1.5}
.go{display:flex;align-items:center;justify-content:center;gap:8px}
.alt{font-size:13px;color:var(--muted);margin:10px 0 2px}
.sec-head{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap}.sec-head h2{margin-bottom:6px}
.pick-btn{font:inherit;font-size:14px;font-weight:650;padding:8px 14px;border-radius:999px;border:1px solid var(--accent);background:transparent;color:var(--accent);cursor:pointer;white-space:nowrap}
.picking .pick-btn{background:var(--accent);color:var(--accent-ink)}
.tick{display:none;flex:none;width:26px;height:26px;border-radius:50%;border:2px solid var(--line);place-items:center;color:transparent;font-size:15px;font-weight:800}
.picking .pub.soon-t .tick{display:grid}.picking .pub.soon-t .st{display:none}
.pub[aria-checked=true]{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent) inset}
.pub[aria-checked=true] .tick{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.tray{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:20;width:min(560px,calc(100% - 24px));display:flex;align-items:center;gap:10px;background:var(--ink);color:var(--bg);border-radius:16px;padding:10px 10px 10px 18px;box-shadow:0 10px 30px rgba(0,0,0,.25)}
.tray b{flex:1;font-size:15px}.tray button{font:inherit;font-weight:650;border-radius:11px;padding:10px 14px;border:none;cursor:pointer}
.tray .ask-go{background:var(--accent);color:var(--accent-ink)}.tray .ask-x{background:transparent;color:var(--bg);opacity:.8}
.tray button:disabled{opacity:.45;cursor:default}
.picking .wrap{padding-bottom:90px}
.cnt{color:var(--muted);font-weight:500}
.asked{font-size:13px;font-weight:600;color:var(--accent);margin:10px 0 0}
.who{list-style:none;padding:0;margin:14px 0 0;display:flex;flex-direction:column;gap:8px}
.who li{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;font-size:14px}
.who li .nm{flex:1;font-weight:600}.who li .how{font-size:12px;color:var(--muted)}
.who li a,.who li button{font-size:13px;padding:7px 10px;border-radius:9px;white-space:nowrap}
.pill{display:inline-block;font-size:12px;font-weight:600;padding:4px 8px;border-radius:999px;background:var(--soft);color:var(--muted)}
`;

export function publishersPage(origin: string, live: LivePublisher[]): string {
  const liveTiles = live
    .map(
      (p) => `<button class="pub" data-k="live ${esc(p.kind)}" data-n="${esc(p.name.toLowerCase())}" data-open="L-${esc(p.id)}">${logo(p.id, p.name)}<span class="meta"><span class="nm" style="display:block">${esc(p.name)}</span><span class="ds" style="display:block">${esc(KIND[p.kind] ?? p.kind)}</span><span class="ds ask" style="display:block">${p.subscriberMcp || p.signIn ? "Activate your subscription" : "Activate free access"}</span></span><span class="st live">Live</span></button>`,
    )
    .join("");
  const waitTiles = WAITLIST.map(
    (p) => `<button class="pub soon-t" data-k="soon ${esc(p.kind)}" data-n="${esc(p.name.toLowerCase())}" data-open="W-${esc(p.id)}" data-id="${esc(p.id)}">${logo(p.id, p.name, "md", !!p.homepage)}<span class="meta"><span class="nm" style="display:block">${esc(p.name)}</span><span class="ds ask" style="display:block">Activate your subscription<span class="cnt" data-cnt="${esc(p.id)}"></span></span></span><span class="st soon">Not available yet</span><span class="tick" aria-hidden="true">✓</span></button>`,
  ).join("");

  const preview = (name: string, paid: boolean) => `<div class="preview" data-preview>
<div class="tabs"><button type="button" aria-pressed="true" data-pv="out">Signed out</button><button type="button" aria-pressed="false" data-pv="in">${paid ? "Subscriber" : "Signed in"}</button></div>
<div class="chat">
<div class="bubble me">What's new from ${esc(name)} today?</div>
<div class="bubble ai">Here are today's top three, each with a short summary and a link. Want me to open one?</div>
<div class="card"><div class="out">${esc(name)}</div><div class="hl">The story you tapped</div><div class="bars"><i style="width:96%"></i><i style="width:88%"></i><i data-full style="width:92%;display:none"></i><i data-full style="width:70%;display:none"></i></div>
${paid ? `<div class="pw" data-pw>The article continues on ${esc(name)}. Subscribers can read more here.</div>` : ""}
<div class="btns"><span>Read on ${esc(name)}</span>${paid ? `<span class="g" data-pw>Subscribe</span>` : ""}</div></div>
</div></div>`;

  const liveSheets = live
    .map((p) => {
      const paid = !!p.subscriberMcp;
      const oauth = !!p.signIn;
      const after = (app: string) =>
        oauth ? `Press <b>Connect</b> and sign in with your ${esc(p.name)} account to unlock subscriber access.` : paid ? `No sign-in needed in this demo. To see what a subscriber gets, add the subscriber link below instead.` : `No sign-in needed. Ask ${app} what's new from ${esc(p.name)}.`;
      return `<template id="L-${esc(p.id)}"><div class="sh-head">${logo(p.id, p.name, "lg")}<div><h2>${paid || oauth ? `Activate your ${esc(p.name)} subscription` : `Activate ${esc(p.name)} in Claude and ChatGPT`}</h2><span class="st live">Live</span></div><button class="x" data-close aria-label="Close">×</button></div>
<p class="muted" style="margin:10px 0 0">${esc(p.limits)}. Every answer credits ${esc(p.name)} and links to the story.</p>
<div class="seg" role="group" aria-label="Choose your assistant"><button type="button" aria-pressed="true" data-app="claude">Claude</button><button type="button" aria-pressed="false" data-app="chatgpt">ChatGPT</button></div>
<div data-for="claude"><a class="btn big go" data-copyopen="c-${esc(p.id)}" href="${CLAUDE_CONNECTORS_URL}" target="_blank" rel="noopener">Activate in Claude</a>
<ol class="steps" style="margin-top:16px"><li>The button copies your connector link and opens Claude. Choose <b>Add custom connector</b>.</li><li>Paste the link and press <b>Add</b>.</li><li>${after("Claude")}</li></ol>
<p class="alt">Works on claude.ai and the desktop app, on any plan. Or copy the link yourself:</p>
<div class="copy"><input id="c-${esc(p.id)}" value="${esc(p.mcp)}" readonly aria-label="Connector link"><button type="button" data-copy="c-${esc(p.id)}">Copy</button></div></div>
<div data-for="chatgpt" hidden><a class="btn big go" data-copyopen="g-${esc(p.id)}" href="${CHATGPT_PLUGINS_URL}" target="_blank" rel="noopener">Activate in ChatGPT</a>
<ol class="steps" style="margin-top:16px"><li>The button copies your connector link and opens ChatGPT. Press <b>+</b>, then <b>Add custom MCP server</b>.</li><li>Name it ${esc(p.name)}, paste the link and set Authentication to <b>${oauth ? "OAuth" : "No authentication"}</b>.</li><li>Tick <b>I understand and want to continue</b>, press <b>Create</b>, then <b>Install</b>.${oauth ? ` Sign in with your ${esc(p.name)} account when asked.` : paid ? " No sign-in needed in this demo." : ""}</li></ol>
<p class="alt">Works on chatgpt.com on a computer, on ChatGPT plans that allow custom MCP servers. The phone app can't add one yet. Or copy the link yourself:</p>
<div class="copy"><input id="g-${esc(p.id)}" value="${esc(p.mcp)}" readonly aria-label="Connector link"><button type="button" data-copy="g-${esc(p.id)}">Copy</button></div></div>
${paid ? `<details style="margin-top:14px"><summary>Try the subscriber view without an account</summary><p>This demo has a shared subscriber link. Add it the same way to see what a paying reader gets.</p><div class="copy"><input id="s-${esc(p.id)}" value="${esc(p.subscriberMcp!)}" readonly aria-label="Subscriber demo link"><button type="button" data-copy="s-${esc(p.id)}">Copy</button></div></details>` : ""}
<h3 style="margin:22px 0 0;font-size:15px">What you'll see</h3>
${preview(p.name, paid)}
<p class="fine">${esc(p.name)} content is used under ${esc(p.license)}. ${esc(p.name)} is not affiliated with and has not endorsed this connector.</p></template>`;
    })
    .join("");

  const waitSheets = WAITLIST.map((p) => {
    const m = askMessage(p.name, origin);
    const mailto = p.email ? `mailto:${p.email}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}` : "";
    return `<template id="W-${esc(p.id)}"><div class="sh-head">${logo(p.id, p.name, "lg", !!p.homepage)}<div><h2>Activate your ${esc(p.name)} subscription</h2><span class="pill">Not available yet</span></div><button class="x" data-close aria-label="Close">×</button></div>
<p class="asked" data-cnt-line="${esc(p.id)}" hidden></p>
<p style="margin:14px 0 0">You can't activate it yet: ${esc(p.name)} has to turn it on first. Ask them to, and you can activate your subscription in Claude and ChatGPT once they do. Publishers add what their subscribers ask for, and a short note from you is the strongest signal ${esc(p.name)} can get.</p>
<textarea id="m-${esc(p.id)}" aria-label="Your note to ${esc(p.name)}" data-subject="${esc(m.subject)}"${p.email ? ` data-email="${esc(p.email)}"` : ""}>${esc(m.body)}</textarea>
${p.email ? `<a class="btn big" data-mail="m-${esc(p.id)}" data-asked="${esc(p.id)}" href="${esc(mailto)}">Ask ${esc(p.name)} to turn it on</a><div class="row"><button type="button" class="ghost" data-copy="m-${esc(p.id)}" data-asked="${esc(p.id)}">Copy note</button></div>` : p.contactUrl ? `<div class="row"><button type="button" data-copy="m-${esc(p.id)}" data-asked="${esc(p.id)}">Copy note</button><a class="btn ghost" href="${esc(p.contactUrl)}" target="_blank" rel="noopener" data-asked="${esc(p.id)}">Open their contact page</a></div>` : `<button type="button" class="btn big" data-copy="m-${esc(p.id)}" data-asked="${esc(p.id)}">Copy note</button><div class="row"><button type="button" class="ghost" data-share="m-${esc(p.id)}" data-asked="${esc(p.id)}" hidden>Share note</button></div>`}
<p class="fine">${p.email ? `This opens your own email app with the note ready to send to <b>${esc(p.email)}</b>. Edit it first if you like.` : p.contactUrl ? `${esc(p.name)} takes messages through a form on its site. Copy the note, then paste it there.` : `We don't have a contact for ${esc(p.name)} yet, so we won't guess one. Copy the note and send it however you like, for example through ${esc(p.name)}'s app, site or social accounts.`} Nothing is sent from this site and we keep no copy of your note. We only count that a reader asked.${p.source ? ` ${p.email ? "Address" : "Contact page"} taken from ${esc(p.name)}'s own site, <a href="${esc(p.source)}" target="_blank" rel="noopener">${esc(host(p.source))}</a>.` : ""} ${esc(p.name)} is not a partner and has not endorsed this.</p></template>`;
  }).join("");

  const script = `(function(){
var q=document.getElementById("q"),chips=[].slice.call(document.querySelectorAll(".chip")),pubs=[].slice.call(document.querySelectorAll(".pub")),empty=document.getElementById("empty"),f="all";
function apply(){var t=q.value.trim().toLowerCase(),n=0;pubs.forEach(function(p){var ok=(f==="all"||p.dataset.k.split(" ").indexOf(f)>=0)&&(!t||p.dataset.n.indexOf(t)>=0);p.hidden=!ok;if(ok)n++});empty.style.display=n?"none":"block";document.querySelectorAll("[data-sec]").forEach(function(s){s.hidden=![].slice.call(s.querySelectorAll(".pub")).some(function(p){return !p.hidden})})}
q.addEventListener("input",apply);chips.forEach(function(c){c.addEventListener("click",function(){f=c.dataset.f;chips.forEach(function(x){x.setAttribute("aria-pressed",x===c)});apply()})});
var dlg=document.getElementById("dlg"),body=document.getElementById("sheet");
function close(){dlg.close();body.innerHTML="";history.replaceState(null,"",location.pathname)}
function open(id){if(id==="batch"){openBatch();return}var t=document.getElementById(id);if(!t)return;body.innerHTML="";body.appendChild(t.content.cloneNode(true));dlg.showModal();wire();history.replaceState(null,"","#"+id.slice(2))}
var WL=JSON.parse(document.getElementById("wl").textContent),ORIGIN=JSON.parse(document.getElementById("origin").textContent),byId={};WL.forEach(function(w){byId[w.id]=w});
var counts={},sent={};try{sent=JSON.parse(localStorage.getItem("asked")||"{}")}catch(e){}
function record(ids){ids=ids.filter(function(i){return byId[i]&&!sent[i]});if(!ids.length)return;ids.forEach(function(i){sent[i]=1});try{localStorage.setItem("asked",JSON.stringify(sent))}catch(e){}fetch("/asks",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ids:ids}),keepalive:true}).catch(function(){})}
function showCounts(scope){(scope||document).querySelectorAll("[data-cnt]").forEach(function(el){var n=counts[el.dataset.cnt]||0;el.textContent=n?" · "+n+" asked":""});(scope||document).querySelectorAll("[data-cnt-line]").forEach(function(el){var n=counts[el.dataset.cntLine]||0;el.hidden=!n;el.textContent=n===1?"1 reader has asked so far.":n+" readers have asked so far."})}
fetch("/asks.json").then(function(r){return r.json()}).then(function(j){counts=j.counts||{};showCounts()}).catch(function(){});
var picking=false,picked=[],tray=document.getElementById("tray"),pickBtn=document.getElementById("pick"),trayN=document.getElementById("tray-n"),trayGo=document.getElementById("tray-go");
function syncTray(){trayN.textContent=picked.length?picked.length+" selected":"Select publishers";trayGo.disabled=!picked.length;pubs.forEach(function(p){if(p.dataset.id)p.setAttribute("aria-checked",picked.indexOf(p.dataset.id)>=0)})}
function setPicking(on){picking=on;document.body.classList.toggle("picking",on);pickBtn.setAttribute("aria-pressed",on);pickBtn.textContent=on?"Done selecting":"Select the ones you subscribe to";tray.hidden=!on;if(!on){picked=[];pubs.forEach(function(p){p.removeAttribute("aria-checked")})}else syncTray()}
pickBtn.addEventListener("click",function(){setPicking(!picking)});document.getElementById("tray-x").addEventListener("click",function(){setPicking(false)});trayGo.addEventListener("click",function(){if(picked.length)openBatch()});
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function list(n){return n.length<3?n.join(" and "):n.slice(0,-1).join(", ")+" and "+n[n.length-1]}
function note(names){if(names.length===1){var a=names[0];return{s:"Please let me use my "+a+" subscription in Claude and ChatGPT",b:"Hi "+a+" team,\\n\\nI read "+a+" and I'd love to use my "+a+" subscription inside Claude and ChatGPT: sign in once with my "+a+" account and get the stories it already includes, with credit and a link back to every one.\\n\\nThere's an open news connector that lets a publisher do this for its own readers and subscribers, under its own rules for quotes and paywalls. Setup takes a few minutes: "+ORIGIN+"/setup\\n\\nWould you consider adding "+a+"?\\n\\nThanks,\\n"}}return{s:"Please let me use my subscription in Claude and ChatGPT",b:"Hi,\\n\\nI read "+list(names)+", and I'd love to use my subscriptions inside Claude and ChatGPT: sign in once with my account and get the stories it already includes, with credit and a link back to every one.\\n\\nThere's an open news connector that lets a publisher do this for its own readers and subscribers, under its own rules for quotes and paywalls. Setup takes a few minutes: "+ORIGIN+"/setup\\n\\nWould you consider turning it on for your readers?\\n\\nThanks,\\n"}}
function openBatch(){var sel=picked.map(function(i){return byId[i]}).filter(Boolean);if(!sel.length)return;if(sel.length===1){open("W-"+sel[0].id);return}
var m=note(sel.map(function(w){return w.name})),mail=sel.filter(function(w){return w.email}),rest=sel.filter(function(w){return !w.email});
var h='<div class="sh-head"><div><h2>Activate your subscriptions</h2><span class="pill">Not available yet</span></div><button class="x" data-close aria-label="Close">×</button></div>'+
'<p style="margin:14px 0 0">You can\\'t activate these yet: each of the '+sel.length+' publishers has to turn it on first. One note asks them all. Edit it first if you like. Publishers add what their subscribers ask for.</p>'+
'<textarea id="m-batch" aria-label="Your note">'+esc(m.b)+'</textarea>'+
(mail.length?'<a class="btn big" id="batch-mail" href="#">Ask '+(rest.length?'the '+mail.length+' with an address':'all '+mail.length)+' by email</a>':'')+
'<div class="row"><button type="button" class="ghost" id="batch-copy">Copy note</button>'+(navigator.share?'<button type="button" class="ghost" id="batch-share">Share note</button>':'')+'</div>'+
(rest.length?'<p class="alt" style="margin-top:16px">'+(mail.length?'These take messages another way. Copy the note, then:':'Copy the note, then send it to each:')+'</p><ul class="who">'+rest.map(function(w){return '<li><span class="nm">'+esc(w.name)+'</span>'+(w.contact?'<a class="btn ghost" href="'+esc(w.contact)+'" target="_blank" rel="noopener" data-one="'+esc(w.id)+'">Contact page</a>':'<span class="how">No contact listed. Send it through their app or site.</span>')+'</li>'}).join("")+'</ul>':'')+
'<p class="fine">'+(mail.length?'Your own email app opens with one message to '+mail.map(function(w){return '<b>'+esc(w.email)+'</b>'}).join(", ")+(mail.length>1?', each in Bcc so the publishers don\\'t see each other. ':'. '):'')+'Every address and contact page was taken from that publisher\\'s own site. Nothing is sent from this site and we keep no copy of your note. We only count that a reader asked. None of these publishers is a partner or has endorsed this.</p>';
body.innerHTML=h;dlg.showModal();history.replaceState(null,"","?ask="+sel.map(function(w){return w.id}).join(","));
var ta=document.getElementById("m-batch");body.querySelector("[data-close]").addEventListener("click",close);
var bm=document.getElementById("batch-mail");if(bm)bm.addEventListener("click",function(){bm.href="mailto:?bcc="+mail.map(function(w){return encodeURIComponent(w.email)}).join(",")+"&subject="+encodeURIComponent(m.s)+"&body="+encodeURIComponent(ta.value);record(mail.map(function(w){return w.id}))});
document.getElementById("batch-copy").addEventListener("click",function(){var b=this;(navigator.clipboard?navigator.clipboard.writeText(ta.value):Promise.reject()).catch(function(){ta.select();document.execCommand("copy")}).finally(function(){b.textContent="Copied";setTimeout(function(){b.textContent="Copy note"},1500)});record(rest.filter(function(w){return !w.contact}).map(function(w){return w.id}))});
var bs=document.getElementById("batch-share");if(bs)bs.addEventListener("click",function(){navigator.share({title:m.s,text:ta.value}).catch(function(){});record(rest.filter(function(w){return !w.contact}).map(function(w){return w.id}))});
body.querySelectorAll("[data-one]").forEach(function(a){a.addEventListener("click",function(){record([a.dataset.one])})});}
function wire(){
body.querySelectorAll("[data-close]").forEach(function(b){b.addEventListener("click",close)});
body.querySelectorAll("[data-app]").forEach(function(b){b.addEventListener("click",function(){var a=b.dataset.app;body.querySelectorAll("[data-app]").forEach(function(x){x.setAttribute("aria-pressed",x===b)});body.querySelectorAll("[data-for]").forEach(function(s){s.hidden=s.dataset.for!==a});body.querySelectorAll("[data-go]").forEach(function(s){s.hidden=s.dataset.go!==a})})});
body.querySelectorAll("[data-preview]").forEach(function(pv){pv.querySelectorAll("[data-pv]").forEach(function(b){b.addEventListener("click",function(){var on=b.dataset.pv==="in";pv.querySelectorAll("[data-pv]").forEach(function(x){x.setAttribute("aria-pressed",x===b)});pv.querySelectorAll("[data-full]").forEach(function(x){x.style.display=on?"block":"none"});pv.querySelectorAll("[data-pw]").forEach(function(x){x.style.display=on?"none":""})})})});
body.querySelectorAll("[data-mail]").forEach(function(a){a.addEventListener("click",function(){var m=document.getElementById(a.dataset.mail);a.href="mailto:"+m.dataset.email+"?subject="+encodeURIComponent(m.dataset.subject)+"&body="+encodeURIComponent(m.value)})});
body.querySelectorAll("[data-copy]").forEach(function(b){b.addEventListener("click",function(){var i=document.getElementById(b.dataset.copy),v=i.value;(navigator.clipboard?navigator.clipboard.writeText(v):Promise.reject()).catch(function(){i.select();document.execCommand("copy")}).finally(function(){var t=b.textContent;b.textContent="Copied";setTimeout(function(){b.textContent=t},1500)})})});
body.querySelectorAll("[data-copyopen]").forEach(function(a){a.addEventListener("click",function(){var i=document.getElementById(a.dataset.copyopen);try{navigator.clipboard.writeText(i.value).catch(function(){})}catch(e){i.select();document.execCommand("copy")}var t=a.textContent;a.textContent="Link copied. Paste it in the new tab";setTimeout(function(){a.textContent=t},4000)})});
body.querySelectorAll("[data-asked]").forEach(function(b){b.addEventListener("click",function(){record(b.dataset.asked.split(","))})});
showCounts(body);
if(navigator.share)body.querySelectorAll("[data-share]").forEach(function(b){b.hidden=false;b.addEventListener("click",function(){var m=document.getElementById(b.dataset.share);navigator.share({title:m.dataset.subject,text:m.value}).catch(function(){})})});
body.querySelectorAll("img.li").forEach(function(i){function f(){i.remove()}if(i.complete&&!i.naturalWidth)f();else i.addEventListener("error",f)});
}
dlg.addEventListener("click",function(e){if(e.target===dlg)close()});dlg.addEventListener("cancel",function(e){e.preventDefault();close()});
pubs.forEach(function(p){p.addEventListener("click",function(){if(picking&&p.dataset.id){var i=picked.indexOf(p.dataset.id);if(i>=0)picked.splice(i,1);else picked.push(p.dataset.id);syncTray();return}open(p.dataset.open)})});
var ask=(new URLSearchParams(location.search).get("ask")||"").split(",").filter(function(i){return byId[i]});
if(ask.length){setPicking(true);picked=ask.filter(function(i,n){return ask.indexOf(i)===n});syncTray();openBatch()}
else{var h=location.hash.slice(1);if(h){open("L-"+h);if(!dlg.open)open("W-"+h)}}
})();`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Bring your news into Claude and ChatGPT</title>
<meta name="description" content="Pick the publishers you read and add them to Claude or ChatGPT, with credit and links back to every story.">
<style>${BASE_CSS}${PAGE_CSS}</style></head><body><div class="wrap">
${nav("readers")}
<section class="hero"><span class="kicker">For Claude and ChatGPT</span>
<h1>Bring the news you trust into your AI</h1>
<p>Pick a publisher and add it in under a minute. Answers come with the outlet's name, the byline and a link to the full story. Subscribers sign in once to unlock more.</p><p class="muted" style="margin-top:6px">Want every live source at once? Add <a href="/docs">Open News Connector</a>, one link for all of them.</p><a class="btn big" href="#live" style="margin-top:18px;display:inline-flex;width:auto">Activate your subscription</a></section>
<div class="bar"><input id="q" class="search" type="search" placeholder="Search publishers" aria-label="Search publishers" autocomplete="off">
<div class="chips" role="group" aria-label="Filter"><button class="chip" data-f="all" aria-pressed="true">All</button><button class="chip" data-f="live" aria-pressed="false">Live now</button><button class="chip" data-f="news" aria-pressed="false">Newsrooms</button><button class="chip" data-f="public-markets" aria-pressed="false">Markets and economy</button><button class="chip" data-f="soon" aria-pressed="false">Not available yet</button></div></div>
<section data-sec id="live"><h2>Live now</h2><div class="pubs">${liveTiles}</div></section>
<section data-sec id="soon"><div class="sec-head"><h2>Activate your subscription</h2><button type="button" class="pick-btn" id="pick" aria-pressed="false">Select the ones you subscribe to</button></div><p class="muted" style="margin-top:-2px">Subscribe to some of these? They haven't turned it on yet, so ask them to. Once they do, you can activate your subscription in Claude and ChatGPT. Select several to ask them all at once.</p><div class="pubs">${waitTiles}</div></section>
<div id="empty" class="empty">No publishers match that search.</div>
<div class="cta"><div><h3>Run a publication?</h3><p>Give your readers and subscribers your journalism inside Claude and ChatGPT, under your own rules.</p></div><a class="btn" href="/setup">Set it up</a></div>

</div>
<div class="tray" id="tray" hidden><b id="tray-n">Select publishers</b><button type="button" class="ask-x" id="tray-x">Cancel</button><button type="button" class="ask-go" id="tray-go" disabled>Ask them to turn it on</button></div>
<script type="application/json" id="wl">${JSON.stringify(WAITLIST.map((w) => ({ id: w.id, name: w.name, email: w.email ?? null, contact: w.contactUrl ?? null, src: w.source ? host(w.source) : null }))).replace(/</g, "\\u003c")}</script>
<script type="application/json" id="origin">${JSON.stringify(origin).replace(/</g, "\\u003c")}</script>
<dialog id="dlg" aria-label="Publisher"><div class="sheet"><div class="grab"></div><div id="sheet"></div></div></dialog>
${liveSheets}${waitSheets}
<script>${LOGO_SCRIPT}</script><script>${script}</script></body></html>`;
}

