/**
 * Plain pages the Claude Connectors Directory asks for: documentation,
 * privacy policy and support. Also /preview, a small MCP Apps host that runs
 * one tool and shows its UI on its own, for listing screenshots.
 */
import { BASE_CSS, esc, nav } from "./theme.js";
import { RETENTION_DAYS } from "../metering.js";

/** Support address shown on the docs, privacy and support pages. Empty until one is chosen. */
export const SUPPORT_EMAIL = "Shema@unidopublishing.com";
export const OPERATOR = "Unido Publishing";
export const UPDATED = "December 15, 2026";

const PAGE_CSS = `.doc{max-width:760px}.doc h2{margin-top:34px}.doc h3{margin:22px 0 6px;font-size:16px}.doc p,.doc li{line-height:1.6}.doc li{margin:4px 0}.doc code{background:#eef0f4;padding:1px 6px;border-radius:6px;font-size:14px}.doc table{border-collapse:collapse;width:100%;margin:10px 0}.doc td,.doc th{border-top:1px solid var(--line);padding:8px 6px;text-align:left;vertical-align:top;font-size:15px}.doc .note{background:var(--soft);border-radius:12px;padding:12px 14px}`;

function shell(title: string, body: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${BASE_CSS}${PAGE_CSS}</style></head><body><div class="wrap">${nav("readers").replace(' class="on"', "")}<main class="doc">${body}<p class="muted" style="margin-top:40px"><a href="/docs">Documentation</a> · <a href="/privacy">Privacy</a> · <a href="/support">Support</a></p></main></div></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}

function contactLine(): string {
  return SUPPORT_EMAIL
    ? `Email <a href="mailto:${esc(SUPPORT_EMAIL)}">${esc(SUPPORT_EMAIL)}</a>.`
    : `A support email address will be posted here before the connector is listed.`;
}

export function docsPage(origin: string, sources?: { news: string[]; public: string[] }): Response {
  const mcp = `${origin}/mcp`;
  const NEWS = esc((sources?.news ?? ["ProPublica"]).join(", "));
  const PUBLIC = esc((sources?.public ?? []).join(", ") || "none yet");
  const SOURCE_COUNT = (sources?.news.length ?? 1) + (sources?.public.length ?? 0);
  return shell(
    "Open News Connector documentation",
    `<h1>Open News Connector</h1>
<p>Open News Connector brings journalism and official releases from ${SOURCE_COUNT} sources into Claude and ChatGPT under each source's own rules, through one link. Every answer credits the outlet and the byline and links to the original story. It is an independent demo run by ${esc(OPERATOR)}. The publishers it carries have not endorsed it; it uses only content whose license or terms allow this kind of reuse.</p>
<p class="note">The connector reads public news. It cannot post, send, buy or change anything, and it never reads your conversations, files or memory.</p>

<h2>Add it</h2>
<h3>Claude</h3>
<ol><li>Open Settings, then Connectors.</li><li>Choose Add custom connector and paste <code>${esc(mcp)}</code></li><li>No account or sign-in is needed. Ask a news question and Claude uses the connector when it helps.</li></ol>
<h3>ChatGPT</h3>
<ol><li>Open Settings, then Apps, then Advanced, and turn on Developer mode.</li><li>Create an app and paste the same link.</li></ol>
<p>That one link covers every live source. Each source also has its own link if you only want one. <a href="/publishers">Pick publishers</a> or see <a href="/sources">every source and its license</a>.</p>

<h2>Sources</h2>
<p>Newsrooms: ${NEWS}. Public sources: ${PUBLIC}. None of them is affiliated with or endorses this connector.</p>

<h2>What you can ask</h2>
<ul><li>"Give me today's briefing."</li><li>"What has ProPublica reported recently about nursing homes?"</li><li>"What did the Fed and the SEC announce this week?"</li><li>"Open the Texas Tribune story on the screwworm outbreak."</li><li>"Which other publishers can I add, and can I use my subscriptions here?"</li></ul>

<h2>The daily briefing</h2>
<p>Ask for a briefing and the connector returns the day's stories with its briefing rules, and the assistant writes five cards. Each card is one storyline that connects several stories, in 60 to 80 words, followed by the key people, the key numbers, questions to ask next and the sources it used. Every person and number comes from a linked story, and each claim names its outlet.</p>

<h2>Tools</h2>
<p>All tools are read-only. None of them changes data anywhere.</p>
<table><tr><th>Tool</th><th>What it does</th></tr>
<tr><td><code>search_articles</code></td><td>Searches recent stories across every source, or the ones you name, and returns each story's outlet, headline, byline, date, short summary and link.</td></tr>
<tr><td><code>get_article</code></td><td>Returns one story with as much text as the reader's access and the publisher's license allow, the credit line, the quote limit and a link. Shows an article card where the app supports it.</td></tr>
<tr><td><code>daily_brief</code></td><td>Gathers the latest stories for the five-card briefing (the default), a story-by-story roundup or a synthesis in prose, with the writing and credit rules.</td></tr>
<tr><td><code>find_publishers</code></td><td>Lists which publishers are live and which aren't on yet, and shows a picker where the app supports it. Pressing a button in the picker opens a page on news.unidopublishing.com; it never sends anything for you.</td></tr></table>
<p>Three prompts, <code>daily_briefing</code>, <code>daily_synthesis</code> and <code>daily_brief</code>, are in the app's prompt menu.</p>

<h2>Access levels</h2>
<p>Each source sets how much text the connector may show. Most newsrooms and all public sources are open to everyone up to their license's limit. ProPublica is set up as the subscriber demo: without a sign-in you get its headlines, summaries and quotes up to 25 words. To see its subscriber tier, add the connector with this link instead: <code>${esc(mcp)}?key=demo-subscriber-7f3a9c</code>. You then get the opening of each ProPublica story, up to 250 words, and quotes up to 75 words. The full story is always one link away on the publisher's site.</p>

<h2>Rules the connector carries</h2>
<p>Each result tells the assistant how to credit the story, how long a quote may be and that it must link back. Publishers set these rules in one configuration file. The connector never serves photos or illustrations.</p>

<h2>For publishers</h2>
<p>Any publisher can run its own copy for its readers and subscribers, with its own sign-in, paywall and quote rules. <a href="/setup">Set one up</a>.</p>

<h2>Troubleshooting</h2>
<ul><li><b>No stories come back:</b> the publisher's feed may be briefly unavailable. Try again in a few minutes.</li><li><b>Only a summary, no text:</b> that story's license allows only a summary, or you are on the public tier.</li><li><b>Links open a page on news.unidopublishing.com first:</b> that page counts the click for the publisher and forwards you to the story.</li></ul>

<h2>Privacy and support</h2>
<p>See the <a href="/privacy">privacy policy</a>. ${contactLine()}</p>`,
  );
}

export function privacyPage(): Response {
  return shell(
    "Open News Connector privacy policy",
    `<h1>Privacy policy</h1>
<p class="muted">Last updated ${UPDATED}</p>
<p>This policy covers Open News Connector at news.unidopublishing.com, its connector links, and its pages for readers and publishers. The service is run by ${esc(OPERATOR)} ("we") as a demo.</p>

<h2>What we collect</h2>
<h3>When an assistant uses the connector</h3>
<p>Claude or ChatGPT sends us the tool it is calling and the inputs that tool needs, such as search words, a story's id or a topic. We use them to answer that one request and do not store them. We never receive your conversation, your files, your memory or your name.</p>
<p>For each request we store a usage record: the kind of request, the time, the access level, which story was served and how many words, and the name of the app that called (its user agent). If you use a subscriber key, we store a one-way hash of it in place of the key. Usage records contain no search words and no contact details.</p>
<h3>When you ask a publisher to turn it on</h3>
<p>The buttons on the publishers page open your own email app or the publisher's contact page. We never see or send your note. We count that a reader asked each publisher. To count each reader once, we keep a keyed one-way hash made from your IP address and the publisher's name, never the IP address itself.</p>
<h3>Publishers who set up a connector</h3>
<p>The setup form stores the publication's settings and any API keys it enters. Keys are encrypted at rest and never shown again. Subscriber email lists are stored only as one-way hashes. Setups are deleted after 14 days.</p>
<h3>Reader sign-in on a publisher's own connector</h3>
<p>If a publisher's connector asks you to sign in, the email address you enter goes to that publisher's login or email service to check your subscription. We keep a short-lived record for up to 10 minutes to limit repeated codes, and then a sign-in token that holds no email address.</p>

<h2>How we use it</h2>
<p>To answer requests, to show publishers usage totals such as searches, stories read and clicks back to their site, to stop abuse, and to fix problems. We do not sell data, show ads, build profiles of readers, or use any of it to train AI models.</p>

<h2>Who we share it with</h2>
<p>We share nothing about readers. Usage totals, which hold no personal data, can appear on public stats pages. The service runs on Cloudflare, which processes requests and keeps short-lived request logs under its own privacy policy. When the connector fetches stories, the request goes from our servers to the publisher's site, not from your device.</p>

<h2>How long we keep it</h2>
<ul><li>Usage records: ${RETENTION_DAYS} days, then deleted.</li><li>The one-way hashes that stop double counting of asks: 90 days. The totals stay.</li><li>Publisher setups: 14 days.</li><li>Sign-in rate limit records: up to 10 minutes.</li><li>Cloudflare request logs: a few days, under Cloudflare's terms.</li></ul>

<h2>Your choices</h2>
<p>You can use the connector without an account. Remove it in your assistant's settings at any time. Because usage records hold no name, email or search words, we usually cannot link them to you, but you can ask us any question about your data using the contact below.</p>

<h2>Children</h2>
<p>The service is not directed at children under 13.</p>

<h2>Changes</h2>
<p>If this policy changes, the date at the top changes too.</p>

<h2>Contact</h2>
<p>${contactLine()}</p>`,
  );
}

export function supportPage(): Response {
  return shell(
    "Open News Connector support",
    `<h1>Support</h1>
<p>${contactLine()} We aim to reply within two business days.</p>
<h2>Before you write</h2>
<ul><li>How to add the connector, what each tool does and how access levels work are on the <a href="/docs">documentation page</a>.</li><li>Every source and its license are on the <a href="/sources">sources page</a>.</li><li>To report a security problem, use the same address and put "Security" in the subject.</li></ul>
<h2>Publishers</h2>
<p>To run the connector for your own readers, use the <a href="/setup">setup page</a>. To ask us to remove your publication from the list on the publishers page, write to the address above.</p>`,
  );
}

/**
 * A minimal MCP Apps host: calls one tool on one of this site's connectors,
 * loads the tool's UI resource into a sandboxed frame and sends it the result.
 * Only same-origin connector paths are accepted.
 */
export function previewPage(url: URL): Response {
  const server = url.searchParams.get("server") ?? "/mcp";
  const tool = url.searchParams.get("tool") ?? "find_publishers";
  const args = url.searchParams.get("args") ?? "{}";
  const width = Math.min(Math.max(Number(url.searchParams.get("w")) || 700, 320), 1000);
  const q = (url.searchParams.get("q") ?? "").slice(0, 100);
  const zoom = Math.min(Math.max(Number(url.searchParams.get("z")) || 1.5, 1), 2);
  if (!/^\/(?:mcp|s\/[a-z0-9-]+\/mcp)$/.test(server) || !/^[a-z_]{1,40}$/.test(tool)) return new Response("Bad preview", { status: 400 });
  const key = url.searchParams.get("key") ?? "";
  if (key && !/^[a-z0-9-]{1,60}$/.test(key)) return new Response("Bad key", { status: 400 });
  try { JSON.parse(args); } catch { return new Response("Bad args", { status: 400 }); }
  const cfg = JSON.stringify({ server: key ? `${server}?key=${key}` : server, tool, args: JSON.parse(args), q: url.searchParams.has("q") ? q : null }).replace(/</g, "\\u003c");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>App preview</title>
<style>html,body{margin:0;background:#fff}#f{display:block;border:0;width:${width}px;height:200px;zoom:${zoom}}#e{font:15px system-ui;color:#b00;padding:20px}#t{font:14px/1.5 ui-monospace,monospace;white-space:pre-wrap;padding:20px;max-width:${width+200}px}</style></head><body><iframe id="f" sandbox="allow-scripts allow-popups" title="App"></iframe><div id="e"></div><pre id="t"></pre>
<script>
var C=${cfg};var f=document.getElementById("f");var n=0;var result=null;
function rpc(method,params){return fetch(C.server,{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:++n,method:method,params:params||{}})}).then(function(r){return r.json()}).then(function(j){if(j.error)throw new Error(j.error.message);return j.result})}
function reply(id,res){f.contentWindow.postMessage({jsonrpc:"2.0",id:id,result:res},"*")}
window.addEventListener("message",function(ev){if(ev.source!==f.contentWindow)return;var m=ev.data;if(!m||m.jsonrpc!=="2.0")return;
if(m.method==="ui/initialize"){reply(m.id,{protocolVersion:"2026-01-26",hostInfo:{name:"preview",version:"1"},hostCapabilities:{openLinks:{}},hostContext:{theme:"light",displayMode:"inline"}});return}
if(m.method==="ui/notifications/initialized"){if(result)f.contentWindow.postMessage({jsonrpc:"2.0",method:"ui/notifications/tool-result",params:result},"*");return}
if(m.method==="ui/notifications/size-changed"&&m.params&&m.params.height){f.style.height=Math.ceil(m.params.height)+"px";return}
if(m.id!=null)reply(m.id,null)});
rpc("initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"preview",version:"1"}})
.then(function(){return rpc("tools/list")})
.then(function(l){var t=(l.tools||[]).filter(function(x){return x.name===C.tool})[0];if(!t)throw new Error("No such tool");var u=t._meta&&t._meta.ui&&t._meta.ui.resourceUri;if(!u){f.style.display="none";return rpc("tools/call",{name:C.tool,arguments:C.args}).then(function(r){var p=document.getElementById("t");p.textContent=((r.content||[]).filter(function(c){return c.type==="text"}).map(function(c){return c.text}).join("\\n\\n"))||"(no text)";throw null})}
return (C.q===null?Promise.resolve(C.args):rpc("tools/call",{name:"search_articles",arguments:{query:C.q||undefined,limit:1}}).then(function(s){var h=s.structuredContent&&s.structuredContent.results&&s.structuredContent.results[0];if(!h)throw new Error("No story found");var a=Object.assign({},C.args);a.id=h.id;return a})).then(function(a){return rpc("tools/call",{name:C.tool,arguments:a})}).then(function(r){result=r;return rpc("resources/read",{uri:u})})})
.then(function(r){f.srcdoc=r.contents[0].text})
.catch(function(e){if(e)document.getElementById("e").textContent=e.message});
</script></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
