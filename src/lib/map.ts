import { geoCentroid, geoArea, geoConicConformal, geoNaturalEarth1, geoPath, type GeoProjection } from "d3-geo";
import { feature } from "topojson-client";
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from "geojson";
import world from "world-atlas/countries-110m.json" with { type: "json" };
import numeric from "./iso-numeric.json" with { type: "json" };
import { countryName } from "./countries.ts";
import type { OverviewItem } from "./overview.ts";

export interface Bubble {
  code: string;
  name: string;
  x: number;
  y: number;
  r: number;
  count: number;
  key: string;
}

export interface RegionMap {
  id: "world" | "europe";
  width: number;
  height: number;
  paths: { code: string; name: string; d: string; hasData: boolean }[];
  bubbles: Record<"studies" | "origin", Bubble[]>;
  off: Record<"studies" | "origin", OverviewItem[]>;
}

// Very small countries are missing from the shape data, so they get a fixed point.
const POINTS: Record<string, [number, number]> = {
  LI: [9.55, 47.16],
  MT: [14.4, 35.9],
  SG: [103.82, 1.35],
  HK: [114.17, 22.32],
  MC: [7.42, 43.74],
  SM: [12.46, 43.94],
  AD: [1.52, 42.55],
};

type Shape = Feature<Polygon | MultiPolygon, { name: string }> & { code: string; anchor: [number, number] };

function shapes(): Shape[] {
  const collection = feature(world as any, (world as any).objects.countries) as unknown as FeatureCollection<Polygon | MultiPolygon, { name: string }>;
  const out: Shape[] = [];
  for (const f of collection.features) {
    const id = String(f.id ?? "");
    if (id === "010") continue;
    const code = (numeric as Record<string, string>)[id] || (f.properties.name === "Kosovo" ? "XK" : "");
    if (!code) continue;
    // The label sits on the biggest piece, so France is not pulled toward Guiana.
    let anchor = geoCentroid(f);
    if (f.geometry.type === "MultiPolygon") {
      let best = 0;
      for (const coordinates of f.geometry.coordinates) {
        const part: Feature<Polygon> = { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates } };
        const area = geoArea(part);
        if (area > best) {
          best = area;
          anchor = geoCentroid(part);
        }
      }
    }
    out.push(Object.assign(f, { code, anchor }) as Shape);
  }
  return out;
}

const ALL = shapes();

function projections(): Record<"world" | "europe", { projection: GeoProjection; width: number; height: number; contains: (lon: number, lat: number) => boolean }> {
  const world = geoNaturalEarth1().fitExtent([[4, 4], [956, 496]], { type: "Sphere" });
  // Edges are filled with many points so they follow the lines of latitude and not straight arcs.
  const ring: [number, number][] = [];
  for (let lat = 33; lat <= 71; lat += 2) ring.push([-25, lat]);
  for (let lon = -25; lon <= 42; lon += 2) ring.push([lon, 71]);
  for (let lat = 71; lat >= 33; lat -= 2) ring.push([42, lat]);
  for (let lon = 42; lon >= -25; lon -= 2) ring.push([lon, 33]);
  ring.push(ring[0]);
  const europeBox: Feature<Polygon> = { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
  const europe = geoConicConformal().rotate([-12, 0]).parallels([38, 62]).fitExtent([[4, 4], [956, 616]], europeBox);
  // Shapes are cut at the edge of the picture, so far away countries drop out.
  europe.clipExtent([[0, 0], [960, 620]]);
  return {
    world: { projection: world, width: 960, height: 500, contains: () => true },
    europe: { projection: europe, width: 960, height: 620, contains: (lon: number, lat: number) => lon > -25 && lon < 42 && lat > 33 && lat < 71 },
  };
}

// Pushes touching bubbles apart a little so every count stays readable.
function relax(bubbles: Bubble[]) {
  for (let step = 0; step < 40; step++) {
    for (let i = 0; i < bubbles.length; i++) {
      for (let j = i + 1; j < bubbles.length; j++) {
        const a = bubbles[i];
        const b = bubbles[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const gap = a.r + b.r + 1.5 - dist;
        if (gap > 0) {
          const ux = dx / dist;
          const uy = dy / dist;
          a.x -= (ux * gap) / 2;
          a.y -= (uy * gap) / 2;
          b.x += (ux * gap) / 2;
          b.y += (uy * gap) / 2;
        }
      }
    }
  }
}

export function buildMaps(studies: OverviewItem[], origin: OverviewItem[]): RegionMap[] {
  const setups = projections();
  const byCode = new Map(ALL.map((s) => [s.code, s]));
  const hasData = new Set([...studies, ...origin].map((i) => i.key.toUpperCase()));

  return (["world", "europe"] as const).map((id) => {
    const { projection, width, height, contains } = setups[id];
    const path = geoPath(projection).digits(1);
    const paths: RegionMap["paths"] = [];
    for (const s of ALL) {
      const d = path(s);
      if (d) paths.push({ code: s.code, name: s.properties.name, d, hasData: hasData.has(s.code) });
    }

    const make = (items: OverviewItem[]) => {
      const max = Math.max(1, ...items.map((i) => i.count));
      const bubbles: Bubble[] = [];
      const off: OverviewItem[] = [];
      for (const item of items) {
        const code = item.key.toUpperCase();
        const spot = byCode.get(code)?.anchor ?? POINTS[code];
        const xy = spot && contains(spot[0], spot[1]) ? projection(spot) : null;
        if (!xy || xy[0] < 8 || xy[1] < 8 || xy[0] > width - 8 || xy[1] > height - 8) {
          off.push(item);
          continue;
        }
        bubbles.push({ code, name: countryName(code), x: xy[0], y: xy[1], r: 11 + 17 * Math.sqrt(item.count / max), count: item.count, key: item.key });
      }
      // Larger bubbles are placed first, so they stay near their country.
      bubbles.sort((a, b) => b.r - a.r);
      relax(bubbles);
      return { bubbles, off };
    };

    const s = make(studies);
    const o = make(origin);
    return {
      id,
      width,
      height,
      paths,
      bubbles: { studies: s.bubbles, origin: o.bubbles },
      off: { studies: s.off, origin: o.off },
    };
  });
}
