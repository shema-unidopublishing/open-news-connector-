/**
 * Run the connector on Node for local development:
 *   LINK_SIGNING_SECRET=dev npm run dev                 (uses publisher.config.json)
 *   CONFIG=examples/fixture.config.json npm run dev     (offline, made-up articles)
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createApp } from "./app.js";
import { parseConfig } from "./config-schema.js";

export function startNodeServer(handle: (req: Request) => Promise<Response>, port: number) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(`http://${req.headers.host ?? `localhost:${port}`}${req.url}`, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
    });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  return new Promise<typeof server>((resolve) => server.listen(port, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("node.ts")) {
  const path = process.env.CONFIG ?? "publisher.config.json";
  const config = parseConfig(JSON.parse(readFileSync(path, "utf8")));
  const app = createApp(config, { env: process.env as Record<string, string> });
  const port = Number(process.env.PORT ?? 8787);
  startNodeServer(app.handle, port).then(() => console.log(`${config.publisher.name} connector on http://localhost:${port}/mcp`));
}
