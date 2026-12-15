/**
 * Hosted setup: publishers make a connector from a web form, no deploy.
 *
 *   GET  /setup            the form (marked as a demo)
 *   POST /setup            check the form and feed, store the setup, show the link
 *   GET  /setup/manage     delete page; the manage token stays in the URL fragment
 *   POST /setup/delete     delete a setup with its manage token
 *   POST /setup/subscribers  replace a Substack setup's paid list with a new export
 *   *    /c/<slug>/...     the publisher's connector (MCP, sign-in, landing page)
 *
 * Root well-known paths with a /c/<slug> suffix (RFC 8414 and RFC 9728 style)
 * are passed to that setup's connector too.
 */
import { createApp } from "../app.js";
import { MemorySink } from "../metering.js";
import { RssAdapter } from "../adapters/rss.js";
import { randomToken } from "../signin/crypto.js";
import { buildSetup, checkedPaidList, SetupError, slugFor, type Vendor } from "./build.js";
import { formPage, managePage, messagePage, resultPage, type FormValues } from "./pages.js";
import { D1OnceStore, SetupStore, type SetupDb } from "./store.js";

type App = ReturnType<typeof createApp>;
const APP_TTL_MS = 5 * 60_000;
const MAX_BODY = 6 * 1024 * 1024;

export interface SetupServiceDeps {
  db?: SetupDb;
  master?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

const html = (body: string, status = 200) =>
  new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });

const SECRET_LABELS: Record<string, string> = {
  SIGNIN_CLIENT_SECRET: "client secret",
  PIANO_CLIENT_SECRET: "Piano client secret",
  PIANO_API_TOKEN: "Piano API token",
  GHOST_ADMIN_KEY: "Ghost Admin API key",
  BEEHIIV_API_KEY: "beehiiv API key",
  RESEND_API_KEY: "Resend API key",
};

/** Non-secret form fields, echoed back when the form has a problem. */
const ECHO = ["name", "homepage", "feed", "description", "subscribeUrl", "brandColor", "anonBody", "anonWords", "subBody", "subWords", "quoteWords", "creditLine", "rules", "vendor", "idpDomain", "clientId", "claim", "claimValue", "pianoRegion", "pianoAid", "pianoRid", "ghostUrl", "beehiivPub", "beehiivTiers", "fromEmail", "signInRequired"];

export function createSetupService(deps: SetupServiceDeps) {
  const now = deps.now ?? Date.now;
  const store = deps.db && deps.master && deps.master.length >= 32 ? new SetupStore(deps.db, deps.master, now) : undefined;
  const apps = new Map<string, { app: App; at: number }>();

  async function hostedApp(slug: string): Promise<App | undefined> {
    const hit = apps.get(slug);
    if (hit && now() - hit.at < APP_TTL_MS) return hit.app;
    apps.delete(slug);
    const s = await store!.get(slug);
    if (!s) return undefined;
    const env = { ...s.secrets, ...(await store!.derivedEnv(slug)) };
    const list = s.list;
    const app = createApp(s.config, {
      env,
      fetch: deps.fetch,
      now,
      meter: new MemorySink(),
      basePath: `/c/${slug}`,
      once: new D1OnceStore(deps.db!, slug, store!),
      subscriberLookup: list ? async (email) => list.has(await store!.emailHash(slug, email)) : undefined,
      notice: `This is a demo connector made on the hosted setup page. It stops working on ${new Date(s.expiresAt).toUTCString().slice(0, 16)}.`,
    });
    apps.set(slug, { app, at: now() });
    return app;
  }

  async function create(req: Request, origin: string): Promise<Response> {
    if (!store) return html(formPage({}, undefined, false), 503);
    const len = Number(req.headers.get("content-length") ?? "0");
    if (len > MAX_BODY) return html(formPage({}, { field: "subscriberFile", message: "That upload is too large for this demo." }), 413);
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return html(formPage({}, { field: "", message: "The form couldn't be read. Please try again." }), 400);
    }
    const values: FormValues = {};
    for (const k of ECHO) {
      const v = form.get(k);
      if (typeof v === "string") values[k] = v.slice(0, 1200);
    }
    const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
    const ipHash = await store.ipHash(ip);
    const full = await store.checkCapacity(ipHash);
    if (full) return html(formPage(values, { field: "", message: full }), 429);

    const slug = slugFor(String(form.get("name") ?? ""), randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "x");
    let draft;
    try {
      const file = form.get("subscriberFile");
      const fileText = file && typeof file === "object" && "text" in file && (file as File).size > 0 ? await (file as File).text() : undefined;
      draft = buildSetup(form, slug, fileText);
    } catch (e) {
      if (e instanceof SetupError) return html(formPage(values, { field: e.field, message: e.message }), 400);
      console.error(JSON.stringify({ setup: "build_failed", kind: (e as Error).name }));
      return html(formPage(values, { field: "", message: "Something went wrong checking the form. Please try again." }), 500);
    }

    // Read the feed once, the same way the connector will, before saving anything.
    let articles = 0;
    try {
      const adapter = new RssAdapter({ ...draft.config.source, fetch: deps.fetch, now } as ConstructorParameters<typeof RssAdapter>[0]);
      articles = (await adapter.list()).length;
    } catch (e) {
      const msg = (e as Error).message.slice(0, 160);
      return html(formPage(values, { field: "feed", message: `We couldn't read that feed: ${msg}` }), 400);
    }
    if (!articles) {
      return html(formPage(values, { field: "feed", message: "That feed has no stories that link to your homepage's site. Check the feed and homepage addresses." }), 400);
    }

    const { manageToken, expiresAt } = await store.create({ slug, vendor: draft.vendor, config: draft.config, secrets: draft.secrets, subscriberEmails: draft.subscriberEmails, ipHash });
    console.log(JSON.stringify({ setup: "created", slug, vendor: draft.vendor }));
    return html(
      resultPage({
        name: draft.config.publisher.name,
        base: origin,
        vendor: draft.vendor as Vendor,
        slug,
        manageToken,
        expiresAt,
        articles,
        secretNames: Object.keys(draft.secrets).map((k) => SECRET_LABELS[k] ?? k).concat(draft.subscriberEmails ? [`${draft.subscriberEmails.length} subscriber emails, as hashes`] : []),
      }),
    );
  }

  async function remove(req: Request): Promise<Response> {
    if (!store) return html(messagePage("Setup isn't available", "Setup isn't switched on for this site."), 503);
    const form = await req.formData().catch(() => undefined);
    const slug = String(form?.get("slug") ?? "");
    const token = String(form?.get("token") ?? "");
    if (!/^[a-z0-9-]{3,40}$/.test(slug) || !token || !(await store.delete(slug, token))) {
      return html(messagePage("Couldn't delete", "That manage link doesn't match a current setup."), 400);
    }
    apps.delete(slug);
    console.log(JSON.stringify({ setup: "deleted", slug }));
    return html(messagePage("Setup deleted", "The connector and its stored keys are gone.", true));
  }

  async function refreshList(req: Request): Promise<Response> {
    if (!store) return html(messagePage("Setup isn't available", "Setup isn't switched on for this site."), 503);
    if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY) return html(messagePage("Couldn't update the list", "That upload is too large for this demo."), 413);
    const form = await req.formData().catch(() => undefined);
    const slug = String(form?.get("slug") ?? "");
    const token = String(form?.get("token") ?? "");
    const file = form?.get("subscriberFile");
    const text = file && typeof file === "object" && "text" in file && (file as File).size > 0 ? await (file as File).text() : "";
    if (!/^[a-z0-9-]{3,40}$/.test(slug) || !token) return html(messagePage("Couldn't update the list", "That manage link doesn't match a current setup."), 400);
    let emails: string[];
    try {
      emails = checkedPaidList(text);
    } catch (e) {
      return html(messagePage("Couldn't update the list", e instanceof SetupError ? e.message : "That file couldn't be read."), 400);
    }
    if (!(await store.replaceList(slug, token, emails))) {
      return html(messagePage("Couldn't update the list", "That manage link doesn't match a current Substack setup."), 400);
    }
    apps.delete(slug);
    console.log(JSON.stringify({ setup: "list_refreshed", slug, count: emails.length }));
    return html(messagePage("Subscriber list updated", `Your connector now lets in ${emails.length} paid subscriber${emails.length === 1 ? "" : "s"}. Readers who were taken off the list lose subscriber access the next time their sign-in refreshes. The connector link stays the same.`, true));
  }

  return {
    /** Returns undefined for paths that aren't part of hosted setup. */
    async handle(req: Request): Promise<Response | undefined> {
      const url = new URL(req.url);
      const p = url.pathname.replace(/\/+$/, "") || "/";

      if (p === "/setup") {
        if (req.method === "POST") return create(req, url.origin);
        if (req.method === "GET" || req.method === "HEAD") return html(formPage({}, undefined, !!store));
        return new Response("Method not allowed", { status: 405 });
      }
      if (p === "/setup/manage" && (req.method === "GET" || req.method === "HEAD")) return html(managePage());
      if (p === "/setup/delete" && req.method === "POST") return remove(req);
      if (p === "/setup/subscribers" && req.method === "POST") return refreshList(req);

      // RFC 8414 / RFC 9728 put the resource path after the well-known name.
      const wk = /^\/\.well-known\/(oauth-authorization-server|openid-configuration|oauth-protected-resource)\/c\/([a-z0-9-]+)(\/mcp)?$/.exec(p);
      let slug: string | undefined;
      let target = url;
      if (wk) {
        slug = wk[2];
        target = new URL(`/c/${slug}/.well-known/${wk[1]}${wk[3] ?? ""}${url.search}`, url.origin);
      } else {
        const m = /^\/c\/([a-z0-9-]{3,40})(?:\/|$)/.exec(url.pathname);
        if (!m) return undefined;
        slug = m[1];
      }
      if (!store) return Response.json({ error: "not_found" }, { status: 404 });
      const app = await hostedApp(slug);
      if (!app) return Response.json({ error: "unknown_setup", detail: "This setup doesn't exist or has expired.", setup: `${url.origin}/setup` }, { status: 404, headers: { "access-control-allow-origin": "*" } });
      return app.handle(target === url ? req : new Request(target, req));
    },
  };
}
