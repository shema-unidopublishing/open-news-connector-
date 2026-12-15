/** HTML for the hosted setup pages. Everything shown is escaped; keys are never put back on a page. */
import type { Vendor } from "./build.js";
import { BASE_CSS, LOGO_SCRIPT, esc, logo, nav } from "../ui/theme.js";

export { esc };

const STYLE = `${BASE_CSS}
form{margin:0}
fieldset{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);padding:6px 20px 20px;margin:18px 0}
legend{font-weight:700;font-size:15px;padding:0 6px;background:var(--card);border-radius:6px}
.step{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--accent);color:var(--accent-ink);font-size:12px;margin-right:6px}
label{display:block;margin:14px 0 4px;font-weight:600;font-size:14px}
input[type=text],input[type=url],input[type=password],input[type=number],select,textarea{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:9px;font:inherit;background:var(--bg);color:var(--ink)}
input:focus,select:focus,textarea:focus{outline:2px solid var(--accent);outline-offset:1px}
textarea{min-height:80px}.hint{color:var(--muted);font-size:13px;margin:2px 0 6px}
.two{display:grid;gap:0 16px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.check{font-weight:400;display:flex;gap:10px;align-items:flex-start;font-size:15px}
.pick{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));margin:14px 0 4px}
.pick label{margin:0;font-weight:600;font-size:14px;cursor:pointer;display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--bg);position:relative;min-height:96px}
.pick label small{font-weight:400;color:var(--muted);font-size:12px;line-height:1.3}
.pick input{position:absolute;opacity:0;pointer-events:none}
.pick label:has(input:checked){border-color:var(--accent);box-shadow:0 0 0 2px var(--accent) inset;background:var(--soft)}
.pick label:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:2px}
.plain{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:9px;background:var(--soft);font-size:16px}
.vendor{display:none}.submit{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:18px}
ol li{margin:6px 0}`;

function page(title: string, body: string, narrow = true): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${STYLE}</style></head><body><div class="wrap${narrow ? " narrow" : ""}">${nav("setup")}${body}</div><script>${LOGO_SCRIPT}</script></body></html>`;
}

const DEMO_BANNER = `<div class="note demo"><b>This is a demo.</b> Setups made here are deleted after 14 days, and nothing here is a supported product. Use test or restricted keys that you can revoke, not your main production keys. Keys you enter are encrypted when stored and are never shown again or written to logs.</div>`;

export type FormValues = Record<string, string>;

function field(name: string, label: string, v: FormValues, opts: { type?: string; hint?: string; placeholder?: string; required?: boolean } = {}) {
  const type = opts.type ?? "text";
  const value = type === "password" ? "" : esc(v[name] ?? "");
  return `<label for="${name}">${esc(label)}</label>${opts.hint ? `<p class="hint">${opts.hint}</p>` : ""}<input type="${type}" id="${name}" name="${name}" value="${value}"${opts.placeholder ? ` placeholder="${esc(opts.placeholder)}"` : ""}${type === "password" ? ` autocomplete="off"` : ""}${opts.required ? " required" : ""}>`;
}

const resendFields = (v: FormValues) =>
  field("resendKey", "Resend API key", v, { type: "password", hint: `Readers sign in with a one-time code sent by email. Codes go out from your own <a href="https://resend.com">Resend</a> account, from a domain you've verified there.` }) +
  field("fromEmail", "Send sign-in codes from", v, { placeholder: "Example News <signin@example.com>" });

const VENDOR_TILES: { value: string; name: string; note: string; logo?: boolean; icon?: string }[] = [
  { value: "none", name: "No login yet", note: "Headlines and summaries for everyone", icon: "&#9711;" },
  { value: "open", name: "Free to read", note: "Everyone gets the subscriber rules", icon: "&#10003;" },
  { value: "auth0", name: "Auth0", note: "Subscriber claim in the ID token", logo: true },
  { value: "okta", name: "Okta", note: "Subscriber group", logo: true },
  { value: "piano", name: "Piano", note: "Piano ID and access check", logo: true },
  { value: "ghost", name: "Ghost", note: "Paid members, email code", logo: true },
  { value: "beehiiv", name: "beehiiv", note: "Premium subscribers, email code", logo: true },
  { value: "substack", name: "Substack", note: "Upload your paid list", logo: true },
];

export function formPage(v: FormValues = {}, error?: { field: string; message: string }, available = true): string {
  const sel = (name: string, val: string) => ((v[name] ?? "") === val ? " selected" : "");
  const vendor = v.vendor ?? "none";
  const body = `<section class="hero"><h1>Put your journalism in Claude and ChatGPT</h1>
<p>Enter your feed, your rules and how your subscribers log in. You get a connector link readers can add in Claude or ChatGPT. Nothing to install or deploy.</p></section>
${DEMO_BANNER}
${error ? `<div class="note err">${esc(error.message)}</div>` : ""}
${available ? "" : `<div class="note err">Setup isn't switched on for this site yet.</div>`}
<form method="post" action="/setup" enctype="multipart/form-data">
<fieldset><legend><span class="step">1</span>Your publication</legend>
${field("name", "Publication name", v, { required: true })}
${field("homepage", "Homepage", v, { type: "url", placeholder: "https://example.com", required: true })}
${field("feed", "RSS or Atom feed", v, { type: "url", placeholder: "https://example.com/feed", required: true, hint: "Full-text feeds work best. Only stories that link back to your own site are used." })}
${field("description", "One-line description", v, { required: true, placeholder: "Independent reporting on climate and energy" })}
${field("subscribeUrl", "Subscribe page", v, { type: "url", hint: "Shown to readers who hit the paywall. Leave blank to use your homepage." })}
${field("brandColor", "Brand color", v, { placeholder: "#1a2b3c" })}
</fieldset>
<fieldset><legend><span class="step">2</span>Your rules</legend>
<label for="anonBody">Readers who aren't signed in get</label><select id="anonBody" name="anonBody"><option value="none"${sel("anonBody", "none")}>Headlines and summaries only</option><option value="excerpt"${sel("anonBody", "excerpt")}>A short excerpt</option></select>
${field("anonWords", "Excerpt length for them, in words", v, { type: "number", placeholder: "120" })}
<label for="subBody">Subscribers get</label><select id="subBody" name="subBody"><option value="full"${sel("subBody", "full")}>The full story</option><option value="excerpt"${sel("subBody", "excerpt")}>A longer excerpt</option></select>
${field("subWords", "Most words a subscriber gets per story", v, { type: "number", placeholder: "6000" })}
${field("quoteWords", "Longest direct quote the assistant may use, in words", v, { type: "number", placeholder: "50" })}
${field("creditLine", "Credit line", v, { placeholder: "From {outlet}: {url}", hint: "{outlet} becomes your name and {url} the story link." })}
<label for="rules">Extra rules for the assistant, one per line</label><textarea id="rules" name="rules">${esc(v.rules ?? "")}</textarea>
</fieldset>
<fieldset><legend><span class="step">3</span>How subscribers log in</legend>
<p class="hint">Pick the login your readers already use. You paste its keys; there's no code to write.</p>
<div class="pick" role="radiogroup" aria-label="Login provider">
${VENDOR_TILES.map((t) => `<label><input type="radio" name="vendor" value="${t.value}"${vendor === t.value ? " checked" : ""}>${t.logo ? logo(t.value, t.name, "sm") : `<span class="plain" aria-hidden="true">${t.icon}</span>`}<span>${esc(t.name)}</span><small>${esc(t.note)}</small></label>`).join("")}
</div>
<div class="vendor" data-v="auth0 okta">
${field("idpDomain", "Domain", v, { placeholder: "example.us.auth0.com or example.okta.com" })}
${field("clientId", "Client ID", v)}
${field("clientSecret", "Client secret", v, { type: "password" })}
</div>
<div class="vendor" data-v="auth0">
${field("claim", "Claim that marks a subscriber", v, { placeholder: "https://example.com/subscriber", hint: "Add it to the ID token with an Auth0 Action." })}
${field("claimValue", "Value that means subscribed (blank means any true value)", v)}
</div>
<div class="vendor" data-v="okta">
${field("claimValue", "Okta group for subscribers", v, { placeholder: "Subscribers", hint: "Add a groups claim to the ID token on the app's Sign On tab." }).replace('id="claimValue"', 'id="claimValueOkta"').replace('for="claimValue"', 'for="claimValueOkta"')}
</div>
<div class="vendor" data-v="piano">
<label for="pianoRegion">Piano region</label><select id="pianoRegion" name="pianoRegion"><option value="us">US</option><option value="eu"${sel("pianoRegion", "eu")}>EU</option><option value="ap"${sel("pianoRegion", "ap")}>Asia Pacific</option><option value="au"${sel("pianoRegion", "au")}>Australia</option></select>
${field("pianoAid", "Application ID (AID)", v)}
${field("pianoClientSecret", "Piano ID OAuth client secret", v, { type: "password" })}
${field("pianoApiToken", "Piano API token", v, { type: "password" })}
${field("pianoRid", "Resource ID (RID) of your subscription", v)}
</div>
<div class="vendor" data-v="ghost">
${field("ghostUrl", "Ghost site address", v, { type: "url", placeholder: "https://example.ghost.io" })}
${field("ghostKey", "Admin API key", v, { type: "password", hint: "Settings, Integrations, Add custom integration." })}
</div>
<div class="vendor" data-v="beehiiv">
${field("beehiivPub", "Publication ID", v, { placeholder: "pub_..." })}
${field("beehiivKey", "API key", v, { type: "password" })}
${field("beehiivTiers", "Premium tiers that count (comma separated, blank for any)", v)}
</div>
<div class="vendor" data-v="substack">
<label for="subscriberFile">Paid subscriber export</label><p class="hint">In Substack, open Subscribers and choose Export, then upload the file. Free, cancelled and expired rows are left out when the file says which they are. Only keyed hashes of the emails are kept. You can upload a fresh export later from your manage link.</p><input type="file" id="subscriberFile" name="subscriberFile" accept=".csv,.txt">
</div>
<div class="vendor" data-v="ghost beehiiv substack">${resendFields(v)}</div>
<div class="vendor" data-v="auth0 okta piano ghost beehiiv substack">
<label class="check"><input type="checkbox" name="signInRequired" value="yes"${v.signInRequired === "yes" ? " checked" : ""}> Ask readers to sign in as soon as they add the connector</label>
</div>
</fieldset>
<div class="submit"><label class="check"><input type="checkbox" name="confirm" value="yes" required> This feed is mine, or its terms allow sharing it this way.</label>
<button type="submit"${available ? "" : " disabled"}>Make my connector</button></div>
</form>
<p class="muted">The connector names your publication, links back to every story and follows the rules above. Readers' sign-ins are checked against your login provider each time their access refreshes.</p>
<script>
function cur(){const c=document.querySelector('input[name="vendor"]:checked');return c?c.value:"none"}
function show(){const v=cur();document.querySelectorAll(".vendor").forEach(d=>{const on=d.dataset.v.split(" ").includes(v);d.style.display=on?"block":"none";d.querySelectorAll("input,select").forEach(i=>i.disabled=!on)})}
document.querySelectorAll('input[name="vendor"]').forEach(r=>r.addEventListener("change",show));show();
</script>`;
  return page("Set up a news connector (demo)", body);
}

function vendorSteps(vendor: Vendor, callback: string): string {
  const cb = `<code>${esc(callback)}</code>`;
  const resend = `<li>In Resend, verify the domain you send sign-in codes from, if you haven't yet.</li>`;
  switch (vendor) {
    case "auth0":
      return `<li>In Auth0, open your application and add ${cb} to Allowed Callback URLs.</li><li>Make sure an Action adds your subscriber claim to the ID token.</li>`;
    case "okta":
      return `<li>In Okta, open your app and add ${cb} as a sign-in redirect URI.</li><li>On the Sign On tab, set the groups claim filter so the ID token carries your subscriber group.</li>`;
    case "piano":
      return `<li>Ask Piano Support to turn on the OAuth authorization code flow for your application, if it isn't on already.</li><li>Add ${cb} as an allowed redirect URI in your Piano ID settings.</li>`;
    case "ghost":
    case "beehiiv":
      return resend;
    case "substack":
      return `${resend}<li>When your paid list changes, open your manage link and upload a fresh export. The connector link stays the same.</li>`;
    default:
      return "";
  }
}

export function resultPage(o: { name: string; base: string; vendor: Vendor; slug: string; manageToken: string; expiresAt: number; articles: number; secretNames: string[] }): string {
  const mcp = `${o.base}/c/${o.slug}/mcp`;
  const steps = vendorSteps(o.vendor, `${o.base}/c/${o.slug}/callback`);
  const manage = `${o.base}/setup/manage#${o.slug}.${o.manageToken}`;
  const body = `<h1>Your connector is ready</h1>
<div class="note ok">We read ${o.articles} ${o.articles === 1 ? "story" : "stories"} from your feed. Your connector link is<br><code>${esc(mcp)}</code></div>
${DEMO_BANNER}
${steps ? `<h2>Finish your login setup</h2><ol>${steps}</ol>` : ""}
<h2>Share it with readers</h2>
<ol><li>In Claude: Customize, Connectors, Add custom connector, then paste the link.</li><li>In ChatGPT on the web: Plugins, +, Add custom MCP server, paste the link, then Create and Install.</li>${o.vendor !== "none" && o.vendor !== "open" ? "<li>Readers then sign in with their usual subscriber login. Subscribers get your subscriber rules; everyone else gets your signed-out rules.</li>" : ""}</ol>
${o.secretNames.length ? `<p class="muted">Saved and encrypted: ${o.secretNames.map(esc).join(", ")}. They won't be shown again.</p>` : ""}
<h2>Keep this link to manage your setup</h2>
<p>This is the only way to delete it early. It is shown once.</p>
<p><code>${esc(manage)}</code></p>
<p class="muted">This setup is deleted on ${esc(new Date(o.expiresAt).toUTCString().slice(0, 16))}. See <a href="/c/${esc(o.slug)}/">its page</a>.</p>`;
  return page("Your connector is ready", body);
}

export function managePage(): string {
  const body = `<h1>Manage your setup</h1>${DEMO_BANNER}
<div id="info" class="muted">Reading your manage link...</div>
<div id="forms" style="display:none">
<form method="post" action="/setup/subscribers" enctype="multipart/form-data">
<h2>Update your Substack paid list</h2>
<input type="hidden" name="slug"><input type="hidden" name="token">
<p class="hint">For Substack setups. In Substack, open Subscribers and choose Export, then upload the file here. It replaces the current list, and the connector link stays the same.</p>
<input type="file" name="subscriberFile" accept=".csv,.txt" required>
<button type="submit">Upload new list</button></form>
<form method="post" action="/setup/delete" id="del">
<h2>Delete this setup</h2>
<input type="hidden" name="slug"><input type="hidden" name="token">
<p>Deleting removes the connector and its stored keys straight away. Readers who added it will lose access.</p>
<button type="submit">Delete this setup</button></form>
</div>
<script>
const h=location.hash.slice(1),i=h.indexOf(".");
if(i>0){document.querySelectorAll('input[name="slug"]').forEach(e=>e.value=h.slice(0,i));document.querySelectorAll('input[name="token"]').forEach(e=>e.value=h.slice(i+1));document.getElementById("forms").style.display="block";document.getElementById("info").textContent="Setup: "+h.slice(0,i);history.replaceState(null,"",location.pathname)}
else document.getElementById("info").textContent="This page needs the manage link you were given when you made the setup.";
</script>`;
  return page("Manage your setup", body);
}

export function messagePage(title: string, message: string, ok = false): string {
  return page(title, `<h1>${esc(title)}</h1><div class="note ${ok ? "ok" : "err"}">${esc(message)}</div><p><a href="/setup">Back to setup</a></p>`);
}
