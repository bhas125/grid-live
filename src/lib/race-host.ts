/** True only for the race companion hostname. Every other host stays GRID. */
export function isRaceHost(host: string | null | undefined) {
  const name = String(host ?? "")
    .toLowerCase()
    .split(",")[0]
    .trim()
    .replace(/:\d+$/, "");
  return name === "race.blastpad.app" || name === "www.race.blastpad.app";
}
