/**
 * The publisher list inside Claude and ChatGPT.
 *
 * Every connector this deployment serves can carry a find_publishers tool, so
 * a reader who has added any one of them can, without leaving the chat, see
 * which publishers are live, get a link to add more, and pick the ones they
 * subscribe to that aren't on yet. The asks themselves are always sent by the
 * reader: the tool hands back a link that opens the picker with their choices
 * ready, and the reader sends from their own mail app. Nothing is sent from
 * here.
 *
 * Neither app lets a connector add another connector, so adding a live
 * publisher still happens in the app's settings; the tool gives the link.
 */
import { InvalidParams, type McpHttpServer } from "./mcp.js";

export type DirectoryEntry = { id: string; name: string; kind: string; blurb?: string; signIn?: boolean; email?: string; contactUrl?: string };
export type Directory = { live: DirectoryEntry[]; notYet: DirectoryEntry[] };

export const PICKER_URI = "ui://news-connector/publishers.html";

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, "");
}

export function matchPublishers(dir: Directory, names: string[]): { found: DirectoryEntry[]; live: DirectoryEntry[]; unknown: string[] } {
  const found: DirectoryEntry[] = [];
  const live: DirectoryEntry[] = [];
  const unknown: string[] = [];
  for (const raw of names) {
    const n = norm(raw);
    if (!n) continue;
    const hit = (list: DirectoryEntry[]) => list.find((e) => norm(e.id) === n || norm(e.name) === n);
    const w = hit(dir.notYet);
    const l = hit(dir.live);
    if (w && !found.includes(w)) found.push(w);
    else if (l && !live.includes(l)) live.push(l);
    else if (!w && !l) unknown.push(raw.slice(0, 60));
  }
  return { found, live, unknown };
}

export function addDirectoryTool(server: McpHttpServer, dir: Directory, origin: string, hereId: string | string[], hereName: string): void {
  const picker = `${origin}/publishers`;
  const here = new Set(Array.isArray(hereId) ? hereId : [hereId]);
  const included = Array.isArray(hereId);
  server
    .tool({
      name: "find_publishers",
      title: "Find publishers",
      description:
        `List the publishers this news connector covers: which are live in Claude and ChatGPT now (with a link to add each one), and which aren't on yet. ` +
        `Pass subscribedTo with the publications the reader says they subscribe to, to get a one-tap link that lets them ask all the ones that aren't on yet at once. ` +
        `Use it when the reader asks what other news they can add, whether a publication is available, or how to use their subscriptions here. Shows a picker where supported.`,
      inputSchema: {
        type: "object",
        properties: {
          subscribedTo: { type: "array", items: { type: "string", maxLength: 80 }, maxItems: 40, description: "Publication names the reader subscribes to, as they said them." },
        },
        additionalProperties: false,
      },
      annotations: { title: "Find publishers", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: {
        ui: { resourceUri: PICKER_URI },
        "ui/resourceUri": PICKER_URI,
        "openai/outputTemplate": PICKER_URI,
        "openai/widgetAccessible": false,
        "openai/toolInvocation/invoking": "Finding publishers…",
        "openai/toolInvocation/invoked": "Publishers ready",
      },
      parse: (a) => {
        const v = a.subscribedTo;
        if (v === undefined) return { subscribedTo: [] as string[] };
        if (!Array.isArray(v) || v.length > 40 || !v.every((x) => typeof x === "string" && x.length <= 80)) throw new InvalidParams("subscribedTo must be a list of up to 40 names");
        return { subscribedTo: v as string[] };
      },
      handler: async ({ subscribedTo }) => {
        const m = matchPublishers(dir, subscribedTo);
        const askUrl = m.found.length ? `${picker}?ask=${m.found.map((e) => e.id).join(",")}` : undefined;
        const live = dir.live.map((e) => ({ id: e.id, name: e.name, kind: e.kind, signIn: !!e.signIn, added: here.has(e.id), addUrl: `${picker}#${e.id}` }));
        const notYet = dir.notYet.map((e) => ({ id: e.id, name: e.name, kind: e.kind, blurb: e.blurb ?? "", selected: m.found.includes(e) }));
        const lines = [
          `Live now in Claude and ChatGPT (${live.length}). The reader adds each one as its own connector in the app's settings; the add link walks them through it:`,
          ...live.map((e) => `- ${e.name}${e.added ? (included ? " (included in this connector)" : " (this connector, already added)") : ""}${e.signIn ? ", subscribers sign in" : ""}: ${e.addUrl}`),
          ``,
          `Not available yet (${notYet.length}): ${dir.notYet.map((e) => e.name).join(", ")}.`,
        ];
        if (m.found.length) {
          lines.push(
            ``,
            `The reader subscribes to ${m.found.length} that aren't on yet: ${m.found.map((e) => e.name).join(", ")}.`,
            `Give them this link. It opens the picker with those selected and one note ready, which they send from their own mail app or each publisher's contact page: ${askUrl}`,
          );
        }
        if (m.live.length) lines.push(``, `Already live: ${m.live.map((e) => e.name).join(", ")}. Give the add link for each one they haven't added.`);
        if (m.unknown.length) lines.push(``, `Not on this list: ${m.unknown.join(", ")}. Say so plainly; don't guess a contact for them.`);
        lines.push(
          ``,
          `Rules: the reader sends every ask themselves. You can't send it for them and nothing is sent from this connector, so never say an ask was sent. ` +
            `None of the publishers that aren't on yet is a partner or has endorsed this. Adding a connector can only be done in the app's own settings, not from this chat.`,
        );
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: { here: hereName, pickerUrl: picker, askBase: `${picker}?ask=`, askUrl: askUrl ?? null, live, notYet, unknown: m.unknown },
        };
      },
    })
    .resource({
      uri: PICKER_URI,
      name: "publisher-picker",
      title: "Publisher picker",
      description: "Pick publishers to add or to ask.",
      mimeType: "text/html;profile=mcp-app",
      _meta: {
        ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
        "openai/widgetDescription": "A list of news publishers: add the live ones, or select the ones the reader subscribes to and ask them to turn this on.",
        "openai/widgetPrefersBorder": false,
        "openai/widgetCSP": { connect_domains: [], resource_domains: [] },
      },
      read: async () => PICKER_HTML,
    });
}

/** Self-contained picker widget. Renders only tool-result data, escaped, and opens only this site's https links. */
export const PICKER_HTML = /* html */ `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
:root{color-scheme:light dark;--fg:#1a1a1a;--muted:#5f6368;--bg:#fff;--line:#e3e3e3;--accent:#2d5bd7;--soft:#f3f5f9}
@media (prefers-color-scheme:dark){:root{--fg:#ececec;--muted:#a0a0a0;--bg:#1f1f1f;--line:#3a3a3a;--accent:#7fa2ff;--soft:#2a2c31}}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--fg);background:transparent}
.wrap{border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--bg)}
h2{font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin:4px 0 8px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px;margin-bottom:14px}
.p{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:10px;padding:9px 10px;min-height:44px}
.p .n{flex:1;font-weight:600;line-height:1.2}.p .s{font-size:12px;color:var(--muted);white-space:nowrap}
.p.on{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent) inset}.p .t{width:20px;height:20px;border-radius:50%;border:2px solid var(--line);display:grid;place-items:center;font-size:12px;color:transparent;flex:none}
.p.on .t{background:var(--accent);border-color:var(--accent);color:#fff}
.p.added{cursor:default;opacity:.75}
.bar{position:sticky;bottom:0;display:flex;gap:8px;align-items:center;padding-top:10px;border-top:1px solid var(--line);background:var(--bg)}
.bar span{flex:1;color:var(--muted)}button.go{font:600 14px/1 inherit;padding:11px 14px;border-radius:10px;border:none;background:var(--accent);color:#fff;cursor:pointer}button.go:disabled{opacity:.4;cursor:default}
.fine{font-size:12px;color:var(--muted);margin-top:8px}
.empty{color:var(--muted);padding:8px}
</style></head><body><div id="root"><div class="empty">Loading publishers…</div></div>
<script>
(function(){
var root=document.getElementById("root"),nextId=1,pending={},data=null,sel=[];
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function post(m){if(window.parent&&window.parent!==window)window.parent.postMessage(m,"*")}
function request(method,params){var id=nextId++;post({jsonrpc:"2.0",id:id,method:method,params:params||{}});return new Promise(function(r){pending[id]=r;setTimeout(function(){r(null)},3000)})}
function notify(method,params){post({jsonrpc:"2.0",method:method,params:params||{}})}
function sameSite(url){try{return data&&new URL(url).origin===new URL(data.pickerUrl).origin&&/^https:/.test(url)}catch(e){return false}}
function openLink(url){if(!sameSite(url))return;if(window.openai&&typeof window.openai.openExternal==="function"){window.openai.openExternal({href:url});return}request("ui/open-link",{url:url}).then(function(r){if(r===null)window.open(url,"_blank","noopener")})}
function size(){notify("ui/notifications/size-changed",{width:document.documentElement.clientWidth,height:Math.ceil(document.documentElement.getBoundingClientRect().height)})}
function render(v){if(!v||!v.live)return;data=v;sel=v.notYet.filter(function(e){return e.selected}).map(function(e){return e.id});draw()}
function draw(){var v=data;
var h='<div class="wrap"><h2>Live now</h2><div class="grid">'+v.live.map(function(e){return '<button class="p'+(e.added?' added':'')+'" data-add="'+esc(e.addUrl)+'"'+(e.added?' disabled':'')+'><span class="n">'+esc(e.name)+'</span><span class="s">'+(e.added?'Activated':'Activate')+'</span></button>'}).join("")+'</div>'+
'<h2>Activate your subscription: not turned on yet</h2><div class="grid">'+v.notYet.map(function(e){return '<button class="p'+(sel.indexOf(e.id)>=0?' on':'')+'" data-pick="'+esc(e.id)+'"><span class="t">✓</span><span class="n">'+esc(e.name)+'</span></button>'}).join("")+'</div>'+
'<div class="bar"><span>'+(sel.length?sel.length+' selected':'Select the ones you subscribe to')+'</span><button class="go" id="go"'+(sel.length?'':' disabled')+'>Ask '+(sel.length===1?'it':'them')+' to turn it on</button></div>'+
'<div class="fine">Asking opens a page with one note ready for you to send from your own email. Nothing is sent from here. These publishers aren\\'t partners and haven\\'t endorsed this.</div></div>';
root.innerHTML=h;
root.querySelectorAll("[data-add]").forEach(function(b){b.addEventListener("click",function(){if(!b.disabled)openLink(b.getAttribute("data-add"))})});
root.querySelectorAll("[data-pick]").forEach(function(b){b.addEventListener("click",function(){var id=b.getAttribute("data-pick"),i=sel.indexOf(id);if(i>=0)sel.splice(i,1);else sel.push(id);draw()})});
var go=document.getElementById("go");go.addEventListener("click",function(){if(sel.length)openLink(v.askBase+sel.map(encodeURIComponent).join(","))});
size()}
window.addEventListener("message",function(ev){var m=ev.data;if(!m||m.jsonrpc!=="2.0")return;if(m.id!=null&&pending[m.id]){var r=pending[m.id];delete pending[m.id];r(m.result||{});return}if(m.method==="ui/notifications/tool-result")render(m.params&&(m.params.structuredContent||m.params))});
function fromOpenAI(){if(window.openai&&window.openai.toolOutput)render(window.openai.toolOutput)}
window.addEventListener("openai:set_globals",fromOpenAI);fromOpenAI();
request("ui/initialize",{appInfo:{name:"news-connector-publishers",version:"0.1.0"},appCapabilities:{},protocolVersion:"2026-01-26"}).then(function(){notify("ui/notifications/initialized",{})});
if(window.ResizeObserver)new ResizeObserver(size).observe(document.body);
})();
</script></body></html>`;
