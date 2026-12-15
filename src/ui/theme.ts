/** Shared look for the public HTML pages: the sources directory and the setup pages. */
import { initials } from "../logos.js";

export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const HUES = [210, 160, 25, 280, 340, 190, 45, 120];
function hue(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

/** A logo square: the organization's own icon from /logo/<id>, over its initials in case the icon can't load. */
export function logo(id: string, name: string, size: "sm" | "md" | "lg" = "md", withIcon = true): string {
  return `<span class="logo ${size}" style="--h:${hue(id)}" aria-hidden="true"><span class="ini">${esc(initials(name))}</span>${withIcon ? `<img class="li" src="/logo/${esc(id)}" alt="" loading="lazy" decoding="async">` : ""}</span>`;
}

/** Removes logo images that fail to load, so the initials show. */
export const LOGO_SCRIPT = `document.querySelectorAll("img.li").forEach(function(i){function f(){i.remove()}if(i.complete&&!i.naturalWidth)f();else{i.addEventListener("error",f);i.addEventListener("load",function(){if(i.naturalWidth<8)f()})}});`;

export const BASE_CSS = `:root{--bg:#f6f7f9;--card:#fff;--ink:#14161a;--muted:#5d6470;--line:#e3e6eb;--accent:#1f5eff;--accent-ink:#fff;--soft:#eef2ff;--radius:14px;--shadow:0 1px 2px rgba(16,24,40,.06),0 1px 3px rgba(16,24,40,.08)}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--card:#171a20;--ink:#eef0f3;--muted:#9aa3b2;--line:#2a2f38;--accent:#6c95ff;--accent-ink:#0b0d12;--soft:#1c2333;--shadow:none}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent)}a:hover{text-decoration:none}
.wrap{max-width:1080px;margin:0 auto;padding:28px 20px 64px}
.wrap.narrow{max-width:780px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:28px;font-size:14px}
.brand{font-weight:700;color:var(--ink);text-decoration:none;letter-spacing:-.01em}
.nav a{color:var(--muted);text-decoration:none;margin-left:16px}.nav a:hover,.nav a.on{color:var(--ink)}
.hero h1{font-size:clamp(28px,4.2vw,40px);line-height:1.15;letter-spacing:-.02em;margin:0 0 10px}
.hero p{color:var(--muted);font-size:18px;max-width:640px;margin:0 0 18px}
h2{font-size:20px;letter-spacing:-.01em;margin:40px 0 14px}
.muted{color:var(--muted);font-size:14px}
code{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--soft);padding:2px 6px;border-radius:6px;word-break:break-all}
.grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.tile{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);padding:18px;display:flex;flex-direction:column;gap:10px;min-width:0}
.tile .head{display:flex;align-items:center;gap:12px;min-width:0}
.tile .name{font-weight:650;font-size:17px;line-height:1.25}
.tile .sub{color:var(--muted);font-size:13px}
.tile p{margin:0;font-size:14px;color:var(--muted)}
.tile.feature{grid-column:1/-1;flex-direction:row;align-items:center;gap:18px;flex-wrap:wrap}
.tile.feature .body{flex:1;min-width:240px}
.logo{position:relative;flex:none;display:inline-grid;place-items:center;border-radius:12px;overflow:hidden;background:hsl(var(--h) 70% 94%);color:hsl(var(--h) 55% 30%);font-weight:700;border:1px solid var(--line)}
@media (prefers-color-scheme:dark){.logo{background:hsl(var(--h) 30% 22%);color:hsl(var(--h) 70% 85%)}}
.logo.sm{width:32px;height:32px;font-size:12px;border-radius:9px}.logo.md{width:44px;height:44px;font-size:15px}.logo.lg{width:60px;height:60px;font-size:20px;border-radius:14px}
.logo img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#fff;padding:5px}
.badges{display:flex;flex-wrap:wrap;gap:6px}
.badge{font-size:12px;line-height:1;padding:5px 8px;border-radius:999px;background:var(--soft);color:var(--ink);white-space:nowrap}
.badge.nc{background:#fff1e0;color:#7a4300}@media (prefers-color-scheme:dark){.badge.nc{background:#3a2a14;color:#ffcf8f}}
.copy{display:flex;gap:6px;align-items:stretch;margin-top:auto}
.copy input{flex:1;min-width:0;font:12px ui-monospace,Menlo,monospace;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink)}
.btn,button{font:inherit;font-size:14px;font-weight:600;padding:9px 14px;border-radius:9px;border:1px solid transparent;background:var(--accent);color:var(--accent-ink);cursor:pointer;text-decoration:none;display:inline-block;white-space:nowrap}
.btn.ghost,button.ghost{background:transparent;color:var(--ink);border-color:var(--line)}
button:disabled{opacity:.5;cursor:not-allowed}
details{font-size:13px;color:var(--muted)}summary{cursor:pointer;color:var(--ink)}details ul{margin:6px 0 0;padding-left:18px}
.note{border-radius:12px;padding:12px 16px;margin:16px 0;border:1px solid var(--line);background:var(--card)}
.note.demo{background:#fff7e0;border-color:#f0d58a;color:#4a3800}.note.err{background:#fdecec;border-color:#efb1b1;color:#6b1111}.note.ok{background:#e8f7ee;border-color:#a7dcb9;color:#0d4a24}
@media (prefers-color-scheme:dark){.note.demo{background:#2f2810;border-color:#5b4a17;color:#f5e1a6}.note.err{background:#331616;border-color:#6b2a2a;color:#f6c1c1}.note.ok{background:#11291b;border-color:#25563a;color:#b9ebcb}}
.foot{margin-top:48px;padding-top:18px;border-top:1px solid var(--line)}`;

export function nav(active: "readers" | "sources" | "setup"): string {
  const a = (k: string) => (active === k ? ' class="on"' : "");
  return `<div class="top"><a class="brand" href="/publishers">Open News Connector</a><div class="nav"><a href="/publishers"${a("readers")}>For readers</a><a href="/sources"${a("sources")}>All sources</a><a href="/setup"${a("setup")}>For publishers</a></div></div>`;
}

export const COPY_SCRIPT = `document.querySelectorAll("[data-copy]").forEach(function(b){b.addEventListener("click",function(){var i=document.getElementById(b.dataset.copy);i.select();(navigator.clipboard?navigator.clipboard.writeText(i.value):Promise.reject()).catch(function(){document.execCommand("copy")}).finally(function(){var t=b.textContent;b.textContent="Copied";setTimeout(function(){b.textContent=t},1500)})})});`;
