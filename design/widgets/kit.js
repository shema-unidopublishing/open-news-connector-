/* Shared bridge for Open News Connector cards: MCP Apps (Claude) and the ChatGPT Apps SDK.
   Renders only data from the tool result, escaped. Makes no network requests. */
var Kit = (function () {
  var nextId = 1, pending = {}, onData = null, last = null;
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function post(m) { if (window.parent && window.parent !== window) window.parent.postMessage(m, "*"); }
  function request(method, params, ms) {
    var id = nextId++;
    post({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
    return new Promise(function (res) { pending[id] = res; setTimeout(function () { if (pending[id]) { delete pending[id]; res(null); } }, ms || 4000); });
  }
  function notify(method, params) { post({ jsonrpc: "2.0", method: method, params: params || {} }); }
  function theme(ctx) {
    var t = ctx && ctx.theme;
    if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t);
  }
  function size() {
    var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
    notify("ui/notifications/size-changed", { width: document.documentElement.clientWidth, height: h });
  }
  var toastEl;
  function toast(msg) {
    if (!toastEl) { toastEl = document.createElement("div"); toastEl.className = "toast"; document.body.appendChild(toastEl); }
    toastEl.textContent = msg; toastEl.classList.add("on");
    clearTimeout(toastEl._t); toastEl._t = setTimeout(function () { toastEl.classList.remove("on"); }, 2200);
  }
  function openLink(url) {
    if (!/^https:\/\//.test(url || "")) return;
    if (window.openai && typeof window.openai.openExternal === "function") { window.openai.openExternal({ href: url }); return; }
    request("ui/open-link", { url: url }).then(function (r) { if (r === null) window.open(url, "_blank", "noopener"); });
  }
  function ask(text) {
    if (window.openai && typeof window.openai.sendFollowUpMessage === "function") { window.openai.sendFollowUpMessage({ prompt: text }); return; }
    request("ui/message", { role: "user", content: [{ type: "text", text: text }] }).then(function (r) { if (r === null) toast("Ask Claude: " + text); });
  }
  function callTool(name, args) {
    if (window.openai && typeof window.openai.callTool === "function") return window.openai.callTool(name, args);
    return request("tools/call", { name: name, arguments: args }, 15000);
  }
  function deliver(result) {
    var v = result && (result.structuredContent || result);
    if (!v || !onData) return;
    last = v; onData(v); size();
  }
  /* Brand colors: pick white or near-black text, whichever reads better on the brand fill. */
  function onBrand(hex) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return "#fff";
    var n = parseInt(m[1], 16), c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(function (x) { x /= 255; return x <= .03928 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); });
    var L = .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
    return L > .4 ? "#15171b" : "#fff";
  }
  function brandVars(hex) { var ok = /^#[0-9a-f]{6}$/i.test(hex || ""); return ok ? "--b:" + hex + ";--ob:" + onBrand(hex) : ""; }
  function initials(name) {
    var w = String(name || "").replace(/^the\s+/i, "").split(/[^A-Za-z0-9]+/).filter(Boolean);
    var skip = { of: 1, and: 1, for: 1, the: 1 };
    var s = w.filter(function (x) { return !skip[x.toLowerCase()]; }).map(function (x) { return x[0]; }).join("").toUpperCase();
    return (s.length > 3 ? s.slice(0, 3) : s) || "N";
  }
  function mark(name, hex, big) { return '<span class="mark' + (big ? " lg" : "") + '" style="' + brandVars(hex) + '" aria-hidden="true">' + esc(initials(name)) + "</span>"; }
  function date(iso, long) {
    if (!iso) return "";
    var d = new Date(String(iso).slice(0, 10) + "T12:00:00Z"); if (isNaN(d)) return esc(iso);
    return d.toLocaleDateString("en-US", long ? { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" } : { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  }
  var ICON = {
    out: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h7v7M13 3 4 12"/></svg>',
    cc: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6.2"/><path d="M7 6.3a2 2 0 1 0 0 3.4M11 6.3a2 2 0 1 0 0 3.4" stroke-linecap="round"/></svg>',
    doc: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 2.5h5l3 3v8H4z"/><path d="M6.5 8.5h3M6.5 11h3"/></svg>',
    spark: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 2v3M8 11v3M2 8h3M11 8h3"/></svg>'
  };
  function license(l) {
    if (!l || !l.name) return "";
    var cc = /^CC /.test(l.name);
    return '<span class="pill" title="' + esc(l.name) + '">' + (cc ? ICON.cc : ICON.doc) + esc(cc ? l.name : "Reuse terms") + "</span>";
  }
  function wire(root) {
    Array.prototype.forEach.call(root.querySelectorAll("[data-href]"), function (el) {
      el.addEventListener("click", function (e) { e.preventDefault(); openLink(el.getAttribute("data-href")); });
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-ask]"), function (el) {
      el.addEventListener("click", function (e) { e.preventDefault(); ask(el.getAttribute("data-ask")); });
    });
  }

  window.addEventListener("message", function (e) {
    var m = e.data; if (!m || m.jsonrpc !== "2.0") return;
    if (m.id != null && pending[m.id]) { var r = pending[m.id]; delete pending[m.id]; r(m.result || m.error || {}); return; }
    if (m.method === "ui/notifications/tool-result") deliver(m.params);
    if (m.method === "ui/notifications/host-context-changed") { theme(m.params); size(); }
  });
  function start(name, render) {
    onData = render;
    function fromOpenAI() {
      if (!window.openai) return;
      if (window.openai.theme) theme({ theme: window.openai.theme });
      if (window.openai.toolOutput) deliver(window.openai.toolOutput);
    }
    window.addEventListener("openai:set_globals", fromOpenAI);
    fromOpenAI();
    request("ui/initialize", { appInfo: { name: name, version: "1.0.0" }, appCapabilities: {}, protocolVersion: "2026-01-26" })
      .then(function (r) { if (r && r.hostContext) theme(r.hostContext); notify("ui/notifications/initialized", {}); });
    if (window.ResizeObserver) new ResizeObserver(size).observe(document.body);
  }
  return { esc: esc, start: start, openLink: openLink, ask: ask, callTool: callTool, mark: mark, brandVars: brandVars, date: date, license: license, wire: wire, icon: ICON, size: size, toast: toast };
})();
