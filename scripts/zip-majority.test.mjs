import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { raceIncidents } from "../src/lib/race-crime.ts";
import { isRaceHost } from "../src/lib/race-host.ts";
import {
  buildZipIndex,
  groupShares,
  placeIncident,
  RACE_SOURCE,
  raceStats,
  sharePercents,
  zipMajority,
} from "../src/lib/zip-majority.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function square(code, counts, ring) {
  return { z: code, ...counts, g: { type: "Polygon", coordinates: [ring] } };
}

test("majority is over 50 percent, and a 50/50 ZIP is no-majority", () => {
  assert.equal(zipMajority({ t: 100, w: 51, b: 49, h: 0, a: 0, o: 0 }), "w");
  assert.equal(zipMajority({ t: 100, w: 50, b: 50, h: 0, a: 0, o: 0 }), "none");
  assert.equal(zipMajority({ t: 100, w: 10, b: 70, h: 10, a: 5, o: 5 }), "b");
  assert.equal(zipMajority({ t: 100, w: 20, b: 20, h: 51, a: 4, o: 5 }), "h");
  assert.equal(zipMajority({ t: 8, w: 0, b: 0, h: 0, a: 0, o: 8 }), "o");
  assert.equal(zipMajority({ t: 0, w: 0, b: 0, h: 0, a: 0, o: 0 }), "none");
  assert.equal(zipMajority({ t: 100, w: 60, b: 60, h: 0, a: 0, o: 0 }), "none");
});

test("displayed percents sum to 100 when any incidents are in view", () => {
  assert.deepEqual(sharePercents([0, 0, 0]), [0, 0, 0]);
  const parts = sharePercents([99, 1, 0, 0]);
  assert.equal(
    parts.reduce((sum, n) => sum + n, 0),
    100,
  );
  assert.deepEqual(parts, [99, 1, 0, 0]);
  const thirds = sharePercents([1, 1, 1]);
  assert.equal(
    thirds.reduce((sum, n) => sum + n, 0),
    100,
  );
});

test("a coordinate inside a ZIP uses that ZIP, a centroid without one stays unassigned", () => {
  const rows = [
    square("38106", { t: 100, w: 2, b: 94, h: 2, a: 1, o: 1 }, [
      [-90.2, 35.0],
      [-90.0, 35.0],
      [-90.0, 35.2],
      [-90.2, 35.2],
      [-90.2, 35.0],
    ]),
    square("38002", { t: 100, w: 80, b: 10, h: 5, a: 3, o: 2 }, [
      [-89.5, 35.0],
      [-89.3, 35.0],
      [-89.3, 35.2],
      [-89.5, 35.2],
      [-89.5, 35.0],
    ]),
  ];
  const index = buildZipIndex(rows);
  const inside = {
    id: "a",
    date: "2026-12-01",
    city: "Memphis",
    county: "Shelby",
    address: "1 Main",
    lat: 35.1,
    lon: -90.1,
    type: "Homicide",
    offense: "Homicide",
    source: "Memphis_MPD",
    killed: 1,
    injured: 0,
  };
  assert.equal(placeIncident(inside, index), "b");
  assert.equal(placeIncident({ ...inside, lat: 35.1, lon: -89.4, zip: "38106" }, index), "w");
  assert.equal(placeIncident({ ...inside, lat: 40, lon: -90, zip: "38106" }, index), "b");
  const centroid = {
    ...inside,
    id: "b",
    county: "Anderson",
    zip: undefined,
    address: "headline with murder and no street",
    lat: 36.097,
    lon: -84.212,
  };
  assert.equal(placeIncident(centroid, index), "unassigned");
  assert.equal(placeIncident({ ...centroid, zip: "38002" }, index), "w");
  const stats = raceStats([inside, { ...inside, id: "c" }, centroid], index);
  assert.equal(stats.total, 3);
  assert.equal(
    stats.rows.reduce((sum, row) => sum + row.count, 0),
    3,
  );
  assert.equal(
    stats.rows.reduce((sum, row) => sum + row.pct, 0),
    100,
  );
  assert.equal(stats.rows.find((row) => row.id === "unassigned")?.count, 1);
  assert.equal(stats.headlineLabel, "Black Zip");
});

test("census group shares on a real GRID ZIP sum to 100", () => {
  const file = JSON.parse(fs.readFileSync(path.join(root, "public/zips/47157.json"), "utf8"));
  const black = file.find((row) => row.z === "38106");
  const white = file.find((row) => row.z === "38002");
  const mixed = file.find((row) => row.z === "38049");
  assert.ok(black && white && mixed);
  assert.equal(black.w + black.b + black.h + black.a + black.o, black.t);
  assert.equal(zipMajority(black), "b");
  assert.equal(zipMajority(white), "w");
  assert.equal(zipMajority(mixed), "none");
  const shares = groupShares(black);
  assert.equal(
    shares.reduce((sum, share) => sum + share.pct, 0),
    100,
  );
  assert.equal(RACE_SOURCE.includes("ACS 2024 5-year"), true);
});

test("the race file classifies every in-view incident and percents sum to 100", () => {
  const dir = path.join(root, "public/zips");
  const rows = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    rows.push(...JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")));
  }
  const index = buildZipIndex(rows);
  assert.equal(index.present.has("b"), true);
  assert.equal(index.present.has("w"), true);
  assert.equal(index.present.has("o"), true);
  const crime = JSON.parse(fs.readFileSync(path.join(root, "public/crime-tn.json"), "utf8"));
  const visible = raceIncidents(crime, "ytd", { hom: true, sht: true });
  assert.ok(visible.length > 100);
  const stats = raceStats(visible, index);
  assert.equal(
    stats.rows.reduce((sum, row) => sum + row.count, 0),
    visible.length,
  );
  assert.equal(
    stats.rows.reduce((sum, row) => sum + row.pct, 0),
    100,
  );
  assert.ok(stats.rows.some((row) => row.id === "unassigned"));
  assert.ok((stats.rows.find((row) => row.id === "b")?.count ?? 0) > 0);
  assert.ok((stats.rows.find((row) => row.id === "w")?.count ?? 0) > 0);
});

test("killings and shootings follow GRID's window, and GVA is YTD only", () => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const old = `${Number(today.slice(0, 4)) - 1}-01-15`;
  const row = (id, type, source, date) => ({
    id,
    date,
    city: "Memphis",
    county: "Shelby",
    address: "1 Main St",
    lat: 35.1,
    lon: -90.0,
    type,
    offense: type,
    source,
    killed: type === "Homicide" ? 1 : 0,
    injured: 1,
  });
  const rows = [
    row("h", "Homicide", "Memphis_MPD", today),
    row("s", "Shooting / aggravated assault", "Memphis_MPD", today),
    row("r", "Armed robbery", "Memphis_MPD", today),
    row("g", "Shooting", "GVA", today),
    row("old", "Homicide", "Memphis_MPD", old),
    row("lead", "Homicide", "Memphis_MPD", today),
    row("cad", "Dispatch", "MNPD_CAD", today),
  ];
  rows[5].confirmed = false;
  const both = raceIncidents(rows, "ytd", { hom: true, sht: true }).map((item) => item.id);
  assert.deepEqual(both.sort(), ["g", "h", "s"]);
  const week = raceIncidents(rows, "7d", { hom: true, sht: true }).map((item) => item.id);
  assert.deepEqual(week.sort(), ["h", "s"]);
  assert.deepEqual(
    raceIncidents(rows, "ytd", { hom: true, sht: false }).map((item) => item.id),
    ["h"],
  );
  assert.deepEqual(raceIncidents(rows, "ytd", { hom: false, sht: false }), []);
});

test("only the race hostname is the companion site", () => {
  assert.equal(isRaceHost("race.blastpad.app"), true);
  assert.equal(isRaceHost("RACE.BLASTPAD.APP:443"), true);
  assert.equal(isRaceHost("www.race.blastpad.app"), true);
  assert.equal(isRaceHost("grid.blastpad.app"), false);
  assert.equal(isRaceHost("race.blastpad.app.evil.com"), false);
  assert.equal(isRaceHost("localhost:8080"), false);
  assert.equal(isRaceHost(""), false);
});
