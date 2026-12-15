/**
 * Validates the publisher config and bundles the Worker into dist/worker.js.
 *   npm run build                       (uses publisher.config.json)
 *   CONFIG=path/to/config.json npm run build
 */
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseConfig } from "../src/config-schema.js";

const path = process.env.CONFIG ?? "publisher.config.json";
const config = parseConfig(JSON.parse(readFileSync(path, "utf8")));

// Ready sources (sources/catalog.json) are served side by side at /s/<id>/mcp.
// SOURCES=none builds a single-publisher Worker.
const catalogPath = process.env.SOURCES ?? "sources/catalog.json";
const catalog = catalogPath === "none" ? { entries: [], configs: {} } : loadCatalog(catalogPath);

function loadCatalog(file: string) {
  const raw = JSON.parse(readFileSync(file, "utf8")) as { sources: Array<Record<string, unknown> & { id: string; config: string }> };
  const configs: Record<string, unknown> = {};
  const entries = raw.sources.map(({ config: cfgFile, ...meta }) => {
    const cfg = parseConfig(JSON.parse(readFileSync(join(dirname(file), cfgFile), "utf8")));
    if (cfg.publisher.id !== meta.id) throw new Error(`${cfgFile}: publisher.id must be "${meta.id}"`);
    configs[meta.id] = cfg;
    return meta;
  });
  return { entries, configs };
}

const result = await build({
  entryPoints: ["src/worker.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile: process.env.OUTFILE ?? "dist/worker.js",
  // Strip whitespace but keep names, so Worker logs and stack traces stay readable.
  minifyWhitespace: process.env.MINIFY !== "0",
  minifySyntax: process.env.MINIFY !== "0",
  // MINIFY=full also shortens names, for the smallest upload.
  minifyIdentifiers: process.env.MINIFY === "full",
  legalComments: "none",
  metafile: true,
  plugins: [
    {
      name: "publisher-config",
      setup(b) {
        b.onResolve({ filter: /^virtual:(publisher-config|source-catalog)$/ }, (a) => ({ path: a.path.slice("virtual:".length), namespace: "virtual" }));
        b.onLoad({ filter: /.*/, namespace: "virtual" }, (a) => ({ contents: JSON.stringify(a.path === "source-catalog" ? catalog : config), loader: "json" }));
      },
    },
  ],
});

const bytes = Object.values(result.metafile.outputs)[0].bytes;
console.log(`Built ${process.env.OUTFILE ?? "dist/worker.js"} for ${config.publisher.name} plus ${catalog.entries.length} ready sources (${(bytes / 1024).toFixed(1)} KB) from ${path}`);
