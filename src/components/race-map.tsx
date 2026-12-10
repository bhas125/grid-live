import { useEffect, useMemo, useRef, useState } from "react";
import type { CrimeIncident, GeoFeature, ZipRace } from "@/data/types";
import {
  FULL_VIEW,
  geomLonLatBBox,
  MAP_H,
  MAP_W,
  makeProject,
  makeUnproject,
  pathFromGeom,
  type ViewBox,
} from "@/lib/geo";
import { isHomicide } from "@/lib/crime-window";
import { zipTone } from "@/lib/race-tone";
import { BUCKET_LABEL, groupShares, type ZipHit, type ZipIndex } from "@/lib/zip-majority";
import { fmtNum } from "@/lib/utils";

const ALL_RACE = { w: true, b: true, h: true, a: true, o: true };
const MAX_ZOOM = 28;

type Dot = {
  x: number;
  y: number;
  hom: boolean;
  incident: CrimeIncident;
};

type ZipPath = {
  key: string;
  d: string;
  fill: string;
  opacity: number;
  stroke: string;
};

type Pick =
  | { kind: "crime"; incident: CrimeIncident; bucket: string }
  | { kind: "zip"; hit: ZipHit };

function fitRect(boxW: number, boxH: number, view: ViewBox) {
  const s = Math.min(boxW / view.w, boxH / view.h);
  const w = view.w * s;
  const h = view.h * s;
  return { s, ox: (boxW - w) / 2, oy: (boxH - h) / 2 };
}

function clampView(view: ViewBox): ViewBox {
  const aspect = FULL_VIEW.w / FULL_VIEW.h;
  const w = Math.min(FULL_VIEW.w, Math.max(FULL_VIEW.w / MAX_ZOOM, view.w));
  const h = w / aspect;
  if (w >= FULL_VIEW.w - 0.5) return { ...FULL_VIEW };
  const x = Math.min(FULL_VIEW.w - w * 0.2, Math.max(-w * 0.8, view.x));
  const y = Math.min(FULL_VIEW.h - h * 0.2, Math.max(-h * 0.8, view.y));
  return { x, y, w, h };
}

function zoomAt(view: ViewBox, mx: number, my: number, factor: number): ViewBox {
  const w = view.w * factor;
  const h = view.h * factor;
  const kx = (mx - view.x) / view.w;
  const ky = (my - view.y) / view.h;
  return clampView({ x: mx - kx * w, y: my - ky * h, w, h });
}

function fmtWhen(iso: string | null) {
  if (!iso) return "";
  const [year, month, day] = iso.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const name = months[Number(month) - 1];
  if (!name || !day) return iso;
  return `${name} ${Number(day)} ${year}`;
}

function strokeFor(tone: string) {
  if (tone === "white") return "rgba(244,244,242,0.55)";
  if (tone === "black") return "rgba(90,92,96,0.9)";
  if (tone === "none") return "rgba(132,136,142,0.35)";
  return "rgba(132,136,142,0.7)";
}

export function RaceMap({
  geo,
  zips,
  index,
  incidents,
  placeBucket,
}: {
  geo: GeoFeature[] | null;
  zips: ZipRace[] | null;
  index: ZipIndex | null;
  incidents: CrimeIncident[];
  placeBucket: (incident: CrimeIncident) => string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const shadeRef = useRef<SVGGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<ViewBox>({ ...FULL_VIEW });
  const dotsRef = useRef<Dot[]>([]);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pan = useRef<{ x: number; y: number; vx: number; vy: number; s: number; moved: boolean } | null>(null);
  const pinch = useRef<{ dist: number; view: ViewBox; mx: number; my: number } | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const applyRef = useRef<(next: ViewBox) => void>(() => undefined);

  const project = useMemo(() => (geo?.length ? makeProject(geo, MAP_W, MAP_H) : null), [geo]);
  const unproject = useMemo(() => (geo?.length ? makeUnproject(geo, MAP_W, MAP_H) : null), [geo]);

  const countyPaths = useMemo(() => {
    if (!project || !geo) return [];
    return geo.map((feature) => ({
      fips: feature.properties.fips,
      d: pathFromGeom(feature.geometry, project),
    }));
  }, [geo, project]);

  const [zipPaths, setZipPaths] = useState<ZipPath[]>([]);
  useEffect(() => {
    if (!project || !zips?.length) {
      setZipPaths([]);
      return;
    }
    let cancel = false;
    const id = window.setTimeout(() => {
      if (cancel) return;
      const drawn = zips.map((zip, i) => {
        const tone = zipTone(zip, ALL_RACE);
        const box = geomLonLatBBox(zip.g);
        return {
          key: `${zip.z}-${i}`,
          d: pathFromGeom(zip.g, project),
          fill: tone.fill,
          opacity: tone.opacity,
          stroke: strokeFor(tone.tone),
          area: box ? Math.max(0, box.maxX - box.minX) * Math.max(0, box.maxY - box.minY) : 0,
        };
      });
      drawn.sort((a, b) => b.area - a.area);
      setZipPaths(drawn.map(({ area: _area, ...path }) => path));
    }, 0);
    return () => {
      cancel = true;
      window.clearTimeout(id);
    };
  }, [project, zips]);

  const dots = useMemo(() => {
    if (!project) return [] as Dot[];
    const out: Dot[] = [];
    for (const incident of incidents) {
      if (!Number.isFinite(incident.lat) || !Number.isFinite(incident.lon)) continue;
      if (incident.lat < 34 || incident.lat > 37 || incident.lon < -91 || incident.lon > -81) continue;
      const point = project(incident.lon, incident.lat);
      out.push({
        x: point.x,
        y: point.y,
        hom: isHomicide(incident.type),
        incident,
      });
    }
    return out;
  }, [incidents, project]);

  function applyView(next: ViewBox) {
    viewRef.current = next;
    const svg = svgRef.current;
    if (svg) svg.setAttribute("viewBox", `${next.x} ${next.y} ${next.w} ${next.h}`);
    draw();
  }
  applyRef.current = applyView;

  function draw() {
    const canvas = canvasRef.current;
    const host = root.current;
    if (!canvas || !host) return;
    const box = host.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(box.width));
    const height = Math.max(1, Math.round(box.height));
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const view = viewRef.current;
    const { s, ox, oy } = fitRect(width, height, view);
    const zoom = FULL_VIEW.w / view.w;
    const radius = Math.min(2.1, 1.05 * Math.max(1, Math.sqrt(zoom) * 0.45));
    // Each incident is its own mark. Nothing is merged into a cluster.
    paintDots(ctx, dotsRef.current, false, radius, "#ffb347", view, s, ox, oy, width, height);
    paintDots(ctx, dotsRef.current, true, radius + 0.35, "#ff4d4d", view, s, ox, oy, width, height);
  }

  useEffect(() => {
    dotsRef.current = dots;
    const view = viewRef.current;
    svgRef.current?.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
    draw();
  }, [dots]);

  useEffect(() => {
    const host = shadeRef.current;
    if (!host) return;
    const frag = document.createDocumentFragment();
    for (const county of countyPaths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", county.d);
      path.setAttribute("fill", "#05070e");
      path.setAttribute("stroke", "rgba(61,224,255,0.22)");
      path.setAttribute("stroke-width", "1");
      path.setAttribute("vector-effect", "non-scaling-stroke");
      frag.appendChild(path);
    }
    for (const zip of zipPaths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", zip.d);
      path.setAttribute("fill", zip.fill);
      path.setAttribute("fill-opacity", String(zip.opacity));
      path.setAttribute("fill-rule", "evenodd");
      path.setAttribute("stroke", zip.stroke);
      path.setAttribute("stroke-width", "1");
      path.setAttribute("vector-effect", "non-scaling-stroke");
      frag.appendChild(path);
    }
    host.replaceChildren(frag);
  }, [countyPaths, zipPaths]);

  useEffect(() => {
    const host = root.current;
    if (!host) return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(host);
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = host.getBoundingClientRect();
      const view = viewRef.current;
      const localX = event.clientX - box.left;
      const localY = event.clientY - box.top;
      const { s, ox, oy } = fitRect(box.width, box.height, view);
      const mx = view.x + (localX - ox) / s;
      const my = view.y + (localY - oy) / s;
      const factor = event.deltaY > 0 ? 1.18 : 1 / 1.18;
      applyRef.current(zoomAt(view, mx, my, factor));
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      host.removeEventListener("wheel", onWheel);
    };
  }, []);

  function mapPoint(clientX: number, clientY: number) {
    const host = root.current;
    const unproj = unproject;
    if (!host || !unproj) return null;
    const box = host.getBoundingClientRect();
    const view = viewRef.current;
    const { s, ox, oy } = fitRect(box.width, box.height, view);
    const mx = view.x + (clientX - box.left - ox) / s;
    const my = view.y + (clientY - box.top - oy) / s;
    return unproj(mx, my);
  }

  function pickAt(clientX: number, clientY: number) {
    const host = root.current;
    if (!host) return;
    const box = host.getBoundingClientRect();
    const px = clientX - box.left;
    const py = clientY - box.top;
    const view = viewRef.current;
    const { s, ox, oy } = fitRect(box.width, box.height, view);
    let best: { dist: number; dot: Dot } | null = null;
    for (const dot of dotsRef.current) {
      const sx = ox + (dot.x - view.x) * s;
      const sy = oy + (dot.y - view.y) * s;
      const dx = px - sx;
      const dy = py - sy;
      const dist = dx * dx + dy * dy;
      if (dist > 16 * 16) continue;
      if (!best || dist < best.dist) best = { dist, dot };
    }
    if (best) {
      setPick({
        kind: "crime",
        incident: best.dot.incident,
        bucket: placeBucket(best.dot.incident),
      });
      return;
    }
    const ll = mapPoint(clientX, clientY);
    const zip = ll && index ? index.lookupZip(ll.lon, ll.lat) : null;
    setPick(zip ? { kind: "zip", hit: zip } : null);
  }

  function zoomButton(factor: number) {
    const host = root.current;
    const view = viewRef.current;
    if (!host) return;
    const box = host.getBoundingClientRect();
    const { s, ox, oy } = fitRect(box.width, box.height, view);
    const mx = view.x + (box.width / 2 - ox) / s;
    const my = view.y + (box.height / 2 - oy) / s;
    applyView(zoomAt(view, mx, my, factor));
  }

  return (
    <div
      ref={root}
      className="relative min-h-0 flex-1 touch-none bg-bg"
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest("[data-map-control]")) return;
        if (event.button !== 0) return;
        root.current?.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.current.size >= 2) {
          pan.current = null;
          const pts = [...pointers.current.values()];
          const host = root.current;
          const view = viewRef.current;
          if (!host) return;
          const box = host.getBoundingClientRect();
          const midX = (pts[0].x + pts[1].x) / 2;
          const midY = (pts[0].y + pts[1].y) / 2;
          const { s, ox, oy } = fitRect(box.width, box.height, view);
          pinch.current = {
            dist: Math.max(8, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
            view: { ...view },
            mx: view.x + (midX - box.left - ox) / s,
            my: view.y + (midY - box.top - oy) / s,
          };
          return;
        }
        pinch.current = null;
        const box = root.current?.getBoundingClientRect();
        const fitted = box ? fitRect(box.width, box.height, viewRef.current) : { s: 1 };
        pan.current = {
          x: event.clientX,
          y: event.clientY,
          vx: viewRef.current.x,
          vy: viewRef.current.y,
          s: fitted.s,
          moved: false,
        };
      }}
      onPointerMove={(event) => {
        const point = pointers.current.get(event.pointerId);
        if (point) {
          point.x = event.clientX;
          point.y = event.clientY;
        }
        if (pointers.current.size >= 2 && pinch.current) {
          const pts = [...pointers.current.values()];
          const dist = Math.max(8, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
          applyView(zoomAt(pinch.current.view, pinch.current.mx, pinch.current.my, pinch.current.dist / dist));
          return;
        }
        const drag = pan.current;
        if (!drag) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved && dx * dx + dy * dy < 36) return;
        drag.moved = true;
        applyView(
          clampView({
            ...viewRef.current,
            x: drag.vx - dx / drag.s,
            y: drag.vy - dy / drag.s,
          }),
        );
      }}
      onPointerUp={(event) => {
        const drag = pan.current;
        pointers.current.delete(event.pointerId);
        if (pointers.current.size < 2) pinch.current = null;
        pan.current = null;
        if (drag && !drag.moved) pickAt(event.clientX, event.clientY);
      }}
      onPointerCancel={() => {
        pointers.current.clear();
        pan.current = null;
        pinch.current = null;
      }}
    >
      {project ? (
        <svg
          ref={svgRef}
          viewBox={`${FULL_VIEW.x} ${FULL_VIEW.y} ${FULL_VIEW.w} ${FULL_VIEW.h}`}
          preserveAspectRatio="xMidYMid meet"
          className="absolute inset-0 h-full w-full"
          role="img"
          aria-label="Tennessee ZIP race map"
        >
          <rect x="0" y="0" width={MAP_W} height={MAP_H} fill="#020308" />
          <g ref={shadeRef} />
        </svg>
      ) : (
        <div className="absolute inset-0 grid place-items-center font-mono text-xs tracking-widest text-faint uppercase">
          Loading map
        </div>
      )}
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />
      <div className="absolute top-2 right-2 z-10 flex flex-col gap-1" data-map-control>
        <MapButton label="Zoom in" onClick={() => zoomButton(1 / 1.6)}>
          +
        </MapButton>
        <MapButton label="Zoom out" onClick={() => zoomButton(1.6)}>
          −
        </MapButton>
        <MapButton label="Show all of Tennessee" onClick={() => applyView({ ...FULL_VIEW })}>
          TN
        </MapButton>
      </div>
      {pick ? (
        <div className="absolute right-2 bottom-2 left-2 z-10 border border-line bg-surface/95 px-3 py-2 text-sm shadow-lg">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              {pick.kind === "crime" ? <CrimeChip incident={pick.incident} bucket={pick.bucket} /> : <ZipChip hit={pick.hit} />}
            </div>
            <button
              type="button"
              data-map-control
              onClick={() => setPick(null)}
              className="grid size-8 shrink-0 place-items-center font-mono text-xs text-faint"
              aria-label="Close detail"
            >
              ×
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function paintDots(
  ctx: CanvasRenderingContext2D,
  dots: Dot[],
  hom: boolean,
  radius: number,
  color: string,
  view: ViewBox,
  s: number,
  ox: number,
  oy: number,
  width: number,
  height: number,
) {
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.95;
  const size = Math.max(1.25, radius);
  for (const dot of dots) {
    if (dot.hom !== hom) continue;
    const sx = ox + (dot.x - view.x) * s;
    const sy = oy + (dot.y - view.y) * s;
    if (sx < -4 || sy < -4 || sx > width + 4 || sy > height + 4) continue;
    ctx.fillRect(sx - size / 2, sy - size / 2, size, size);
  }
  ctx.globalAlpha = 1;
}

function MapButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid h-11 w-11 place-items-center border border-line bg-surface/90 font-mono text-sm text-fg"
    >
      {children}
    </button>
  );
}

function CrimeChip({ incident, bucket }: { incident: CrimeIncident; bucket: string }) {
  const when = fmtWhen(incident.date);
  const where = [incident.city, incident.county].filter(Boolean).join(", ");
  const label = isHomicide(incident.type) ? "Killing" : "Shooting";
  return (
    <>
      <p className="font-mono text-[11px] tracking-widest text-faint uppercase">
        {label}
        {when ? ` · ${when}` : ""}
        {bucket ? ` · ${bucket}` : ""}
      </p>
      <p className="truncate text-fg">{where || incident.address || "Tennessee"}</p>
    </>
  );
}

function ZipChip({ hit }: { hit: ZipHit }) {
  const shares = groupShares(hit);
  return (
    <>
      <p className="font-mono text-[11px] tracking-widest text-faint uppercase">
        ZIP {hit.code} · {fmtNum(hit.t)} people
        {hit.races.length
          ? ` · over 13% ${hit.races.map((id) => BUCKET_LABEL[id]).join(", ")}`
          : " · no race over 13%"}
      </p>
      <p className="font-mono text-xs text-fg">
        {hit.t
          ? shares.map((share) => `${share.label} ${share.pct}%`).join(" · ")
          : "No ACS population for this ZIP"}
      </p>
    </>
  );
}
