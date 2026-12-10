import { useEffect, useMemo, useState } from "react";
import type { CrimeWindow, GeoFeature, ZipRace } from "@/data/types";
import { WINDOW_META } from "@/data/types";
import { RaceMap } from "@/components/race-map";
import { raceIncidents, raceKindLabel } from "@/lib/race-crime";
import { useCrimeFeed } from "@/lib/use-crime-feed";
import {
  buildZipIndex,
  placeIncidents,
  placementLabel,
  RACE_SOURCE,
  raceStats,
  type Placement,
  type ZipIndex,
} from "@/lib/zip-majority";
import { cn, fmtNum } from "@/lib/utils";

/** County FIPS for public/zips. 47001, 47003, … 47189 — the 95 files GRID already ships. */
const ZIP_FIPS = Array.from({ length: 95 }, (_, i) => String(47001 + i * 2).padStart(5, "0"));
const EXPECTED = ZIP_FIPS.length;

export function RacePage() {
  const { crime, ready, failed } = useCrimeFeed();
  const [windowId, setWindowId] = useState<CrimeWindow>("ytd");
  const [killings, setKillings] = useState(true);
  const [shootings, setShootings] = useState(true);
  const [geo, setGeo] = useState<GeoFeature[] | null>(null);
  const [zips, setZips] = useState<ZipRace[] | null>(null);
  const [zipCounties, setZipCounties] = useState(0);
  const [zipFailed, setZipFailed] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);

  useEffect(() => {
    let live = true;
    const ac = new AbortController();
    fetch("/tn-counties.geojson", { signal: ac.signal })
      .then((res) => res.json())
      .then((data: { features?: GeoFeature[] }) => {
        if (live) setGeo(data.features ?? []);
      })
      .catch(() => {
        if (live) setGeo([]);
      });
    void Promise.all(ZIP_FIPS.map((code) => loadCountyZips(code, ac.signal))).then((parts) => {
      if (!live) return;
      const rows: ZipRace[] = [];
      let loaded = 0;
      for (const part of parts) {
        if (part.ok) loaded += 1;
        rows.push(...part.rows);
      }
      setZips(rows);
      setZipCounties(loaded);
      setZipFailed(loaded === 0);
    });
    return () => {
      live = false;
      ac.abort();
    };
  }, []);

  const index = useMemo<ZipIndex | null>(() => (zips ? buildZipIndex(zips) : null), [zips]);
  const placed = useMemo(() => (index ? placeIncidents(crime, index) : null), [crime, index]);
  const kinds = useMemo(() => ({ hom: killings, sht: shootings }), [killings, shootings]);
  const visible = useMemo(() => raceIncidents(crime, windowId, kinds), [crime, windowId, kinds]);
  const visiblePlaced = useMemo(() => {
    if (!placed) return null;
    const rows: Placement[] = [];
    for (const incident of visible) {
      const hit = placed.get(incident.id);
      if (hit) rows.push(hit);
    }
    return rows;
  }, [placed, visible]);
  const stats = useMemo(() => (visiblePlaced ? raceStats(visiblePlaced) : null), [visiblePlaced]);
  const kindLabel = raceKindLabel(kinds);
  const topCount = stats?.rows.find((row) => row.label === stats.headlineLabel)?.count ?? 0;
  const headline =
    stats && stats.total > 0
      ? `${kindLabel} ${fmtShare(topCount, stats.total)} ${stats.headlineLabel}`
      : `${kindLabel} · 0`;

  return (
    <div className="fixed inset-0 flex flex-col bg-bg text-fg">
      <header className="shrink-0 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h1 className="font-display text-2xl leading-none font-semibold tracking-[0.18em]">RACE</h1>
          <p className="font-mono text-[10px] tracking-widest text-faint uppercase">Tennessee</p>
        </div>
        <div className="flex gap-1 overflow-x-auto pb-1" role="group" aria-label="Time period">
          {WINDOW_META.map((item) => (
            <Chip key={item.id} on={windowId === item.id} onClick={() => setWindowId(item.id)}>
              {item.label}
            </Chip>
          ))}
        </div>
        <div className="mt-1 flex gap-1" role="group" aria-label="Killings and shootings">
          <Chip on={killings} onClick={() => setKillings((on) => !on)}>
            Killings
          </Chip>
          <Chip on={shootings} onClick={() => setShootings((on) => !on)}>
            Shootings
          </Chip>
        </div>
      </header>
      <RaceMap
        geo={geo}
        zips={zips}
        index={index}
        incidents={visible}
        placeBucket={(incident) => placementLabel(placed?.get(incident.id))}
      />
      <footer className="shrink-0 border-t border-line bg-surface/95 px-3 pt-2 pb-[max(0.6rem,env(safe-area-inset-bottom))]">
        <div aria-live="polite">
          {failed && !crime.length ? (
            <p className="font-mono text-xs tracking-wide text-hot uppercase">Crime data didn’t load</p>
          ) : !ready || !stats ? (
            <p className="font-mono text-xs tracking-widest text-faint uppercase">
              {!ready ? "Loading incidents" : "Loading ZIP race"}
            </p>
          ) : zipFailed ? (
            <p className="font-mono text-xs tracking-wide text-hot uppercase">ZIP race files didn’t load</p>
          ) : (
            <>
              <p className="text-base leading-tight font-semibold">{headline}</p>
              <p className="mt-0.5 font-mono text-[11px] tracking-wide text-muted uppercase">
                {fmtNum(stats.rows.find((row) => row.label === stats.headlineLabel)?.count ?? 0)} of {fmtNum(stats.total)}
              </p>
              <ul className="mt-1.5 grid grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2 lg:grid-cols-3">
                {stats.rows.map((row) => (
                  <li key={row.id} className="flex items-baseline justify-between gap-3 font-mono text-[11px] uppercase">
                    <span className="text-muted">{row.label}</span>
                    <span className="shrink-0 text-fg tabular">
                      {fmtNum(row.count)} · {stats ? fmtShare(row.count, stats.total) : "0%"}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <span
            className="h-1.5 w-16 shrink-0"
            style={{ background: "linear-gradient(to right, #f4f4f2, #84888e 50%, #0a0b0d)" }}
            aria-hidden="true"
          />
          <p className="min-w-0 flex-1 truncate font-mono text-[10px] tracking-wide text-faint uppercase">
            {RACE_SOURCE} · over 13% · shares overlap
            {zipCounties && zipCounties < EXPECTED ? ` · ${zipCounties}/${EXPECTED} counties` : ""}
          </p>
          <button
            type="button"
            onClick={() => setSourceOpen((open) => !open)}
            aria-expanded={sourceOpen}
            className="grid h-8 w-8 shrink-0 place-items-center border border-line font-mono text-[11px] text-muted"
          >
            i
            <span className="sr-only">{sourceOpen ? "Hide source" : "Show source"}</span>
          </button>
        </div>
        {sourceOpen ? (
          <p className="mt-1.5 text-xs leading-snug text-muted">
            {RACE_SOURCE}, the same ZIP files GRID’s Race tab uses. A ZIP counts toward Black, White, Hispanic, Asian,
            or Other when that race is over 13% of the ZIP population. One ZIP can count toward several races, so the
            percentages overlap and do not add to 100. No race over 13% means the incident is inside a ZIP and every
            group is 13% or less. Unassigned means it could not be placed in a ZIP. The map shading is unchanged:
            GRID’s white to black race scale. Killings and shootings come from GRID’s live crime file.
          </p>
        ) : null}
      </footer>
    </div>
  );
}

function fmtShare(count: number, total: number) {
  if (total <= 0 || count <= 0) return "0%";
  const exact = (count / total) * 100;
  if (exact < 0.1) return "<0.1%";
  const tenth = Math.round(exact * 10) / 10;
  return Number.isInteger(tenth) ? `${tenth}%` : `${tenth.toFixed(1)}%`;
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "h-9 shrink-0 border px-2.5 font-mono text-[11px] tracking-widest uppercase",
        on ? "border-grid bg-grid/15 text-grid" : "border-line bg-surface/90 text-faint",
      )}
    >
      {children}
    </button>
  );
}

async function loadCountyZips(fips: string, signal: AbortSignal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`/zips/${fips}.json`, { signal });
      if (!res.ok) throw new Error(String(res.status));
      const data: unknown = await res.json();
      return { ok: true, rows: Array.isArray(data) ? (data as ZipRace[]) : [] };
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        return { ok: false, rows: [] as ZipRace[] };
      }
    }
  }
  return { ok: false, rows: [] as ZipRace[] };
}
