import { useEffect, useRef, useState } from "react";
import type { CrimeIncident } from "@/data/types";
import { isFresh48 } from "@/lib/crime-fresh";
import {
  applyCrimeSnap,
  crimeSnapRows,
  dropCrimeResponseCaches,
  MIN_CRIME_SNAP,
  releaseStaleWorker,
  snapshotLooksStale,
} from "@/lib/crime-snap";
import { isDispatch } from "@/lib/crime-window";

/** Same gap GRID uses between ordinary snapshot reads. */
const CRIME_SNAP_MS = 60_000;

/**
 * GRID's crime feed: /api/crime-snap is the deployed crime-tn.json file,
 * and /api/crime-live adds fresh rows the daily merge has not shipped yet.
 * Race reads those same URLs. It does not keep a second copy of the file.
 */
export function useCrimeFeed() {
  const [crime, setCrime] = useState<CrimeIncident[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const snapAt = useRef(0);
  const snapGen = useRef(0);
  const crimeRef = useRef(crime);
  crimeRef.current = crime;

  useEffect(() => {
    void releaseStaleWorker()
      .then((reload) => {
        if (reload) window.location.reload();
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let live = true;
    const ac = new AbortController();
    const mergeLive = (next: CrimeIncident[]) => {
      if (!live) return;
      const rows = next.filter(
        (row) =>
          !isDispatch(row) &&
          row.source !== "MNPD_CAD" &&
          row.type !== "Dispatch" &&
          row.source !== "News" &&
          isFresh48(row.date),
      );
      if (!rows.length) return;
      setCrime((prev) => {
        if (prev.length < MIN_CRIME_SNAP) return prev;
        const have = new Map(prev.map((row) => [row.id, row]));
        let added = 0;
        for (const row of rows) {
          if (!have.has(row.id)) {
            have.set(row.id, row);
            added += 1;
          }
        }
        return added ? [...have.values()] : prev;
      });
    };
    const loadSnap = (force: boolean) => {
      const now = Date.now();
      const stale = snapshotLooksStale(crimeRef.current, now);
      if (!force && !stale && now - snapAt.current < CRIME_SNAP_MS) return;
      snapAt.current = now;
      const gen = ++snapGen.current;
      const run = (attempt: number) => {
        fetch(`/api/crime-snap?v=${Date.now()}`, {
          cache: "no-store",
          signal: ac.signal,
          headers: { Accept: "application/json", "Cache-Control": "no-cache", Pragma: "no-cache" },
        })
          .then((res) => {
            if (!res.ok) throw new Error(String(res.status));
            return res.json();
          })
          .then((data: unknown) => {
            if (!live || gen !== snapGen.current) return;
            const rows = crimeSnapRows<CrimeIncident>(data);
            if (rows.length < MIN_CRIME_SNAP) throw new Error("short snapshot");
            setCrime((prev) => applyCrimeSnap(prev, rows));
            setFailed(false);
            setReady(true);
          })
          .catch((err: unknown) => {
            if (!live || gen !== snapGen.current) return;
            if (err instanceof DOMException && err.name === "AbortError") return;
            snapAt.current = 0;
            if (attempt < 2) {
              window.setTimeout(() => {
                if (live && gen === snapGen.current) run(attempt + 1);
              }, 400 * (attempt + 1));
              return;
            }
            if (crimeRef.current.length < MIN_CRIME_SNAP) setFailed(true);
            setReady(true);
          });
      };
      run(0);
    };
    const loadLive = () => {
      if (document.visibilityState === "hidden") return;
      if (crimeRef.current.length < MIN_CRIME_SNAP) return;
      fetch("/api/crime-live", { signal: AbortSignal.timeout(2500) })
        .then((res) => res.json())
        .then((data: { incidents?: CrimeIncident[]; kind?: string }) => {
          if (!live) return;
          if (data.kind === "dispatch") return;
          mergeLive(data.incidents ?? []);
        })
        .catch(() => undefined);
    };
    let poll = 0;
    let wait = 0;
    void dropCrimeResponseCaches().finally(() => {
      if (!live) return;
      loadSnap(true);
      wait = window.setTimeout(loadLive, 900);
      poll = window.setInterval(() => {
        loadSnap(snapshotLooksStale(crimeRef.current));
        loadLive();
      }, CRIME_SNAP_MS);
    });
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      loadSnap(snapshotLooksStale(crimeRef.current));
      loadLive();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      live = false;
      ac.abort();
      if (wait) window.clearTimeout(wait);
      if (poll) window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return { crime, ready, failed };
}
