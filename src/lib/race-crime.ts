import type { CrimeIncident, CrimeWindow } from "@/data/types";
import { isFresh48 } from "@/lib/crime-fresh";
import { chicagoYmd, daysAgoYmd, isDispatch, isHomicide, isLead, isShooting } from "@/lib/crime-window";

export type RaceKinds = { hom: boolean; sht: boolean };

/**
 * Incidents the race map draws and counts.
 * Same rows as GRID with every agency on, GVA only for YTD, and no leads or dispatch.
 * The Chicago date is computed once per filter. GRID's helper recomputes it per row.
 * Killings are Homicide. Shootings are shooting or aggravated, not robbery.
 */
export function raceIncidents(rows: CrimeIncident[], window: CrimeWindow, kinds: RaceKinds) {
  if (!kinds.hom && !kinds.sht) return [];
  const now = Date.now();
  const today = chicagoYmd(now);
  const year = today.slice(0, 4);
  const start = window === "7d" ? daysAgoYmd(7, now) : window === "30d" ? daysAgoYmd(30, now) : "";
  const gva = window === "ytd";
  const out: CrimeIncident[] = [];
  for (const row of rows) {
    if (isDispatch(row) || isLead(row)) continue;
    if (row.source === "GVA" && !gva) continue;
    const date = row.date;
    if (!date) continue;
    let inWindow = false;
    if (window === "48h") inWindow = isFresh48(date, now);
    else if (window === "today") inWindow = date === today;
    else if (window === "ytd") inWindow = date.startsWith(year);
    else inWindow = date >= start && date <= today;
    if (!inWindow) continue;
    if (kinds.hom && isHomicide(row.type)) out.push(row);
    else if (kinds.sht && isShooting(row.type)) out.push(row);
  }
  return out;
}

export function raceKindLabel(kinds: RaceKinds) {
  if (kinds.hom && kinds.sht) return "Murders/Shootings";
  if (kinds.hom) return "Murders";
  if (kinds.sht) return "Shootings";
  return "Murders/Shootings";
}
