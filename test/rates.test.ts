import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRates, RatesService, filterRows, lastChange, mergeSeries, parseCsv, parseRssCb, recentMoves, renderMovesForBrief, renderRatesForModel, RATE_NOTICES } from "../src/rates.js";

const NOW = Date.parse("2026-12-15T18:00:00Z");

const BIS_FULL = `FREQ,REF_AREA,UNIT_MEASURE,UNIT_MULT,TIME_FORMAT,COMPILATION,DECIMALS,SOURCE_REF,SUPP_INFO_BREAKS,TITLE,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK
D,CA,368,0,,"From 1 Jun 1994 onwards: Central Bank target, overnight rate.",4,Bank of Canada,"Some text, with commas.", Central bank policy rates - Canada - Daily - End of period,2026-12-08,2.75,A,F,
D,DE,368,0,,Discontinued.,4,"Deutsche Bundesbank, Bank for International Settlements",, Central bank policy rates - Germany - Daily - End of period,1998-12-31,3,A,F,
D,JP,368,0,,Policy rate.,4,Bank of Japan,, Central bank policy rates - Japan - Daily - End of period,2026-12-10,0.75,A,F,
D,US,368,0,,Midpoint of target range.,4,Board of Governors of the Federal Reserve System,, Central bank policy rates - United States - Daily - End of period,2026-12-10,3.875,A,F,
D,MX,368,0,,Target rate.,4,Bank of Mexico,, Central bank policy rates - Mexico - Daily - End of period,2026-12-08,6.5,A,F,
`;
const BIS_DATA = `FREQ,REF_AREA,TIME_PERIOD,OBS_VALUE
D,CA,2026-10-01,3
D,CA,2026-10-29,2.75
D,CA,2026-12-08,2.75
D,JP,2025-11-12,0.75
D,JP,2026-12-10,0.75
D,US,2026-12-01,4.125
D,US,2026-12-10,3.875
D,MX,2026-11-01,6.5
D,MX,2026-12-08,6.5
`;
const NYFED_ALL = JSON.stringify({ refRates: [
  { effectiveDate: "2026-12-12", type: "SOFR", percentRate: 3.91 },
  { effectiveDate: "2026-12-12", type: "EFFR", percentRate: 3.88, targetRateFrom: 3.75, targetRateTo: 4 },
] });
const NYFED_EFFR = JSON.stringify({ refRates: [
  { effectiveDate: "2026-12-12", type: "EFFR", percentRate: 3.88, targetRateFrom: 3.75, targetRateTo: 4 },
  { effectiveDate: "2026-12-11", type: "EFFR", percentRate: 3.88, targetRateFrom: 3.75, targetRateTo: 4 },
  { effectiveDate: "2026-12-10", type: "EFFR", percentRate: 4.13, targetRateFrom: 4, targetRateTo: 4.25 },
] });
const ECB = `KEY,FREQ,REF_AREA,CURRENCY,PROVIDER_FM,INSTRUMENT_FM,PROVIDER_FM_ID,DATA_TYPE_FM,TIME_PERIOD,OBS_VALUE
FM.D.U2.EUR.4F.KR.DFR.LEV,D,U2,EUR,4F,KR,DFR,LEV,2026-12-15,2.5
FM.D.U2.EUR.4F.KR.MRR_FR.LEV,D,U2,EUR,4F,KR,MRR_FR,LEV,2026-12-15,2.65
`;
const BOC = JSON.stringify({ observations: [{ d: "2026-12-14", V39079: { v: "2.50" } }, { d: "2026-12-11", V39079: { v: "2.75" } }] });
const NORGES = `FREQ;Frequency;TIME_PERIOD;OBS_VALUE
B;Business;2026-12-11;4.5
B;Business;2026-12-14;4.5
`;
const RIKS = JSON.stringify([{ date: "2026-12-12", value: 2 }, { date: "2026-12-15", value: 2 }]);
const rss = (v: string, name: string) => `<?xml version="1.0"?><rdf:RDF><channel><title>x</title></channel><item rdf:about="x"><title>x</title><dc:date>2026-12-14T13:30:01-06:00</dc:date><cb:statistics><cb:country>MX</cb:country><cb:interestRate><cb:value decimals="2">${v}</cb:value><cb:rateName>${name}</cb:rateName></cb:interestRate></cb:statistics></item></rdf:RDF>`;

function fake(fail: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const u = String(input);
    const ok = (body: string) => new Response(body, { status: 200 });
    if (fail.some((f) => u.includes(f))) return new Response("no", { status: 403 });
    if (u.includes("stats.bis.org")) return ok(u.includes("dataonly") ? BIS_DATA : BIS_FULL);
    if (u.includes("rates/all/latest")) return ok(NYFED_ALL);
    if (u.includes("effr/last")) return ok(NYFED_EFFR);
    if (u.includes("data-api.ecb")) return ok(ECB);
    if (u.includes("bankofcanada")) return ok(BOC);
    if (u.includes("norges-bank")) return ok(NORGES);
    if (u.includes("riksbank")) return ok(RIKS);
    if (u.includes("canal=tasObj")) return ok(rss("6.25", "TargetRate"));
    if (u.includes("canal=tiie")) return ok(rss("6.5147", "TIIE28"));
    if (u.includes("canal=cetes")) return ok(rss("6.02", "CETES28"));
    if (u.includes("canal=fondeo")) return ok(rss("6.27", "Fondeo"));
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

test("parses quoted CSV and semicolon CSV", () => {
  assert.deepEqual(parseCsv('a,b\n"x, y","say ""hi"""\n'), [["a", "b"], ["x, y", 'say "hi"']]);
  assert.deepEqual(parseCsv("a;b\r\n1;2\r\n"), [["a", "b"], ["1", "2"]]);
});

test("parses a BIS RSS-CB item", () => {
  assert.deepEqual(parseRssCb(rss("6.25", "TargetRate")), { date: "2026-12-14", value: 6.25 });
  assert.equal(parseRssCb("<rss></rss>"), undefined);
});

test("finds the last change in a series", () => {
  assert.deepEqual(lastChange([{ date: "2026-01-01", value: 3 }, { date: "2026-02-01", value: 2.75 }, { date: "2026-03-01", value: 2.75 }]), {
    rate: 2.75, asOf: "2026-03-01", lastChange: "2026-02-01", previous: 3,
  });
  assert.deepEqual(lastChange([{ date: "2026-01-01", value: 1 }, { date: "2026-03-01", value: 1 }]), { rate: 1, asOf: "2026-03-01", unchangedSince: "2026-01-01" });
  assert.deepEqual(mergeSeries([{ date: "a", value: 1 }, { date: "c", value: 1 }], [{ date: "b", value: 2 }]), [{ date: "a", value: 1 }, { date: "b", value: 2 }]);
});

test("builds rates from BIS with same-day top-ups and notices", async () => {
  const snap = await buildRates({ fetch: fake(), now: () => NOW });
  const by = Object.fromEntries(snap.rows.map((r) => [r.code, r]));
  assert.ok(!by.DE, "retired euro legacy series are dropped");
  assert.equal(by.CA.rate, 2.5);
  assert.equal(by.CA.lastChange, "2026-12-14");
  assert.equal(by.CA.previous, 2.75);
  assert.deepEqual(by.CA.sources, ["BIS", "Bank of Canada"]);
  assert.equal(by.US.display, "3.75 to 4.00 (target range)");
  assert.equal(by.US.lastChange, "2026-12-11");
  assert.equal(by.XM.country, "Euro area");
  assert.equal(by.XM.rate, 2.5);
  assert.equal(by.MX.rate, 6.25);
  assert.equal(by.MX.lastChange, "2026-12-14");
  assert.equal(by.SE.rate, 2);
  assert.equal(by.JP.unchangedSince, "2025-11-12");
  assert.ok(snap.other.some((o) => o.name === "SOFR"));
  assert.ok(snap.other.some((o) => o.name.startsWith("TIIE")));
  assert.deepEqual(snap.unavailable, []);
  for (const n of [RATE_NOTICES.bis, RATE_NOTICES.sofr, RATE_NOTICES.ecb, RATE_NOTICES.banxico]) assert.ok(snap.notices.includes(n));
  assert.ok(snap.notices.some((n) => n.startsWith("The EFFR, SOFR")));
});

test("a failing feed is skipped and named", async () => {
  const snap = await buildRates({ fetch: fake(["banxico", "bankofcanada"]), now: () => NOW });
  assert.deepEqual(snap.unavailable.sort(), ["Banco de México", "Bank of Canada"]);
  const ca = snap.rows.find((r) => r.code === "CA")!;
  assert.equal(ca.rate, 2.75);
  assert.deepEqual(ca.sources, ["BIS"]);
  assert.ok(!snap.notices.includes(RATE_NOTICES.banxico));
});

test("filters by country name, code and recent change, and renders credits", async () => {
  const snap = await buildRates({ fetch: fake(), now: () => NOW });
  const f = filterRows(snap.rows, ["euro area", "jp", "Narnia"], undefined, NOW);
  assert.deepEqual(f.rows.map((r) => r.code), ["XM", "JP"]);
  assert.deepEqual(f.unknown, ["Narnia"]);
  const moves = recentMoves(snap, 7, NOW).map((r) => r.code);
  assert.ok(moves.includes("CA") && moves.includes("US") && moves.includes("MX") && !moves.includes("JP"));
  const text = renderRatesForModel(snap, f.rows, [], f.unknown);
  assert.match(text, /\| Japan \| Bank of Japan \| 0.75 \|/);
  assert.match(text, /no investment advice/);
  assert.match(text, /Source: ECB statistics\./);
  const brief = renderMovesForBrief(recentMoves(snap, 7, NOW), snap);
  assert.match(brief, /Rate moves/);
  assert.match(brief, /Canada \(Bank of Canada\): 2.50, changed 2026-12-14 \(down 25 bp from 2.75\)/);
});

test("a fresh shared snapshot is used without fetching, and a full one is shared", async () => {
  let fetches = 0;
  const counting = (async (u: string | URL | Request, i?: RequestInit) => { fetches++; return fake()(u, i); }) as typeof fetch;
  let stored: Awaited<ReturnType<typeof buildRates>> | undefined;
  const share = { get: async () => stored, put: async (s: typeof stored & object) => { stored = s; } };
  const first = new RatesService({ fetch: counting, now: () => NOW }, 3600_000, share);
  await first.get();
  assert.ok(fetches > 0 && stored, "first copy fetches and shares");
  const n = fetches;
  const second = new RatesService({ fetch: counting, now: () => Date.parse(stored!.fetchedAt) + 60_000 }, 3600_000, share);
  const snap = await second.get();
  assert.equal(fetches, n, "second copy reads the shared snapshot");
  assert.equal(snap.rows.length, stored!.rows.length);
});
