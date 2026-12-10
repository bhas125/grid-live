import type { CrimeIncident, ZipRace } from "@/data/types";
import { COUNTY_XY } from "@/lib/county-xy";
import { geomLonLatBBox, pointInGeom } from "@/lib/geo";

/**
 * GRID's race panel cites this vintage for the same public/zips files.
 * Counts are White, Black, Hispanic, Asian, and Other, and they sum to the ZIP total.
 */
export const RACE_SOURCE = "U.S. Census ACS 2024 5-year";

/**
 * A group is the majority only when it is over half the ZIP population.
 * Exactly 50% is not a majority. Integer compare avoids a float edge at 1/2.
 */
export const MAJORITY_THRESHOLD = 0.5;

export type MajorityId = "b" | "w" | "h" | "a" | "o" | "none";
export type ZipBucket = MajorityId | "unassigned";

export const BUCKET_LABEL: Record<ZipBucket, string> = {
  b: "Black Zip",
  w: "White Zip",
  h: "Hispanic Zip",
  a: "Asian Zip",
  o: "Other Zip",
  none: "No-majority ZIP",
  unassigned: "Unassigned",
};

type Piece = {
  code: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
  geom: ZipRace["g"];
};

export type ZipHit = {
  code: string;
  majority: MajorityId;
  t: number;
  w: number;
  b: number;
  h: number;
  a: number;
  o: number;
};

export type ZipIndex = {
  present: Set<MajorityId>;
  lookupZip: (lon: number, lat: number) => ZipHit | null;
  factsFor: (code: string) => ZipHit | null;
};

export type StatRow = {
  id: ZipBucket;
  label: string;
  count: number;
  pct: number;
};

export type RaceStats = {
  total: number;
  rows: StatRow[];
  headlinePct: number;
  headlineLabel: string;
};

const CELL = 0.2;
const TN = { minLon: -90.45, maxLon: -81.6, minLat: 34.9, maxLat: 36.72 };
const ZIP_IN_ADDRESS = /\b(3[7-8]\d{3})\b/;

function overHalf(count: number, total: number) {
  return count * 2 > total;
}

export function zipMajority(z: Pick<ZipRace, "t" | "w" | "b" | "h" | "a" | "o">): MajorityId {
  if (!z.t) return "none";
  let winner: MajorityId | null = null;
  const groups: [MajorityId, number][] = [
    ["b", z.b],
    ["w", z.w],
    ["h", z.h],
    ["a", z.a],
    ["o", z.o],
  ];
  for (const [id, count] of groups) {
    if (!overHalf(count, z.t)) continue;
    if (winner) return "none";
    winner = id;
  }
  return winner ?? "none";
}

/** Largest-remainder integers. They sum to 100 when the total is positive, else every entry is 0. */
export function sharePercents(counts: number[]) {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((count) => (count / total) * 100);
  const base = exact.map((value) => Math.floor(value));
  let left = 100 - base.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let i = 0; i < order.length && left > 0; i++) {
    base[order[i].index] += 1;
    left -= 1;
  }
  return base;
}

export function groupShares(z: Pick<ZipRace, "t" | "w" | "b" | "h" | "a" | "o">) {
  const counts = [z.w, z.b, z.h, z.a, z.o];
  const pcts = z.t > 0 ? sharePercents(counts) : counts.map(() => 0);
  return [
    { id: "w" as const, label: "W", pct: pcts[0] },
    { id: "b" as const, label: "B", pct: pcts[1] },
    { id: "h" as const, label: "H", pct: pcts[2] },
    { id: "a" as const, label: "A", pct: pcts[3] },
    { id: "o" as const, label: "O", pct: pcts[4] },
  ];
}

/** Same ZIP read as the map tooltip in GRID: the field, then a TN ZIP in the address. */
export function incidentZipCode(c: Pick<CrimeIncident, "zip" | "address">) {
  const raw = String(c.zip ?? "")
    .replace(/\.0$/, "")
    .trim();
  const fromField = raw.match(/\d{5}/)?.[0];
  if (fromField) return fromField;
  return (c.address || "").match(ZIP_IN_ADDRESS)?.[1] ?? "";
}

function trustworthyPoint(c: Pick<CrimeIncident, "lat" | "lon" | "county">) {
  if (!Number.isFinite(c.lat) || !Number.isFinite(c.lon)) return false;
  if (c.lon < TN.minLon || c.lon > TN.maxLon || c.lat < TN.minLat || c.lat > TN.maxLat) return false;
  const xy = COUNTY_XY[c.county];
  if (xy && Math.abs(c.lat - xy[0]) < 0.025 && Math.abs(c.lon - xy[1]) < 0.03) return false;
  return true;
}

export function buildZipIndex(rows: ZipRace[]): ZipIndex {
  const facts = new Map<string, ZipHit>();
  const present = new Set<MajorityId>();
  const pieces: Piece[] = [];
  const grid = new Map<string, number[]>();

  for (const row of rows) {
    const code = String(row.z ?? "").trim();
    if (!/^\d{5}$/.test(code) || !row.g) continue;
    const majority = zipMajority(row);
    if (!facts.has(code)) {
      facts.set(code, {
        code,
        majority,
        t: row.t,
        w: row.w,
        b: row.b,
        h: row.h,
        a: row.a,
        o: row.o,
      });
      if (majority !== "none") present.add(majority);
    }
    const box = geomLonLatBBox(row.g);
    if (!box) continue;
    const piece: Piece = {
      code,
      minX: box.minX,
      minY: box.minY,
      maxX: box.maxX,
      maxY: box.maxY,
      area: Math.max(0, box.maxX - box.minX) * Math.max(0, box.maxY - box.minY),
      geom: row.g,
    };
    const index = pieces.length;
    pieces.push(piece);
    const x0 = Math.floor(box.minX / CELL);
    const x1 = Math.floor(box.maxX / CELL);
    const y0 = Math.floor(box.minY / CELL);
    const y1 = Math.floor(box.maxY / CELL);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x},${y}`;
        const list = grid.get(key);
        if (list) list.push(index);
        else grid.set(key, [index]);
      }
    }
  }

  function lookupZip(lon: number, lat: number): ZipHit | null {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    const list = grid.get(`${Math.floor(lon / CELL)},${Math.floor(lat / CELL)}`);
    if (!list) return null;
    let best: Piece | null = null;
    for (const index of list) {
      const piece = pieces[index];
      if (lon < piece.minX || lon > piece.maxX || lat < piece.minY || lat > piece.maxY) continue;
      if (!pointInGeom(lon, lat, piece.geom)) continue;
      if (!best || piece.area < best.area) best = piece;
    }
    return best ? (facts.get(best.code) ?? null) : null;
  }

  return {
    present,
    lookupZip,
    factsFor: (code: string) => facts.get(code) ?? null,
  };
}

/**
 * ZIP an incident falls in.
 * A real coordinate inside a ZIP outline wins, so the stat matches the shading under the dot.
 * A county-centroid coordinate is not a location: use the recorded ZIP, or leave it unassigned.
 */
export function placeIncident(c: CrimeIncident, index: ZipIndex): ZipBucket {
  if (trustworthyPoint(c)) {
    const hit = index.lookupZip(c.lon, c.lat);
    if (hit) return hit.majority;
  }
  const code = incidentZipCode(c);
  if (code) {
    const facts = index.factsFor(code);
    if (facts) return facts.majority;
  }
  return "unassigned";
}

const STAT_ORDER: ZipBucket[] = ["b", "w", "h", "a", "o", "none", "unassigned"];

export function raceStats(incidents: CrimeIncident[], index: ZipIndex): RaceStats {
  const counts: Record<ZipBucket, number> = {
    b: 0,
    w: 0,
    h: 0,
    a: 0,
    o: 0,
    none: 0,
    unassigned: 0,
  };
  for (const incident of incidents) counts[placeIncident(incident, index)] += 1;

  const ids = STAT_ORDER.filter((id) => {
    if (id === "a" || id === "o") return counts[id] > 0 || index.present.has(id);
    return true;
  });
  const pcts = sharePercents(ids.map((id) => counts[id]));
  const rows: StatRow[] = ids.map((id, i) => ({
    id,
    label: BUCKET_LABEL[id],
    count: counts[id],
    pct: pcts[i] ?? 0,
  }));
  let top = rows[0];
  for (const row of rows) {
    if (row.count > (top?.count ?? -1)) top = row;
  }
  return {
    total: incidents.length,
    rows,
    headlinePct: top?.pct ?? 0,
    headlineLabel: top?.label ?? "",
  };
}
