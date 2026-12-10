import type { CrimeAgencies, CrimeIncident, CrimeWindow } from "@/data/types";
import { filterCrime, isHomicide, isShooting } from "@/lib/crime-window";

/** Same agency set GRID uses when every agency chip is on. */
const ALL_AGENCIES: CrimeAgencies = { mem: true, nash: true, cha: true, rest: true };

export type RaceKinds = { hom: boolean; sht: boolean };

/**
 * Incidents the race map draws and counts.
 * Matches GRID: time window, all agencies, GVA only on YTD, no leads, no dispatch.
 * Killings are Homicide. Shootings are shooting or aggravated, not robbery.
 */
export function raceIncidents(rows: CrimeIncident[], window: CrimeWindow, kinds: RaceKinds) {
  if (!kinds.hom && !kinds.sht) return [];
  const filtered = filterCrime(rows, {
    window,
    agency: ALL_AGENCIES,
    includeGva: window === "ytd",
    includeLeads: false,
  });
  const out: CrimeIncident[] = [];
  for (const row of filtered) {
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
