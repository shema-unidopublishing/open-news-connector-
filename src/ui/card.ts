/**
 * The article card shown inside Claude (MCP Apps) and ChatGPT (Apps SDK).
 *
 * One self-contained HTML file with no external requests. It speaks the MCP
 * Apps postMessage protocol (ui/initialize, ui/notifications/tool-result,
 * ui/open-link) and also reads window.openai for ChatGPT, so the same card
 * works in both hosts. It renders only data from the tool result, escaped.
 */
export const CARD_URI = "ui://news-connector/article-card.html";

export const CARD_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root { color-scheme: light dark; --fg: #1a1a1a; --muted: #5f6368; --bg: #fff; --line: #e3e3e3; --brand: #111; }
  @media (prefers-color-scheme: dark) { :root { --fg: #ececec; --muted: #a0a0a0; --bg: #1f1f1f; --line: #3a3a3a; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: var(--fg); background: transparent; }
  .card { border: 1px solid var(--line); border-top: 4px solid var(--brand); border-radius: 12px; padding: 16px 18px; background: var(--bg); }
  .outlet { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--brand); }
  @media (prefers-color-scheme: dark) { .outlet { color: var(--fg); } }
  h1 { font: 700 20px/1.25 Georgia, "Times New Roman", serif; margin: 6px 0 4px; }
  .meta { color: var(--muted); font-size: 13px; }
  .body p { margin: 10px 0; font-family: Georgia, "Times New Roman", serif; }
  .more { color: var(--muted); font-size: 13px; font-style: italic; }
  .actions { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
  button { font: 600 14px/1 inherit; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--line); background: transparent; color: var(--fg); cursor: pointer; }
  button.primary { background: var(--brand); border-color: var(--brand); color: #fff; }
  .paywall { margin-top: 12px; padding: 10px 12px; border-radius: 8px; background: color-mix(in srgb, var(--brand) 8%, transparent); font-size: 14px; }
  .credit { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
  .credit a { color: inherit; }
  .empty { color: var(--muted); font-size: 14px; padding: 8px; }
</style>
</head>
<body>
<div id="root"><div class="empty">Loading article…</div></div>
<script>
(function () {
  var root = document.getElementById("root");
  var nextId = 1;
  var pending = {};

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function post(msg) { if (window.parent && window.parent !== window) window.parent.postMessage(msg, "*"); }
  function request(method, params) {
    var id = nextId++;
    post({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
    return new Promise(function (resolve) { pending[id] = resolve; setTimeout(function () { resolve(null); }, 3000); });
  }
  function notify(method, params) { post({ jsonrpc: "2.0", method: method, params: params || {} }); }

  function openLink(url) {
    if (!/^https:\\/\\//.test(url)) return;
    if (window.openai && typeof window.openai.openExternal === "function") { window.openai.openExternal({ href: url }); return; }
    request("ui/open-link", { url: url }).then(function (res) {
      if (res === null) window.open(url, "_blank", "noopener");
    });
  }

  function reportSize() {
    var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
    notify("ui/notifications/size-changed", { width: document.documentElement.clientWidth, height: h });
  }

  function render(v) {
    if (!v || !v.headline) return;
    if (v.publisher && /^#[0-9a-fA-F]{6}$/.test(v.publisher.brandColor || "")) document.documentElement.style.setProperty("--brand", v.publisher.brandColor);
    var paras = (v.body && v.body.paragraphs ? v.body.paragraphs : []).slice(0, 3);
    if (!paras.length && v.summary) paras = [v.summary];
    var html = '<div class="card">' +
      '<div class="outlet">' + esc(v.publisher ? v.publisher.name : v.attribution.outlet) + '</div>' +
      '<h1>' + esc(v.headline) + '</h1>' +
      '<div class="meta">' + esc([v.byline, (v.published || "").slice(0, 10)].filter(Boolean).join(" · ")) + '</div>' +
      '<div class="body">' + paras.map(function (p) { return "<p>" + esc(p) + "</p>"; }).join("") + '</div>' +
      (v.body && v.body.truncated ? '<div class="more">The article continues on ' + esc(v.attribution.outlet) + '.</div>' : "") +
      (v.paywall ? '<div class="paywall">' + esc(v.paywall.message) + '</div>' : "") +
      '<div class="actions">' +
        '<button class="primary" data-href="' + esc(v.link) + '">Read on ' + esc(v.attribution.outlet) + '</button>' +
        (v.paywall ? '<button data-href="' + esc(v.paywall.subscribeUrl) + '">Subscribe</button>' : "") +
      '</div>' +
      '<div class="credit">' + esc(v.attribution.creditLine) +
        (v.attribution.license ? ' Licensed under <a href="#" data-href="' + esc(v.attribution.license.url) + '">' + esc(v.attribution.license.name) + '</a>.' : "") +
      '</div>' +
    '</div>';
    root.innerHTML = html;
    Array.prototype.forEach.call(root.querySelectorAll("[data-href]"), function (el) {
      el.addEventListener("click", function (e) { e.preventDefault(); openLink(el.getAttribute("data-href")); });
    });
    reportSize();
  }

  function fromResult(result) {
    if (!result) return null;
    return result.structuredContent || result;
  }

  window.addEventListener("message", function (event) {
    var m = event.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (m.id != null && pending[m.id]) { var r = pending[m.id]; delete pending[m.id]; r(m.result || {}); return; }
    if (m.method === "ui/notifications/tool-result") render(fromResult(m.params));
  });

  // ChatGPT Apps SDK
  function fromOpenAI() { if (window.openai && window.openai.toolOutput) render(window.openai.toolOutput); }
  window.addEventListener("openai:set_globals", fromOpenAI);
  fromOpenAI();

  // MCP Apps handshake
  request("ui/initialize", {
    appInfo: { name: "news-connector-article-card", version: "0.1.0" },
    appCapabilities: {},
    protocolVersion: "2026-01-26"
  }).then(function () { notify("ui/notifications/initialized", {}); });

  if (window.ResizeObserver) new ResizeObserver(reportSize).observe(document.body);
})();
</script>
</body>
</html>`;
