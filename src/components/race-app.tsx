import { useEffect, useMemo, useState } from "react";
import countiesJson from "@/data/counties.json";
import type { County, CrimeWindow, GeoFeature, ZipRace } from "@/data/types";
import { WINDOW_META } from "@/data/types";
import { RaceMap } from "@/components/race-map";
import { raceIncidents, raceKindLabel } from "@/lib/race-crime";
import { useCrimeFeed } from "@/lib/use-crime-feed";
import {
  BUCKET_LABEL,
  buildZipIndex,
  placeIncident,
  RACE_SOURCE,
  raceStats,
  type ZipIndex,
} from "@/lib/zip-majority";
import { cn, fmtNum } from "@/lib/utils";

const COUNTIES = countiesJson as County[];
const EXPECTED = COUNTIES.length;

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
    const fips = COUNTIES.map((county) => county.fips);
    void Promise.all(fips.map((code) => loadCountyZips(code, ac.signal))).then((parts) => {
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
  const kinds = useMemo(() => ({ hom: killings, sht: shootings }), [killings, shootings]);
  const visible = useMemo(() => raceIncidents(crime, windowId, kinds), [crime, windowId, kinds]);
  const stats = useMemo(() => (index ? raceStats(visible, index) : null), [index, visible]);
  const kindLabel = raceKindLabel(kinds);
  const headline =
    stats && stats.total > 0 ? `${kindLabel} ${stats.headlinePct}% ${stats.headlineLabel}` : `${kindLabel} · 0`;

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
        placeBucket={(incident) => (index ? BUCKET_LABEL[placeIncident(incident, index)] : "")}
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
                      {fmtNum(row.count)} · {row.pct}%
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
            {RACE_SOURCE}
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
            {RACE_SOURCE}, the same ZIP files GRID’s Race tab uses. A ZIP is Black, White, Hispanic, Asian, or Other
            majority only when that group is over 50% of its population. No-majority ZIP means the incident is inside a
            ZIP and no group is over 50%. Unassigned means it has no ZIP in those files and no precise point inside a
            ZIP outline. Shading is GRID’s white to black race scale. Killings and shootings come from GRID’s live crime
            file. County-centroid points are not treated as a ZIP unless the incident records one.
          </p>
        ) : null}
      </footer>
    </div>
  );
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
